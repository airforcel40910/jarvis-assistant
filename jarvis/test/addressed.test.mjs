import test from 'node:test'
import assert from 'node:assert/strict'
import { FOLLOW_MOST, forHim, named } from '../src/lib/addressed.ts'

const idle = { after: Infinity, busy: false }
test('his name at either end, not one mentioned in passing', () => {
  for (const s of ['Jarvis, open Spotify', 'Hey Jarvis what time is it', 'Open Spotify, Jarvis.', 'Yes, Jarvis.', 'No, Jarvis, stop', 'Right. Jarvis, close that', 'OK Jarvis']) assert.ok(named(s), s)
  for (const s of ['I told Jarvis to open it yesterday', "Jarvis's job is easy", 'Open Spotify', 'That film with Jarvis in it was good']) assert.ok(!named(s), s)
})
test('talk in the room is not for him', () => {
  assert.ok(!forHim('Delete all of it', idle))
  assert.ok(!forHim('And now the weather for the north west', { after: 60_000, busy: false }))
  assert.ok(!forHim('Send it to everyone', { after: 1000, busy: true }))
  assert.ok(!forHim('Open the door', { after: 1000, busy: false, other: true }))
})
test('a follow-up needs no name, for a while', () => {
  assert.ok(forHim('And tomorrow?', { after: 3000, busy: false }))
  assert.ok(forHim('in London', { ...idle, held: true }))
  assert.ok(!forHim('And tomorrow?', { after: 3000, busy: false, run: FOLLOW_MOST }))
  assert.ok(forHim('And tomorrow?', { after: 3000, busy: false, run: FOLLOW_MOST, same: true }))
  assert.ok(!forHim('Delete it', { ...idle, same: true }), 'their own voice, long after, may be on the telephone')
})
test('cutting in on him', () => {
  for (const s of ['Stop.', 'Wait', 'never mind', 'OK, stop']) assert.ok(forHim(s, { after: Infinity, busy: true }), s)
  assert.ok(forHim('No, the other one', { after: Infinity, busy: true, same: true }))
  assert.ok(!forHim('Stop', { after: Infinity, busy: true, other: true }))
  assert.ok(forHim('Jarvis stop', { after: Infinity, busy: true, other: true }))
})
