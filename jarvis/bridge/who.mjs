/**
 * Whose voice is it? WeSpeaker ResNet34 (CC BY 4.0, github.com/wenet-e2e/wespeaker).
 *
 * Runs as a child process of the bridge (see speech.mjs) and never goes online.
 * Turns a clip into a voiceprint: 256 numbers that lie close together for one
 * person and far apart for two. The sound itself is not kept.
 */
import { fileURLToPath } from 'node:url'
import { AutoModel, AutoProcessor, env } from '@huggingface/transformers'
import { sessionOptions } from './cores.mjs'
import { deliver } from './deliver.mjs'
import { readWav } from './ears-text.mjs'
import { spoken, unit } from './voiceprint.mjs'

const NAME = 'onnx-community/wespeaker-voxceleb-resnet34-LM'
env.allowRemoteModels = false
env.localModelPath = fileURLToPath(new URL('../models/', import.meta.url))

export async function loadWho() {
  const [model, processor] = await Promise.all([
    AutoModel.from_pretrained(NAME, { dtype: 'fp32', device: 'cpu', session_options: sessionOptions() }),
    AutoProcessor.from_pretrained(NAME),
  ])
  return async (pcm) => {
    const { samples, seconds, level } = spoken(pcm)
    if (seconds < 0.25) return { seconds, level, print: null }
    const out = await model(await processor(samples))
    return { seconds, level, print: unit(Object.values(out)[0].data) }
  }
}

if (process.send) {
  process.on('disconnect', () => process.exit(0))
  const who = await loadWho()
  await who(Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 20) / 4)) // the first run is slower
  let last = Promise.resolve()
  process.on('message', ({ id, input }) => {
    last = last.then(async () => {
      try {
        await deliver({ id, result: await who(readWav(Buffer.from(input))) })
      } catch (err) {
        await deliver({ id, error: String(err?.message ?? err) })
      }
    })
  })
  process.send({ ready: true })
}
