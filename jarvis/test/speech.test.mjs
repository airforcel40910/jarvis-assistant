import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localVoice } from '../bridge/speech.mjs'

const dir = mkdtempSync(join(tmpdir(), 'jarvis-voice-'))
const file = join(dir, 'worker.mjs')
writeFileSync(file, `
process.on('disconnect', () => process.exit(0))
process.on('message', ({ id, input: text }) => {
  if (text === 'crash') process.exit(3)
  if (text === 'hang') return
  if (text === 'bad') return process.send({ id, error: 'nope' })
  process.send({ id, result: Buffer.from(text) })
})
process.send({ ready: true })
`)
const make = (o) => localVoice({ worker: pathToFileURL(file), model: pathToFileURL(file), ...o })

test('answers each request with its own audio', async () => {
  const v = make()
  const got = await Promise.all(['one', 'two'].map((t) => v.run(t)))
  assert.deepEqual(got.map((b) => Buffer.from(b).toString()), ['one', 'two'])
  v.stop()
})
test('is unavailable without the model, or when switched off', async () => {
  const v = make({ model: pathToFileURL(join(dir, 'missing')) })
  assert.equal(v.available(), false)
  await assert.rejects(v.run('x'))
  assert.equal(make({ enabled: false }).available(), false)
})
test('one bad sentence does not stop the next', async () => {
  const v = make()
  await assert.rejects(v.run('bad'), /nope/)
  assert.equal(Buffer.from(await v.run('fine')).toString(), 'fine')
  v.stop()
})
test('a crash rejects, restarts, and gives up after three in a row', async () => {
  const v = make()
  await assert.rejects(v.run('crash'))
  assert.equal(Buffer.from(await v.run('back')).toString(), 'back')
  for (let i = 0; i < 3; i++) await assert.rejects(v.run('crash'))
  assert.equal(v.available(), false)
})
test('a stuck voice times out and recovers', async () => {
  const v = make({ timeoutMs: 1500 })
  await assert.rejects(v.run('hang'), /timed out|stopped/)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(Buffer.from(await v.run('ok')).toString(), 'ok')
  v.stop()
})
