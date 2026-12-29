/**
 * The user's own Chrome tabs: which are open, and opening, switching, closing.
 *
 * Asked of Chrome itself. The extension behind chrome.mjs can only see tabs it
 * opened, so it never knew about the ones the user cares about. Private windows
 * are left out entirely. Page contents are not read here.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Everything variable arrives as an argument, never as part of the script.
const SCRIPT = `function run(argv) {
  const q = JSON.parse(argv[0]), C = Application('Google Chrome')
  if (q.do === 'window') { if (!C.windows().length) C.Window().make(); return JSON.stringify({ ok: true }) }
  if (!C.running()) return JSON.stringify({ closed: true, tabs: [] })
  const wins = C.windows().filter((w) => w.mode() !== 'incognito')
  const list = () => { const out = []; C.windows().forEach((w, wi) => { if (w.mode() === 'incognito') return
    const ids = w.tabs.id(), titles = w.tabs.title(), urls = w.tabs.url(), on = w.activeTabIndex()
    ids.forEach((id, i) => out.push({ id: String(id), title: titles[i] || '', url: urls[i] || '', on: i + 1 === on, win: wi, at: i + 1 })) }); return out }
  const all = list(), find = (id) => all.find((t) => t.id === id)
  if (q.do === 'show') { const t = find(q.id); if (!t) return JSON.stringify({ gone: true }); const w = C.windows[t.win]; w.activeTabIndex = t.at; w.index = 1; C.activate(); return JSON.stringify({ ok: true }) }
  if (q.do === 'where') { const t = find(q.id); if (!t) return JSON.stringify({ gone: true }); const b = C.windows[t.win].bounds(); return JSON.stringify({ alone: all.filter((x) => x.win === t.win).length === 1, x: b.x + b.width / 2, y: b.y + b.height / 2 }) }
  if (q.do === 'close') {
    // Last first, so the places of the others do not move.
    all.filter((t) => q.ids.includes(t.id)).sort((a, b) => b.win - a.win || b.at - a.at).forEach((t) => C.windows[t.win].tabs[t.at - 1].close())
    delay(0.3)
    const left = list().map((t) => t.id)
    return JSON.stringify({ still: q.ids.filter((id) => left.includes(id)) })
  }
  if (q.do === 'new') { if (!wins.length) C.Window().make(); else { const w = wins[0]; w.tabs.push(C.Tab()); w.index = 1 } C.activate(); return JSON.stringify({ ok: true }) }
  return JSON.stringify({ tabs: all })
}`

export const askChrome = async (q) =>
  JSON.parse((await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, JSON.stringify(q)], { timeout: 40_000, maxBuffer: 8e6 })).stdout)

/** Open Chrome with a window. Without one its extensions are asleep. */
export async function wakeChrome() {
  if (process.platform !== 'darwin') return
  await run('/usr/bin/open', ['-a', 'Google Chrome'], { timeout: 8000 })
  await askChrome({ do: 'window' })
}

export const site = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const squash = (s) => key(s).replace(/ /g, '')
const PLACE = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4, sixth: 5, seventh: 6, eighth: 7, ninth: 8, tenth: 9 }

/** The tabs someone means by "this", "the last", "the second" or a name. */
export function match(which, tabs) {
  const front = tabs.filter((t) => t.win === Math.min(...tabs.map((x) => x.win)))
  const now = front.findIndex((t) => t.on)
  if (which === 'this') return front.slice(now, now + 1)
  if (which === 'next') return [front[(now + 1) % front.length]].filter(Boolean)
  if (which === 'previous') return [front[(now - 1 + front.length) % front.length]].filter(Boolean)
  if (which === 'last') return front.slice(-1)
  if (which === 'others') return front.filter((t) => !t.on)
  if (Object.hasOwn(PLACE, which)) return front.slice(PLACE[which], PLACE[which] + 1)
  const want = squash(which)
  if (!want) return []
  // A site by that name beats a page that happens to mention it.
  const bySite = tabs.filter((t) => squash(site(t.url)).includes(want))
  return bySite.length ? bySite : tabs.filter((t) => squash(t.title).includes(want))
}

export const nameOf = (t) => (t.title || site(t.url) || 'New tab').replace(/\s+/g, ' ').slice(0, 70)

export function createTabs(ask = askChrome) {
  /** Closed from here, newest last, so a slip can be put back. */
  const shut = []
  return {
    list: async () => (await ask({ do: 'list' })).tabs ?? [],
    open: () => ask({ do: 'new' }),
    async show(id) {
      if ((await ask({ do: 'show', id })).gone) throw new Error('that tab has gone')
    },
    /** Whether it has its window to itself, and the middle of that window. */
    where: (id) => ask({ do: 'where', id }),
    /** Returns the tabs that would not close. */
    async close(tabs) {
      const { still = [] } = await ask({ do: 'close', ids: tabs.map((t) => t.id) })
      for (const t of tabs) if (!still.includes(t.id) && /^https?:/.test(t.url)) shut.push(t.url)
      shut.splice(0, shut.length - 30)
      return tabs.filter((t) => still.includes(t.id))
    },
    takeBack: () => shut.pop() ?? null,
  }
}
export const tabs = createTabs()
