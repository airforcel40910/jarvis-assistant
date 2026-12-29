/** Talking to mac/hands.swift, the program that works other apps' windows. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const HANDS = fileURLToPath(new URL('../mac/build/hands', import.meta.url))

/** The helper, started when first needed and again if it ever stops. */
export function createHelper(path = HANDS) {
  let child = null
  let next = 1
  const waiting = new Map()
  const start = () => {
    child = spawn(path, [], { stdio: ['pipe', 'pipe', 'ignore'] })
    const c = child
    createInterface({ input: c.stdout }).on('line', (line) => {
      try {
        const out = JSON.parse(line)
        waiting.get(out.id)?.resolve(out)
        waiting.delete(out.id)
      } catch {
        /* not an answer */
      }
    })
    const gone = () => {
      // One already replaced has nothing more to say about its successor's work.
      if (child !== c) return
      child = null
      for (const w of waiting.values()) w.reject(new Error('the part of Jarvis that works apps stopped'))
      waiting.clear()
    }
    c.on('error', gone)
    c.on('exit', gone)
    c.stdin.on('error', () => {})
  }
  return {
    ask(request, ms = 12_000) {
      if (!child) start()
      const id = next++
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id)
          child?.kill()
          reject(new Error('that app did not answer in time'))
        }, ms)
        const end = (f) => (v) => {
          clearTimeout(timer)
          f(v)
        }
        waiting.set(id, { resolve: end(resolve), reject: end(reject) })
        child.stdin.write(`${JSON.stringify({ ...request, id })}\n`)
      }).then((out) => {
        if (out.failed) throw new Error(out.failed)
        return out
      })
    },
    stop() {
      const c = child
      child = null
      for (const w of waiting.values()) w.reject(new Error('the part of Jarvis that works apps stopped'))
      waiting.clear()
      c?.kill()
    },
  }
}
