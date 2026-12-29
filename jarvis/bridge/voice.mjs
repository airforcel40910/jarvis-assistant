/**
 * JARVIS's own voice, made on this machine.
 *
 * Kokoro (82M, Apache-2.0) with some of its British voices blended, dropped
 * a little in pitch, then given a faint metallic room. Chosen by ear; the
 * numbers in VOICE are the choice, so change them there.
 *
 * Runs as a child process of the bridge (see speech.mjs) and never goes online.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AutoTokenizer, env, StyleTextToSpeech2Model, Tensor } from '@huggingface/transformers'
import { KokoroTTS } from 'kokoro-js'
import { sessionOptions } from './cores.mjs'
import { deliver } from './deliver.mjs'
import { quickVoice } from './quick-voice.mjs'

export const VOICE = {
  /** How much of each British voice. Together they make 1. */
  blend: { george: 0.7, daniel: 0.3 },
  /** Below 1 is deeper, and a little slower with it. */
  depth: 0.98,
  speed: 1.034,
  gain: 0.75,
  /** Seconds of quiet before and after each sentence. Together, the pause between two. */
  before: 0.08,
  after: 0.83,
  /** ...and after a clause whose sentence carries on in the next clip. */
  comma: 0.14,
}
const RATE = 24000
/** The fast one makes the same sounds a little quieter; this evens them up. */
const QUICK_GAIN = 1.435
/** The model takes about 510 phonemes at once and silently drops the rest. */
const MAX_CHARS = 280

env.allowRemoteModels = false
env.localModelPath = fileURLToPath(new URL('../models/', import.meta.url))

function loadStyle(name) {
  const b = readFileSync(new URL(`../node_modules/kokoro-js/voices/bm_${name}.bin`, import.meta.url))
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
}

/** Break an over-long sentence at commas, or failing that at spaces. */
export function pieces(text, max = MAX_CHARS) {
  const out = []
  let rest = text.trim()
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf('. '))
    const space = head.lastIndexOf(' ')
    const at = comma > max / 3 ? comma + 1 : space > 0 ? space : max
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** Resample so the pitch moves by `depth` (cubic interpolation). */
function deepen(pcm, depth) {
  const out = new Float32Array(Math.floor((pcm.length - 1) / depth))
  for (let i = 0; i < out.length; i++) {
    const p = i * depth, j = Math.floor(p), f = p - j
    const a = pcm[j - 1] ?? 0, b = pcm[j], c = pcm[j + 1] ?? 0, d = pcm[j + 2] ?? 0
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
  }
  return out
}

/**
 * Replace the silence the model leaves around a sentence (over a second of it)
 * with exactly the pause we want. Works on the speech itself, with a little
 * margin, so soft first and last sounds are not clipped.
 */
export function pace(pcm, before = VOICE.before, after = VOICE.after) {
  const w = RATE / 100
  const loud = []
  for (let at = 0; at + w <= pcm.length; at += w) {
    let sum = 0
    for (let i = at; i < at + w; i++) sum += pcm[i] * pcm[i]
    loud.push(Math.sqrt(sum / w))
  }
  const floor = Math.max(...loud) * 0.015
  const first = loud.findIndex((x) => x > floor)
  const last = loud.findLastIndex((x) => x > floor)
  if (first < 0) return pcm
  const lead = Math.round(RATE * before)
  const from = first * w - lead
  const out = new Float32Array((last + 1) * w - from + Math.round(RATE * after))
  for (let i = 0; i < out.length; i++) out[i] = pcm[from + i] ?? 0
  return out
}

