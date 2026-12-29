import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { quickVoice } from '../bridge/quick-voice.mjs'

/** A stand-in for mac/build/voice: answers with the speed, the first sound and the first style number. */
const FAKE = `
let b = Buffer.alloc(0)
const reply = (id, a) => { const h = Buffer.alloc(8); h.writeInt32LE(id, 0); h.writeInt32LE(a ? a.length : -1, 4); process.stdout.write(h.subarray(0, 5)); setTimeout(() => process.stdout.write(Buffer.concat([h.subarray(5), a ? Buffer.from(Float32Array.from(a).buffer) : Buffer.alloc(0)])), 5) }
reply(0, [])
process.stdin.on('data', (d) => { b = Buffer.concat([b, d]); const n = b.readInt32LE(4); if (b.length < 12 + n * 4 + 1024) return
  const id = b.readInt32LE(0), first = b.readInt32LE(12); const a = [b.readFloatLE(8), first, b.readFloatLE(12 + n * 4)]; b = b.subarray(12 + n * 4 + 1024)
  if (first === 666) process.exit(1); if (first === 777) return; reply(id, first === 555 ? null : a) })`
const made = (opts) => {
  const f = join(mkdtempSync(join(tmpdir(), 'voice-')), 'fake.cjs')
  writeFileSync(f, FAKE)
  return quickVoice({ program: process.execPath, args: [f], enabled: true, timeoutMs: 300, ...opts })
}
const style = new Float32Array(256).fill(0.25)
const up = async (v) => { v.start(); for (let i = 0; i < 200 && !v.ready(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(v.ready()) }

test('it sends the sounds, voice and speed, and brings back the samples', async () => {
  const v = made()
  assert.equal(await v.run(Int32Array.of(0, 5, 0), style, 1), null, 'still starting: the other voice speaks')
  await up(v)
  assert.deepEqual([...(await v.run(Int32Array.of(7, 5, 0), style, 1.5))], [1.5, 7, 0.25])
  assert.deepEqual([...(await v.run(Int32Array.of(9), style, 0.5))], [0.5, 9, 0.25])
  v.stop()
})

test('whatever it cannot do is left to the other voice', async () => {
  const v = made()
  await up(v)
  assert.equal(await v.run(new Int32Array(129), style, 1), null, 'too long')
  assert.equal(await v.run(Int32Array.of(555), style, 1), null, 'it said no')
  assert.equal(await v.run(Int32Array.of(777), style, 1), null, 'stuck')
  await up(v)
  assert.equal(await v.run(Int32Array.of(666), style, 1), null, 'it stopped')
  await up(v)
  assert.equal((await v.run(Int32Array.of(8), style, 1)).length, 3, 'and it comes back')
  v.stop()
  const none = quickVoice({ program: '/nowhere', enabled: true })
  assert.equal(await none.run(Int32Array.of(1), style, 1), null)
})
