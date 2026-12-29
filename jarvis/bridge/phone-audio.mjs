/**
 * Telephone sound. A phone line carries 8,000 samples a second, squeezed into
 * one byte each (mu-law); his ears want 16kHz and his voice comes out at 24kHz.
 */

export const LINE = 8000
/** The line is sent and received in pieces this long. */
export const FRAME_MS = 20
export const FRAME = (LINE * FRAME_MS) / 1000

const BIAS = 0x84
const CLIP = 32635

const DECODE = Float32Array.from({ length: 256 }, (_, byte) => {
  const u = ~byte & 0xff
  const size = (((u & 0x0f) << 3) + BIAS) << ((u >> 4) & 7)
  return ((u & 0x80 ? BIAS - size : size - BIAS) || 0) / 32768
})

export const fromMulaw = (bytes) => Float32Array.from(bytes, (b) => DECODE[b])

export function toMulaw(samples) {
  const out = Buffer.alloc(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767)
    const size = Math.min(CLIP, Math.abs(s)) + BIAS
    const exponent = Math.max(0, 31 - Math.clz32(size) - 7)
    out[i] = ~((s < 0 ? 0x80 : 0) | (exponent << 4) | ((size >> (exponent + 3)) & 0x0f)) & 0xff
  }
  return out
}

/** A low-pass filter: `cut` is a fraction of the sample rate. */
function lowPass(cut, taps) {
  const mid = (taps - 1) / 2
  const f = Float64Array.from({ length: taps }, (_, i) => {
    const x = i - mid
    const sinc = x === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * x) / (Math.PI * x)
    return sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)))
  })
  const sum = f.reduce((a, b) => a + b, 0)
  return f.map((v) => v / sum)
}

const UP = lowPass(3700 / 16000, 63)
const DOWN = lowPass(3500 / 24000, 95)

function filtered(samples, at, f) {
  const mid = (f.length - 1) / 2
  let sum = 0
  for (let k = 0; k < f.length; k++) sum += (samples[at + k - mid] ?? 0) * f[k]
  return sum
}

/** 8kHz from the line to the 16kHz his ears want. */
export function up(samples) {
  const wide = new Float32Array(samples.length * 2)
  for (let i = 0; i < samples.length; i++) wide[i * 2] = samples[i] * 2
  return Float32Array.from(wide, (_, i) => filtered(wide, i, UP))
}

/** 24kHz from his voice to the 8kHz the line carries. */
export function down(samples) {
  return Float32Array.from({ length: Math.floor(samples.length / 3) }, (_, i) => filtered(samples, i * 3, DOWN))
}

export function rms(samples) {
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / Math.max(1, samples.length))
}

export function toWav(samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + samples.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  }
  return b
}

/** Samples and rate of a mono 16-bit WAV. */
export function readWav(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF') throw new Error('not a WAV file')
  let rate = 0
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4)
    const size = b.readUInt32LE(at + 4)
    const from = at + 8
    if (id === 'fmt ') {
      if (b.readUInt16LE(from + 2) !== 1 || b.readUInt16LE(from + 14) !== 16) throw new Error('expected mono 16-bit audio')
      rate = b.readUInt32LE(from + 4)
    }
    if (id === 'data') {
      const n = Math.min(size, b.length - from) >> 1
      return { rate, samples: Float32Array.from({ length: n }, (_, i) => b.readInt16LE(from + i * 2) / 32768) }
    }
    at = from + size + (size & 1)
  }
  throw new Error('no audio in the WAV file')
}

/** What was said on the line, as his ears want it: 16kHz, at a steady loudness. */
export function forEars(samples, rate = LINE) {
  const w = rate / 10
  let loud = 0
  for (let at = 0; at + w <= samples.length; at += w) loud = Math.max(loud, rms(samples.subarray(at, at + w)))
  const raise = loud > 0 ? Math.min(20, Math.max(1, 0.08 / loud)) : 1
  return toWav((rate === LINE ? up(samples) : samples).map((s) => s * raise), 16000)
}

/** What his voice made, as the line wants it. */
export function forLine(wav) {
  const { rate, samples } = readWav(wav)
  if (rate !== 24000) throw new Error(`his voice came at ${rate}, not 24000`)
  return toMulaw(down(samples))
}