/** Less boom, close metallic reflections, a faint tail. */
function room(dry) {
  const n = dry.length
  const hp = new Float32Array(n)
  const k = Math.exp((-2 * Math.PI * 90) / RATE)
  for (let i = 0, x1 = 0, y = 0; i < n; i++) {
    const x = dry[i] ?? 0
    y = k * (y + x - x1)
    x1 = x
    hp[i] = y
  }
  const out = Float32Array.from(hp)
  for (const [ms, g] of [[7, 0.2], [11.3, -0.13], [17.9, 0.1], [29, 0.07]]) {
    const d = Math.round((ms * RATE) / 1000)
    for (let i = d; i < n; i++) out[i] += g * hp[i - d]
  }
  for (const [ms, g] of [[37.1, 0.72], [41.3, 0.7], [47.9, 0.67]]) {
    const d = Math.round((ms * RATE) / 1000)
    const c = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      c[i] = hp[i] + (i >= d ? g * c[i - d] : 0)
      if (i >= d) out[i] += 0.035 * c[i - d]
    }
  }
  // Ease the last 60ms to silence so the clip never ends on a click.
  const fade = Math.round(RATE * 0.06)
  for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade
  return out
}

function wav(pcm) {
  let peak = 0
  for (const x of pcm) peak = Math.max(peak, Math.abs(x))
  // Fixed gain, so sentences keep their relative loudness; only capped to avoid clipping.
  const gain = Math.min(VOICE.gain, 0.95 / (peak || 1))
  const b = Buffer.alloc(44 + pcm.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + pcm.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(RATE, 24)
  b.writeUInt32LE(RATE * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(pcm.length * 2, 40)
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.round(pcm[i] * gain * 32767), 44 + i * 2)
  return b
}

/**
 * The same model twice: `quick` on Apple's chips, and this one on the processor
 * for whenever that is missing, still starting, or handed too long a sentence.
 */
export async function loadVoice({ quick = quickVoice() } = {}) {
  quick.start()
  // KokoroTTS.from_pretrained does the same, but takes no session options.
  const id = 'onnx-community/Kokoro-82M-v1.0-ONNX'
  const tts = new KokoroTTS(
    await StyleTextToSpeech2Model.from_pretrained(id, {
      dtype: 'fp32',
      device: 'cpu',
      session_options: sessionOptions(),
    }),
    await AutoTokenizer.from_pretrained(id),
  )
  const mix = Object.entries(VOICE.blend).map(([name, share]) => ({ of: loadStyle(name), share }))
  const style = mix[0].of.map((_, i) => mix.reduce((sum, v) => sum + v.of[i] * v.share, 0))
  // The library wants a voice's name, which only tells it to read as British.
  const named = `bm_${Object.keys(VOICE.blend)[0]}`

  // The library's own method, but with our blended style in place of a named one.
  tts.generate_from_ids = async (ids, { speed }) => {
    const at = 256 * Math.min(Math.max(ids.dims.at(-1) - 2, 0), 509)
    const soon = await quick.run(Int32Array.from(ids.data, Number), style.slice(at, at + 256), speed)
    if (soon) return soon.map((x) => x * QUICK_GAIN)
    const { waveform } = await tts.model({
      input_ids: ids,
      style: new Tensor('float32', style.slice(at, at + 256), [1, 256]),
      speed: new Tensor('float32', [speed], [1]),
    })
    return waveform.data
  }

  return async ({ text, joins = false }) => {
    const parts = []
    for (const p of pieces(text)) {
      parts.push(deepen(await tts.generate(p, { voice: named, speed: VOICE.speed }), VOICE.depth))
    }
    const dry = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) {
      dry.set(p, at)
      at += p.length
    }
    return wav(room(pace(dry, VOICE.before, joins ? VOICE.comma : VOICE.after)))
  }
}

// Started by speech.mjs: answer { id, input } with { id, result } or { id, error }.
if (process.send) {
  process.on('disconnect', () => process.exit(0))
  const say = await loadVoice()
  await say({ text: 'Ready.' }) // the first run is slower; spend it before anyone is waiting
  let last = Promise.resolve()
  process.on('message', ({ id, input }) => {
    last = last.then(async () => {
      try {
        await deliver({ id, result: await say(input) })
      } catch (err) {
        await deliver({ id, error: String(err?.message ?? err) })
      }
    })
  })
  process.send({ ready: true })
}
