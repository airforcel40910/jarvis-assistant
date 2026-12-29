import test from 'node:test'
import assert from 'node:assert/strict'
import { quickEnd } from '../src/lib/finished.ts'

test('a finished question is answered sooner than a finished order', () => {
  assert.equal(quickEnd("What's the weather tomorrow?"), 420)
  assert.equal(quickEnd('Jarvis, how much battery have I got left?'), 420)
  assert.equal(quickEnd('Open the calendar app.'), 520)
})

test('anything that may have more coming keeps the full wait', () => {
  for (const t of ["What's the weather in.", 'What is the.', 'Send a message to Tim.', 'Yes, that one is fine.', 'Volume up.', 'Jarvis.', 'Open Notes and.', 'Delete the second one.', 'What about the first,', ''])
    assert.equal(quickEnd(t), 0, t)
})
