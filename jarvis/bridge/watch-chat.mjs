/**
 * Chats and projects on claude.ai, in the Claude app or in Chrome, seen without
 * being disturbed.
 *
 * These keep no record on this Mac, so they are looked at where they are shown:
 *
 *   1. the tab he sent it in, in Chrome, even while another tab is in front;
 *   2. a window with that chat open, through mac/eye.swift, which cannot press
 *      anything or bring a window forward;
 *   3. the list of chats at the side, which marks each "Running" and then
 *      "Unread response", so moving to another chat does not lose it;
 *   4. failing those, a tab of his own opened behind the others in Chrome, and
 *      closed again once there is an answer.
 */
import { fileURLToPath } from 'node:url'
import { callBrowser } from './chrome.mjs'
import { createHelper } from './hands.mjs'
import { chatPartScript, chatScript, PART } from './web-page.mjs'

const EYE = fileURLToPath(new URL('../mac/build/eye', import.meta.url))
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
/** A chat's own part of an address, or null: a new chat has none yet. */
export const chatOf = (url) => /^https:\/\/claude\.ai(\/(?:chat|cowork|code|task|local_sessions)\/[\w-]{8,})/.exec(url ?? '')?.[1] ?? null
/** Which Claude Code session a window of the app shows. */
export const sessionOf = (url) => /^https:\/\/claude\.ai\/epitaxy\/(local_[\w-]+)/.exec(url ?? '')?.[1] ?? null

const STATUS = /\s+(running|unread response|unread|(?:needs|waiting|awaiting)\b.{0,40}|.{0,20}\b(?:approval|permission|input|attention)\b.{0,20})$/i
export const statusOf = (label, title = '') => {
  const rest = title && label.startsWith(title) ? label.slice(title.length).trim() : STATUS.exec(label)?.[1] ?? ''
  return { title: rest && !title ? label.slice(0, label.length - rest.length).trim() : title || label, status: rest.toLowerCase() }
}
const named = (title) => title.replace(/\s+[-–—|\\/]\s+(?:Claude|Google Chrome)\b.*$/, '').trim().replace(/^Claude$/, '')

const CLOCK = /(?:\s*\n\s*(?:just now|yesterday|\d+ (?:second|minute|hour|day)s? ago|\d{1,2}:\d{2}(?: ?[AP]M)?))+\s*$/i
/** The reply without what the page writes round it. */
export const tidyReply = (s) =>
  String(s ?? '').replace(/^\s*Claude responded:[^\n]*\n+/, '').replace(/\n\s*Claude is AI and can make mistakes\.[\s\S]*$/, '').replace(CLOCK, '').trim()

