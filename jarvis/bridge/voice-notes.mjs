/**
 * How each voice he heard compared with the one he knows, kept across restarts.
 * When somebody says he did not listen, this is what says why.
 */
import { appendFile, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const MOST = 200_000

export function createNotes(file, now = () => new Date()) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const all = readFileSync(file, 'utf8')
    if (all.length > MOST) writeFileSync(file, all.slice(all.indexOf('\n', all.length - MOST / 2) + 1), { mode: 0o600 })
  } catch {
    /* none yet */
  }
  return (place, what, score, seconds) => {
    const at = now()
    const stamp = new Date(at - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    appendFile(file, `${stamp} ${place === 'phone' ? 'phone' : 'mac'} ${what} ${score.toFixed(2)} ${seconds.toFixed(1)}s\n`, { mode: 0o600 }, () => {})
  }
}
