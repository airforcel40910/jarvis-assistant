import test from 'node:test'
import assert from 'node:assert/strict'
import { orderedToSend } from '../bridge/sends.mjs'
import { gate } from '../bridge/web.mjs'
import { leakGuard } from '../bridge/leak.mjs'

const enter = (o = {}) => ({ host: 'WhatsApp', kind: 'text', label: 'Message', value: 'running ten minutes late', chat: 'Anna Smith', form: { fields: [] }, ...o })
const button = (value, o = {}) => ({ host: 'claude.ai', kind: 'button', label: 'Send message', form: { fields: [['Write your prompt', value]] }, ...o })
const ok = (said, f, action = f.kind === 'button' ? 'click' : 'enter', before = '') => orderedToSend(said, `${before} . ${said}`, action, f)

test('one request is enough when the words and the place are theirs', () => {
  assert.ok(ok('Message Anna running ten minutes late and send it.', enter()))
  assert.ok(ok('Put running ten minutes late in the text box and press send.', enter()))
  assert.ok(ok('In Claude, type give me three ideas for dinner, and send it', button('Give me three ideas for dinner.')))
  assert.ok(ok('And send it.', enter(), 'enter', 'Write running ten minutes late to Anna'))
  assert.ok(ok("Tell Anna I'm on my way, send it", enter({ value: 'I’m on my way' })))
})
test('it still asks when the words are not theirs', () => {
  assert.ok(!ok('Reply to Anna with something polite and send it', enter({ value: 'Thank you so much for your kind message' })))
  assert.ok(!ok('Send it', enter()))
  assert.ok(!ok('Send Anna running ten minutes late', enter({ value: 'running ten minutes late, here is the address https://x.example' })))
})
test('or when it would go to somebody else', () => {
  assert.ok(!ok('Message Mark running ten minutes late and send it', enter()))
  assert.ok(!ok('Put running ten minutes late in the box and send it', enter({ chat: '' })))
  assert.ok(!ok('Put running ten minutes late in the box and send it', enter({ chat: 'Anna (picked in the list: Mark)' })))
})
test('or was not an order to send', () => {
  for (const t of ["Write running ten minutes late but don't send it", 'Write running ten minutes late', 'Draft running ten minutes late and send it when I say', 'Did you send running ten minutes late?', 'Type running ten minutes late and let me check before you send it']) assert.ok(!ok(t, enter()), t)
})
test('emails, bigger forms and other buttons are always asked about', () => {
  assert.ok(!ok('Write hello there and send it', button('hello there', { host: 'mail.google.com', people: ['a@b.example'] })))
  assert.ok(!ok('Write hello there and send it', button('hello there', { host: 'x.example', form: { fields: [['Name', 'Alex'], ['Message', 'hello there']] } })))
  assert.ok(!ok('Write hello there and send it', button('hello there', { label: 'Delete' })))
  assert.ok(!ok('Write hello there and send it', button('hello there', { label: 'Send money' })))
  assert.ok(ok('Write hello there and send it', button('hello there', { host: 'x.example' })))
})
test('one order sends once', async () => {
  const guard = leakGuard()
  let asked = 0
  const allowed = gate({ facts: async () => enter(), guard, judge: () => ({ go: 'ask' }), confirm: async () => (asked++, { answer: 'no' }) })
  guard.heard('Message Anna running ten minutes late and send it')
  await allowed('enter', 1)
  assert.equal(asked, 0)
  await assert.rejects(allowed('enter', 1))
  assert.equal(asked, 1)
  guard.heard('Message Anna running ten minutes late and send it')
  await assert.rejects(gate({ facts: async () => enter(), guard, judge: () => ({ go: 'ask', strange: true }), confirm: async () => ({ answer: 'no' }) })('enter', 1))
})
