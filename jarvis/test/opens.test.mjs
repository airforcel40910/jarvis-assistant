import test from 'node:test'
import assert from 'node:assert/strict'
import { actsWhenOpened, askedToOpen, runs } from '../bridge/opens.mjs'
import { appServer } from '../bridge/apps.mjs'
import { appVerdict, preview, verdict } from '../bridge/web-rules.mjs'

const asked = (said, media, label = '') => askedToOpen(said, { media, label })
test('their command is the permission', () => {
  for (const s of ['Open the images Papa forwarded to me in WhatsApp', 'Show me the photo from Papa', 'Open it', 'Open the last one', 'Jarvis, open that picture please', 'View the latest pictures', 'Open the attachments']) assert.ok(asked(s, 'photo'), s)
  for (const s of ['Open the link Papa sent', 'Click on that link', 'Open the article from Sam', 'Go to the website he sent']) assert.ok(asked(s, 'link'), s)
  for (const s of ['Open the PDF', 'Open the invoice from the email', 'Show me the document']) assert.ok(asked(s, 'document'), s)
  assert.ok(asked('Open the holiday itinerary', 'document', 'Document, Holiday itinerary final'))
})
test('nothing else is', () => {
  for (const s of ['Read my messages from Papa', 'What did Papa send me?', 'Open WhatsApp', 'Open the chat with Papa', 'Reply to Papa', "Don't open the photo", 'Check my emails', '', 'Tell me what the link says without opening it']) for (const m of ['photo', 'link', 'document']) assert.equal(asked(s, m), false, `${s} / ${m}`)
  assert.equal(asked('Open the photo from Papa', 'link'), false)
  assert.equal(asked('Open the link', 'photo'), false)
})
const w = (o) => ({ host: 'WhatsApp', kind: 'media', media: 'photo', label: 'Photo, Received from Papa', ...o })
test('in a chat: opened freely, but somebody else\'s link or program waits for their word', () => {
  assert.equal(appVerdict('click', w({}), true).go, 'yes')
  for (const media of ['photo', 'video', 'document']) assert.equal(appVerdict('click', w({ media }), false).go, 'yes', media)
  assert.equal(appVerdict('click', w({ media: 'link', href: 'https://example.com/a' }), false).go, 'ask')
  assert.equal(appVerdict('click', w({ media: 'link', href: 'https://example.com/a' }), true).go, 'yes')
  assert.equal(appVerdict('click', w({ media: 'link', href: 'https://example.com/unsubscribe?x=1' }), true).go, 'ask')
  assert.equal(appVerdict('click', w({ media: 'document', label: 'Document, Setup.dmg' }), false).go, 'ask')
  assert.equal(appVerdict('click', w({ media: 'document', label: 'Document, Setup.dmg' }), true).go, 'yes')
  assert.equal(appVerdict('click', { host: 'WhatsApp', kind: 'details', label: 'Papa' }).go, 'yes')
  assert.equal(appVerdict('click', { host: 'WhatsApp', kind: 'back', label: 'Done' }).go, 'yes')
  assert.equal(appVerdict('click', { host: 'WhatsApp', kind: 'button', label: 'Done' }).go, 'ask')
  for (const label of ['Send', 'Delete', 'Save', 'Forward', 'download']) assert.equal(appVerdict('click', { host: 'WhatsApp', kind: 'button', label }, true).go === 'yes', label === 'Forward', label)
  assert.equal(preview('click', w({ chat: 'Papa' })).said, 'Open this photo from Papa. Shall I, sir?')
})
test('in email the same', () => {
  const m = (o) => ({ host: 'mail.google.com', path: '/', kind: 'link', label: 'Read the report', href: 'https://example.com/r', ...o })
  assert.equal(verdict('click', m({}), false, true).go, 'yes')
  assert.equal(verdict('click', m({}), false, false).go, 'ask')
  assert.equal(verdict('click', m({ label: 'Confirm your account' }), false, true).go, 'ask')
  assert.equal(verdict('click', m({ kind: 'button', label: 'Preview attachment plan.pdf', href: undefined }), false, true).go, 'yes')
  assert.equal(verdict('click', m({ kind: 'button', label: 'Download attachment plan.pdf', href: undefined }), false, true).go, 'ask')
  assert.equal(verdict('click', m({ href: 'https://mail.google.com/mail/u/0/x', label: 'Inbox' }), false, false).go, 'yes')
  assert.equal(verdict('click', { host: 'www.bbc.co.uk', kind: 'link', label: 'Weather', href: 'https://www.bbc.co.uk/weather' }).go, 'yes')
})
test('moving about a chat is free', () => {
  assert.equal(appVerdict('click', { host: 'WhatsApp', kind: 'button', label: 'Go to most recent message' }).go, 'yes')
})
test('what acts or runs is told apart', () => {
  assert.ok(actsWhenOpened('https://x.com/confirm-email')); assert.ok(!actsWhenOpened('https://www.youtube.com/watch?v=abc'))
  assert.ok(runs('Document, tool.zip')); assert.ok(!runs('Document, plan.pdf'))
})

test('an item in a chat: opened on their word, asked about without it, never the wrong one', async () => {
  const log = [], opened = []
  let last = '', asked = 0, moved = false
  const link = { host: 'WhatsApp', kind: 'media', media: 'link', href: 'https://example.com/a', label: 'message, Link', chat: 'Papa' }
  const helper = { ask: async (q) => {
    log.push(q)
    if (q.do === 'trusted') return { trusted: true }
    if (q.do === 'apps') return { apps: ['WhatsApp'], front: 'WhatsApp' }
    if (q.do === 'look') return { url: 'x', title: 'x', items: [], text: '' }
    if (q.do === 'item') return { ok: true, n: 5, m: 'link', l: 'message, Link' }
    if (q.do === 'facts') return moved ? { ...link, label: 'Photo' } : link
    return { ok: true }
  } }
  const s = appServer({ guard: { last: () => last }, confirm: async () => { asked++; return { answer: 'no' } }, installed: () => ['WhatsApp'], helper, openPage: async (u) => opened.push(u) })
  const T = s.instance._registeredTools.app_do
  const run = async (value, on) => (await (T.handler ?? T.callback)({ app: 'WhatsApp', steps: [{ do: 'item', value, on }] }, {})).content[0].text
  last = 'What has Papa sent me?'
  assert.match(await run('link'), /They said no/)
  assert.deepEqual([asked, opened.length], [1, 0])
  last = 'Open the link Papa sent me'
  assert.match(await run('link 2'), /opened the link/)
  assert.deepEqual([asked, opened], [1, ['https://example.com/a']])
  assert.equal(log.filter((q) => q.do === 'item').at(-1).nth, 2)
  assert.match(await run(undefined, 41), /needs a value/)
  assert.match(await run('latest forwarded image'), /opened the link/)
  assert.equal(log.filter((q) => q.do === 'item').at(-1).media, 'photo')
  for (const [v, n] of [['second latest link', 2], ['3rd link', 3], ['the link before', 2], ['latest link', 1]]) {
    await run(v)
    assert.equal(log.filter((q) => q.do === 'item').at(-1).nth, n, v)
  }
  opened.length = 1
  moved = true
  assert.match(await run('link'), /moved/)
  assert.equal(opened.length, 1)
})
