import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanTranscript, readWav, tooQuiet } from '../bridge/ears-text.mjs'

const wav = (samples, rate = 16000) => {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((x, i) => b.writeInt16LE(x, 44 + i * 2))
  return b
}
test('reads the audio the page sends and refuses anything else', () => {
  assert.deepEqual([...readWav(wav([0, 16384, -16384]))], [0, 0.5, -0.5])
  assert.throws(() => readWav(wav([1], 48000)), /16kHz/)
  assert.throws(() => readWav(Buffer.alloc(100)), /not a WAV/)
})
test('invented words and sound descriptions are dropped, real words kept', () => {
  for (const t of [' (water running)', ' [BLANK_AUDIO]', ' you', ' You.', ' ...', '♪ ♪']) assert.equal(cleanTranscript(t), '')
  assert.equal(cleanTranscript(' Hey Jarvis. (laughs) Stop.'), 'Hey Jarvis. Stop.')
  assert.equal(cleanTranscript(' Thank you.'), 'Thank you.')
})
test('silence is never sent to the model', () => {
  assert.equal(tooQuiet(new Float32Array(32000)), true)
  const quietThenSpeech = new Float32Array(32000)
  quietThenSpeech.fill(0.05, 28000, 31000)
  assert.equal(tooQuiet(quietThenSpeech), false)
})

test('film-subtitle nonsense heard in noise is dropped, real words are not', () => {
  for (const t of ['Thanks for watching!', 'Thank you for watching.', 'Please subscribe.', 'Subtitles by the Amara.org community']) assert.equal(cleanTranscript(t), '', t)
  for (const t of ['Thank you.', 'Thanks for that, what is next?', 'Find the subscribe button.']) assert.equal(cleanTranscript(t), t)
})
