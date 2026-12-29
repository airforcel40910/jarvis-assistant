import { getMic, onMic } from './audio'
import { EVERY_MS, FIRST_MS, WINDOW_MS } from './cutin'
import type { Pcm } from './wav'

/**
 * Voice-activity detection and segment capture.
 *
 * This is the piece that makes the assistant reliable, and it exists because
 * the browser's SpeechRecognition does not. That API dies silently under
 * always-on use — Chrome throttles it, it stops firing events, and nothing you
 * can catch tells you it has gone deaf. Detecting that a human is speaking is
 * not a language problem, though; it is an energy problem, and energy on the
 * microphone signal is something we can measure ourselves, every frame, with no
 * black box that can quietly stop answering.
 *
 * So: a running-mean noise floor, a threshold above it, and a hysteresis gate.
 * When the signal crosses the threshold a fresh recorder starts; when it falls
 * quiet for long enough the recorder stops and hands back one self-contained
 * audio blob for the bridge to transcribe. The detection is instant and local
 * — that is what makes barge-in feel natural — and the words come back a moment
 * later from a real transcriber that cannot silently fail the way the browser
 * one did.
 *
 * Hearing himself is the one hard part. The microphone picks up JARVIS's own
 * voice through the speakers, and raw energy cannot tell that from the user.
 * Two things handle it: getUserMedia is asked for echo cancellation, which
 * removes most of the playback, and while he is speaking the trigger threshold
 * is raised so the residue that leaks through does not cross it. A text check
 * after transcription is the final backstop, in voice.ts.
 */

export type VadHandlers = {
  /** The signal crossed into speech. Instant; this is the barge-in trigger. */
  onStart: () => void
  /** Speech ended. Raw samples if asked for, else a decodable audio file.
   *  `quietAt` is when the last sound was, on performance.now's clock. */
  onEnd: (audio: Blob | Pcm, ms: number, quietAt: number) => void
  /** Raw samples only: a gap that may turn out to be the end. The audio so far,
   *  so work on it can begin before we are sure. */
  onPause?: (audio: Pcm) => void
  /** Raw samples only, several times a second while somebody talks: `take` gives
   *  the last moment of it, which ends at sample `at` of this segment. */
  onSoFar?: (take: () => Pcm, at: number) => void
  /** It was not the end: whatever onPause handed over is out of date. */
  onResume?: () => void
  /** 0..1 smoothed input level, for the caption/orb while capturing. */
  onLevel: (v: number) => void
  /** Capture is impossible — no microphone, or no MediaRecorder support. */
  onError: (message: string) => void
}

export type Vad = {
  stop: () => void
  /** Raise the trigger bar while JARVIS speaks, so his own playback leaking
   *  past echo cancellation does not register as the user talking. `checked`:
   *  nothing comes of a sound until whose it is has been settled, so the bar
   *  can stay within reach of a quiet microphone. */
  setGuard: (on: boolean, checked?: boolean) => void
  /** What came before this sample of the segment was not them: leave it out. */
  dropBefore: (at: number) => void
  /** What was said so far is all of it: end after this much quiet, unless they go on. */
  endBy: (ms: number) => void
  live: () => boolean
  /** Live internals, for the diagnostics panel. */
  meter: () => { energy: number; floor: number; threshold: number; speaking: boolean }
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** How far above the noise floor the signal must rise to count as speech.
 *  The floor tracks the room, so this is a ratio, not an absolute level. */
const TRIGGER_OVER_FLOOR = 2.6
/** While he is speaking, demand this much more, so residual echo is ignored. */
const GUARD_BOOST = 2.4
/**
 * The least the room is ever taken to be making.
 *
 * Low, because microphones differ enormously: a studio one across a desk can
 * deliver an eighth of what a laptop's does, and a floor set for the laptop
 * leaves its owner talking to nobody. What is really only noise is weeded out
 * afterwards, by hasSpeech in wav.ts.
 */
const QUIETEST = 0.0003
const GUARD_FLOOR = 0.0015
/**
 * The most that talking adds to the bar when the voice is checked as well.
 *
 * Clear speech reaches a studio microphone at about 0.008. The bar used to stand
 * at 0.0094 while he talked, so nobody could be heard over him.
 */
const GUARD_MOST = 0.0035
/** Falling back below trigger×this ends the segment. Hysteresis stops a single
 *  dip mid-word from cutting a sentence in half. */
const RELEASE_RATIO = 0.6

/** Sustained energy for this long confirms speech rather than a knock or click. */
const START_MS = 110
/**
 * Quiet for this long ends the SEGMENT — which is no longer the same thing as
 * ending the turn.
 *
 * It used to be both, which is why this number was impossible to set: long
 * enough not to clip someone thinking mid-sentence meant every completed
 * question also sat waiting for nothing. Deciding whether the thought is
 * actually finished now happens a layer up, on the words rather than the
 * energy (see makeAssembler in voice.ts), so this can go back to being what it
 * should always have been — a cheap "have they stopped making noise" — and the
 * shorter window gets the transcript moving sooner.
 */
const SILENCE_MS = 650
/** Quiet for this long is worth a guess that they have finished. */
const PAUSE_MS = 140
/** Sound kept from before speech is noticed, so a soft first letter is not lost. */
const PREROLL_MS = 250
/** Nobody speaks one segment for this long; cut it and transcribe what we have. */
const MAX_MS = 20000

/** The floor adapts slowly upward (a fan spinning up) and quickly downward (a
 *  door closing), so it settles to genuine ambient noise without chasing speech. */
const FLOOR_UP = 0.0008
const FLOOR_DOWN = 0.02

function pickMime(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return m
    }
  }
  return ''
}

