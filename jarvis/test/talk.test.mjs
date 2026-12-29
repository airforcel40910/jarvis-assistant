import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTalk, inWords } from '../bridge/talk.mjs'
import { alike, headline } from '../bridge/tasks.mjs'

function book() {
  const file = join(mkdtempSync(join(tmpdir(), 'jarvis-talk-')), 'talk.json')
  const at = { now: 1e12 }
  return { file, at, make: () => createTalk({ file, clock: () => at.now }) }
}
/** Asked, sure, and answered. */
const say = (line, id, asked, answered, isPrivate = false) => {
  line.begin(id, asked)
  line.sure(id, false)
  line.news()
  if (answered !== undefined) line.done(id, answered, isPrivate)
}

test('the conversation outlives a restart, for three days', () => {
  const { file, at, make } = book()
  const t = make()
  assert.equal(t.join('mac').news(), null)
  const mac = t.join('mac')
  say(mac, 'a', 'Call my dog Rex', 'Rex it is, sir.')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const again = make().join('mac').news()
  assert.match(again.note, /at the Mac\) They: "Call my dog Rex" You: "Rex it is, sir\."/)
  assert.equal(again.private, false)
  say(mac, 'b', 'Any mail?', 'One, from Sam.', true)
  assert.equal(make().join('mac').news().private, true)
  for (let i = 0; i < 40; i++) say(mac, `q${i}`, `q${i}`, 'a')
  const later = make().join('phone').news().note
  assert.ok(!later.includes('Rex') && later.includes('q39'))
  assert.match(make().look({ words: 'dog Rex' })[0].text, /Rex it is/, 'and can still be looked up')
  at.now += 4 * 86_400_000
  assert.equal(make().join('mac').news(), null)
})
test('a page already open hears what was said on the phone, once, and the other way round', () => {
  const t = book().make()
  const mac = t.join('mac')
  say(mac, 'm1', 'Good morning', 'Good morning, sir.')
  const phone = t.join('phone')
  phone.begin('p1', 'Compare the two leases')
  phone.sure('p1')
  assert.match(phone.news().note, /at the Mac\) They: "Good morning"/)
  phone.done('p1', 'The second is cheaper.')
  mac.begin('m2', 'Carry on with that')
  mac.sure('m2')
  const { note } = mac.news()
  assert.match(note, /on their phone\) They: "Compare the two leases" You: "The second is cheaper\."/)
  assert.ok(!note.includes('Good morning'), 'nothing it already knows')
  assert.ok(!note.includes('Carry on'))
  assert.equal(mac.news(), null)
  mac.done('m2', 'Done, sir.')
  assert.match(phone.news().note, /Carry on with that/)
})
test('a task cut off by hanging up is kept, with what had been done', () => {
  const { file, make } = book()
  const t = make()
  const mac = t.join('mac')
  mac.news()
  const phone = t.join('phone')
  phone.begin('p1', 'Send Sam the plan, then book the hall')
  phone.sure('p1')
  phone.doing('p1', 'c1', 'app_do {"send":"plan"}')
  phone.did('p1', 'c1')
  phone.said('p1', 'Sent to Sam. ')
  phone.doing('p1', 'c2', 'web_do {"book":"hall"}')
  assert.match(mac.news().note, /UNDER WAY there now\. Already done for it: app_do \{"send":"plan"\}\. In the middle of.*web_do/)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).at(-1).status, 'working')
  assert.match(make().join('mac').news().note, /CUT OFF/, 'and if everything stops at this moment')
  phone.close()
  const { note } = mac.news()
  assert.match(note, /You: "Sent to Sam\. " \[CUT OFF.*Already done for it: app_do.*may or may not have happened: web_do/)
})
test('half-said words are not kept until they are sure, and are told again if taken back', () => {
  const t = book().make()
  const phone = t.join('phone')
  say(phone, 'p1', 'Find the invoice', 'Found it.')
  const mac = t.join('mac')
  mac.begin('d1', 'Carry on')
  assert.match(mac.news().note, /invoice/)
  mac.done('d1', 'An answer nobody heard')
  mac.dropDrafts()
  assert.ok(!JSON.stringify(t.look()).includes('nobody heard'))
  mac.begin('d2', 'Carry on with the invoice')
  assert.match(mac.news().note, /Find the invoice/)
  mac.done('d2', 'Paid, sir.')
  mac.sure('d2')
  assert.match(phone.news().note, /Paid, sir/)
})
test('stopped by them, and a tool that finishes only then', () => {
  const t = book().make()
  const mac = t.join('mac')
  mac.begin('m1', 'Open every file')
  mac.sure('m1')
  mac.doing('m1', 'c1', 'file_open a')
  mac.stop()
  mac.begin('m2', 'No, just the first')
  mac.sure('m2')
  mac.did('m2', 'c1')
  mac.done('m1', 'too late')
  const rows = t.look().map((r) => r.text)
  assert.match(rows[0], /They stopped you.*Already done for it: file_open a\.\]/)
  assert.ok(!rows[0].includes('too late') && !rows[1].includes('file_open'))
})
test('plain commands, last words and an answer not heard out reach the other device', () => {
  const t = book().make()
  const mac = t.join('mac')
  mac.news()
  const phone = t.join('phone')
  t.plain('phone', 'Pause the music', 'Paused.', false)
  say(phone, 'p1', 'What is on today?', 'Three things.')
  t.unheard('phone')
  t.left('phone', 'and book the hall')
  const { note } = mac.news()
  assert.match(note, /"Pause the music" Carried out at once: "Paused\."/)
  assert.match(note, /before they had heard all/)
  assert.match(note, /"and book the hall" \[The call ended before this reached you\. NOTHING/)
})
test('what was kept before devices were recorded can still be read, and a broken file is no trouble', () => {
  const { file, at, make } = book()
  writeFileSync(file, JSON.stringify([{ asked: 'Hello', answered: 'Sir.', at: at.now, private: false }]))
  assert.match(make().join('mac').news().note, /\d\d:\d\d\) They: "Hello" You: "Sir\."/)
  writeFileSync(file, '[{"asked":')
  assert.equal(make().join('mac').news(), null)
})
test('the same work is known in other words, and different work is not', () => {
  const leeds = { title: 'Venue options in Leeds', ask: 'Find five wedding venues in Leeds for 80 people with prices' }
  assert.ok(alike(leeds, { title: 'Leeds venue options', ask: 'Research wedding venues in Leeds, 80 guests, prices' }))
  assert.ok(!alike(leeds, { title: 'Sailing towns', ask: 'Best towns for sailing' }))
  assert.equal(inWords('mcp__jarvis_chrome__claude_project', { name: 'Harbour' }), 'chrome claude_project {"name":"Harbour"}')
})
test('what he says of finished work unasked is short, plain and not private', () => {
  const answer = '**Three** fit: see [Hall A](https://a.b/c).\n\nDetail'
  assert.equal(headline({ answer }), ' Three fit: see Hall A.')
  assert.equal(headline({ answer, private: true }), '')
  assert.equal(headline({ answer: 'x'.repeat(400) }), '')
})
