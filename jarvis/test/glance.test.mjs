import test from 'node:test'
import assert from 'node:assert/strict'
import { aboutDiary, diaryNote, glance, glanceIn, ordinal, sayTime } from '../bridge/glance.mjs'

const at = (h, m = 0) => new Date(2026, 11, 24, h, m)
test('only the whole question counts', () => {
  for (const [s, k] of [['What time is it?', 'time'], ['Jarvis, what’s the time please?', 'time'], ["What's the date today?", 'date'], ["What's the weather like today?", 'weather'], ['Will it rain today?', 'rain'], ['How much battery do I have left?', 'battery']]) assert.equal(glanceIn(s), k, s)
  for (const s of ['What time is it in Tokyo?', 'What time is my meeting?', "What's the weather in London?", "What's the weather tomorrow?", 'How much battery does my phone have?', 'What is today’s news?']) assert.equal(glanceIn(s), null, s)
})
test('said as people say it', () => {
  assert.deepEqual([sayTime(at(0)), sayTime(at(12, 5)), sayTime(at(15, 10)), sayTime(at(20, 47))], ["twelve o'clock", 'twelve oh five', 'three ten', 'eight forty seven'])
  assert.deepEqual([ordinal(1), ordinal(20), ordinal(24), ordinal(30), ordinal(31)], ['first', 'twentieth', 'twenty fourth', 'thirtieth', 'thirty first'])
  assert.equal(glance('date', {}, at(9)).said, 'It is Thursday, the twenty fourth of December, sir.')
})
test('weather: what is known, and Claude when it is old or missing', () => {
  const now = at(16), w = { town: 'Leeds', now: -2, sky: 'Cloudy', high: 4, rain: { at: +at(18) }, read: +now }
  assert.equal(glance('weather', { weather: w }, now).said, 'minus 2 degrees and cloudy in Leeds, sir. Rain is likely around six o\'clock.')
  assert.match(glance('rain', { weather: { ...w, rain: { at: +at(26) } } }, now).said, /two o'clock tomorrow/)
  assert.match(glance('rain', { weather: { ...w, rain: null } }, now).said, /unlikely/)
  assert.equal(glance('weather', { weather: { ...w, read: +now - 3_600_000 } }, now), null)
  assert.equal(glance('weather', {}, now), null)
  assert.equal(glance('battery', { battery: null }, now), null)
})
test('the diary goes with a question about it, only while fresh', () => {
  const now = +at(10), item = (h, title) => ({ title, start: at(h).toISOString(), end: at(h + 1).toISOString(), place: '' })
  const cal = { at: now - 120_000, items: [item(8, 'Over'), item(11, 'Dentist')] }
  const note = diaryNote(cal, now)
  assert.ok(note.includes('"Dentist"') && !note.includes('Over') && note.includes('2 min ago'))
  assert.equal(diaryNote({ ...cal, at: now - 11 * 60_000 }, now), '')
  // It says how far it looks, and an older copy looked less far.
  assert.match(note, /end of Saturday 26 December/)
  assert.match(diaryNote({ ...cal, days: 8 }, now), /end of Friday 1 January/)
  assert.equal(diaryNote(null, now), '')
  for (const s of ['What is on my calendar today?', 'When is my next meeting?', 'Am I free this afternoon?']) assert.ok(aboutDiary(s), s)
  for (const s of ['What is the capital of Peru?', 'Open Spotify']) assert.ok(!aboutDiary(s), s)
})
test('a doubt about an everyday command is let pass, but not about a name or a number', async () => {
  const { everyday } = await import('../bridge/mac.mjs')
  for (const s of ['Turn the volume up a little.', 'Pause the music', 'Mute', 'What time is it?']) assert.ok(everyday(s), s)
  for (const s of ['Set the volume to fifty', 'Close Notes', 'Open Spotify', 'Play Hello by Adele', 'Delete the note']) assert.ok(!everyday(s), s)
})
