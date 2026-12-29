import test from 'node:test'
import assert from 'node:assert/strict'
import { dropped, finished, heard, onPace, reached } from '../src/lib/pace.ts'

const told = []
onPace((s) => told.push(s))

test('a reply is timed from the end of speech, each stage once', () => {
  heard(1000, 1800)
  reached('asked', 1850)
  reached('claude', 2400)
  reached('claude', 2600)
  finished('voice', 'claude', 3000)
  assert.deepEqual(told.pop(), [['words', 800], ['asked', 850], ['claude', 1400], ['voice', 2000]])
  finished('voice', 'claude', 4000)
  assert.equal(told.length, 0, 'the second sentence is not another reply')
})
test('a greeting, or an answer that was dropped, is not a reply', () => {
  heard(1000, 1800)
  finished('voice', 'claude', 2000)
  dropped()
  reached('claude', 2100)
  finished('voice', 'claude', 2200)
  assert.equal(told.length, 0)
})
