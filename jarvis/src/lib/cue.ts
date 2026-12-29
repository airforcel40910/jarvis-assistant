/** When everything happens in his entrance. See entrance.ts, which plays it. */

/** Seconds into the music at which his first word is heard. */
export const SPEAKS_AT = 7
/** The music ends this long after his last word, having faded for this long. */
const LINGERS = 2
const FADE = 3
/** How quickly it makes room for him. */
export const DIP = 0.4

/** Where the sound in a clip begins and ends, leaving out silence at each end. */
export function sounding(samples: Float32Array, rate: number): { from: number; to: number } {
  let peak = 0
  for (const v of samples) peak = Math.max(peak, Math.abs(v))
  const heard = peak * 0.03
  let a = 0
  let b = samples.length - 1
  while (a < b && Math.abs(samples[a]) < heard) a++
  while (b > a && Math.abs(samples[b]) < heard) b--
  return { from: a / rate, to: (b + 1) / rate }
}

export const rms = (s: Float32Array, from: number, to: number) => {
  let e = 0
  for (let i = from; i < to; i++) e += s[i] * s[i]
  return Math.sqrt(e / Math.max(1, to - from))
}

/** All in seconds from the first note. `ready` is when his voice could be had. */
export function timeline(words: { from: number; to: number }, music: number, ready = 0) {
  const speaks = Math.max(SPEAKS_AT, ready)
  const spoken = speaks + words.to - words.from
  const ends = Math.min(music, spoken + LINGERS)
  return { speaks, spoken, fades: Math.max(speaks, ends - FADE), ends }
}

/** His voice is raised a little over the music, as far as it can go cleanly. */
export const raised = (peak: number) => Math.max(1, Math.min(1.7, 0.9 / Math.max(peak, 1e-4)))

/** How loud the music stays under him: plainly there, and a little below his voice. */
export const under = (voice: number, music: number) => Math.min(0.6, Math.max(0.2, (0.7 * voice) / Math.max(music, 1e-4)))
