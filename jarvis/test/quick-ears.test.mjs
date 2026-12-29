import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { better, finish, isSure } from '../bridge/ears-text.mjs'
import { quickEars } from '../bridge/quick-ears.mjs'

// A pretend Apple: what it does depends on how many samples it is sent.
const file = join(mkdtempSync(join(tmpdir(), 'jarvis-quick-')), 'apple.mjs')
writeFileSync(file, `
let b = Buffer.alloc(0)
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
if (process.argv[2] === 'broken') { say({ failed: 'no model' }); process.exit(0) }
say({ ready: true })
process.stdin.on('data', (d) => {
  b = Buffer.concat([b, d])
  while (b.length >= 8 && b.length >= 8 + b.readUInt32LE(4)) {
    const id = b.readUInt32LE(0), n = b.readUInt32LE(4) / 2
    b = b.subarray(8 + n * 2)
    if (n === 2000) say({ id, text: 'Open Spotify', sure: 0.95 })
    if (n === 2001) say({ id, text: 'Open spot if I', sure: 0.3 })
    if (n === 2002) say({ id, text: 'Jarvis', sure: 0.99 })
    if (n === 2003) process.exit(1)
    if (n === 2004) say({ id, failed: 'nope' })
  }
})
`)
const wav = (n, loud = 8000) => {
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(i % 2 ? loud : -loud, 44 + i * 2)
  return b
}
const make = async (mode = 'fine', o = {}) => {
  const asked = []
  const whisper = { available: () => true, warm() {}, stop() {}, run: async (w) => (asked.push((w.length - 44) / 2), 'Whisper said this.') }
  const e = quickEars(whisper, { program: process.execPath, args: [file, mode], ...o })
  e.warm()
  await new Promise((r) => setTimeout(r, 400))
  return { e, asked }
}

test('what Apple is sure of is used at once, with its full stop put back', async () => {
  const { e, asked } = await make()
  assert.equal(await e.run(wav(2000)), 'Open Spotify.')
  assert.deepEqual(asked, [])
  assert.equal(await e.run(wav(2000, 0)), '', 'silence is not asked about')
  e.stop()
})
test('Whisper is asked when Apple doubts, fails, or hears only his name', async () => {
  const { e, asked } = await make()
  for (const n of [2001, 2002, 2004]) await e.run(wav(n))
  assert.deepEqual(asked, [2001, 2002, 2004])
  assert.equal(await e.run(wav(2001)), 'Whisper said this.')
  assert.equal(await e.run(wav(2002)), 'Jarvis.', 'his name is not lost')
  e.stop()
})
test('a crash or a hang goes to Whisper, and Apple is started again', async () => {
  const { e } = await make('fine', { timeoutMs: 400 })
  assert.equal(await e.run(wav(2003)), 'Whisper said this.')
  await e.run(wav(2000))
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(await e.run(wav(2000)), 'Open Spotify.')
  assert.equal(await e.run(wav(2005)), 'Whisper said this.', 'no answer in time')
  e.stop()
})
test('without Apple at all, Whisper does everything', async () => {
  for (const o of [{ enabled: false }, { program: '/nowhere' }]) {
    const { e } = await make('fine', o)
    assert.equal(await e.run(wav(2000)), 'Whisper said this.')
  }
  const { e } = await make('broken')
  for (let i = 0; i < 5; i++) assert.equal(await e.run(wav(2000)), 'Whisper said this.')
  e.stop()
})
test('a clip given up on is not passed to Whisper', async () => {
  const { e, asked } = await make()
  const stale = new AbortController()
  const job = e.run(wav(2001), stale.signal)
  stale.abort()
  await assert.rejects(job, /abort/i)
  assert.deepEqual(asked, [])
  e.stop()
})
test('full stops, doubts and the better of two', () => {
  assert.equal(finish('Jarvis, stop'), 'Jarvis, stop.')
  for (const t of ['What time is it?', 'Send a message to', 'milk, eggs and', 'first,', '']) assert.equal(finish(t), t)
  assert.equal(isSure('Hey Jarvis.', 1), false)
  assert.equal(isSure('Jarvis, stop.', 0.9), true)
  assert.equal(isSure('Stop.', 0.5), false)
  assert.equal(better('Jarvis, wake up.', 'Johnny, wake up.'), 'Jarvis, wake up.')
  assert.equal(better('Jarvis.', 'Jarvis, stop.'), 'Jarvis, stop.')
})
