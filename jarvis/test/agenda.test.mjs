import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgenda, createRounds, wants } from '../bridge/agenda.mjs'

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime()
const make = (now = at(28, 8)) => {
  const w = { now, file: join(mkdtempSync(join(tmpdir(), 'jarvis-agenda-')), 'agenda.json') }
  w.open = () => createAgenda({ file: w.file, clock: () => w.now })
  w.a = w.open()
  return w
}
const due = (...items) => items.map(([title, day, priority]) => ({ title, due: `2026-12-${day}`, priority }))
const row = (a, title) => a.list().find((x) => x.title === title)

test('what they might say', () => {
  for (const [s, k] of [['Give me my morning brief.', 'brief'], ['Jarvis, brief me', 'brief'], ['Give me my end of day recap.', 'recap'], ['recap my day', 'recap'], ["What's the status on my tasks?", 'look'], ['What should I focus on?', 'look'], ['Carry that over to tomorrow', 'look']]) assert.equal(wants(s), k, s)
  for (const s of ['Open Spotify', 'What time is it?', 'In brief, why is the sky blue?']) assert.equal(wants(s), null, s)
})
test('ClickUp and what they said, together, and carried on', () => {
  const w = make()
  w.a.read({ items: due(['Send proposal', 28, 'high'], ['Renew insurance', 20], ['Book venue', 28]), at: w.now })
  w.a.set({ title: 'send proposal', top: true, state: 'doing', note: 'half written' })
  w.a.set({ title: 'Call the printer', top: true })
  w.a.set({ title: 'Renew insurance', state: 'done' })
  w.a.set({ title: 'Book venue', until: '2026-12-29' })
  assert.equal(statSync(w.file).mode & 0o777, 0o600)
  const n = w.a.note('Give me my morning brief.')
  assert.match(n, /"Send proposal": doing, a priority for today, due 2026-12-28, high in ClickUp, note: "half written"/)
  assert.match(n, /"Renew insurance": done.*still open in ClickUp/)
  assert.match(n, /Put off: "Book venue" until 2026-12-29/)
  assert.deepEqual(w.a.widget().items.map((x) => x.title), ['Send proposal', 'Call the printer'])
  // Closed in ClickUp during the day.
  w.now = at(28, 18)
  w.a.read({ items: due(['Renew insurance', 20], ['Book venue', 28]), at: w.now })
  assert.match(w.a.note('recap my day'), /finished or moved: "Send proposal"/)
  // The next morning, after a restart.
  w.now = at(29, 8)
  const b = w.open()
  b.read({ items: due(['Renew insurance', 20], ['Book venue', 28]), at: w.now })
  const next = b.note('brief me')
  assert.match(next, /"Call the printer": not started, as far as you know, a priority for today, carried on since 2026-12-28/)
  assert.match(next, /On 2026-12-28, finished: "Renew insurance"/)
  assert.equal(row(b, 'Renew insurance'), undefined, 'finished yesterday, though ClickUp has it open')
  assert.ok(row(b, 'Book venue'))
  assert.ok(!next.includes('Put off'))
  // Due again since: a new one.
  b.read({ items: due(['Renew insurance', 30]), at: w.now + 1 })
  assert.equal(row(b, 'Renew insurance').state, 'open')
})
test('the brief once, on first being woken in the morning', async () => {
  const w = make(at(28, 3)), sent = []
  let shut = false
  const r = createRounds({ agenda: w.a, notices: { tell: (n) => sent.push(n.kind) }, renew: async () => {}, here: () => true, locked: async () => shut, every: 1e6 })
  assert.equal(await r.stirred(), false, 'still last night')
  w.now = at(28, 7); shut = true
  assert.equal(await r.stirred(), false)
  shut = false
  assert.equal(await r.stirred(), true)
  assert.equal(await r.stirred(), false)
  w.now = at(29, 20)
  assert.equal(await r.stirred(), false, 'an evening is not a morning')
  r.stop()
})
test('the recap once, when it is time', async () => {
  const w = make(at(28, 17, 59)), sent = []
  const r = createRounds({ agenda: w.a, notices: { tell: (n) => sent.push(n.kind) }, renew: () => new Promise(() => {}), patience: 10, here: () => true, locked: async () => false, every: 1e6 })
  await r.recap()
  w.now = at(28, 18, 1)
  await r.recap(); await r.recap()
  assert.deepEqual(sent, ['recap'])
  assert.equal(w.a.recapAt('21:30'), '21:30')
  assert.throws(() => w.a.recapAt('25:00'))
  w.now = at(29, 21, 29); await r.recap()
  assert.equal(sent.length, 1)
  w.a.note('recap my day')
  w.now = at(29, 21, 31); await r.recap()
  assert.equal(sent.length, 1, 'they asked for it already')
  w.a.recapAt('off'); w.now = at(30, 22); await r.recap()
  assert.equal(sent.length, 1)
  r.stop()
})
