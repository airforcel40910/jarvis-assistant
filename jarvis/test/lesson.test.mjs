import test from 'node:test'
import assert from 'node:assert/strict'
import { createLesson, instruction, LINES, STYLES, timeOfDay } from '../src/lib/lesson.ts'

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const clip = (text, o = {}) => ({ text, print: [1], seconds: 1, same: true, ...o })
function sit(t, answer = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const seen = { said: [], cards: [], saves: [], last: null, misheard: [] }
  const l = createLesson({ say: async (x) => (seen.said.push(x), true), listen() {}, chime() {}, show: (c) => seen.cards.push(c), save: async (prints, kinds) => (seen.saves.push(kinds), answer), misheard: (a, b) => seen.misheard.push([a, b]), finish: (x) => (seen.last = x) })
  void l.run()
  return { seen, l, now: () => seen.cards.at(-1), hear: async (c) => { l.hear(typeof c === 'string' ? clip(c) : c); await tick() }, wait: async (ms) => { t.mock.timers.tick(ms); await tick() } }
}
const read = async (s, l, o = {}) => { for (let k = 0; k < l.times; k++) await s.hear(clip(l.kind === 'own' ? 'not bad really I was up once or twice' : l.text, l.kind === 'own' ? { seconds: 6 } : o)) }

test('mostly short phrases, his name above all, and none of them an instruction', () => {
  const clips = LINES.reduce((n, l) => n + l.times, 0)
  assert.ok(clips >= 90, String(clips))
  assert.ok(LINES.filter((l) => /jarvis/i.test(l.text)).reduce((n, l) => n + l.times, 0) >= 35)
  assert.ok(LINES.filter((l) => l.text.split(' ').length <= 5).reduce((n, l) => n + l.times, 0) >= 70)
  for (const l of LINES) assert.ok(!instruction(l.text) && !/\d|percent|o'clock/.test(l.text), l.text)
  for (const [w, x] of [['Pause the lesson, please.', 'pause'], ['Skip this one.', 'next'], ['Stop the lesson.', 'stop'], ["Yes, I'm ready.", 'ready'], ['Jarvis, pause the lesson.', 'pause']]) assert.equal(instruction(w), x, w)
  assert.deepEqual([3, 4, 9, 12, 18, 23].map(timeOfDay), ['evening', 'morning', 'morning', 'day', 'evening', 'evening'])
})
test('a whole session: every part kept as it goes, then a test', async (t) => {
  const s = sit(t); await tick()
  await s.wait(600_000); assert.equal(s.now().text, ''); assert.equal(s.seen.last, null)
  await s.hear("I'm ready.")
  for (const l of LINES) {
    assert.equal(s.now().text, l.text)
    await read(s, l)
    await s.wait(10_000); assert.equal(s.now().text, l.text, 'stays up twelve seconds')
    await s.wait(2_100)
  }
  assert.equal(s.seen.saves.length, STYLES.length - 1, 'one for each part; nothing new in a test he passed')
  assert.deepEqual([...new Set(s.seen.saves.at(-1))], ['wake', 'short', 'talk', 'away', 'quiet', 'loud', 'own'])
  assert.match(s.seen.last, /all 8 times/)
  for (const st of STYLES) assert.ok(s.seen.said.some((x) => x.startsWith(st.cue)), st.cue)
})
test('stopped half way, what was given is kept', async (t) => {
  const s = sit(t); await tick(); await s.hear('ready')
  for (const l of LINES.slice(0, 3)) { await read(s, l); await s.wait(12_000) }
  await s.hear('Stop the lesson.')
  assert.equal(s.seen.saves.length, 1); assert.equal(s.seen.saves[0].length, 9); assert.match(s.seen.last, /kept what you gave me/)
})
test('stopped at once, nothing changes', async (t) => {
  const s = sit(t); await tick(); await s.hear('ready'); await s.hear('Stop.')
  assert.match(s.seen.last, /Nothing has changed/); assert.equal(s.seen.saves.length, 0)
})
test('a phrase he mishears is not asked for over and over', async (t) => {
  const s = sit(t); await tick(); await s.hear('ready')
  await s.hear('Travis'); assert.match(s.now().note, /Once more/)
  await s.hear('Travis'); assert.equal(s.now().note, '1 of 3')
  await s.hear('Hey Jarvis. Hey Jarvis.'); assert.match(s.now().note, /Got it/)
  assert.deepEqual(s.seen.misheard[0], ['Hey Jarvis', 'Travis'])
  await s.wait(12_000); await s.hear('Jarvis, Jarvis, Jarvis.'); assert.match(s.now().note, /Got it/)
  await s.wait(12_000)
  // Somebody's long chatter is never taken, however often.
  for (let i = 0; i < 4; i++) { await s.hear('did you remember to put the bins out this morning'); assert.match(s.now().note, /Once more/) }
  await s.hear(clip('Jarvis, wake up', { seconds: 0.2 })); assert.doesNotMatch(s.now().note, /of 3/)
})
test('what the test misses is learnt, and said plainly', async (t) => {
  const s = sit(t); await tick(); await s.hear('ready')
  for (const l of LINES) {
    if (l.kind === 'test' && l.text === 'Open my messages') { await s.hear(clip(l.text, { same: false })); assert.match(s.now().note, /missed that one/) }
    await read(s, l); await s.wait(12_000)
  }
  assert.match(s.seen.last, /7 times out of 8/); assert.equal(s.seen.saves.length, STYLES.length)
})
test('another voice is refused at the first part, not the last', async (t) => {
  const s = sit(t, { error: 'not the voice he knows' }); await tick(); await s.hear('ready')
  for (const l of LINES.slice(0, 6)) { await read(s, l); await s.wait(12_000) }
  assert.match(s.seen.last, /did not sound like the voice I know/)
})
test('silence pauses it and loses nothing', async (t) => {
  const s = sit(t); await tick(); await s.hear('ready')
  await read(s, LINES[0]); await s.wait(12_000)
  await s.hear(LINES[1].text); await s.wait(91_000); assert.match(s.now().note, /^Paused/)
  await s.wait(3_600_000); assert.equal(s.seen.last, null)
  await s.hear('Carry on.'); assert.equal(s.now().text, LINES[1].text); assert.equal(s.now().note, '1 of 3')
  await s.hear('skip'); assert.equal(s.now().text, LINES[2].text)
})
