import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNotes } from '../bridge/voice-notes.mjs'

test('scores are kept across restarts, for this user alone, and never grow without end', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'notes-')), 'voice-scores.log')
  createNotes(file)('phone', 'known', 0.512, 1.24)
  await new Promise((r) => setTimeout(r, 50))
  createNotes(file)(null, 'not known', 0.4, 2)
  await new Promise((r) => setTimeout(r, 50))
  const lines = readFileSync(file, 'utf8').trim().split('\n')
  assert.match(lines[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d phone known 0\.51 1\.2s$/)
  assert.match(lines[1], / mac not known 0\.40 2\.0s$/)
  assert.equal(statSync(file).mode & 0o077, 0)
  writeFileSync(file, 'x'.repeat(99) + '\n' + ('y'.repeat(99) + '\n').repeat(2500))
  createNotes(file)
  assert.ok(statSync(file).size <= 100_100)
})
