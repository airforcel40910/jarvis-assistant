import test from 'node:test'
import assert from 'node:assert/strict'
import { ABOUT, ACCEPT, SOFT, acceptWhenShown } from '../bridge/cookies.mjs'
import { verdict } from '../bridge/web-rules.mjs'

const yes = new RegExp(ACCEPT, 'i'), soft = new RegExp(SOFT, 'i'), about = new RegExp(ABOUT, 'i')
test('ways a button says yes to every cookie', () => {
  for (const t of ['Accept All', 'Accept all cookies', 'Allow all', 'Allow all cookies', 'I accept', 'I Agree', 'Agree', 'Accept', 'Accept & continue', 'Accept and close', 'Yes, I agree', 'Accept additional cookies', 'Agree to all', 'Allow cookies', 'Accept all and visit the site', 'Consent', 'Accept our use of cookies'].filter(Boolean)) assert.ok(yes.test(t), t)
  for (const t of ['OK', 'Got it', "Yes, I'm happy", "That's OK"]) assert.ok(soft.test(t), t)
})
test('and ways it does not', () => {
  for (const t of ['Accept selected', 'Accept only necessary', 'Accept necessary cookies', 'Accept friend request', 'Accept terms', 'Accept offer', 'Reject all', 'Manage options', 'Allow notifications', 'Agree and pay', 'Continue without accepting', 'Accept and subscribe']) assert.ok(!yes.test(t) && !soft.test(t), t)
})
test('what such a box talks about', () => {
  for (const t of ['We use cookies to improve', 'We and our 912 partners store', 'personalised ads and content']) assert.ok(about.test(t), t)
  assert.ok(!about.test('Anna wants to connect with you'))
})
test('only a button in a cookie box goes unasked', () => {
  const f = { host: 'x.example', path: '/', kind: 'button', label: 'Accept all' }
  assert.equal(verdict('click', { ...f, cookie: true }).go, 'yes')
  assert.equal(verdict('click', f).go, 'ask')
  assert.equal(verdict('click', { ...f, cookie: true, host: 'www.paypal.com' }).go, 'never')
})
test('a page opened to look at is tried a few times, then left', async () => {
  let n = 0
  assert.equal(await acceptWhenShown('https://a.example/x', async (h) => (assert.equal(h, 'a.example'), ++n === 2 ? 'Accept All' : null), async () => {}), 'Accept All')
  n = 9
  assert.equal(await acceptWhenShown('https://a.example/x', async () => (n++, null), async () => {}), null)
  assert.equal(n, 12)
})
