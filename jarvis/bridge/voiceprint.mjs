/** Comparing voices, and the print of the one he answers to. No model needed here. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const unit = (v) => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1
  return Array.from(v, (x) => x / n)
}
export const alike = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)

/** The parts of a clip with somebody talking in them: 16kHz samples in and out. */
export function spoken(pcm, frame = 320) {
  const level = []
  for (let at = 0; at + frame <= pcm.length; at += frame) {
    let e = 0
    for (let i = at; i < at + frame; i++) e += pcm[i] * pcm[i]
    level.push(Math.sqrt(e / frame))
  }
  const loud = [...level].sort((a, b) => b - a)[Math.floor(level.length * 0.05)] ?? 0
  const on = level.map((l) => l > loud * 0.08)
  // Keep a little either side, so the ends of words are not cut off.
  const keep = on.map((_, i) => on.slice(Math.max(0, i - 4), i + 5).some(Boolean))
  const samples = new Float32Array(keep.filter(Boolean).length * frame)
  let to = 0
  keep.forEach((k, i) => {
    if (k) samples.set(pcm.subarray(i * frame, (i + 1) * frame), frame * to++)
  })
  const talk = level.filter((_, i) => on[i])
  return { samples, level: Math.sqrt(talk.reduce((s, l) => s + l * l, 0) / (talk.length || 1)), seconds: (on.filter(Boolean).length * frame) / 16000 }
}

const centre = (prints) => unit(prints.reduce((a, b) => a.map((x, i) => x + b[i])))
const isPrint = (p) => Array.isArray(p) && p.length === 256 && p.every(Number.isFinite)
/** Said in less than this, a voice cannot be told well enough to be sure. */
const BRIEF = 0.9
const within = (x, low, high) => Math.min(high, Math.max(low, x))

/** How close a voice comes to the nearest way this person has of speaking. */
const nearest = (p, prints) => Math.max(...prints.map((c) => alike(p, c)))

/**
 * Prints made from someone reading aloud, and how close a voice must come.
 *
 * One print of the whole, and one for each way of speaking (`kinds`): averaged
 * into one, a whisper and a shout blur each other. Tried on 372 clips of six
 * made-up voices, the worst match with the right person rose from 0.54 to 0.64,
 * and other people hardly gained. A real room is less kind, so the bar is set by
 * how alike this person's own lines are, within bounds that keep others out.
 */
export function learnt(prints, kinds = []) {
  if (!Array.isArray(prints) || prints.length < 8 || prints.length > 400 || !prints.every(isPrint)) return { error: 'too little to go on' }
  let good = prints.map((p, i) => ({ p: unit(p), kind: Array.isArray(kinds) ? kinds[i] : undefined }))
  const sets = (all) => [all, ...[...new Set(all.map((g) => g.kind))].filter(Boolean).map((k) => all.filter((g) => g.kind === k)).filter((s) => s.length >= 4)]
  // Each against the rest, never against itself.
  const each = (all) => {
    const groups = sets(all)
    return all.map((g) => nearest(g.p, groups.map((s) => s.filter((x) => x !== g)).filter((s) => s.length).map((s) => centre(s.map((x) => x.p)))))
  }
  // A cough, or somebody else speaking up, is left out.
  const first = each(good)
  good = good.filter((_, i) => first[i] > 0.4)
  if (good.length < 8) return { error: 'the lines did not sound like one person' }
  const scores = each(good).sort((a, b) => a - b)
  const [whole, ...ways] = sets(good).map((s) => centre(s.map((g) => g.p)))
  const need = within(scores[Math.floor(scores.length * 0.1)] - 0.1, 0.45, ways.length ? 0.64 : 0.62)
  // The same ways again, by name.
  const count = (k) => good.filter((g) => g.kind === k).length
  const named = Object.fromEntries([...new Set(good.map((g) => g.kind))].filter((k) => k && count(k) >= 4).map((k, i) => [k, ways[i]]))
  return { print: whole, ways, named, need, kept: good.length, knew: scores.filter((x) => x >= need).length, of: prints.length, scores }
}

/**
 * How alike the same person must sound from the desk and from their phone. It
 * is far below what it takes to be obeyed: other people come to 0.2 or less, a
 * few of the same sort of voice to nearly 0.4. The code is the real lock here.
 */
const SAME_PERSON = 0.3

/**
 * A voice at one time of day, kept beside what was learnt at others.
 *
 * A short phrase from somebody just out of bed is nothing like a long sentence
 * they read out at six in the evening. Tried on made-up voices, short morning
 * phrases were known 0% of the time from evening sentences alone, and 100% once
 * morning phrases had been learnt too. More ways to match let more strangers
 * by, so the bar never comes down below this for it.
 */
