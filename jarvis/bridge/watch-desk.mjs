/**
 * Knowing which prompt was just sent, and which session somebody means.
 *
 * After he has worked the Claude app or claude.ai, what he typed is looked for
 * among the latest prompts there. Only a prompt with the same words counts, so
 * something they sent themselves a moment earlier is not taken for his.
 */
import { called } from './watch.mjs'
import { chatOf, sessionOf } from './watch-chat.mjs'

const flat = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** The same prompt, though the page may have cut it short. */
export function samePrompt(typed, seen) {
  const a = flat(typed), b = flat(seen)
  if (!a || !b) return false
  const n = Math.min(a.length, b.length)
  return a === b || (n >= 24 && a.slice(0, Math.min(n, 200)) === b.slice(0, Math.min(n, 200)))
}

const TYPED = /^(?:fill|type|write|paste)$/
export function createDesk({ watches, code, chat, currentTab = () => null, clock = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let typed = []
  const typing = (texts) => {
    const now = clock()
    typed = [...typed.filter((t) => now - t.at < 15 * 60_000), ...texts.filter((t) => typeof t === 'string' && t.trim()).map((text) => ({ text, at: now }))].slice(-8)
  }
  const his = (seen) => typed.find((t) => samePrompt(t.text, seen))

  async function sentNow(via, since) {
    for (const s of code.list().slice(0, 12)) {
      if (!s.live || Math.max(s.live.promptedAt ?? 0, s.live.statusUpdatedAt ?? 0, s.at) < since - 2000) continue
      const t = code.turn(s.session)
      const hit = [t?.prompt, t?.queued].filter((p) => p && p.at >= since - 2000).find((p) => his(p.text))
      if (hit) return { key: hit.text, watch: { kind: 'code', key: s.key, title: s.title, since: hit.at } }
    }
    if (via === 'chrome') {
      const tab = currentTab()
      const p = tab && (await chat.readTab(tab).catch(() => null))
      const key = p && chatOf(p.url)
      if (key && his(p.prompt)) return { key: p.prompt, watch: { kind: 'chat', key, tab, title: p.title.replace(/\s+-\s+Claude$/, '').replace(/^Claude$/, ''), since } }
      return null
    }
    const open = (await chat.list()).find((x) => x.open && x.page && his(x.page.prompt))
    return open ? { key: open.page.prompt, watch: { kind: 'chat', key: open.key, title: open.title, since } } : null
  }

  return {
    /** Which way a tool goes to Claude, or null if it does not. */
    via(name, input, output) {
      if (name === 'mcp__jarvis_apps__app_do') return /^claude$/i.test(String(input?.app ?? '').trim()) ? 'app' : null
      if (name === 'mcp__jarvis_chrome__claude_project') return input?.prompt && input?.send ? 'chrome' : null
      if (name === 'mcp__jarvis_chrome__web_do') return /https:\/\/claude\.ai\//.test(JSON.stringify(output ?? '').slice(0, 4000)) ? 'chrome' : null
      return null
    },
    /**
     * He has just worked Claude. Returns the watch begun, or null.
     * `limit` is how long to go on looking for the prompt to appear.
     */
    async after(name, input, output, began, limit = 2500) {
      const via = this.via(name, input, output)
      if (!via) return null
      const steps = input.steps ?? []
      typing([...steps.filter((s) => TYPED.test(s?.do)).map((s) => s.value ?? s.on), input.prompt])
      // Only typed, or only looked: nothing can have gone.
      if (!input.prompt && !steps.some((s) => s?.do && !TYPED.test(s.do) && !['scroll', 'point', 'select', 'find'].includes(s.do))) return null
      if (!typed.length) return null
      // The answer is in his hands already.
      if (/and Claude has answered/.test(JSON.stringify(output ?? ''))) return null
      const end = clock() + limit
      for (;;) {
        const hit = await sentNow(via, began)
        if (hit) {
          typed = typed.filter((t) => !samePrompt(t.text, hit.key))
          return watches.add(hit.watch)
        }
        if (clock() >= end) return null
        await wait(300)
      }
    },
    /** Whom they mean: { found, others }, each with title, busy, watch and last(). */
    async find(which) {
      const sessions = code.list().slice(0, 40).map((s) => ({ title: s.title, busy: code.busy(s), since: code.since(s), at: s.at, id: s.key, watch: { kind: 'code', key: s.key }, last: () => code.last(s) }))
      const chats = (await chat.list()).map((c) => ({ title: c.title, busy: c.busy, open: c.open, since: 0, watch: { kind: 'chat', key: c.key, ...(!c.busy && c.page ? { after: chat.markOf(c.page) } : {}) }, last: () => c.page?.reply ?? '' }))
      const all = [...sessions, ...chats]
      const others = [...all].sort((a, b) => Number(b.busy) - Number(a.busy))
      if (which) {
        const hits = called(which, all)
        const busy = hits.filter((x) => x.busy)
        return { found: busy.length ? busy : hits, others }
      }
      const at = (await chat.windows()).map((w) => sessionOf(w.url) ?? chatOf(w.url)).filter(Boolean)
      const open = all.filter((x) => at.includes(x.watch.key))
      const busy = all.filter((x) => x.busy)
      const openBusy = open.filter((x) => x.busy)
      return { found: openBusy.length ? openBusy : busy.length ? busy : open.slice(0, 1), others }
    },
  }
}
