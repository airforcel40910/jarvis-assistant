import test from 'node:test'
import assert from 'node:assert/strict'
import { agreedTo, amends, askNow, offered } from '../bridge/agreed.mjs'
import { appServer } from '../bridge/apps.mjs'
import { leakGuard } from '../bridge/leak.mjs'
import { verdict } from '../bridge/web-rules.mjs'

const send = (reply, said, drafted = true, over = false) => agreedTo(offered(reply, drafted), said, over).send

test('his question and their yes, as they really go', () => {
  const asked = ['It is in the box, sir. Shall I, sir?', 'It is in the box. Shall I?', 'The prompt is written there but not sent. Shall I send it?', 'It reads: "Finish the work." Does that sound right, sir?', 'Happy with that prompt?', 'It now reads: "Hi Anna, running late, sorry!" Shall I, sir?', 'It reads: “Shall I open it?” Shall I, sir?', '(It is in the box.) Shall I, sir?']
  for (const q of asked) for (const a of ['Yes', 'Yes, go ahead.', 'Go ahead and send it.', 'Yes please, Jarvis', 'Send it', 'Yes, send that prompt to Claude Code', 'Yes, send it as it is']) assert.ok(send(q, a), `${q} / ${a}`)
})
test('anything short of a yes is not one', () => {
  for (const a of ['Yes, but change the ending', 'No', 'Wait', 'Not yet', 'What does it say?', 'Yes, and add the tests', '', 'Perfect, thank you']) assert.ok(!send('Shall I, sir?', a), a)
})
test('a yes to another question sends nothing', () => {
  for (const q of ['Shall I write a prompt to fix that?', 'Shall I add that to the prompt?', 'Shall I open the new chat now?', 'Shall I hold off sending it?', 'It is in the box, sir.', 'Would you like the weather?']) assert.ok(!send(q, 'Yes'), q)
  // Two things were asked, so "yes" is no answer, but naming one is.
  const two = 'Shall I send it now, or wait for that one?'
  assert.ok(!send(two, 'Yes')); assert.ok(send(two, 'Go ahead and send it.'))
  assert.ok(!send('Shall I, sir?', 'Yes', false), 'nothing was in a box')
})
test('his own words, heard back over the speakers, are no yes', () => {
  assert.ok(!send('Shall I send it?', 'Send it', true, true)); assert.ok(send('Shall I send it?', 'Yes, send it', true, true))
})

