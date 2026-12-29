/**
 * Timers, reminders and alarms: kept on disk, so a restart loses none.
 *
 * What falls due while the Mac is asleep is said when it wakes. One is only
 * forgotten once it has been passed on.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { sayWhen, saySpan, toThem } from './day-words.mjs'

/** JARVIS_DATA is for trying things out without touching the user's own. */
const FILE = join(process.env.JARVIS_DATA ?? join(homedir(), '.jarvis'), 'alarms.json')
const MOST = 100
const KINDS = new Set(['timer', 'reminder', 'alarm'])
const LATE = 2 * 60_000
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
const flat = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()

export function createAlarms({ file = FILE, clock = Date.now } = {}) {
  let items = []
  let next = 1
  let changed = () => {}
  try {
    items = JSON.parse(readFileSync(file, 'utf8')).filter((x) => KINDS.has(x?.kind) && Number.isFinite(x.at) && typeof x.id === 'string')
    next = Math.max(0, ...items.map((x) => Number(x.id.slice(1)) || 0)) + 1
  } catch {
    /* none yet */
  }
  /** Written beside and then moved into place, so a crash cannot leave half a list. */
  const save = () => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.new`, JSON.stringify(items), { mode: 0o600 })
    renameSync(`${file}.new`, file)
    changed()
  }
  const list = (kind) => items.filter((x) => !kind || x.kind === kind).sort((a, b) => a.at - b.at)

  return {
    list,
    onChange: (f) => (changed = f),
    add({ kind, at, what = '' }) {
      if (!KINDS.has(kind) || !Number.isFinite(at)) throw new Error('that is not a time')
      if (at <= clock()) throw new Error('that time has already passed')
      if (items.length >= MOST) throw new Error('there are too many already')
      const item = { id: `a${next++}`, kind, at, set: clock(), what: clean(what) }
      items.push(item)
      save()
      return item
    },
    /** Something learnt about one since, such as its twin in Reminders. */
    note(id, more) {
      const item = items.find((x) => x.id === id)
      if (!item) return
      Object.assign(item, more)
      save()
    },
    /** Those meant by these words: by name if they gave one. */
    find(kind, which) {
      const all = list(kind)
      if (!which) return all
      const want = flat(which)
      const exact = all.filter((x) => flat(x.what) === want)
      return exact.length ? exact : all.filter((x) => want.split(' ').every((w) => flat(x.what).split(' ').includes(w)))
    },
    remove(id) {
      const was = items.find((x) => x.id === id)
      if (!was) return null
      items = items.filter((x) => x !== was)
      save()
      return was
    },
    due: () => list().filter((x) => x.at <= clock()),
  }
}

/** What he says when one is due. `secret`: somebody else may be listening. */
export function ring(item, now = Date.now(), secret = false) {
  const late = now - item.at > LATE ? `, due ${sayWhen(item.at, now)}` : ''
  if (secret) return `Sir, ${item.kind === 'reminder' ? 'you have a reminder' : `your ${item.kind} is up`}.`
  if (item.kind === 'reminder') return `Sir, your reminder${late}: ${toThem(item.what)}.`
  if (item.kind === 'alarm') return `Sir, your alarm${late}. It is ${sayWhen(now, now).replace(/^at /, '')}.`
  return `Sir, your ${item.what ? `${item.what} ` : ''}timer is up${late}.`
}

const name = (x) => (x.kind === 'reminder' ? toThem(x.what) : x.what ? `${x.what} ${x.kind}` : x.kind)
const twoDigit = (at) => new Date(at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Carry out what dayIn understood, except notes. Returns what to show and say. */
export function doDay(a, alarms, now = Date.now()) {
  const say = (said, shown = said) => ({ shown, said, did: '' })
  if (a.do === 'timer') {
    alarms.add({ kind: 'timer', at: now + a.ms, what: a.what })
    return say(`${saySpan(a.ms).replace(/^./, (c) => c.toUpperCase())}${a.what ? ` for the ${a.what}` : ''}, sir.`)
  }
  if (a.do === 'alarm' || a.do === 'reminder') {
    const item = alarms.add({ kind: a.do, at: a.at, what: a.what })
    const when = sayWhen(a.at, now)
    return { ...say(a.do === 'alarm' ? `Your alarm is set ${when.replace(/^at /, 'for ')}, sir.` : `I will remind you ${when}, sir.`, a.do === 'alarm' ? `Alarm: ${twoDigit(a.at)}` : `Reminder, ${twoDigit(a.at)}: ${a.what}`), item }
  }
  if (a.do === 'left') {
    const all = alarms.list('timer')
    if (!all.length) return say('No timer is running, sir.')
    return say(all.slice(0, 3).map((x) => `${all.length > 1 ? `${x.what ? `The ${x.what} timer has` : 'One has'} ` : ''}${saySpan(x.at - now)}${all.length > 1 ? '' : ' left, sir'}`).join('. ').replace(/^./, (c) => c.toUpperCase()) + '.')
  }
  if (a.do === 'list') {
    const all = alarms.list(a.kind)
    if (!all.length) return say(`You have no ${a.kind}s, sir.`)
    const each = (x) => (a.kind === 'timer' ? `${name(x)}, ${saySpan(x.at - now)} left` : `${a.kind === 'alarm' ? '' : `${name(x)}, `}${sayWhen(x.at, now)}`)
    return say(`${all.slice(0, 4).map(each).join('. ').replace(/^./, (c) => c.toUpperCase())}.${all.length > 4 ? ` And ${all.length - 4} more.` : ''}`)
  }
  if (a.do === 'cancel') {
    const found = alarms.find(a.kind, a.which)
    if (!found.length) return say(alarms.list(a.kind).length ? `I have no ${a.kind} like that, sir.` : `You have no ${a.kind}s, sir.`)
    if (found.length > 1 && !a.all) return say(`There are ${found.length} of those, sir. Which one?`, `Which one? ${found.map((x) => `${name(x)} (${twoDigit(x.at)})`).join(' · ')}`)
    const gone = found.map((x) => alarms.remove(x.id))
    return { ...say(gone.length > 1 ? `All ${gone.length} are cancelled, sir.` : `Your ${gone[0].what && a.kind === 'timer' ? `${gone[0].what} ` : ''}${a.kind} is cancelled, sir.`, `Cancelled: ${gone.map(name).join(' · ')}`), gone }
  }
  return null
}
