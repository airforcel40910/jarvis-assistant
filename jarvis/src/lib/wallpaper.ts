import type { Phase } from '../store'
import type { Power } from './power'

/**
 * Wallpaper mode: the same Jarvis, drawn behind the desktop by the Mac app in
 * mac/. Opened as /?wallpaper. Everything here is inert in an ordinary tab.
 *
 * Two things differ from a page you sit and look at. It is on all day, so it
 * draws slowly when nothing is happening, stops when covered, and never renders
 * more pixels than it needs. And nobody can click it, so it starts itself.
 */
export const WALLPAPER = new URLSearchParams(location.search).has('wallpaper')

if (WALLPAPER) document.documentElement.classList.add('wallpaper')

/** How fast the reactor turns in each state. 1 is the authored pace. */
export const SPIN: Record<Phase, number> = {
  offline: 1,
  boot: 2.5,
  dormant: 1,
  waking: 3,
  listening: 1,
  thinking: 4,
  tooling: 4.5,
  speaking: 1.4,
}

/**
 * /?wallpaper&demo runs through every state with a pretend voice, touching
 * neither the microphone nor the bridge. &demo=speaking holds one state.
 */
const demo = WALLPAPER ? new URLSearchParams(location.search).get('demo') : null
export const DEMO = demo !== null

const TOUR: Phase[] = ['dormant', 'listening', 'thinking', 'speaking']

export function runDemo(setPhase: (p: Phase) => void): () => void {
  if (demo) {
    setPhase(demo as Phase)
    return () => {}
  }
  let i = 0
  setPhase(TOUR[0])
  const id = setInterval(() => setPhase(TOUR[++i % TOUR.length]), 6000)
  return () => clearInterval(id)
}

/** Loudness shaped roughly like speech: syllables inside phrases, with gaps. */
export function demoLevel(phase: Phase): number {
  if (phase !== 'listening' && phase !== 'speaking') return 0
  const t = performance.now() / 1000
  const phrase = Math.max(0, Math.sin(t * 1.7) + 0.55) / 1.55
  return phrase * (0.55 + 0.45 * Math.abs(Math.sin(t * 9.3) * Math.sin(t * 5.1)))
}

const IDLE_FPS = 20
const LIVE_FPS = 40
/** On standby or shut down: slow, dim, and on for hours. */
const RESTING_FPS = 12
/** Long enough for the change of light to finish smoothly. */
const FADE_MS = 4000

type Moment = { phase: Phase; power: Power }

let was: Power | null = null
let changedAt = 0

/** Frames a second for this moment. */
function fpsFor({ phase, power }: Moment): number {
  if (power !== was) {
    was = power
    changedAt = performance.now()
  }
  if (performance.now() - changedAt < FADE_MS) return LIVE_FPS
  if (phase !== 'dormant' && phase !== 'offline') return LIVE_FPS
  return power === 'on' ? IDLE_FPS : RESTING_FPS
}

/** About a 2100x1300 picture. Everything drawn is a soft glow; more is wasted. */
const MAX_PIXELS = 2_800_000

export const wallpaperDpr = () =>
  Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (innerWidth * innerHeight)))

let paused = false

/** Run `draw` at the rate the moment calls for, and not at all while covered. */
export function paced(moment: () => Moment, draw: () => void): () => void {
  let raf = 0
  let due = 0
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop)
    if (paused || now < due) return
    const step = 1000 / fpsFor(moment())
    // Keep to the beat rather than drifting, but never try to catch up.
    due = Math.max(due + step, now + step / 2)
    draw()
  }
  raf = requestAnimationFrame(loop)
  return () => cancelAnimationFrame(raf)
}

type Controls = {
  talk: () => void
  stop: () => void
  mute: (on: boolean) => void
  power: (p: Power) => void
  /** A button in the preview window, in place of a spoken yes or no. */
  answer: (yes: boolean) => void
  /** The Mac has just woken: the old microphone and sound may be dead. */
  refresh: () => void
}

type Host = { postMessage: (m: unknown) => void }

/** Tell the Mac app what he is doing, for the menu bar. */
export function tellHost(message: Record<string, unknown>) {
  const w = window as unknown as { webkit?: { messageHandlers?: { jarvis?: Host } } }
  w.webkit?.messageHandlers?.jarvis?.postMessage(message)
}

type Page = Partial<Controls> & { pause: (on: boolean) => void }
const page: Page = {
  pause: (on) => {
    paused = on
  },
}
if (WALLPAPER) (window as unknown as { jarvisWallpaper: Page }).jarvisWallpaper = page

/** What the Mac app's menu can ask of the page, besides pausing. */
export function exposeControls(c: Controls) {
  Object.assign(page, c)
}