export async function startVad(h: VadHandlers, raw = false): Promise<Vad> {
  let stream: MediaStream
  try {
    stream = await getMic()
  } catch (err) {
    h.onError(
      err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Microphone access denied — voice input is unavailable.'
        : 'No microphone available.',
    )
    return { stop: () => {}, setGuard: () => {}, dropBefore: () => {}, endBy: () => {}, live: () => false, meter: () => ({ energy: 0, floor: 0, threshold: 0, speaking: false }) }
  }

  if (typeof MediaRecorder === 'undefined') {
    h.onError('This browser cannot record audio — voice input is unavailable.')
    return { stop: () => {}, setGuard: () => {}, dropBefore: () => {}, endBy: () => {}, live: () => false, meter: () => ({ energy: 0, floor: 0, threshold: 0, speaking: false }) }
  }

  const mime = pickMime()
  const ctx = new AudioContext()
  // Some browsers start an AudioContext suspended even after a gesture; resume
  // is a no-op when it is already running.
  void ctx.resume()
  let source = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0.35
  source.connect(analyser)
  const buf = new Float32Array(analyser.fftSize)

  let stopped = false
  let guard = false
  let checked = false
  let floor = 0.01
  let smoothEnergy = 0
  let threshold = 0

  // Segment state.
  let recorder: MediaRecorder | null = null
  let parts: Blob[] = []
  let armedAt = 0 // energy first rose; recording may be pre-rolling
  let speaking = false
  let speechStartedAt = 0
  let lastLoud = 0
  let clock: AudioWorkletNode | null = null
  let guessed = false
  let enough = SILENCE_MS
  let sampleAt = FIRST_MS

  // Raw recording: the last moment of quiet, then everything since speech rose.
  let samples: Float32Array[] = []
  let recording = false
  const keep = (block: Float32Array) => {
    samples.push(block)
    if (recording) return
    const most = Math.ceil((PREROLL_MS / 1000) * ctx.sampleRate / block.length)
    if (samples.length > most) samples.splice(0, samples.length - most)
  }
  /** Samples of this segment already left out. */
  let left = 0
  const length = () => samples.reduce((n, b) => n + b.length, 0)
  const recorded = (last = Infinity): Pcm => {
    let skip = 0
    for (let n = length(); skip < samples.length && n - samples[skip].length >= last; skip++) n -= samples[skip].length
    const some = samples.slice(skip)
    const all = new Float32Array(some.reduce((n, b) => n + b.length, 0))
    let at = 0
    for (const b of some) {
      all.set(b, at)
      at += b.length
    }
    return { samples: all, rate: ctx.sampleRate }
  }

  const rms = (): number => {
    analyser.getFloatTimeDomainData(buf)
    let sum = 0
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
    return Math.sqrt(sum / buf.length)
  }

  const startRecorder = () => {
    if (raw) {
      recording = true
      left = 0
      return
    }
    parts = []
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
    } catch {
      recorder = new MediaRecorder(stream)
    }
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size) parts.push(e.data)
    }
    recorder.start()
  }

  const discardRecorder = () => {
    recording = false
    if (!recorder) return
    try {
      recorder.ondataavailable = null
      if (recorder.state !== 'inactive') recorder.stop()
    } catch {
      /* already gone */
    }
    recorder = null
    parts = []
  }

  const endSegment = () => {
    const rec = recorder
    const startedAt = speechStartedAt
    speaking = false
    speechStartedAt = 0
    guessed = false
    enough = SILENCE_MS
    if (raw) {
      const audio = recorded()
      recording = false
      samples = []
      h.onEnd(audio, startedAt ? performance.now() - startedAt : 0, lastLoud)
      return
    }
    if (!rec) return
    recorder = null
    const quietAt = lastLoud

    const finalise = () => {
      const type = rec.mimeType || mime || 'audio/webm'
      const blob = new Blob(parts, { type })
      parts = []
      const ms = startedAt ? performance.now() - startedAt : 0
      h.onEnd(blob, ms, quietAt)
    }
    rec.onstop = finalise
    try {
      if (rec.state !== 'inactive') rec.stop()
      else finalise()
    } catch {
      finalise()
    }
  }

  const tick = () => {
    if (stopped) return

    const energy = rms()
    smoothEnergy += (energy - smoothEnergy) * 0.5
    h.onLevel(Math.min(1, smoothEnergy * 12))

    // Adapt the floor only when we are confident this is not speech.
    if (!speaking && armedAt === 0) {
      const rate = smoothEnergy > floor ? FLOOR_UP : FLOOR_DOWN
      floor += (smoothEnergy - floor) * rate
      floor = Math.max(floor, QUIETEST)
    }

    // While he speaks the bar is his own echo, which does not shrink with the mic.
    const plain = floor * TRIGGER_OVER_FLOOR
    if (!guard) threshold = plain
    else if (checked) threshold = Math.max(plain, Math.min(GUARD_MOST, plain * GUARD_BOOST))
    else threshold = Math.max(floor, GUARD_FLOOR) * TRIGGER_OVER_FLOOR * GUARD_BOOST
    const release = threshold * RELEASE_RATIO
    const now = performance.now()

    if (!speaking) {
      if (smoothEnergy > threshold) {
        if (armedAt === 0) {
          // Onset: start recording immediately so the first phoneme is captured,
          // before we have even confirmed this is speech. If it turns out to be
          // a blip, the recorder is discarded and nothing was lost.
          armedAt = now
          startRecorder()
        } else if (now - armedAt >= START_MS) {
          // Confirmed. This is the moment barge-in fires.
          speaking = true
          speechStartedAt = armedAt
          lastLoud = now
          sampleAt = FIRST_MS
          h.onStart()
        }
      } else if (armedAt !== 0) {
        // Rose and fell without confirming — a knock, a click, a lip smack.
        armedAt = 0
        discardRecorder()
      }
    } else {
      if (smoothEnergy > release) {
        lastLoud = now
        if (guessed) {
          guessed = false
          enough = SILENCE_MS
          h.onResume?.()
        }
      }
      const quietFor = now - lastLoud
      if (raw && !guessed && quietFor >= PAUSE_MS) {
        guessed = true
        h.onPause?.(recorded())
      }
      const runFor = now - speechStartedAt
      if (raw && runFor >= sampleAt && quietFor < PAUSE_MS) {
        sampleAt = runFor + EVERY_MS
        h.onSoFar?.(() => recorded(Math.round((WINDOW_MS / 1000) * ctx.sampleRate)), left + length())
      }
      if (quietFor >= enough || runFor >= MAX_MS) {
        armedAt = 0
        endSegment()
      }
    }
  }

  // Paced by the audio itself, not by animation frames: those stop the moment
  // the page is hidden or covered, and he would go deaf behind other windows.
  try {
    await ctx.audioWorklet.addModule('/vad-clock.js')
    clock = new AudioWorkletNode(ctx, 'vad-clock')
    clock.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (raw) keep(e.data)
      tick()
    }
    source.connect(clock).connect(ctx.destination) // its output is silence
  } catch (err) {
    raw = false // samples only come from the clock
    console.warn('[jarvis] audio clock unavailable, listening only while the page is visible', err)
    const frame = () => {
      if (stopped) return
      tick()
      requestAnimationFrame(frame)
    }
    frame()
  }

  // Another microphone: the same ears, listening there instead.
  const unfollow = onMic((s) => {
    stream = s
    source.disconnect()
    source = ctx.createMediaStreamSource(s)
    source.connect(analyser)
    if (clock) source.connect(clock)
    floor = 0.01
  })

  return {
    stop: () => {
      stopped = true
      unfollow()
      if (clock) clock.port.onmessage = null
      clock?.disconnect()
      discardRecorder()
      try {
        source.disconnect()
        void ctx.close()
      } catch {
        /* noop */
      }
    },
    endBy: (ms) => {
      if (speaking && guessed) enough = Math.min(SILENCE_MS, ms)
    },
    setGuard: (on, check = false) => {
      guard = on
      checked = check
    },
    dropBefore: (at) => {
      if (!recording) return
      while (samples.length > 1 && left + samples[0].length <= at) left += samples.shift()!.length
    },
    live: () => !stopped,
    meter: () => ({ energy: smoothEnergy, floor, threshold, speaking }),
  }
}