/** A soft double note: he is still working. A silent phone line seems dead. */
const workingTone = (rate) =>
  Float32Array.from({ length: rate * 0.32 }, (_, i) => {
    const t = i / rate
    const second = t >= 0.16
    const into = second ? t - 0.16 : t
    return 0.045 * Math.sin(2 * Math.PI * (second ? 660 : 520) * t) * Math.sin((Math.PI * Math.min(into, 0.16)) / 0.16)
  })

const pcm = (samples) => toWav(samples, 24000).subarray(44)

/** The two kinds of line. `frame` is how many samples 20ms is on the way in. */
export const TELEPHONE = {
  frame: FRAME,
  decode: fromMulaw,
  forEars: (s) => forEars(s, LINE),
  forLine,
  tone: () => toMulaw(workingTone(LINE)),
}
/** The call screen: 16kHz in and 24kHz out, plain 16-bit samples. */
export const WIDE = {
  frame: 320,
  decode: (b) => Float32Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(i * 2) / 32768),
  forEars: (s) => forEars(s, 16000),
  forLine: (wav) => {
    const { rate, samples } = readWav(wav)
    if (rate !== 24000) throw new Error(`his voice came at ${rate}, not 24000`)
    return pcm(samples)
  },
  tone: () => pcm(workingTone(24000)),
}

const START_FRAMES = 3 // 60ms
const OVER_HIM_FRAMES = 10 // 200ms: a cough or a click must not cut him off
const CHECKED_FRAMES = 6 // 120ms: nothing comes of it until the voice is known
const END_FRAMES = 25 // 500ms of quiet
const BEFORE_FRAMES = 15 // keep 300ms from before it was noticed
const MOST_FRAMES = 1250 // 25 seconds

/**
 * Notices speech on the line, by loudness against the line's own noise.
 * `busy()` says whether he is talking, when it takes more to interrupt.
 */
export function createListener({ onStart, onEnd, busy = () => false, checked = false }) {
  let floor = 0.004
  let recent = []
  let kept = null
  let run = 0
  let quiet = 0
  let loudFrames = 0

  return {
    get speaking() {
      return kept !== null
    },
    /** How many frames of this utterance there are so far. */
    get length() {
      return kept?.length ?? 0
    },
    /** The last `n` frames of it, and nothing before them from now on if `cut`. */
    latest(n, cut = false) {
      const some = (kept ?? []).slice(-n)
      if (cut && kept) kept = some
      const all = new Float32Array(some.reduce((s, f) => s + f.length, 0))
      let at = 0
      for (const f of some) {
        all.set(f, at)
        at += f.length
      }
      return all
    },
    /** Forgets what it was in the middle of. */
    restart() {
      kept = null
      recent = []
      run = 0
    },
    frame(samples) {
      const level = rms(samples)
      // An iPhone turns down whoever talks while it is playing. Whose it is gets checked.
      const loud = level > Math.max(checked && busy() ? 0.004 : 0.008, floor * 3)
      if (kept) {
        kept.push(samples)
        if (loud) {
          quiet = 0
          loudFrames++
        } else quiet++
        if (quiet < END_FRAMES && kept.length < MOST_FRAMES) return
        const all = new Float32Array(kept.length * samples.length)
        kept.forEach((f, i) => all.set(f, i * samples.length))
        const enough = loudFrames >= 5
        // Noise that never stops is the line, not a voice.
        if (kept.length >= MOST_FRAMES) floor = Math.max(floor, level)
        kept = null
        recent = []
        run = 0
        onEnd(all, enough)
        return
      }
      // Quick to fall and slow to rise, so speech is not taken for noise.
      floor = level < floor ? floor * 0.9 + level * 0.1 : floor * 0.995 + Math.min(level, floor * 4) * 0.005
      recent.push(samples)
      const need = busy() ? (checked ? CHECKED_FRAMES : OVER_HIM_FRAMES) : START_FRAMES
      if (recent.length > BEFORE_FRAMES + need) recent.shift()
      run = loud ? run + 1 : Math.max(0, run - 1)
      if (run < need) return
      kept = recent
      quiet = 0
      loudFrames = run
      onStart()
    },
  }
}
