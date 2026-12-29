import test from 'node:test'
import assert from 'node:assert/strict'
import { statSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLock, judge, learnt, spoken, unit } from '../bridge/voiceprint.mjs'
import { lockCommand, reading } from '../src/lib/voicelock.ts'

const LINE = 'Jarvis, wake up. It is good to have you back.'

let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5
const voice = () => unit(Array.from({ length: 256 }, rand))
const near = (v, by) => { const n = voice(); return unit(v.map((x, i) => x + n[i] * by)) }
const me = voice(), other = voice()
const mine = Array.from({ length: 12 }, () => near(me, 0.5))

test('the words that change whose voice he answers', () => {
  const said = {
    learn: ['Jarvis, learn my voice.', 'Learn my voice again, please.', 'Start voice training.', 'Can you recognise my voice?', 'Remember my voice', 'Learn my morning voice.'],
    on: ['Only answer me.', 'Answer only me', 'Only respond to my voice.', 'Respond only to me.', 'Turn on voice lock', 'Turn the voice lock on.'],
    off: ['Answer anyone.', 'Respond to everyone', 'Turn off the voice lock.', 'Turn voice check off'],
    stricter: ['Be stricter about my voice.'], looser: ['Be less strict about my voice.'], forget: ['Forget my voice.'],
  }
  for (const [want, list] of Object.entries(said)) for (const t of list) assert.equal(lockCommand(t), want, t)
  for (const t of ['Answer me.', 'Listen to me.', 'Turn my voice up.', 'Send a voice note.', 'What is voice training?', 'Forget it.', 'Learn my schedule.', '']) assert.equal(lockCommand(t), null, t)
})
test('a line counts once it has been read, and chatter does not', () => {
  assert.ok(reading(LINE, "Jarvis wake up, it's good to have you back").read >= 0.7)
  assert.ok(reading(LINE, 'Jarvis, wake up.').read < 0.7)
  assert.ok(reading(LINE, 'did you put the bins out this morning').true < 0.5)
})
test('one person is learnt, and told from another', () => {
  const l = learnt(mine)
  assert.equal(judge(l, { print: near(me, 0.5), seconds: 2 }).same, true)
  for (const seconds of [0.5, 2]) assert.equal(judge(l, { print: near(other, 0.5), seconds }).same, false)
  assert.equal(judge(l, { print: null, seconds: 0.1 }).same, false)
  assert.ok(l.need >= 0.45 && l.need <= 0.62)
})
test('a stranger among the lines is left out, and a crowd is refused', () => {
  assert.equal(learnt([...mine, near(other, 0.5)]).kept, 12)
  assert.ok(learnt(Array.from({ length: 12 }, voice)).error)
  for (const bad of [null, [], mine.slice(0, 4), Array(12).fill([1, 2])]) assert.ok(learnt(bad).error)
})
test('silence is not measured as talking', () => {
  const clip = new Float32Array(32000)
  for (let i = 8000; i < 24000; i++) clip[i] = Math.sin(i / 10) / 4
  assert.ok(Math.abs(spoken(clip).seconds - 1) < 0.1)
})
test('the print is private, survives a restart, and can be put aside or forgotten', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lock-')), 'voiceprint.json')
  const lock = createLock(file)
  assert.ok(lock.change('on').error)
  assert.equal(lock.change('save', mine).on, true)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(createLock(file).status(), { known: true, on: true })
  assert.equal(lock.change('off').on, false)
  assert.equal(lock.change('save', []).known, true) // a failed lesson keeps the old one
  for (let i = 0; i < 9; i++) lock.change('stricter')
  assert.ok(Math.abs(JSON.parse(readFileSync(file)).adjust - 0.15) < 1e-9)
  assert.equal(lock.change('forget').known, false)
  assert.equal(existsSync(file), false)
})

test('how they sound on their phone counts there, and nowhere else', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lock-')), 'v.json')
  const lock = createLock(file)
  // The same person, but a long way off: enough alike to be them, too little to be obeyed.
  const there = unit(me.map((x, i) => x * 0.3 + other[i] * 0.95))
  const lines = Array.from({ length: 16 }, () => near(there, 0.4)), kinds = Array(16).fill('usual', 0, 8).fill('short', 8)
  assert.ok(lock.change('save', lines, kinds, 'phone').error, 'the desk comes first')
  lock.change('save', mine)
  const heard = { print: near(there, 0.4), seconds: 2 }
  assert.equal(lock.judge(heard, false, 'phone').same, false)
  assert.ok(lock.change('save', Array.from({ length: 16 }, () => near(voice(), 0)).fill(near(other, 0)), kinds, 'phone').error, 'somebody else cannot be taught')
  assert.ok(!lock.change('save', lines, kinds, 'phone').error)
  for (const l of [lock, createLock(file)]) {
    assert.equal(l.judge(heard, false, 'phone').same, true)
    assert.equal(l.judge(heard).same, false, 'the desk is as strict as before')
    assert.equal(l.judge({ print: voice(), seconds: 2 }, false, 'phone').same, false)
    assert.equal(l.judge({ print: near(me, 0.5), seconds: 2 }).same, true)
  }
  lock.change('save', mine)
  assert.equal(lock.judge(heard, false, 'phone').same, true, 'learning the desk again keeps it')
  lock.change('save', Array.from({ length: 12 }, () => near(unit(me.map((x, i) => x - other[i])), 0.3)))
  assert.equal(lock.judge(heard, false, 'phone').same, false, 'but not for another voice')
})

