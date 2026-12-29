/**
 * Moving windows, and single Chrome tabs, from one screen to another.
 *
 * Only ever where a window is: nothing in it is read, pressed or changed, so it
 * is allowed for every app, the ones otherwise closed to him included.
 */
import { createHelper } from './hands.mjs'
import { ASUS } from './mac-words.mjs'
import { tabs } from './tabs.mjs'

const CHROME = 'Google Chrome'
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** The screen meant by "asus", "bigger" or "other", or null. `on` is where the window is. */
export function pick(said, screens, on) {
  const s = said.toLowerCase().replace(/\b(?:the|my|your|screen|display|monitor|one)\b/g, ' ').replace(/['’]s\b/g, '').replace(/[-\s]+/g, ' ').trim()
  const by = (f) => [...screens].sort((a, b) => f(b) - f(a))[0] ?? null
  const only = (list) => (list.length === 1 ? list[0] : null)
  const outside = screens.filter((x) => !x.builtin)
  if (/^(?:(?:much )?(?:big|bigger|biggest|large|larger|largest|wide|wider))\b/.test(s)) return by((x) => x.w * x.h)
  if (/^(?:small|smaller|smallest|little)\b/.test(s)) return by((x) => -x.w * x.h)
  if (/^(?:mac ?book|mac|laptop|computer|built ?in|retina)\b/.test(s)) return screens.find((x) => x.builtin) ?? null
  if (/^(?:external|)$/.test(s)) return only(outside)
  if (/^(?:other|another|next|opposite)$/.test(s)) return only(screens.filter((x) => x.id !== on))
  if (/^(?:second|secondary)$/.test(s)) return only(outside) ?? screens[1] ?? null
  if (/^(?:main|primary|first)$/.test(s)) return screens[0] ?? null
  if (/^(?:left|left hand)$/.test(s)) return by((x) => -x.x)
  if (/^(?:right|right hand)$/.test(s)) return by((x) => x.x)
  // Its maker's name, however it was heard.
  const want = squash(s.replace(new RegExp(`^${ASUS}(?![a-z])`), 'asus'))
  return want.length > 1 ? only(screens.filter((x) => squash(x.name).includes(want))) : null
}

/** "ASUS VG289Q1A" is not how anyone says it. */
export const spokenName = (x) => (x.builtin ? "the MacBook's screen" : `the ${x.name.split(/\s+/)[0]} screen`)

export function createScreens(make = createHelper, chrome = tabs) {
  /** A fresh helper each time: a running one would not notice a screen plugged in. */
  const withHands = async (f) => {
    const hands = make()
    try {
      return await f(hands)
    } finally {
      hands.stop()
    }
  }
  const find = async (hands, said, app) => {
    const now = await hands.ask({ do: 'screens', app })
    if (now.screens.length < 2) return { say: 'I can see only one screen, sir.' }
    const to = pick(said, now.screens, now.on)
    return to ? { to, app: now.app } : { say: `Which screen, sir? I can see ${now.screens.map(spokenName).join(' and ')}.` }
  }
  const told = (r, what, to) => {
    const where = spokenName(to)
    if (r.moved < r.of) return { shown: r.of > 1 ? `Moved ${r.moved} of ${r.of} windows to ${where}.` : `${what} did not move: ${r.why}.`, said: 'It would not go, sir.', failed: true }
    return { shown: r.already ? `${what} is already on ${where}.` : `Moved ${what} to ${where}.` }
  }
  return {
    list: () => withHands(async (h) => (await h.ask({ do: 'screens' })).screens),
    /** An app's window, the one in front if no app is named, or all it has. */
    window: ({ app = '', to: said, all = false, wait = 0.5, standard = false }) =>
      withHands(async (h) => {
        const { to, say, app: name } = await find(h, said, app)
        if (!to) return { shown: say, said: say, failed: true }
        return told(await h.ask({ do: 'place', app: name || app, to: to.id, all, wait, standard }, 25_000), name || app, to)
      }),
    /** One tab, in a window of its own unless it has one. The page is not reloaded. */
    tab: ({ tab, title, to: said }) =>
      withHands(async (h) => {
        await chrome.show(tab)
        const { to, say } = await find(h, said, CHROME)
        if (!to) return { shown: say, said: say, failed: true }
        const freed = !(await chrome.where(tab)).alone
        if (freed) {
          const { n } = await h.ask({ do: 'menu', app: CHROME, path: ['Tab', 'Move Tab to New Window'] })
          await h.ask({ do: 'press', n })
          let alone = false
          for (let i = 0; i < 12 && !alone; i++) {
            await pause(200)
            alone = (await chrome.where(tab)).alone
          }
          if (!alone) return { shown: 'Chrome did not let that tab out of its window.', said: 'Chrome would not let go of it, sir.', failed: true }
          await chrome.show(tab)
          await pause(200)
        }
        const r = await h.ask({ do: 'place', app: CHROME, to: to.id }, 25_000)
        // Asked of Chrome as well, in case another window was the one that moved.
        const at = await chrome.where(tab)
        const there = at.x >= to.x && at.x < to.x + to.w && at.y >= to.y && at.y < to.y + to.h
        return told(there ? { ...r, already: r.already && !freed } : { moved: 0, of: 1, why: 'another window was in the way' }, title, to)
      }),
  }
}
export const screens = createScreens()
