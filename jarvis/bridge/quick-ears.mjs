/**
 * The fast ears: the recogniser built into macOS 26 (mac/ears.swift), with
 * Whisper asked again whenever Apple is unsure.
 *
 * On 160 clips of made-up voices, half of them over people talking, Apple took
 * an eighth of a second to Whisper's eight tenths and knew his name every time,
 * but got more words wrong. Its own doubts point at most of those. If it is
 * missing or keeps failing, everything goes to Whisper, as it always did.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { better, cleanTranscript, finish, isSure, readWav, tooQuiet } from './ears-text.mjs'

const PROGRAM = fileURLToPath(new URL('../mac/build/ears', import.meta.url))
const MAX_FAILURES = 3

export function quickEars(whisper, { program = PROGRAM, args = [], enabled = true, timeoutMs = 3000, familiar = () => false } = {}) {
  let child = null
  let ready = false
  let failures = 0
  let next = 1
  const waiting = new Map()

  const usable = () => enabled && failures < MAX_FAILURES && existsSync(program)

  function failed(why) {
    failures++
    console.warn(`[jarvis] Apple listening: ${why}${failures >= MAX_FAILURES ? ' — using Whisper alone from here on' : ''}`)
  }

  function start() {
    if (child || !usable()) return
    const c = spawn(program, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    child = c
    ready = false
    let why = 'stopped'
    createInterface({ input: c.stdout }).on('line', (line) => {
      let m
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.ready) {
        ready = true
        console.log('[jarvis] listening with Apple’s recogniser, Whisper for what it is unsure of')
      } else if (m.id === undefined) why = m.failed
      else {
        const job = waiting.get(m.id)
        waiting.delete(m.id)
        if (m.failed) job?.reject(new Error(m.failed))
        else job?.resolve(m)
      }
    })
    const gone = (reason) => {
      if (child !== c) return
      child = null
      ready = false
      failed(reason)
      for (const job of waiting.values()) job.reject(new Error('stopped'))
      waiting.clear()
    }
    c.on('error', (err) => gone(err.message))
    c.on('exit', () => gone(why))
    c.stdin.on('error', () => {})
  }

  async function ask(pcm) {
    const id = next++
    const sound = Buffer.alloc(8 + pcm.length * 2)
    sound.writeUInt32LE(id, 0)
    sound.writeUInt32LE(pcm.length * 2, 4)
    for (let i = 0; i < pcm.length; i++) sound.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 8 + i * 2)
    let timer
    try {
      const got = await new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        // Stuck rather than slow: end it, and the next clip starts a fresh one.
        timer = setTimeout(() => (child?.kill('SIGKILL'), reject(new Error('no answer in time'))), timeoutMs)
        child.stdin.write(sound)
      })
      failures = 0
      return got
    } finally {
      clearTimeout(timer)
      waiting.delete(id)
    }
  }

  return {
    available: () => whisper.available(),
    warm() {
      whisper.warm()
      start()
    },
    stop() {
      const c = child
      child = null
      c?.kill()
      for (const job of waiting.values()) job.reject(new Error('put to rest'))
      waiting.clear()
      whisper.stop()
    },
    async run(wav, signal) {
      start()
      if (!ready) return whisper.run(wav, signal)
      const pcm = readWav(Buffer.from(wav))
      if (tooQuiet(pcm)) return ''
      let apple = ''
      try {
        const got = await ask(pcm)
        apple = finish(cleanTranscript(got.text))
        signal?.throwIfAborted()
        // Words that come out as a whole everyday command were hardly misheard into one.
        if (isSure(apple, got.sure) || familiar(apple)) return apple
      } catch {
        signal?.throwIfAborted() // otherwise Whisper has it
      }
      return better(apple, await whisper.run(wav, signal))
    },
  }
}
