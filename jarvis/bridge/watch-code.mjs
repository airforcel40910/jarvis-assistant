/**
 * Claude Code sessions, seen from the records Claude keeps on this Mac.
 *
 * Each running session writes how it stands (busy, idle, waiting) to a small
 * file in ~/.claude/sessions, and what is said to a transcript in
 * ~/.claude/projects. The Claude app adds a title and, after each reply, a line
 * on whether anything is needed. All of it is only read, never written, so a
 * session is watched without being opened, clicked on, or knowing of it.
 *
 * The *.key files beside those records are never opened.
 */
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

const HOME = join(homedir(), '.claude')
const APP = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code-sessions')
const HIS = [join(homedir(), '.jarvis'), join(homedir(), 'Documents', 'Jarvis Work')]
/** How long the app may take to add its line on what is needed. */
const NOTE_MS = 5000

const names = (dir) => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
const json = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
const real = (p) => {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}
const running = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

const said = (m) => {
  const c = m.message?.content
  if (typeof c === 'string') return c
  return Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n') : ''
}
/** Their own words, as against a tool's answer or a note Claude Code adds. */
const isPrompt = (m) => m.type === 'user' && !m.isMeta && !m.isCompactSummary && !(Array.isArray(m.message?.content) && m.message.content.some((b) => b.type === 'tool_result'))

/** What a tool is about to do, in words that can be spoken. Never the command itself. */
export function wants(b) {
  const i = b?.input ?? {}
  const file = String(i.file_path ?? i.notebook_path ?? '').split('/').at(-1)
  switch (b?.name) {
    case 'Bash':
      return `it wants to run a command${i.description ? `, to ${String(i.description).replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase())}` : ''}`
    case 'Edit':
    case 'NotebookEdit':
      return `it wants to change ${file || 'a file'}`
    case 'Write':
      return `it wants to write ${file || 'a file'}`
    case 'Read':
      return `it wants to read ${file || 'a file'}`
    case 'WebFetch':
    case 'WebSearch':
      return 'it wants to look something up on the web'
    case 'ExitPlanMode':
      return 'it has a plan for you to approve'
    case undefined:
      return ''
    default:
      return `it wants to use ${String(b.name).split('__').at(-1).replace(/_/g, ' ')}`
  }
}

/** The end of a transcript: the last prompt and everything since. */
export function lastTurn(lines) {
  let prompt = null, queued = null, reply = null, error = '', stopped = false, ended = false, at = 0
  const open = new Map()
  for (const line of lines) {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      continue
    }
    if (m.isSidechain) continue
    const when = Date.parse(m.timestamp) || 0
    // Sent while it was busy: put in the queue, then taken up part way through.
    if (m.type === 'queue-operation') {
      if (m.operation === 'enqueue') queued = { text: String(m.content ?? ''), at: when }
      continue
    }
    if (m.type === 'attachment') {
      if (m.attachment?.type === 'queued_command' && !m.attachment.isMeta) prompt = { text: String(m.attachment.prompt ?? ''), at: when }
      continue
    }
    if (m.type === 'user') {
      at = when
      const text = said(m)
      if (/^\[Request interrupted by user/.test(text)) {
        stopped = true
        open.clear()
      } else if (isPrompt(m)) {
        prompt = { text, at: when }
        reply = null
        error = ''
        stopped = ended = false
        open.clear()
      } else {
        for (const b of m.message.content) if (b.type === 'tool_result') open.delete(b.tool_use_id)
        ended = false
      }
    }
    if (m.type === 'assistant') {
      at = when
      stopped = false
      const text = said(m)
      if (m.isApiErrorMessage) {
        error = text || 'it could not reach Claude'
        continue
      }
      error = ''
      for (const b of m.message?.content ?? []) if (b.type === 'tool_use') open.set(b.id, b)
      ended = !['tool_use', 'pause_turn', null, undefined].includes(m.message?.stop_reason)
      // One message is written in several records, a block in each.
      if (text) reply = reply && reply.id === m.message.id ? { ...reply, text: `${reply.text}\n\n${text}`, uuid: m.uuid } : { id: m.message?.id, uuid: m.uuid, text, at: when }
    }
  }
  return { prompt, queued, reply, error, stopped, ended, at, open: [...open.values()] }
}