const LOWEST = 0.54
/** Below this, whoever is teaching him is somebody else. */
const SOMEBODY_ELSE = 0.22
const TIMES = /^(?:morning|day|evening)$/
const every = (lock) => [lock.print, ...(lock.ways ?? []), ...Object.values(lock.times ?? {}).flatMap((t) => Object.values(t))]

/**
 * The bar is never set higher than this, whatever a lesson makes of it.
 *
 * People read a lesson aloud more evenly than they talk, so a bar taken from the
 * lesson alone refuses too many real commands. Lower is easier on the owner and
 * on strangers alike. It can be made stricter or looser by voice.
 */
const HIGHEST = 0.46

/** Whether this is them. `lenient` is for merely falling silent when talked over. */
export function judge(lock, { print, seconds }, lenient = false) {
  const bar = (from) => within(from + (lock.adjust ?? 0), 0.35, 0.75) - (lenient ? 0.08 : seconds < BRIEF ? (lock.times ? 0.05 : 0.08) : 0)
  const need = bar(Math.min(lock.need, HIGHEST))
  // What counts as a near miss has not moved, or he would remark on more of the television.
  const close = Math.min(need, bar(lock.need) - 0.15)
  const score = print ? nearest(print, every(lock)) : 0
  return { same: score >= need, unsure: score >= close || seconds < BRIEF, near: score >= close, score }
}

/** The print on disk, readable by this user alone. Never the sound of them. */
export function createLock(file, { read = readFileSync, write = writeFileSync } = {}) {
  let lock = null
  try {
    const l = JSON.parse(read(file, 'utf8'))
    const sound = (x) => isPrint(x?.print) && Number.isFinite(x.need) && (x.ways ?? []).every(isPrint)
    if (sound(l)) lock = l
    if (lock?.phone && !sound(lock.phone)) delete lock.phone
    if (lock?.times && !every(lock).every(isPrint)) delete lock.times
  } catch {
    /* nobody has been learnt yet */
  }
  const save = () => {
    mkdirSync(dirname(file), { recursive: true })
    write(file, JSON.stringify(lock), { mode: 0o600 })
  }
  const status = () => ({ known: Boolean(lock), on: Boolean(lock?.on) })
  return {
    status,
    /** `place` 'phone' is the call screen, where how they sound on their phone counts as well. */
    judge(heard, lenient, place) {
      const desk = judge(lock, heard, lenient)
      if (place !== 'phone' || !lock.phone || desk.same) return desk
      const there = judge({ ...lock.phone, adjust: lock.adjust }, heard, lenient)
      return there.same || there.score > desk.score ? there : desk
    },
    change(act, prints, kinds, place, when) {
      if (act === 'add' && lock) {
        const l = learnt(prints, kinds)
        if (l.error) return { ...status(), error: l.error }
        if (!TIMES.test(when) || !Object.keys(l.named).length) return { ...status(), error: 'too little to go on' }
        const like = nearest(l.print, every(lock))
        if (like < SOMEBODY_ELSE) return { ...status(), error: 'not the voice he knows', like }
        // Only what was practised this time is replaced.
        lock.times = { ...lock.times, [when]: { ...lock.times?.[when], ...l.named } }
        lock.need = Math.min(lock.need, Math.max(LOWEST, l.need))
        lock.on = true
        lock.at = Date.now()
        save()
        return { ...status(), kept: l.kept, knew: l.knew, of: l.of, like }
      }
      if (act === 'add') act = 'save'
      if (act === 'save' && place === 'phone') {
        if (!lock) return { ...status(), error: 'no voice learnt' }
        const l = learnt(prints, kinds)
        if (l.error) return { ...status(), error: l.error }
        const like = nearest(l.print, [lock.print, ...(lock.ways ?? [])])
        if (like < SAME_PERSON) return { ...status(), error: 'not the voice he knows', like }
        lock.phone = { print: l.print, ways: l.ways, need: l.need, at: Date.now() }
        save()
        return { ...status(), kept: l.kept, knew: l.knew, of: l.of, like }
      }
      if (act === 'save') {
        const l = learnt(prints, kinds)
        if (l.error) return { ...status(), error: l.error }
        const phone = lock?.phone && nearest(lock.phone.print, [l.print, ...l.ways]) >= SAME_PERSON ? lock.phone : undefined
        lock = { on: true, print: l.print, ways: l.ways, need: l.need, adjust: 0, at: Date.now(), phone }
        save()
        return { ...status(), kept: l.kept, knew: l.knew, of: l.of }
      }
      if (!lock) return { ...status(), error: 'no voice learnt' }
      if (act === 'forget') {
        lock = null
        rmSync(file, { force: true })
        return status()
      }
      if (act === 'on' || act === 'off') lock.on = act === 'on'
      else if (act === 'stricter' || act === 'looser') lock.adjust = within((lock.adjust ?? 0) + (act === 'stricter' ? 0.05 : -0.05), -0.15, 0.15)
      else return { ...status(), error: 'unknown' }
      save()
      return status()
    },
  }
}
