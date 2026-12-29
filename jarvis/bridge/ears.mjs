/**
 * Speech to text, on this machine: Whisper small.en (Apache-2.0).
 *
 * Runs as a child process of the bridge (see speech.mjs) and never goes online.
 *
 * HINT matters more than the model does. "Jarvis" is rare enough that Whisper
 * writes Javis, Jovis or "John, this"; told to expect it, the same model caught
 * the name 40 times out of 40 in testing with no false wakes in 60 other clips.
 */
import { fileURLToPath } from 'node:url'
import { env, pipeline } from '@huggingface/transformers'
import { sessionOptions } from './cores.mjs'
import { deliver } from './deliver.mjs'
import { cleanTranscript, readWav, tooQuiet } from './ears-text.mjs'

const HINT = ' Hey Jarvis. Jarvis, play some music.'
// Special tokens of Whisper's English-only models.
const PREVIOUS = 50360
const START = 50257
const NO_TIMESTAMPS = 50362

env.allowRemoteModels = false
env.localModelPath = fileURLToPath(new URL('../models/', import.meta.url))

async function loadEars() {
  const p = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-small.en', {
    dtype: 'q8',
    device: 'cpu',
    session_options: sessionOptions(),
  })
  const prompt = [PREVIOUS, ...p.tokenizer.encode(HINT, { add_special_tokens: false }), START, NO_TIMESTAMPS]
  /** `unwanted` is asked between steps; once true the words are not worth finishing. */
  return async (pcm, unwanted = () => false) => {
    const { input_features } = await p.processor(pcm)
    // Whisper's generate ignores stopping_criteria, but it does call this after every word.
    const put = () => {
      if (unwanted()) throw new Error('no longer wanted')
    }
    put()
    const out = await p.model.generate({
      inputs: input_features,
      decoder_input_ids: prompt,
      max_new_tokens: 160,
      streamer: { put, end() {} },
    })
    const ids = out.tolist()[0].map(Number).slice(prompt.length)
    return cleanTranscript(p.tokenizer.decode(ids, { skip_special_tokens: true }))
  }
}

process.on('disconnect', () => process.exit(0))
const hear = await loadEars()
await hear(new Float32Array(16000)) // the first run is slower; spend it now
let last = Promise.resolve()
/** Jobs not yet finished, and those of them nobody is waiting for any more. */
const open = new Set()
const cancelled = new Set()
process.on('message', ({ id, input, cancel }) => {
  if (cancel !== undefined) {
    if (open.has(cancel)) cancelled.add(cancel)
    return
  }
  open.add(id)
  last = last.then(async () => {
    try {
      // The model holds this thread, so a cancellation may still be at the door.
      await new Promise((r) => setImmediate(r))
      if (cancelled.has(id)) return
      const pcm = readWav(Buffer.from(input))
      await deliver({ id, result: tooQuiet(pcm) ? '' : await hear(pcm, () => cancelled.has(id)) })
    } catch (err) {
      if (!cancelled.has(id)) await deliver({ id, error: String(err?.message ?? err) })
    } finally {
      open.delete(id)
      cancelled.delete(id)
    }
  })
})
process.send({ ready: true })
