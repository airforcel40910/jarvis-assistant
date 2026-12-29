import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { meant, read, unpack, withoutCodes } from '../bridge/messages-db.mjs'
import { messageServer } from '../bridge/messages.mjs'
import { decideTool } from '../bridge/policy.mjs'

const now = +new Date(2026, 11, 23, 11, 0), at = (h, day = 23) => +new Date(2026, 11, day, h, 5) / 1000 - 978307200
const pack = (s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from('\x04\x0bstreamtyped NSString\x01\x94\x84\x01', 'latin1'), Buffer.from([0x2b]), b.length < 128 ? Buffer.from([b.length]) : Buffer.from([0x81, b.length & 255, b.length >> 8]), b, Buffer.from([0x86, 0x84])]) }
function made() {
  const dir = mkdtempSync(join(tmpdir(), 'msg-')), w = new DatabaseSync(join(dir, 'w')), m = new DatabaseSync(join(dir, 'm'))
  w.exec(`create table ZWACHATSESSION(Z_PK integer, ZPARTNERNAME, ZUNREADCOUNT, ZLASTMESSAGEDATE, ZSESSIONTYPE, ZARCHIVED, ZREMOVED, ZHIDDEN); create table ZWAPROFILEPUSHNAME(ZJID, ZPUSHNAME); create table ZWAGROUPMEMBER(Z_PK, ZCONTACTNAME, ZMEMBERJID); create table ZWAMEDIAITEM(Z_PK, ZTITLE);
    create table ZWAMESSAGE(Z_PK integer primary key, ZCHATSESSION, ZISFROMME, ZMESSAGEDATE, ZTEXT, ZMESSAGETYPE, ZFROMJID, ZGROUPMEMBER, ZMEDIAITEM);
    insert into ZWAPROFILEPUSHNAME values('a@s', 'Ana'); insert into ZWAGROUPMEMBER values(1, 'x', 'a@s');`)
  const chat = (id, name, unread, last, type = 0, hidden = 0) => w.prepare('insert into ZWACHATSESSION values(?,?,?,?,?,0,0,?)').run(id, name, unread, last, type, hidden)
  const msg = (c, me, d, t, k = 0, g = null) => w.prepare('insert into ZWAMESSAGE(ZCHATSESSION,ZISFROMME,ZMESSAGEDATE,ZTEXT,ZMESSAGETYPE,ZGROUPMEMBER) values(?,?,?,?,?,?)').run(c, me, d, t, k, g)
  chat(1, 'Sam Jones', 2, at(10)); chat(2, 'Sam and the boys', 0, at(9), 1); chat(3, 'Old Friend', 1, at(9, 20)); chat(4, 'Locked', 5, at(10), 0, 1); chat(5, 'Quiet', 0, at(9, 10))
  msg(1, 0, at(8), 'Dinner at seven?'); msg(1, 1, at(9), 'Yes'); msg(1, 0, at(10), 'Sorry, make it eight'); msg(1, 0, at(10) + 5, null, 1)
  msg(2, 0, at(9), 'Who is in for Saturday', 0, 1); msg(3, 0, at(9, 20), 'Call me'); msg(4, 0, at(10), 'secret'); msg(5, 0, at(9, 10), 'ages ago')
  m.exec(`create table chat(ROWID integer primary key, display_name, chat_identifier, style, is_archived); create table handle(ROWID integer primary key, id); create table chat_handle_join(chat_id, handle_id); create table chat_message_join(chat_id, message_id, message_date);
    create table message(ROWID integer primary key, text, attributedBody, date, is_from_me, is_read, item_type, associated_message_type, cache_has_attachments, handle_id);
    insert into chat values(1, '', '+447700900123', 45, 0); insert into handle values(1, '+447700900123'); insert into chat_handle_join values(1, 1);`)
  m.prepare('insert into message values(1, null, ?, ?, 0, 1, 0, 0, 0, 1)').run(pack('Your code is 123 456'), BigInt(at(7)) * 1000000000n); m.prepare('insert into chat_message_join values(1, 1, ?)').run(BigInt(at(7)) * 1000000000n)
  return { places: { WhatsApp: join(dir, 'w'), Messages: join(dir, 'm'), contacts: dir }, w, msg }
}

