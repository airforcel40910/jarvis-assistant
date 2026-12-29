import { useStore } from '../store'
import { WALLPAPER } from './wallpaper'

/**
 * One Jarvis, several screens.
 *
 * The page on the main screen holds the microphone, the bridge and the voice.
 * Every other screen opens /?wallpaper&mirror, which has none of those: it only
 * shows what the first page is doing, sent over a BroadcastChannel.
 *
 * Blades are left out. A video mirrored to a second page would play twice.
 */
export const MIRROR = WALLPAPER && new URLSearchParams(location.search).has('mirror')

const SHARED = ['feed', 'phase', 'power', 'caption', 'turns', 'activeTool', 'error', 'connected', 'voice', 'ui', 'looking', 'lesson', 'nameFirst'] as const

type Message = { hello: true } | { level: number } | { state: Record<string, unknown> }

const LEVEL_MS = 25

/** The first page: send everything on request, then changes as they happen. */
export function lead(level: () => number): () => void {
  const channel = new BroadcastChannel('jarvis-screens')
  const send = (m: Message) => channel.postMessage(m)
  let followed = false

  channel.onmessage = (e: MessageEvent<Message>) => {
    if (!('hello' in e.data)) return
    followed = true
    const s = useStore.getState()
    send({ state: Object.fromEntries(SHARED.map((k) => [k, s[k]])) })
  }
  // A mirror that opened first has already said hello to nobody.
  send({ hello: true })

  const unsubscribe = useStore.subscribe((now, was) => {
    if (!followed) return
    const changed = SHARED.filter((k) => now[k] !== was[k])
    if (changed.length) send({ state: Object.fromEntries(changed.map((k) => [k, now[k]])) })
  })

  // This page may be covered while the other screen is in full view, and a
  // covered page gets no animation frames and barely any timers. A worker's
  // timer keeps its pace.
  const source = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${LEVEL_MS})`]))
  const clock = new Worker(source)
  let last = -1
  clock.onmessage = () => {
    if (!followed) return
    const now = Math.round(level() * 200) / 200
    if (now !== last) send({ level: (last = now) })
  }

  return () => {
    clock.terminate()
    URL.revokeObjectURL(source)
    unsubscribe()
    channel.close()
  }
}

/** Every other page: show whatever the first one says. */
export function follow(): () => void {
  const channel = new BroadcastChannel('jarvis-screens')
  const hello = () => channel.postMessage({ hello: true })
  let heard = false
  channel.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data
    if ('hello' in m) return hello()
    heard = true
    useStore.setState('level' in m ? { level: m.level } : m.state)
  }
  hello()
  const retry = setInterval(() => (heard ? clearInterval(retry) : hello()), 1000)
  return () => {
    clearInterval(retry)
    channel.close()
  }
}
