/**
 * Cut his entrance from a music file you own:
 *   node scripts/entrance.mjs <file> <seconds> [output.wav]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CLIP, cut } from '../bridge/riff.mjs'

const [file, length, to = CLIP] = process.argv.slice(2), seconds = Number(length)
if (!file || !(seconds > 0 && seconds <= 30)) {
  console.error('node scripts/entrance.mjs <file> <seconds, up to 30> [output.wav]')
  process.exit(1)
}
const work = mkdtempSync(join(tmpdir(), 'jarvis-entrance-'))
try {
  execFileSync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16', file, join(work, 'all.wav')])
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, cut(readFileSync(join(work, 'all.wav')), seconds), { mode: 0o600 })
  console.log(`Kept the first ${seconds} seconds.`)
} finally {
  rmSync(work, { recursive: true })
}