test('a whisper and a shout are each learnt as they are', () => {
  const soft = unit(me.map((x, i) => x + other[i] * 0.9)), hard = near(me, 1)
  const prints = [soft, hard].flatMap((v) => Array.from({ length: 8 }, () => near(v, 0.4))), kinds = Array(16).fill('quiet', 0, 8).fill('loud', 8)
  const l = learnt(prints, kinds)
  assert.equal(l.ways.length, 2); assert.equal(l.of, 16)
  for (const v of [soft, hard]) assert.ok(judge(l, { print: near(v, 0.4), seconds: 2 }).score > judge({ ...l, ways: [] }, { print: near(v, 0.4), seconds: 2 }).score - 0.02)
  assert.equal(judge(l, { print: voice(), seconds: 2 }).same, false)
  const file = join(mkdtempSync(join(tmpdir(), 'lock-')), 'v.json')
  createLock(file).change('save', prints, kinds)
  assert.equal(createLock(file).judge({ print: near(soft, 0.3), seconds: 2 }).same, true)
})

test('the morning is learnt beside the evening, and strangers stay out', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lock-')), 'v.json')
  const lock = createLock(file)
  lock.change('save', mine)
  // Just out of bed: like themselves, but not enough to be answered.
  const early = unit(me.map((x, i) => x * 0.3 + other[i] * 0.95)), third = voice()
  const heard = () => ({ print: near(early, 0.3), seconds: 0.7 })
  assert.equal(lock.judge(heard()).same, false)
  const lines = Array.from({ length: 16 }, () => near(early, 0.4)), kinds = Array(16).fill('wake', 0, 8).fill('short', 8)
  assert.equal(lock.change('add', Array.from({ length: 16 }, () => near(third, 0.3)), kinds, undefined, 'morning').error, 'not the voice he knows')
  assert.ok(lock.change('add', lines, kinds).error, 'a time of day is needed')
  assert.ok(!lock.change('add', lines, kinds, undefined, 'morning').error)
  for (const l of [lock, createLock(file)]) {
    assert.equal(l.judge(heard()).same, true)
    assert.equal(l.judge({ print: near(me, 0.5), seconds: 2 }).same, true, 'the evening still counts')
    for (const seconds of [0.6, 2]) assert.equal(l.judge({ print: near(third, 0.3), seconds }).same, false)
  }
  // Doing only part of it again leaves the rest of that morning alone.
  lock.change('add', lines.slice(0, 8), kinds.slice(0, 8), undefined, 'morning')
  const kept = JSON.parse(readFileSync(file))
  assert.deepEqual(Object.keys(kept.times.morning).sort(), ['short', 'wake'])
  assert.ok(kept.need >= 0.54)
  // The first lesson of all may be this one.
  const first = createLock(join(mkdtempSync(join(tmpdir(), 'lock-')), 'v.json'))
  assert.equal(first.change('add', lines, kinds, undefined, 'morning').on, true)
})
/** A voice exactly this much like another. */
const like = (v, much) => { const n = voice(); const d = n.reduce((s, x, i) => s + x * v[i], 0); const off = unit(n.map((x, i) => x - d * v[i])); return unit(v.map((x, i) => x * much + off[i] * Math.sqrt(1 - much * much))) }
test('the bar is where the owner put it, whatever the lesson made of it', () => {
  const at = (score, seconds = 2, more = {}) => judge({ print: me, need: 0.54, times: {}, ...more }, { print: like(me, score), seconds })
  assert.equal(at(0.47).same, true)
  assert.equal(at(0.45).same, false)
  assert.equal(at(0.42, 0.7).same, true, 'a brief word gets a little more room')
  assert.equal(at(0.40, 0.7).same, false)
  assert.equal(at(0.47, 2, { need: 0.64 }).same, true, 'another lesson does not raise it')
  assert.equal(at(0.33).same, false)
  assert.equal(at(0.47, 2, { adjust: 0.05 }).same, false, 'he can still ask for stricter')
  assert.equal(at(0.40).near, true)
  assert.equal(at(0.38).near, false, 'a near miss is what it was')
})
