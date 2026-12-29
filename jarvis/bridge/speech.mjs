/**
 * Keeps the local voice (voice.mjs) and ears (ears.mjs) running, each in its
 * own process.
 *
 * Separate because the voice's phoneme library installs process-wide error
 * handlers that rethrow: inside the bridge, one bad sentence could end the
 * whole assistant. Out here it can only cost the voice or the hearing, and the
 * page then falls back to the browser's.
 */
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'

const MODELS = new URL('../models/onnx-community/', import.meta.url)
const TIMEOUT_MS = 20_000
const MAX_CRASHES = 3

export const localVoice = (opts) =>
  localWorker({
    name: 'voice',
    worker: new URL('./voice.mjs', import.meta.url),
    model: new URL('Kokoro-82M-v1.0-ONNX/onnx/model.onnx', MODELS),
    ...opts,
  })

export const localEars = (opts) =>
  localWorker({
    name: 'listening',
    worker: new URL('./ears.mjs', import.meta.url),
    model: new URL('whisper-small.en/onnx/encoder_model_quantized.onnx', MODELS),
    cancels: true,
    ...opts,
  })

export const localWho = (opts) =>
  localWorker({
    name: 'voice check',
    worker: new URL('./who.mjs', import.meta.url),
    model: new URL('wespeaker-voxceleb-resnet34-LM/onnx/model.onnx', MODELS),
    timeoutMs: 8000,
    ...opts,
  })

function localWorker({ name, worker, model, enabled = true, timeoutMs = TIMEOUT_MS, cancels = false }) {
  let child = null
  let ready = null
  let crashes = 0
  let nextId = 1
  const waiting = new Map()

  const available = () => enabled && crashes < MAX_CRASHES && existsSync(model)

  function start() {
    if (child) return ready
    const c = fork(worker, { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    child = c
    ready = new Promise((resolve, reject) => {
      c.on('message', (m) => {
        if (m.ready) return resolve()
        const job = waiting.get(m.id)
        if (!job) return
        waiting.delete(m.id)
        if (m.error) return job.reject(new Error(m.error))
        crashes = 0
        job.resolve(m.result)
      })
      const gone = (why) => {
        if (child !== c) return
        child = null
        crashes++
        const err = new Error(`local ${name} stopped (${why})`)
        console.warn(`[jarvis] ${err.message}${crashes >= MAX_CRASHES ? ` — using the browser's from here on` : ''}`)
        reject(err)
        for (const job of waiting.values()) job.reject(err)
        waiting.clear()
      }
      c.on('error', (err) => gone(err.message))
      c.on('exit', (code, signal) => gone(signal ?? code))
    })
    ready.catch(() => {})
    return ready
  }

  /** `signal` gives up on a job nobody wants any more, so the next need not wait for it. */
  async function run(input, signal) {
    if (!available()) throw new Error(`local ${name} unavailable`)
    signal?.throwIfAborted()
    let timer
    let id
    let drop
    const dropped = new Promise((_, reject) => {
      drop = () => {
        if (cancels && waiting.delete(id)) child?.send({ cancel: id }, () => {})
        reject(signal.reason)
      }
      signal?.addEventListener('abort', drop, { once: true })
    })
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        // Stuck rather than slow: end it, so the next sentence gets a fresh one.
        child?.kill('SIGKILL')
        reject(new Error(`local ${name} timed out`))
      }, timeoutMs)
    })
    const work = (async () => {
      await start()
      signal?.throwIfAborted()
      id = nextId++
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        child?.send({ id, input }, (err) => err && reject(err))
      })
    })()
    work.catch(() => {})
    try {
      return await Promise.race([work, late, dropped])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', drop)
    }
  }

  return {
    available,
    run,
    warm: () => available() && void start(),
    stop: () => {
      const c = child
      child = null
      c?.kill()
      for (const job of waiting.values()) job.reject(new Error(`local ${name} put to rest`))
      waiting.clear()
    },
  }
}
