import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localEars, localVoice } from '../bridge/speech.mjs'

const file = join(mkdtempSync(join(tmpdir(), 'jarvis-ears-')), 'worker.mjs')
writeFileSync(file, `
process.on('disconnect', () => process.exit(0))
const seen = []
process.on('message', (m) => {
  seen.push(m.cancel !== undefined ? 'cancel' : m.input)
  if (m.input === 'seen') process.send({ id: m.id, result: seen.join() })
})
process.send({ ready: true })
`)
const at = pathToFileURL(file)

test('a guess that is out of date is given up at once, and the ears are told', async () => {
  const e = localEars({ worker: at, model: at })
  const stale = new AbortController()
  const guess = e.run('guess', stale.signal)
  setTimeout(() => stale.abort(), 300)
  await assert.rejects(guess, /abort/i)
  assert.equal(await e.run('seen'), 'guess,cancel,seen')
  await assert.rejects(e.run('never', stale.signal), /abort/i)
  assert.equal(await e.run('seen'), 'guess,cancel,seen,seen')
  e.stop()
})
test('a worker that cannot cancel is never sent a cancellation', async () => {
  const v = localVoice({ worker: at, model: at })
  const stale = new AbortController()
  const job = v.run('guess', stale.signal)
  setTimeout(() => stale.abort(), 300)
  await assert.rejects(job, /abort/i)
  assert.equal(await v.run('seen'), 'guess,seen')
  v.stop()
})