test('asked for messages: all of today and whatever is unread, newest word included', () => {
  const t = read({}, { ...made(), now })
  assert.match(t, /That is everything asked for/)
  assert.match(t, /## Sam Jones \(WhatsApp\), 2 unread, they spoke last\ntoday 08:05 Sam Jones: Dinner at seven\?\ntoday 09:05 You: Yes\ntoday 10:05 Sam Jones: Sorry, make it eight\ntoday 10:05 Sam Jones: \(photo\)/)
  assert.match(t, /Sam and the boys \(WhatsApp, group\)[^\n]*\ntoday 09:05 Ana: Who is in/)
  assert.match(t, /Old Friend[^\n]*1 unread[^\n]*\nSun,? 20 Dec 09:05 Old Friend: Call me/)
  m1()
  assert.match(t, /\+447700900123: Your code is \(code hidden\)/)
  assert.doesNotMatch(t, /Locked|secret|Quiet/)
  assert.match(t, /Newest message on this Mac: today 10:05/)
  assert.doesNotMatch(read({ since: 'unread' }, { ...made(), now }), /boys/)
})
function m1() {
  // WhatsApp's own markings are not names.
  const m = made()
  m.w.exec("insert into ZWAGROUPMEMBER values(2, 'CgwxMjM0NTY3ODkwEg==', '998877665544@lid')"); m.msg(2, 0, at(10), 'count me in', 0, 2)
  assert.match(read({ chat: 'the boys' }, { ...m, now }), /someone not in their contacts: count me in/)
}
test('what has lain unread for weeks is named, not read', () => {
  const m = made()
  m.w.exec(`insert into ZWACHATSESSION values(7, 'Ancient', 3, ${at(6)}, 0, 0, 0, 0)`); m.msg(7, 0, at(9, 2), 'long ago')
  const t = read({}, { ...m, now })
  assert.match(t, /1 chat left unread for over a week, not shown: Ancient/); assert.doesNotMatch(t, /long ago/)
  assert.match(read({ chat: 'ancient' }, { ...m, now }), /long ago/)
})
test('one chat, by name: the person before the group, and never the wrong one quietly', () => {
  const m = made()
  const t = read({ chat: 'sam' }, { ...m, now })
  assert.match(t, /## Sam Jones/); assert.doesNotMatch(t, /boys/)
  assert.match(read({ chat: 'the boys' }, { ...m, now }), /## Sam and the boys/)
  assert.match(read({ chat: 'Nobody' }, { ...m, now }), /No chat called “Nobody”. The latest are: Sam Jones/)
  m.w.exec(`insert into ZWACHATSESSION values(6, 'Sam Smith', 0, ${at(6)}, 0, 0, 0, 0)`)
  assert.match(read({ chat: 'Sam' }, { ...m, now }), /More than one matches/)
  assert.equal(meant([{ name: 'José' }, { name: 'Joseph' }], 'jose').length, 1)
})
test('a long chat loses its oldest, never its newest, and says so', () => {
  const m = made()
  for (let i = 0; i < 90; i++) m.msg(1, 0, at(10) + 10 + i, `line ${i} ${'x'.repeat(150)}`)
  const one = read({ chat: 'Sam Jones', since: 'today' }, { ...m, now }), all = read({}, { ...m, now })
  for (const t of [one, all]) { assert.match(t, /line 89 /); assert.match(t, /earlier not shown/); assert.match(t, /NOT everything/); assert.ok(t.length < 17_000) }
})
test('words are found in either app', () => {
  const m = made()
  assert.match(read({ search: 'EIGHT' }, { ...m, now }), /make it eight/)
  assert.match(read({ search: 'your code' }, { ...m, now }), /code hidden/)
  assert.match(read({ search: '100%' }, { ...m, now }), /No message says/)
})
test('what cannot be read is owned up to', () => {
  const m = made()
  assert.match(read({}, { places: { ...m.places, Messages: tmpdir() }, now }), /NOT COMPLETE: Messages could not be read/)
  assert.equal(unpack(pack('y'.repeat(300))).length, 300); assert.equal(unpack(null), '')
  assert.equal(withoutCodes('Meet at 1230, table 4567'), 'Meet at 1230, table 4567')
})
test('it only reads, and says when WhatsApp is closed', async () => {
  let marked = 0
  const s = messageServer({ guard: { readPrivately: () => marked++ }, fetch: async () => 'ok', open: async () => false })
  assert.deepEqual(Object.keys(s.instance._registeredTools), ['messages_read'])
  assert.match((await s.instance._registeredTools.messages_read.handler({}, {})).content[0].text, /WhatsApp is closed/)
  assert.equal(marked, 1); assert.equal(decideTool('mcp__jarvis_messages__messages_read'), true)
})