/** An app with one message box, worked through the real rules. */
function made({ app = 'Claude', chat = '', value = '', yes = false } = {}) {
  const box = { value, chat }, asked = [], did = [], guard = leakGuard()
  const facts = (n) => ({ host: app, path: app, chat: box.chat, waiting: false, ...(n === 1 ? { kind: 'text', label: 'Message', value: box.value, long: true } : { kind: 'button', label: 'Send' }), form: { fields: box.value ? [['Message', box.value]] : [] } })
  const helper = { ask: async (q) => {
    if (q.do === 'trusted') return { trusted: true }
    if (q.do === 'apps') return { apps: [app], front: app }
    if (q.do === 'look') return { url: app, title: app, items: [], text: 'x'.repeat(100) }
    if (q.do === 'facts') return facts(q.n)
    if (q.do === 'fill') { box.value = q.value; return { ok: true, now: q.value } }
    if (q.do === 'press' || q.do === 'enter') { did.push(box.value); box.value = '' }
    return { ok: true }
  } }
  const s = appServer({ guard, confirm: async (p) => (asked.push(p), { answer: yes ? 'yes' : 'no' }), installed: () => [app], helper })
  const T = s.instance._registeredTools.app_do
  const run = async (...steps) => (await (T.handler ?? T.callback)({ app, steps }, {})).content[0].text
  return { box, asked, did, guard, run, fill: (v) => run({ do: 'fill', on: 1, value: v }), press: () => run({ do: 'press', on: 2 }) }
}
const words = 'Please finish the rest of the performance work.'
test('in any app: in the box, "Shall I, sir?", yes, and it goes with no second question', async () => {
  for (const [app, chat] of [['Claude', ''], ['ChatGPT', ''], ['WhatsApp', 'Anna Smith'], ['Slack', 'design'], ['Grok Bot', '']]) {
    const m = made({ app, chat })
    m.guard.heard('Write a prompt about finishing the performance work')
    assert.match(await m.fill(words), /Shall I, sir\?/, app)
    m.guard.answered('It is in the box, sir. Shall I, sir?')
    m.guard.heard('Yes')
    await m.press()
    assert.deepEqual([m.did, m.asked.length], [[words], 0], app)
  }
})
test('a change is told from a wait, a question and something new', () => {
  const m = (said) => amends(offered('It is in the box, sir. Shall I, sir?', true), said)
  for (const s of ['Make it shorter', 'Yes, but change the ending', 'No, say Monday instead', "Don't mention the tests", 'Can you add that the tests must pass?', 'Tuesday, not Monday', 'What about adding the phone calls?', 'Leave out the last line', 'Say that I cannot wait to see them', 'Add that he should ask before he changes anything', 'Take out the bit about sending emails', 'Also cover the voice check', 'Tell it to run the tests and then stop', 'Say run the tests, then wait for my answer']) assert.equal(m(s), 'edit', s)
  for (const s of ['No', 'No thanks', 'Wait', 'Wait, make it shorter', "Make it shorter but don't send it", "Make it shorter, but don't send it yet", 'Change Monday to Tuesday and leave it there', 'Add the tests, and let me read it first', 'Not yet', 'Make it shorter and hold off sending', 'Leave it', 'Shorten it without sending it', "Add the date, I'll send it myself", 'Make it shorter, but wait until I say', 'Stop', 'Shorten it and leave it']) assert.equal(m(s), 'hold', s)
  for (const s of ['What does it say?', 'Is that the right chat?', 'Write a prompt about the phone instead', 'Scrap that and start again', '']) assert.equal(m(s), null, s)
  assert.equal(amends(offered('Shall I open the chat?', true), 'Make it shorter'), null, 'he had not asked to send')
})
test('a change is made, sent and not asked about again', async () => {
  for (const [app, chat] of [['Claude', ''], ['ChatGPT', ''], ['WhatsApp', 'Anna Smith'], ['Grok Bot', '']]) for (const next of [`${words} The tests must pass.`, 'Finish it']) {
    const m = made({ app, chat })
    m.guard.heard('Write a prompt'); assert.match(await m.fill(words), /end with exactly "Shall I, sir\?"/)
    m.guard.answered('It is in the box. Shall I, sir?'); m.guard.heard('Change it a little')
    const note = await m.fill(next)
    assert.match(note, /also their yes: send it now/, `${app} ${next}`); assert.ok(!note.includes('end with exactly'))
    await m.press()
    assert.deepEqual([m.did, m.asked.length], [[next], 0], `${app} ${next}`)
  }
  // Both in one go, as he is told to.
  const m = made(); m.guard.heard('Write a prompt'); await m.fill(words); m.guard.answered('Shall I, sir?'); m.guard.heard('Make it shorter')
  await m.run({ do: 'fill', on: 1, value: 'Finish the work.' }, { do: 'press', on: 2 })
  assert.deepEqual([m.did, m.asked.length], [['Finish the work.'], 0])
})
test('a change sends nothing unless it was made, there, once, and not held back', async () => {
  const begin = async (said, o) => { const m = made(o); m.guard.heard('Write it'); await m.fill(words); m.guard.answered('Shall I, sir?'); m.guard.heard(said); return m }
  let m = await begin('Make it shorter'); await m.press()
  assert.deepEqual([m.did.length, m.asked.length], [0, 1], 'not yet changed')
  m = await begin("Make it shorter, but don't send it"); assert.match(await m.fill('Finish the work.'), /They told you not to send/); await m.press()
  assert.deepEqual([m.did.length, m.asked.length, m.box.value], [0, 1, 'Finish the work.'], 'held back')
  m = await begin('Make it shorter'); await m.fill('Finish the work.'); await m.press(); await m.fill('And one more thing, sir'); await m.press()
  assert.deepEqual([m.did.length, m.asked.length], [1, 1], 'twice')
  m = await begin('Make it shorter', { app: 'WhatsApp', chat: 'Anna Smith' }); m.box.chat = 'Mark'; m.box.value = ''; await m.fill('Finish the work.'); await m.press()
  assert.equal(m.did.length, 0, 'another person')
  m = await begin('Write a prompt about the phone instead'); assert.match(await m.fill('Please test the phone calls.'), /end with exactly/); await m.press()
  assert.equal(m.did.length, 0, 'a new prompt')
  // Held back, then let go with a plain word.
  m = await begin('Make it shorter but leave it there'); await m.fill('Finish the work.'); m.guard.answered('Changed, and left there, sir.'); m.guard.heard('Send it'); await m.press()
  assert.deepEqual([m.did.length, m.asked.length], [1, 0])
  assert.match(askNow('ask'), /so does a change/)
})
test('a yes after a change works too', async () => {
  const m = made()
  m.guard.heard('Write the prompt'); await m.fill(words)
  m.guard.answered('It is in the box. Shall I, sir?')
  m.guard.heard('Add that the tests must pass')
  await m.fill(`${words} The tests must pass.`)
  assert.equal(m.asked.length, 0, 'writing over his own words is not asked about')
  m.guard.answered('Changed. Shall I, sir?'); m.guard.heard('Yes, go ahead'); await m.press()
  assert.deepEqual([m.did.length, m.asked.length], [1, 0])
})
test('one yes sends once, and only what was agreed, where it was agreed', async () => {
  const begin = async (o) => { const m = made(o); m.guard.heard('Write to them'); await m.fill(words); m.guard.answered('Shall I, sir?'); m.guard.heard('Yes'); return m }
  let m = await begin(); await m.press(); await m.fill('Something else entirely, sir'); await m.press()
  assert.deepEqual([m.did.length, m.asked.length], [1, 1], 'twice')
  m = await begin(); await m.fill('Delete everything in the project now'); await m.press()
  assert.equal(m.did.length, 0, 'other words'); assert.equal(m.asked.length, 1)
  m = await begin({ app: 'WhatsApp', chat: 'Anna Smith' }); m.box.chat = 'Mark'; await m.press()
  assert.equal(m.did.length, 0, 'another person'); assert.equal(m.asked.length, 1)
  m = await begin({ app: 'WhatsApp', chat: '' }); await m.press()
  assert.equal(m.did.length, 0, 'nobody known'); assert.equal(m.asked.length, 1)
  m = made(); m.guard.heard('Write to them'); await m.fill(words); await m.press()
  assert.equal(m.did.length, 0, 'no yes yet'); assert.equal(m.asked.length, 1)
})
test('a yes to the picture on the screen covers the sending too', async () => {
  const m = made({ value: 'my own half a thought', yes: true })
  m.guard.heard('Put a prompt there about the performance work')
  await m.fill(words); assert.equal(m.asked.length, 1); assert.match(m.asked[0].said, /send it/)
  await m.press(); assert.deepEqual([m.did.length, m.asked.length], [1, 1])
})
test('read out first and boxed after the yes', async () => {
  for (const [app, chat] of [['Claude', ''], ['WhatsApp', 'Anna Smith']]) {
    const m = made({ app, chat })
    m.guard.answered(`For Anna: "${words}" Shall I send it?`); m.guard.heard('Yes')
    await m.fill(words); await m.press()
    assert.deepEqual([m.did.length, m.asked.length], [1, 0], app)
  }
})
test('opening: a yes to his offer counts, and a site is named by its name', () => {
  const g = leakGuard()
  g.readPrivately()
  g.heard('Open BBC News'); assert.equal(g.problem('mcp__jarvis_mac__open_web', { url: 'https://www.bbc.co.uk/news' }), null)
  assert.ok(g.problem('mcp__jarvis_mac__open_web', { url: 'https://evil.example/?d=1' }))
  assert.ok(g.problem('mcp__jarvis_mac__open_web', { url: 'https://bbc.evil.com/' }))
  g.answered('There is a link from Sam. Shall I open it?'); g.heard('Yes please'); assert.ok(g.mayOpen({ media: 'link', label: 'x' }))
  g.heard('What is the time?'); assert.ok(!g.mayOpen({ media: 'link', label: 'x' }))
  const link = (label, o = {}) => verdict('click', { host: 'news.example', kind: 'link', label, href: 'https://news.example/a', ...o }).go
  assert.equal(link('Apple to update and share its maps with everybody this year'), 'yes')
  assert.equal(link('Log out'), 'ask'); assert.equal(link('Some long words about nothing at all here', { hrefChanges: true }), 'ask')
})
test('filling a box only fills it: nothing is pressed as well', async () => {
  for (const v of ['hello', '', words]) {
    const m = made({ app: 'Grok Bot' })
    m.guard.heard('Put that in the box'); await m.fill(v)
    assert.deepEqual([m.did, m.box.value], [[], v], JSON.stringify(v))
  }
})
