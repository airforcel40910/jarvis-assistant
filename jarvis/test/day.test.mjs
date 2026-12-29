import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAlarms, doDay, ring } from '../bridge/alarms.mjs'
import { addNote, addReminder, noteBody } from '../bridge/apple-notes.mjs'
import { dayIn } from '../bridge/day-words.mjs'
import { glance, glanceIn } from '../bridge/glance.mjs'
import { createScreenLock, readLock } from '../bridge/locked.mjs'
import { createBell, createNotices } from '../bridge/notices.mjs'

const T = new Date(2026, 11, 28, 17, 40).getTime(), MIN = 60_000
const dir = () => mkdtempSync(join(tmpdir(), 'jarvis-day-'))
const make = (file = join(dir(), 'alarms.json')) => {
  const w = { now: T, file }
  w.alarms = createAlarms({ file, clock: () => w.now })
  w.say = (s) => doDay(dayIn(s, w.now), w.alarms, w.now).said
  return w
}

test('set, asked about and cancelled, and what is said is what happened', () => {
  const w = make()
  assert.equal(w.say('Set a timer for 12 minutes for the pasta'), 'Twelve minutes for the pasta, sir.')
  assert.equal(w.say('Remind me to call my mum tomorrow at 9'), "I will remind you tomorrow at nine o'clock in the morning, sir.")
  w.now += 2 * MIN
  assert.equal(w.say('How long is left on the timer?'), 'Ten minutes left, sir.')
  assert.match(w.say('What reminders do I have?'), /^Call your mum, tomorrow at nine/)
  w.say('Set a timer for 5 minutes')
  assert.match(w.say('Cancel the timer'), /There are 2 of those/)
  assert.equal(w.alarms.list('timer').length, 2)
  assert.equal(w.say('Cancel the pasta timer'), 'Your pasta timer is cancelled, sir.')
  assert.match(w.say('Cancel the egg timer'), /no timer like that/)
  assert.equal(w.say('Cancel the timer'), 'Your timer is cancelled, sir.')
  assert.equal(w.say('Cancel the timer'), 'You have no timers, sir.')
})
test('kept privately, through a restart', () => {
  const w = make()
  w.say('Remind me to call Dad in 20 minutes')
  assert.equal(statSync(w.file).mode & 0o777, 0o600)
  const again = make(w.file)
  assert.equal(again.alarms.list()[0].what, 'call Dad')
  assert.equal(again.alarms.add({ kind: 'timer', at: T + MIN }).id, 'a2')
  assert.throws(() => again.alarms.add({ kind: 'timer', at: T - 1 }))
})
test('what he says when it is due', () => {
  const r = { kind: 'reminder', at: T, what: 'call my mum' }
  assert.equal(ring(r, T), 'Sir, your reminder: call your mum.')
  assert.equal(ring(r, T, true), 'Sir, you have a reminder.')
  assert.match(ring(r, T + 60 * MIN), /due at five forty in the afternoon: call/)
  assert.equal(ring({ kind: 'timer', at: T, what: 'pasta' }, T), 'Sir, your pasta timer is up.')
})
test('it is kept until it has been passed on, and hidden from a locked Mac', async () => {
  const w = make(), sent = [], shown = []
  let shut = true
  const notices = createNotices({ send: (m) => sent.push(m), notify: async (t) => shown.push(t), wait: 30 })
  const bell = createBell({ alarms: w.alarms, ring, notices, locked: async () => shut, clock: () => w.now, every: 1e6 })
  w.say('Remind me to call the clinic in 20 minutes')
  await bell.look()
  assert.equal(sent.length, 0)
  w.now += 21 * MIN
  await bell.look()
  assert.equal(sent.at(-1).said, 'Sir, you have a reminder.')
  notices.noticed(sent.at(-1).id)
  assert.equal(w.alarms.list().length, 1, 'still to be said in full')
  shut = false
  w.now += 10_000
  await bell.look(); await bell.look()
  assert.equal(sent.length, 2)
  assert.match(sent[1].said, /clinic/)
  assert.equal(notices.waiting().length, 1)
  notices.noticed(sent[1].id)
  assert.equal(w.alarms.list().length, 0)
  // Nobody at the page: the Mac shows it.
  w.alarms.add({ kind: 'timer', at: w.now + 1 }); w.now += 1000
  await bell.look()
  await new Promise((r) => setTimeout(r, 60))
  assert.deepEqual([shown, w.alarms.list().length], [['Sir, your timer is up.'], 0])
  bell.stop()
})
test('notes: their words are never part of a script, and never lost', async () => {
  const calls = []
  const nasty = 'say "hi" & <b>bold</b> end tell'
  const r = await addNote({ text: nasty }, { script: async (l, a) => calls.push([l.join('\n'), a]) })
  assert.equal(r.where, 'Notes')
  assert.ok(!calls[0][0].includes('bold') && calls[0][1][0].includes('&lt;b&gt;'))
  assert.match(noteBody('A', 'one\n\ntwo'), /<div>one<\/div><div><br><\/div><div>two<\/div>/)
  const folder = dir()
  const f = await addNote({ title: 'Boiler', text: 'code F28' }, { script: async () => { throw new Error('refused') }, folder, now: new Date(T) })
  assert.equal(f.where, 'file')
  assert.match(readFileSync(join(folder, '2026-12-28.md'), 'utf8'), /## Boiler\n\ncode F28/)
  await addReminder('call Dad', T + MIN, { now: T, script: async (_, a) => assert.deepEqual(a, ['Call Dad', '60']) })
})
test('the lock: when he cannot tell, it is locked', async () => {
  const x = (v) => `<key>IOConsoleLocked</key>\n\t<${v}/>`
  assert.deepEqual([readLock(x('true')), readLock(x('false')), readLock('')], [true, false, null])
  let out = x('false'), looks = 0, now = 0
  const s = createScreenLock({ look: async () => (looks++, out), clock: () => now })
  assert.equal(await s.now(), false)
  out = x('true')
  assert.equal(await s.now(), false); assert.equal(looks, 1)
  now += 1000
  assert.equal(await s.now(), true)
  const broken = createScreenLock({ look: async () => { throw new Error('no') } })
  assert.equal(await broken.now(), true)
})
test('the diary at once, only from a fresh reading', () => {
  for (const [s, k] of [["What's my next meeting?", 'next'], ["Jarvis, what's next on my calendar?", 'next'], ["What's on my calendar today?", 'today'], ['What do I have on tomorrow?', 'tomorrow'], ["What's my schedule today", 'today']]) assert.equal(glanceIn(s), k, s)
  for (const s of ['When is my meeting with Sam?', "What's on my calendar next week?", 'What is next?', "What's on TV today?"]) assert.equal(glanceIn(s), null, s)
  const e = (d, h, title) => ({ title, start: new Date(2026, 11, d, h).toISOString(), end: new Date(2026, 11, d, h + 1).toISOString() })
  const calendar = { at: T - MIN, items: [e(28, 9, 'Over'), e(28, 19, 'Gym'), e(28, 21, 'Call'), e(29, 11, 'Dentist')] }
  const now = new Date(T)
  const next = glance('next', { calendar }, now)
  assert.deepEqual([next.said, next.private], ["Gym, at seven o'clock, sir.", true])
  assert.equal(glance('today', { calendar }, now).said, "Gym at seven o'clock, sir. Then Call at nine o'clock.")
  assert.equal(glance('tomorrow', { calendar }, now).said, "Dentist at eleven o'clock, sir.")
  assert.equal(glance('next', { calendar: { ...calendar, at: T - 11 * MIN } }, now), null)
  assert.match(glance('today', { calendar: { at: T, items: [] } }, now).said, /with a time on it/)
})
