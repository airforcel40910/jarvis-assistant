/**
 * The fast half of his voice: the model running on Apple's own chips
 * (mac/voice.swift), a tenth to a quarter of a second a sentence instead of
 * four to ten tenths.
 *
 * `run` gives the samples, or null for "use the other one": while it is
 * starting, for a sentence too long for it, or if it is missing or broken.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const PROGRAM = fileURLToPath(new URL('../mac/build/voice', import.meta.url))
const MODELS = fileURLToPath(new URL('../models/kokoro-coreml', import.meta.url))
/** The most sounds it takes at once. */
const MAX_SOUNDS = 128
const MAX_FAILURES = 3

export function quickVoice({
  program = PROGRAM,
  args = [MODELS, `${MODELS}/compiled`],
  enabled = process.env.JARVIS_QUICK_VOICE !== '0',
  timeoutMs = 2000,
} = {}) {
  let child = null
  let ready = false
  let failures = 0
  let next = 1
  let job = null

  const usable = () => enabled && failures < MAX_FAILURES && existsSync(program) && existsSync(args[0])

  function start() {
    if (child || !usable()) return
    const c = spawn(program, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    child = c
    ready = false
    let got = []
    let size = 0
    c.stdout.on('data', (d) => {
      got.push(d)
      size += d.length
      if (size < 8) return
      let all = got.length > 1 ? Buffer.concat(got) : got[0]
      while (all.length >= 8) {
        const id = all.readInt32LE(0)
        const n = all.readInt32LE(4)
        const end = 8 + Math.max(0, n) * 4
        if (all.length < end) break
        if (id === 0) ready = true
        // Copied out, because floats must start on a multiple of four.
        else if (job?.id === id) job.done(n > 0 ? new Float32Array(new Uint8Array(all.subarray(8, end)).buffer) : null)
        all = all.subarray(end)
      }
      got = [all]
      size = all.length
    })
    const gone = () => {
      if (child !== c) return
      child = null
      ready = false
      failures++
      job?.done(null)
    }
    c.on('error', gone)
    c.on('exit', gone)
    c.stdin.on('error', () => {})
  }

  return {
    start,
    ready: () => ready,
    stop() {
      const c = child
      child = null
      ready = false
      c?.kill()
      job?.done(null)
    },
    /** One at a time; the voice never asks for two. */
    async run(sounds, style, speed) {
      start()
      if (!ready || job || sounds.length > MAX_SOUNDS) return null
      const id = next++
      const head = Buffer.alloc(12)
      head.writeInt32LE(id, 0)
      head.writeInt32LE(sounds.length, 4)
      head.writeFloatLE(speed, 8)
      const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
      let timer
      try {
        const pcm = await new Promise((done) => {
          job = { id, done }
          // Stuck rather than slow: end it, and the next sentence starts a fresh one.
          timer = setTimeout(() => (child?.kill('SIGKILL'), done(null)), timeoutMs)
          child.stdin.write(Buffer.concat([head, bytes(sounds), bytes(style)]))
        })
        if (pcm) failures = 0
        return pcm
      } finally {
        clearTimeout(timer)
        job = null
      }
    },
  }
}
