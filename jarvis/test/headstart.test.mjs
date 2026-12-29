import test from 'node:test'
import assert from 'node:assert/strict'
import { headStart } from '../bridge/headstart.mjs'
import { worthStarting } from '../src/lib/finished.ts'

const make = (over = {}) => {
  const sent = [], stopped = []
  return { sent, stopped, h: headStart({ send: (m) => sent.push(m.delta ?? m.type), abandon: (r) => stopped.push(r), ...over }) }
}
const say = (h, ask, delta) => h.pass({ type: 'text', ask, delta })

test('nothing leaves until the words are certain, then all of it in order', async () => {
  const { h, sent, stopped } = make()
  h.begin('a1', 'what is the capital of peru')
  h.started('a1')
  say(h, 'a1', 'Lima')
  const sure = h.sure()
  assert.deepEqual(sent, [])
  assert.equal(h.confirm('a1', 'what is the capital of peru'), true)
  say(h, 'a1', ', sir.')
  assert.deepEqual(sent, ['Lima', ', sir.'])
  assert.equal(await sure, true)
  assert.deepEqual(stopped, [])
})
test('talking on throws it away and refuses its tools', async () => {
  const { h, sent, stopped } = make()
  h.begin('a1', 'delete the note')
  h.started('a1')
  say(h, 'a1', 'Done')
  const sure = h.sure()
  h.drop()
  assert.equal(await sure, false)
  assert.deepEqual([sent, stopped], [[], [true]])
  assert.equal(h.confirm('a1', 'delete the note'), false)
})
test('the same id with other words is not the draft', () => {
  const { h } = make()
  h.begin('a1', 'open the note')
  assert.equal(h.confirm('a1', 'open the note called plans'), false)
  assert.equal(h.confirm('a2', 'open the note'), false)
})
test('one that never started, or already ended, needs no stopping', () => {
  const { h, stopped } = make()
  h.begin('a1', 'one two three')
  h.drop()
  h.begin('a2', 'one two three')
  h.started('a2')
  h.pass({ type: 'done', ask: 'a2' })
  h.drop()
  assert.deepEqual(stopped, [false, false])
})
test('a plain command is forgotten, unless it was already confirmed', () => {
  const { h } = make()
  h.begin('a1', 'open spotify now')
  assert.equal(h.forget('a1'), true)
  h.begin('a2', 'open spotify now')
  h.confirm('a2', 'open spotify now')
  assert.equal(h.forget('a2'), false)
})
test('a page that never decides leaves no tool waiting', async () => {
  const { h, stopped } = make({ lateMs: 20 })
  h.begin('a1', 'one two three')
  assert.equal(await h.sure(), false)
  assert.equal(stopped.length, 1)
  assert.equal(await h.sure(), true, 'the next question is not held')
})
test('what is worth starting on', () => {
  for (const s of ['What is the capital of Peru?', 'Tell me about Rome.', 'Search for flights to Oslo']) assert.ok(worthStarting(s), s)
  for (const s of ['Yes, send it now.', 'No, not that one.', 'What is the weather in', 'Find flights and', 'Stop']) assert.ok(!worthStarting(s), s)
})
