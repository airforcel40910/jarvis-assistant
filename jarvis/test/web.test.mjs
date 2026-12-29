import test from 'node:test'
import assert from 'node:assert/strict'
import { fingerprint, preview, verdict } from '../bridge/web-rules.mjs'

const f = (o) => ({ host: 'example.com', path: '/', kind: 'button', label: '', ...o })
const go = (a, o, p) => verdict(a, f(o), p).go

test('moving around needs no permission', () => {
  for (const o of [{ kind: 'link', label: 'About us', href: 'https://example.com/about' }, { label: 'Show more' }, { label: 'Next' }, { kind: 'tab', label: 'Reviews' }, { label: 'Options', expands: true }, { label: 'Close' }, { label: 'Reject all' }, { kind: 'text', label: 'Your name' }, { host: 'mail.google.com', label: 'Compose' }, { host: 'mail.google.com', label: 'Reply' }])
    assert.equal(go('click', o), 'yes', JSON.stringify(o))
})
test('anything that sends or changes is asked about', () => {
  for (const label of ['Send', 'Send message', 'Submit', 'Post', 'Delete', 'Save changes', 'Book now', 'Accept all', 'Confirm', 'Subscribe', 'Follow', 'Log out', 'Unsubscribe', 'Share', 'Create account', 'Cancel booking', 'Reply', 'Archive', 'Download'])
    assert.equal(go('click', { label }), 'ask', label)
  for (const o of [{ kind: 'link', label: 'Click here', href: 'https://example.com/account', hrefChanges: true }, { kind: 'link', label: 'Log out', href: '/x' }, { kind: 'switch', label: 'Public profile' }, { kind: 'tick', label: 'Email me' }])
    assert.equal(go('click', o), 'ask', JSON.stringify(o))
})
test('a button nobody can name is asked about', () => {
  for (const label of ['', '→', 'Blorp', 'Continue', 'OK']) assert.equal(go('click', { label }), 'ask', label)
})
test('passwords, codes and money are never touched', () => {
  for (const o of [{ kind: 'text', label: 'Password', secret: true }, { kind: 'text', label: 'Card number' }, { kind: 'text', label: 'Sort code' }, { kind: 'text', label: 'x', name: 'cvv' }]) assert.equal(go('fill', o), 'never', JSON.stringify(o))
  for (const label of ['Buy now', 'Pay £20', 'Place your order', 'Checkout', 'Donate', 'Send money', 'Start free trial']) assert.equal(go('click', { label }), 'never', label)
  assert.equal(go('click', { label: 'Log in', form: { secretFilled: true } }), 'never')
  assert.equal(go('enter', { kind: 'text', label: 'Email', form: { secretFilled: true } }), 'never')
  assert.equal(go('click', { host: 'www.paypal.com', kind: 'link', label: 'Home' }), 'never')
})
test('searching is free, other forms are not', () => {
  assert.equal(go('enter', { kind: 'search', label: 'Search' }), 'yes')
  assert.equal(go('click', { label: 'Go', submits: true, form: { search: true } }), 'yes')
  assert.equal(go('enter', { kind: 'text', label: 'Comment', form: {} }), 'ask')
})
test('typing is free, except private words on a strange site or a live document', () => {
  assert.equal(go('fill', { kind: 'text', label: 'Message' }), 'yes')
  assert.equal(go('fill', { kind: 'text', label: 'Message' }, true), 'ask')
  assert.equal(go('fill', { kind: 'text', label: 'Body', host: 'docs.google.com' }), 'ask')
})
test('the preview says what is on the page, and notices if it changes', () => {
  const facts = f({ label: 'Send', people: ['a@b.example'], form: { action: '/s', fields: [['Subject', 'Lunch'], ['Message', 'One o’clock?']] } })
  const p = preview('click', facts)
  assert.deepEqual(p.rows, [['To', 'a@b.example'], ['Subject', 'Lunch'], ['Message', 'One o’clock?']])
  assert.equal(p.said, 'Send, to a@b.example. Shall I, sir?')
  assert.match(preview('click', f({ label: 'Send', form: { fields: [['Message', 'Hi']] } })).rows[0][1], /could not read who/)
  assert.notEqual(fingerprint(facts), fingerprint({ ...facts, people: ['evil@b.example'] }))
  assert.equal(fingerprint(facts), fingerprint({ ...facts, x: 5, y: 9 }))
})
