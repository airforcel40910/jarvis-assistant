import test from 'node:test'
import assert from 'node:assert/strict'
import { createCutIn, withoutHis } from '../src/lib/cutin.ts'

const rate = 1000
const clip = () => ({ samples: new Float32Array(10), rate })
const setUp = (answers) => {
  const stops = []
  const c = createCutIn({ who: async () => answers.shift(), theirs: (from) => stops.push(from) })
  c.begin()
  return { c, stops, hear: (at) => c.hear(clip, at) }
}
const him = { same: false, other: true }
const unsure = { same: false, other: false }
const them = { same: true }

test('their voice at once stops him, and nothing is left out', async () => {
  const { stops, hear } = setUp([them])
  await hear(600)
  assert.deepEqual(stops, [0])
})
test('a check that falls on his own words is not the last', async () => {
  const { stops, hear } = setUp([him, him, them])
  for (const at of [600, 1000, 1400]) await hear(at)
  assert.deepEqual(stops, [400], 'his words are left out, with a little to spare')
})
test('an unsure check never loses the start of what they said', async () => {
  const { stops, hear } = setUp([unsure, unsure, them])
  for (const at of [600, 1000, 1400]) await hear(at)
  assert.deepEqual(stops, [0])
})
test('he is stopped once for each thing said', async () => {
  const { c, stops, hear } = setUp([them, them, them])
  await hear(600)
  await hear(1000)
  assert.equal(stops.length, 1)
  c.begin()
  await hear(600)
  assert.equal(stops.length, 2)
})
test('an answer that comes after they have finished is ignored', async () => {
  const { c, stops, hear } = setUp([them])
  const late = hear(600)
  c.end()
  await late
  assert.deepEqual(stops, [])
})
test('one check at a time, and a failed one does not block the next', async () => {
  let n = 0
  const stops = []
  const c = createCutIn({ who: async () => { if (++n === 1) throw new Error('gone'); return them }, theirs: (f) => stops.push(f) })
  c.begin()
  const first = c.hear(clip, 600)
  await c.hear(clip, 700)
  assert.equal(n, 1)
  await assert.rejects(first)
  await c.hear(clip, 1000)
  assert.equal(stops.length, 1)
})
test('somebody who may be them is given way to, and the check goes on', async () => {
  const seen = []
  const answers = [{ same: false, maybe: true }, them]
  const c = createCutIn({ who: async () => answers.shift(), theirs: () => seen.push('theirs'), perhaps: () => seen.push('perhaps'), notTheirs: () => seen.push('not') })
  c.begin()
  await c.hear(clip, 450)
  await c.hear(clip, 750)
  assert.deepEqual(seen, ['perhaps', 'theirs'])
})
test('his words are taken off the front of theirs, and only when there are enough to be sure', () => {
  const his = 'She left Falmouth on a grey morning with a crew of nine.'
  assert.equal(withoutHis('on a grey morning with open my calendar', his), 'open my calendar')
  assert.equal(withoutHis('a grey morning, open my calendar', his), 'a grey morning, open my calendar')
  assert.equal(withoutHis('Open my calendar', his), 'Open my calendar')
  assert.equal(withoutHis('Open my calendar', ''), 'Open my calendar')
})
