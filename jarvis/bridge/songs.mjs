/**
 * Playing something by name on Spotify.
 *
 * Spotify can be told to play an exact song, but not to look one up. So the
 * search is opened in its window, the results are read from there with their
 * ids, and the best one is played. Nothing is claimed until it is heard to play.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { helper as hands } from './apps.mjs'

const run = promisify(execFile)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const words = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => w && !['by', 'the', 'a', 'and'].includes(w))

/** Versions nobody means unless they say so. */
const VERSIONS = /\b(?:live|remix|karaoke|cover|instrumental|acoustic|tribute|sped up|slowed|demo|edit|8d|nightcore|1 hour|backing track)\b/gi

/** The result that was asked for, or null if none of them is close. */
export function best(asked, found) {
  const want = words(asked)
  if (!want.length) return null
  let top = null
  found.forEach((r, i) => {
    const title = words(r.title)
    const has = new Set([...title, ...words(r.by ?? '')])
    const hit = want.filter((w) => has.has(w)).length / want.length
    if (hit < 0.6) return
    const odd = (r.title.match(VERSIONS) ?? []).filter((v) => !asked.toLowerCase().includes(v.toLowerCase())).length
    // Words in the title that were not asked for count a little against it, and
    // so does each place down Spotify's own list.
    const extra = title.filter((w) => !want.includes(w)).length
    const score = hit * 10 - odd * 4 - extra * 0.3 - i * 0.25
    if (!top || score > top.score) top = { ...r, score }
  })
  return top
}

const osa = async (script) => (await run('/usr/bin/osascript', ['-e', script], { timeout: 8000 })).stdout.trim()
const real = {
  open: (url) => run('/usr/bin/open', [url], { timeout: 8000 }),
  play: (uri) => osa(`tell application "Spotify" to play track "${uri}"`),
  now: () => osa('tell application "Spotify" to return (player state as text) & "|" & (id of current track) & "|" & (name of current track) & " by " & (artist of current track)').catch(() => ''),
}

export async function playNamed({ what, kind = 'track' }, { helper = hands, spotify = real, wait = pause } = {}) {
  if (!(await helper.ask({ do: 'trusted' })).trusted) {
    await helper.ask({ do: 'trusted', prompt: true })
    throw new Error('Jarvis needs Accessibility switched on, in System Settings, Privacy and Security')
  }
  await spotify.open(`spotify:search:${encodeURIComponent(what)}`)
  let found = []
  // Results arrive a moment after the page does. Old ones may still be showing,
  // so the search box has to hold these words
  // and the list has to have settled.
  const until = Date.now() + 13_000
  for (let i = 0; i < 30 && Date.now() < until; i++) {
    await wait(400)
    const page = await helper.ask({ do: 'results', app: 'Spotify', kind }).catch(() => null)
    if (!page || words(page.asked).join() !== words(what).join()) continue
    const same = page.found.map((f) => f.id).join() === found.map((f) => f.id).join()
    found = page.found
    if (found.length && same && best(what, found)) break
  }
  const pick = kind === 'track' ? best(what, found) : (best(what, found) ?? null)
  if (!pick || !/^[A-Za-z0-9]{22}$/.test(pick.id)) return { missing: true }

  const was = await spotify.now()
  await spotify.play(`spotify:${kind}:${pick.id}`)
  for (let i = 0; i < 16; i++) {
    await wait(300)
    const [state, id, name] = (await spotify.now()).split('|')
    // Spotify may swap in its own copy of a song, so a new song counts too.
    if (state === 'playing' && (id.endsWith(pick.id) || id !== was.split('|')[1] || kind !== 'track')) return { playing: name }
  }
  return { silent: pick.by ? `${pick.title} by ${pick.by}` : pick.title }
}