/** What a window says, from its words in order: see mac/eye.swift. */
export function readWindow(w) {
  const lines = String(w.text ?? '').split('\n')
  const at = (re) => lines.findLastIndex((l) => re.test(l))
  const you = at(/^# You said:/), it = at(/^# Claude responded:/)
  return {
    url: w.url, title: w.title, busy: w.busy, asks: w.asks ?? [], trouble: '',
    prompt: you < 0 ? '' : lines[you].replace(/^# You said:\s*/, ''),
    // A long reply can push its own heading out of what was read.
    answered: it > you || (you < 0 && it < 0 && lines.length > 100),
    reply: it > you ? tidyReply(lines.slice(it + 1).join('\n')) : '',
  }
}

export function chatSource({ eye = createHelper(EYE), call = callBrowser, clock = Date.now, wait = pause, fresh = 1500, tabEvery = 3000 } = {}) {
  let last = { at: -Infinity, windows: null }
  /** The windows of the app, and of Chrome where Claude is in front. */
  function windows() {
    if (clock() - last.at < fresh && last.windows) return last.windows
    last = {
      at: clock(),
      windows: Promise.all(['Claude', 'Google Chrome'].map((app) => eye.ask({ app }, 10_000).then((r) => r.windows.map((w) => ({ ...w, app })), () => []))).then((x) => x.flat()),
    }
    return last.windows
  }

  async function runs(tabId, text) {
    const r = await call('javascript_tool', { action: 'javascript_exec', text, tabId })
    if (r?.error) throw new Error('that tab could not be read')
    return r?.result?.content?.[0]?.text ?? ''
  }
  async function readTab(tabId) {
    const head = /^(\d+)\|([\s\S]*)$/.exec(await runs(tabId, chatScript()))
    if (!head) throw new Error('that tab could not be read')
    const length = Number(head[1])
    let all = head[2].slice(0, PART)
    for (let n = 1; n * PART < length; n++) {
      const more = await runs(tabId, chatPartScript(n))
      if (!more.startsWith('+|')) throw new Error('part of the page was withheld')
      all += more.slice(2, 2 + PART)
    }
    const out = JSON.parse(all.slice(0, length))
    if (out.failed) throw new Error(out.failed)
    return { ...out, reply: tidyReply(out.reply) }
  }

  /** Tabs of his own, by watch: opened behind, never in front, and closed after. */
  const own = new Map()
  async function openBehind(w) {
    const made = await call('tabs_create_mcp', {})
    const id = Number(/tab ?id"?[:\s]+(\d{3,})/i.exec(JSON.stringify(made?.result?.content ?? '').replaceAll('\\', ''))?.[1])
    if (!id) throw new Error('no tab could be opened')
    own.set(w.id, id)
    await call('navigate', { url: `https://claude.ai${w.key}`, tabId: id })
    return id
  }
  function shut(w) {
    const id = own.get(w.id)
    own.delete(w.id)
    if (id) void call('tabs_close_mcp', { tabId: id }).catch(() => {})
  }
  const tabs = new Map()
  /** Chrome is asked less often than the app: each time it does a little work. */
  async function throughTab(w, id) {
    const old = tabs.get(id)
    if (old && clock() - old.at < tabEvery) return old.page
    const page = await readTab(id).catch(() => null)
    tabs.set(id, { at: clock(), page })
    if (tabs.size > 30) tabs.delete(tabs.keys().next().value)
    return page && chatOf(page.url) === w.key ? page : null
  }
  /** The words of a reply that is only known to have come. */
  async function fetchReply(w) {
    try {
      const id = own.get(w.id) ?? (await openBehind(w))
      for (let i = 0; i < 16; i++) {
        await wait(700)
        const p = await readTab(id).catch(() => null)
        if (p && chatOf(p.url) === w.key && p.answered && !p.busy) return p.reply
      }
    } catch {
      /* he can still say that it came */
    } finally {
      shut(w)
    }
    return ''
  }

  /** Since when there has been a prompt with neither an answer nor any work. */
  const quiet = new Map()
  function judge(w, p) {
    const title = named(p.title) || w.title
    if (p.asks.length) return { state: 'permission', mark: p.prompt.slice(0, 60) + p.asks.join(), title, detail: '' }
    if (p.busy) {
      quiet.delete(w.id)
      return { state: 'working', mark: '', title }
    }
    if (p.answered) {
      const mark = markOf(p)
      return mark === w.after ? { state: 'working', mark, title } : { state: 'done', mark, title, reply: p.reply }
    }
    if (!quiet.has(w.id)) quiet.set(w.id, clock())
    if (clock() - quiet.get(w.id) < 10_000) return { state: 'working', mark: '', title }
    return { state: 'failed', mark: p.prompt.slice(0, 60), title, detail: p.trouble || 'no reply came back' }
  }
  const markOf = (p) => `${p.prompt.slice(0, 60)}|${p.reply.replace(/\s+/g, ' ').slice(0, 80)}`

  const unseen = new Map()
  async function look(w) {
    if (w.tab) {
      const p = await throughTab(w, w.tab)
      if (p) return judge(w, p)
    }
    const wins = await windows()
    const shown = wins.find((x) => chatOf(x.url) === w.key)
    if (shown) {
      unseen.delete(w.id)
      if (own.has(w.id)) shut(w)
      return judge(w, readWindow(shown))
    }
    const link = wins.flatMap((x) => x.links ?? []).find((l) => chatOf(l.u) === w.key)
    if (link) {
      const { title, status } = statusOf(link.l, w.title !== 'a new chat' && link.l.startsWith(w.title) ? w.title : '')
      if (/running/.test(status)) {
        unseen.delete(w.id)
        w.ran = true
        return { state: 'working', mark: '', title }
      }
      if (/unread/.test(status)) return { state: 'done', mark: `list:${w.since}`, title, reply: await once(w) }
      if (status) return { state: /permission|approval/.test(status) ? 'permission' : 'question', mark: `list:${status}`, title, detail: '' }
      // It ran, and has stopped: they have read it, or it is about to be marked.
      if (w.ran) return { state: 'done', mark: `list:${w.since}`, title, reply: await once(w) }
    }
    // Nowhere to be seen. Give it a moment, for they may be passing through.
    if (!unseen.has(w.id)) unseen.set(w.id, clock())
    if (clock() - unseen.get(w.id) < 4000) return { state: 'working', mark: '' }
    if (!own.has(w.id)) await openBehind(w)
    const p = await throughTab(w, own.get(w.id))
    return p?.rows ? judge(w, p) : { state: 'unseen', mark: '' }
  }
  /** Fetched one time only, however often it is looked at while it settles. */
  const got = new Map()
  async function once(w) {
    if (!got.has(w.id)) got.set(w.id, await fetchReply(w))
    return got.get(w.id)
  }

  return {
    look,
    windows,
    readTab,
    markOf,
    drop(w) {
      shut(w)
      for (const m of [quiet, unseen, got]) m.delete(w.id)
    },
    /** Chats that can be seen now, open ones first. */
    async list() {
      const out = new Map()
      const wins = await windows()
      for (const w of wins) {
        const key = chatOf(w.url)
        if (key) out.set(key, { key, title: named(w.title) || 'a new chat', busy: w.busy || w.asks.length > 0, open: true, page: readWindow(w) })
      }
      for (const l of wins.flatMap((w) => w.links ?? [])) {
        const key = chatOf(l.u)
        if (!key || out.has(key)) continue
        const { title, status } = statusOf(l.l)
        out.set(key, { key, title, busy: Boolean(status) && !/unread/.test(status), open: false })
      }
      return [...out.values()]
    },
  }
}
