/**
 * His entrance: a short clip that plays when he is woken after a shutdown.
 *
 * The clip is cut once, by scripts/entrance.mjs, from a music file the user
 * owns, and kept in ~/.jarvis with their other settings, never in this project.
 * The page plays it: see src/lib/entrance.ts. Without one he simply says hello.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

export const CLIP = join(homedir(), '.jarvis', 'entrance.wav')

/** The first `seconds` of a 16-bit WAV, with a short fade so it does not click. */
export function cut(wav, seconds, fade = 0.12) {
  if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file')
  let fmt, data
  for (let at = 12; at + 8 <= wav.length; ) {
    const id = wav.toString('latin1', at, at + 4), size = wav.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = wav.subarray(at + 8, at + 8 + size)
    if (id === 'data') { data = wav.subarray(at + 8, Math.min(wav.length, at + 8 + size)); break }
    at += 8 + size + (size % 2)
  }
  if (!fmt || !data || fmt.readUInt16LE(14) !== 16) throw new Error('not 16-bit sound')
  const channels = fmt.readUInt16LE(2), rate = fmt.readUInt32LE(4), frame = channels * 2
  const frames = Math.min(Math.floor(data.length / frame), Math.round(seconds * rate)), out = Buffer.from(data.subarray(0, frames * frame))
  const tail = Math.min(frames, Math.round(fade * rate))
  for (let f = frames - tail; f < frames; f++)
    for (let c = 0; c < channels; c++) {
      const at = f * frame + c * 2
      out.writeInt16LE(Math.round((out.readInt16LE(at) * (frames - 1 - f)) / tail), at)
    }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + out.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * frame, 28)
  head.writeUInt16LE(frame, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(out.length, 40)
  return Buffer.concat([head, out])
}