const SAID = {
  authentication_failed: 'it needs you to sign in again',
  rate_limit: 'it has reached a usage limit',
  billing_error: 'there is a problem with billing',
  overloaded: 'Claude is overloaded just now',
}

export function codeSource({ home = HOME, app = APP, his = HIS, clock = Date.now, alive = running, noteMs = NOTE_MS } = {}) {
  const kept = new Map()
  /** A file's contents, read again only when it has changed. */
  function fresh(path) {
    let s
    try {
      s = statSync(path)
    } catch {
      kept.delete(path)
      return null
    }
    const stamp = `${s.mtimeMs}:${s.size}`
    const old = kept.get(path)
    if (old?.stamp === stamp) return old.data
    const data = json(path)
    // Caught half written: what was there before will do until next time.
    if (!data) return old?.data ?? null
    kept.set(path, { stamp, data })
    return data
  }
  const mine = his.map(real)
  const isHis = (cwd) => mine.some((p) => cwd === p || cwd?.startsWith(p + sep)) || his.some((p) => cwd === p || cwd?.startsWith(p + sep))

  /** Every session worth naming, the most recently used first. */
  function list() {
    const live = new Map()
    for (const f of names(join(home, 'sessions'))) {
      if (!/^\d+\.json$/.test(f)) continue
      const r = json(join(home, 'sessions', f))
      if (!r?.sessionId || !alive(r.pid) || isHis(real(r.cwd))) continue
      live.set(r.hostSessionId ?? r.sessionId, r)
    }
    const out = []
    for (const a of names(app)) for (const b of names(join(app, a))) for (const f of names(join(app, a, b))) {
      if (!/^local_[\w-]+\.json$/.test(f)) continue
      const d = fresh(join(app, a, b, f))
      if (!d?.sessionId || (d.isArchived && !live.has(d.sessionId))) continue
      const r = live.get(d.sessionId)
      live.delete(d.sessionId)
      out.push({ key: d.sessionId, title: d.title || r?.name || 'an unnamed session', session: r?.sessionId ?? d.cliSessionId, live: r, note: d.postTurnSummary && { ...d.postTurnSummary, for: d.postTurnSummaryFor }, at: Math.max(d.lastActivityAt ?? 0, r?.promptedAt ?? 0), inApp: true })
    }
    // Started in a terminal, so the app knows nothing of them.
    for (const [key, r] of live) if (r.status) out.push({ key, title: r.name || 'a session in Terminal', session: r.sessionId, live: r, note: null, at: r.promptedAt ?? r.updatedAt ?? r.startedAt, inApp: false })
    return out.sort((a, b) => b.at - a.at)
  }

  const paths = new Map()
  function transcript(session) {
    if (!/^[\w-]+$/.test(session ?? '')) return null
    const known = paths.get(session)
    if (known) return known
    for (const p of names(join(home, 'projects'))) {
      const path = join(home, 'projects', p, `${session}.jsonl`)
      try {
        statSync(path)
        paths.set(session, path)
        return path
      } catch {
        /* not in this one */
      }
    }
    return null
  }
  const turns = new Map()
  /** The last turn. Transcripts run to tens of megabytes, so from the end. */
  function turn(session) {
    const path = transcript(session)
    if (!path) return null
    const fd = openSync(path, 'r')
    try {
      const { size } = fstatSync(fd)
      const old = turns.get(session)
      if (old?.size === size) return old.turn
      let got = null
      for (let n = 256 * 1024; ; n *= 4) {
        const from = Math.max(0, size - n)
        const b = Buffer.alloc(size - from)
        readSync(fd, b, 0, b.length, from)
        const lines = b.toString('utf8').split('\n')
        if (from) lines.shift()
        got = lastTurn(lines)
        if (got.prompt || !from || n > 30e6) break
      }
      if (turns.size > 40) turns.clear()
      turns.set(session, { size, turn: got })
      return got
    } finally {
      closeSync(fd)
    }
  }

  const doing = (t) => {
    const b = t?.open?.at(-1)
    if (!b) return ''
    return { Bash: 'running a command', Edit: 'changing files', Write: 'writing files', Read: 'reading', Grep: 'searching files', Glob: 'searching files', WebSearch: 'searching the web', WebFetch: 'reading a page', Agent: 'working with helpers', Task: 'working with helpers' }[b.name] ?? 'using a tool'
  }

  async function look(w) {
    const s = list().find((x) => x.key === w.key || x.session === w.key)
    if (!s) return { state: 'unseen', mark: '' }
    const t = turn(s.session)
    const title = s.title
    const status = s.live?.status
    if (status === 'waiting') {
      const b = t?.open?.at(-1)
      const mark = b?.id ?? String(s.live.statusUpdatedAt ?? '')
      if (/input/.test(s.live.waitingFor ?? '') || b?.name === 'AskUserQuestion') {
        const qs = b?.input?.questions ?? []
        return { state: 'question', mark, title, detail: qs[0] ? `${qs[0].question}${qs[0].options?.length ? ` The choices are ${qs[0].options.map((o) => o.label).join(', ')}.` : ''}${qs.length > 1 ? ` And ${qs.length - 1} more.` : ''}` : '' }
      }
      return { state: 'permission', mark, title, detail: wants(b) }
    }
    if (status === 'busy' || status === 'shell') return { state: 'working', mark: '', title, doing: doing(t) }

    // Idle, or its program has been put away, as the app does with quiet ones.
    if (!t) return { state: 'working', mark: '', title }
    const over = clock() - Math.max(t.at, s.live?.statusUpdatedAt ?? 0)
    const answersIt = (t.prompt?.at ?? 0) >= w.since - 2000 || (t.at > w.since && over > 5000)
    if (!answersIt) return { state: 'working', mark: 'not begun', title }
    if (t.error) return { state: 'failed', mark: `${t.at}`, title, detail: Object.entries(SAID).find(([k]) => new RegExp(k.replace('_', '.'), 'i').test(t.error))?.[1] ?? t.error }
    if (t.stopped) return { state: 'stopped', mark: `${t.at}`, title }
    if (t.reply && t.ended) {
      const note = s.note?.for === t.reply.uuid ? s.note : null
      // The app writes its note a moment after the reply. It tells a reply that
      // is only a pause, while something of Claude's own finishes, from the end.
      if (s.inApp && !note && over < noteMs) return { state: 'working', mark: '', title, doing: 'finishing' }
      if (note?.status_category === 'waiting') return { state: 'working', mark: '', title, doing: 'waiting for something of its own to finish' }
      if (note?.status_category === 'failed') return { state: 'failed', mark: t.reply.uuid, title, detail: note.status_detail, reply: t.reply.text }
      return { state: 'done', mark: t.reply.uuid, title, reply: t.reply.text, needs: note?.status_category === 'blocked' ? note.needs_action : '' }
    }
    // Neither working nor answered. The last words can be a moment behind.
    if (over < 6000) return { state: 'working', mark: '', title }
    return { state: 'failed', mark: `${t.at}`, title, detail: 'it stopped without finishing its answer' }
  }

  return {
    list,
    look,
    turn,
    busy: (s) => ['busy', 'waiting', 'shell'].includes(s.live?.status),
    last(s) {
      const t = turn(s.session)
      return t?.error ? `(It failed, and gave no reply. What it said: ${t.error})` : t?.reply?.text ?? ''
    },
    since: (s) => turn(s.session)?.prompt?.at ?? s.live?.promptedAt ?? 0,
  }
}
