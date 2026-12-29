import test from 'node:test'
import assert from 'node:assert/strict'
import { cut } from '../bridge/riff.mjs'
import { raised, sounding, timeline, under } from '../src/lib/cue.ts'

const tone = (seconds, rate = 1000) => {
  const b = Buffer.alloc(44 + seconds * rate * 4)
  b.write('RIFF', 0); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40)
  for (let i = 44; i < b.length; i += 2) b.writeInt16LE(8000, i)
  return b
}
test('the clip is the length asked for and ends in silence', () => {
  const c = cut(tone(10), 3)
  assert.equal(c.readUInt32LE(40), 3 * 1000 * 4)
  assert.equal(c.length, 44 + 12_000)
  assert.equal(c.readInt16LE(44), 8000)
  assert.equal(c.readInt16LE(c.length - 2), 0)
  assert.equal(cut(tone(1), 5).readUInt32LE(40), 4000)
  assert.throws(() => cut(Buffer.from('nothing like a sound file at all'), 1))
})
test('he speaks at seven seconds, and the music fades for three and ends two after his last word', () => {
  const t = timeline({ from: 0.1, to: 1.3 }, 16)
  assert.equal(t.speaks, 7)
  assert.ok(Math.abs(t.spoken - 8.2) < 1e-9 && Math.abs(t.ends - 10.2) < 1e-9 && Math.abs(t.ends - t.fades - 3) < 1e-9)
  // A voice that is late is not cut off, nor played in the past.
  assert.equal(timeline({ from: 0, to: 1 }, 16, 8).speaks, 8)
  assert.equal(timeline({ from: 0, to: 1 }, 9, 0).ends, 9)
})
test('silence around his words does not count', () => {
  const s = new Float32Array(1000)
  for (let i = 200; i < 700; i++) s[i] = 0.5
  assert.deepEqual(sounding(s, 1000), { from: 0.2, to: 0.7 })
})
test('the music stays audible but below him', () => {
  for (const [v, m] of [[0.1, 0.3], [0.05, 0.3], [0.3, 0.3], [0, 0.3]]) assert.ok(under(v, m) >= 0.2 && under(v, m) <= 0.6)
  assert.ok(under(0.1, 0.3) * 0.3 < 0.1)
  assert.ok(raised(0.4) * 0.4 <= 0.9 && raised(0.8) * 0.8 <= 0.9 && raised(1) === 1)
})
