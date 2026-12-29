import { CONTINUES, quickEnd, worthStarting } from './finished'
import { BRIDGE_HTTP_URL } from '../config'
import { forHim, named } from './addressed'
import { isStop } from './hush'
import { isRest } from './power'
import { getMic } from './audio'
import { createCutIn, withoutHis, type Whose } from './cutin'
import type { Taught } from './lesson'
import * as pace from './pace'
import { speakingNow, speakingSince } from './tts'
import { startVad, type Vad } from './vad'
import { hasSpeech, toWav, type Pcm } from './wav'
import { caps } from './capabilities'

/**
 * The voice loop.
 *
 * One recogniser, running for the life of the page. It is never torn down for
 * a turn, and that single fact is most of what separates this from a kiosk:
 * the microphone is still open while JARVIS is talking, so you can cut him off
 * the way you would cut off a person.
 *
 * The obvious design — one recogniser hunting for the wake word, a second one
 * capturing the command, stopping the first to start the second because the
 * browser only hands out one at a time — is what this replaces. It works, but
 * nothing is listening during an answer, so barge-in is impossible, and every
 * restart leaves a quarter-second of deafness that eats whole wake words.
 *
 * Keeping the mic open costs one thing: JARVIS hears himself through the
 * speakers. That is handled here in text rather than in acoustics — see
 * `isEcho` — because the browser gives SpeechRecognition its own capture and
 * won't let us put a canceller in front of it.
 */

export type VoiceMode =
  /** Powered down. Only his name matters. */
  | 'wake'
  /** He is expecting you to speak. Everything is a command. */
  | 'command'
  /** Being taught a voice: what is said goes to onTaught and nowhere else. */
  | 'teach'
  /** He is thinking or talking. Anything you say is an interruption. */
  | 'guard'
  /** Something is playing that must not be transcribed at all. */
  | 'deaf'

export type VoiceHandlers = {
  /** Read fresh on every result, so the app never has to re-subscribe. */
  mode: () => VoiceMode
  /** Fired on his name, from a partial — waiting for endpointing feels slow.
   *  `trailing` is whatever followed it, so "Jarvis, what's the weather" is
   *  one breath rather than two turns. */
  onWake: (trailing: string, said: string) => void
  /** Whether these words, overheard while he sleeps, should wake him. */
  wakes: (said: string) => boolean
  /** The user has genuinely started talking. This is the barge-in trigger. */
  onSpeechStart: () => void
  /** Somebody may be talking over him, or it turned out to be nobody. */
  onDoubt?: (on: boolean) => void
  /** That may be them, over his voice: fall silent, or go on from there. */
  onHold?: (on: boolean) => void
  /** Live transcript, for the caption under the reactor. */
  onPartial: (text: string) => void
  /** Talk from somebody he was not taught, already ignored. `unsure`: it may
   *  have been the right person after all. */
  onStranger?: (unsure: boolean) => void
  /** One clip, while he is being taught a voice. */
  onTaught?: (clip: Taught) => void
  /** A complete, endpointed utterance. `sure`: his name was in it, or it was plainly their voice. */
  onUtterance: (text: string, sure?: boolean) => void
  /** When he last finished, and whether an answer to a question of his is awaited. */
  since?: () => { at: number; asking: boolean }
  /** What will probably be the next utterance, a moment before it is certain. */
  onEarly?: (text: string) => void
  /** It was not: they are talking again. */
  onEarlyOff?: () => void
  /** The recogniser is unusable. Distinct from the user saying nothing. */
  onError: (message: string) => void
}

export type Voice = {
  stop: () => void
  /** True while a recogniser is actually running. */
  live: () => boolean
  /** Somebody is talking, or has only just stopped and is not yet understood. */
  talking?: () => boolean
}

// ---------------------------------------------------------------------------
// Endpointing
// ---------------------------------------------------------------------------

/** One utterance often produces several partials containing his name. */
const WAKE_DEBOUNCE = 1500
/** Two phrases this close together may be one, spoken slowly. */
const JOIN_MS = 6000

/**
 * His name, and the only wake phrase.
 *
 * The optional prefix is genuinely optional: addressing him by name alone is
 * correct, and during an answer "Jarvis" on its own is the natural way to cut
 * in. The negative lookahead keeps possessives ("Jarvis's job") from waking him.
 *
 * The alternates are not padding. "Jarvis" is not in a general dictation
 * model's high-frequency vocabulary, and Chrome routinely returns Travis,
 * Jervis, Jarvys or Java's for a perfectly clear utterance — every one of which
 * used to be silently discarded, so the wake word "just didn't work" with no
 * indication why. Better a rare false wake than a name that does not answer.
 */
export const WAKE =
  /\b(?:hey|hi|ok|okay|yo)?\s*(?:jarvis|jarvys|jervis|jarvis's|travis|jarviss|java's|jarv)\b(?!'s)/i

/** Everything after the wake phrase, which is usually the actual command. */
function afterWake(text: string): string {
  const m = WAKE.exec(text)
  if (!m) return ''
  return text
    .slice(m.index + m[0].length)
    .replace(/^[\s,.:;!?-]+/, '')
    .trim()
}

// ---------------------------------------------------------------------------
// Assembling one utterance out of several segments
// ---------------------------------------------------------------------------

/**
 * Why this exists.
 *
 * The voice-activity detector is an energy gate, and energy is a fact about the
 * room rather than about the sentence. It ends a segment after a fixed quiet
 * gap, so "what's the weather in — " *pause* " — London" is two segments, two
 * transcripts and, before this, two turns: the first one asking the model a
 * truncated question, the second arriving as a bare noun with no question left
 * to attach it to. People pause. They pause to think of the word, to look at
 * something, mid-list, before the important part. An assistant that treats the
 * first gap as the end of the thought is one you have to talk to carefully, and
 * having to talk carefully is the whole failure.
 *
 * So the segment is no longer the turn. Transcripts accumulate here, and the
 * turn fires only when the text looks finished AND the room has gone quiet.
 *
 * Crucially this costs nothing in the common case. A complete sentence with no
 * one speaking fires immediately — `holdFor` returns 0 — so the latency of an
 * ordinary question is exactly what it was. The waiting only happens when there
 * is a reason to wait.
 */

/** Trailing punctuation a transcriber emits mid-thought. */
const TRAILS = /[,;:–—-]$/

/**
 * A barge-in this soon after he starts a sentence is him, not you.
 *
 * Echo cancellation and the raised guard threshold stop most of his playback
 * reaching the detector, but the attack of the very first syllable is the
 * loudest, least-cancelled thing in the whole answer — it arrives before the
 * canceller has adapted to it. Without this, a long answer could interrupt
 * itself on its own first word, which reads as JARVIS refusing to speak.
 *
 * Kept short deliberately. This is the one window where a genuine interruption
 * is also least likely: the user has not yet heard enough to want to stop him.
 */
const SELF_GUARD_MS = 350

/**
 * A quiet gap this long with a finished-looking sentence ends the turn.
 *
 * Small on purpose: by the time a transcript reaches the assembler the detector
 * has already sat through SILENCE_MS of quiet and the transcriber has taken its
 * own few hundred milliseconds, so roughly a second of real silence has passed
 * already. All this window has to catch is someone drawing breath to add one
 * more clause. Making it generous here is what would make every ordinary
 * question feel slow.
 */
const SETTLE_MS = 250
/** ...and this long when the sentence is plainly unfinished. */
const CONTINUE_MS = 1600
/**
 * Nothing is held longer than this in total. A ceiling rather than a timer:
 * without it, someone who ends every clause on "and" could hold a turn open
 * for ever, and the assistant would look like it had stopped listening.
 */
const MAX_HOLD_MS = 6000
const WRITES = /\b(?:write|type|put|enter|paste|add)\b.{2,}\b(?:box|field|chat|message|prompt|claude|whatsapp|messages|telegram)\b/i
const WRITE_MS = 1100

/**
 * How long to keep waiting, given what has been said so far.
 * 0 means "this is a complete thought, send it now".
 */
function holdFor(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return CONTINUE_MS
  // Something to be written is often followed, after a breath, by "and send it".
  if (WRITES.test(text) && !/\b(?:send|submit|enter)\b/i.test(text)) return WRITE_MS
  // An explicit terminator is the speaker telling us they are done.
  if (/[.!?]$/.test(text)) return 0
  if (TRAILS.test(text.trim())) return CONTINUE_MS
  if (CONTINUES.test(words[words.length - 1])) return CONTINUE_MS
  // One or two words is usually the start of something, not the whole of it —
  // except for the short commands that genuinely are complete.
  if (words.length <= 2 && !OVERRIDE.test(text)) return CONTINUE_MS
  return SETTLE_MS
}

type Assembler = {
  /** Add a transcript. `active` is true if the user is audibly still going. */
  feed: (text: string, active: boolean) => void
  /** Send whatever is held right now, if anything. */
  flush: () => void
  /** Throw away whatever is held — used when he stands down. */
  cancel: () => void
  held: () => string
}

function makeAssembler(h: {
  emit: (text: string) => void
  partial: (text: string) => void
  /** Still talking, or with words not yet made out. */
  busy?: () => boolean
}): Assembler {
  let held = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  let firstAt = 0

  const clear = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }

  const fire = () => {
    clear()
    // However long it has been, never in the middle of a sentence.
    if (held && h.busy?.()) {
      timer = setTimeout(fire, 250)
      return
    }
    const text = held.trim()
    held = ''
    firstAt = 0
    if (text) h.emit(text)
  }

  return {
    feed(text, active) {
      if (!text.trim()) return
      held = `${held} ${text}`.replace(/\s+/g, ' ').trim()
      if (!firstAt) firstAt = Date.now()
      // The caption shows the whole thought as it assembles, not just the
      // fragment that happened to arrive last.
      h.partial(held)
      diag.holding = held
      clear()

      // Already talking again. Decide nothing now — the next transcript is
      // part of this same sentence and will bring more of it.
      if (active) {
        timer = setTimeout(fire, MAX_HOLD_MS)
        return
      }

      const wait = Math.min(
        holdFor(held),
        Math.max(0, MAX_HOLD_MS - (Date.now() - firstAt)),
      )
      diag.waitedMs = wait
      if (wait === 0) {
        fire()
        return
      }
      timer = setTimeout(fire, wait)
    },
    flush: fire,
    cancel() {
      clear()
      held = ''
      firstAt = 0
      diag.holding = ''
    },
    held: () => held,
  }
}

// ---------------------------------------------------------------------------
// Hearing himself
// ---------------------------------------------------------------------------

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Short words that must always cut through, even when they collide with what
 * he happens to be saying. Suppressing "stop" because he just said "stop"
 * would be the single most infuriating failure this file could have.
 */
const OVERRIDE =
  /\b(stop|wait|jarvis|cancel|enough|quiet|hold on|shut up|never ?mind|forget it|no)\b/i

/**
 * Words too common to be evidence of anything.
 *
 * This set is the difference between a usable filter and an infuriating one.
 * "What about the second one?" is a perfectly ordinary follow-up, and every
 * word in it is likely to appear somewhere in the answer it follows — so a
 * naive bag-of-words match suppresses the user's real question as an echo.
 * Only distinctive words count as proof he is hearing himself.
 */
const STOP = new Set(
  ('a an the and or but so of to in on at by for with from is are was were be ' +
    'it its this that these those i you he she we they me him her them my your ' +
    'our their what which who how why when where do does did can could would ' +
    'should will shall not no yes if then than as about into over under out up ' +
    'down one two three first second third now here there just very really got ' +
    'get have has had say said tell me okay ok well right').split(' '),
)

/**
 * Is this the microphone hearing the speakers?
 *
 * Compared as bags of words rather than by string distance: the recogniser
 * mangles its own playback badly enough that a substring match rarely holds,
 * but the *words* survive.
 */
function isEcho(heard: string, spoken: string, other = false): boolean {
  if (!spoken) return false
  const all = norm(heard).split(' ').filter(Boolean)
  const mine = new Set(norm(spoken).split(' '))
  // Unless it is plainly not their voice, and he has just said those very words.
  if (OVERRIDE.test(heard)) return other && all.every((w) => mine.has(w))
  if (!all.length) return true

  const content = all.filter((w) => !STOP.has(w))

  // Nothing distinctive was said at all, so there is no strong evidence either
  // way. Demand a total match before discarding it — the cost of dropping a
  // real question is much higher than the cost of one stray echo getting in.
  if (content.length < 2) {
    if (all.length < 2) return false
    return all.every((w) => mine.has(w))
  }

  let hits = 0
  for (const w of content) if (mine.has(w)) hits++
  return hits / content.length >= 0.6
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/**
 * Live state of the voice loop, published on `window.__voice`.
 *
 * When someone says the wake word and nothing happens there are only a handful
 * of possible causes — the recogniser never started, it started and died, it is
 * running but hearing silence, or it is hearing you and transcribing the name
 * as something else. From outside the page those are indistinguishable, which
 * makes the failure impossible to report and impossible to fix. This tells them
 * apart in one glance.
 */
export const diag = {
  /** Which input engine is running: 'local' or 'elevenlabs' (VAD + the bridge) or 'browser'. */
  engine: 'browser',
  /** Whether the microphone pipeline is live. */
  running: false,
  /** Speech segments captured since load. */
  sessions: 0,
  /** The most recent transcript, whatever the mode. */
  heard: '',
  heardAt: 0,
  /** Last failure — a transcription error, or a capture error. */
  lastError: '',
  /** Times the wake word matched. */
  wakes: 0,
  /** Current mode, as the app last reported it. */
  mode: '',
  /** Why the last transcript was ignored — '' when it was accepted. */
  dropped: '',
  /** Transcripts accepted and passed to the app. */
  accepted: 0,
  /** Text assembled but not yet sent, because the thought looks unfinished. */
  holding: '',
  /** How long the assembler decided to wait before sending, in ms. */
  waitedMs: 0,
  /** Barge-ins suppressed because he had only just started the sentence. */
  selfGuarded: 0,
  /** Transcription failures (network, or the bridge speech proxy). */
  restarts: 0,
  /** Milliseconds the last transcription round-trip took. */
  idleMs: 0,
}

/** Record why a transcript went nowhere. Silence always has a reason; this is
 *  the difference between debugging it and speculating about it. */
function drop(why: string) {
  diag.dropped = why
}

if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__voice = diag
}

/**
 * Pick the voice engine and start it.
 *
 * Two engines, chosen by what the bridge reported at boot (see capabilities.ts):
 *   - ElevenLabs available -> local voice-activity detection for instant
 *     barge-in, and ElevenLabs Scribe for the words. The reliable path.
 *   - nothing configured -> the browser's own SpeechRecognition, so a student
 *     with no keys still has a working assistant. Less robust, but free and
 *     zero-setup, and guarded by a heartbeat so its silent death is recovered.
 *
 * The microphone is opened once here so a denied permission is reported loudly
 * rather than surfacing later as an unexplained deafness, whichever engine runs.
 */
/** Until when anybody is heard: the next thing said after "Talk to Jarvis" in the menu. */
let openUntil = 0
export const letIn = (ms = 20_000) => {
  openUntil = Date.now() + ms
}

export async function startVoice(h: VoiceHandlers): Promise<Voice> {
  try {
    await getMic()
  } catch (err) {
    diag.lastError = 'mic'
    h.onError(
      err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Microphone access denied — voice input is unavailable.'
        : 'No microphone available.',
    )
    return { stop: () => {}, live: () => false }
  }
  if (!caps().stt) {
    diag.engine = 'browser'
    return startBrowserVoice(h)
  }
  diag.engine = caps().localEars ? 'local' : 'elevenlabs'

  // If transcription keeps failing, change over to the browser's recogniser
  // rather than leave an assistant that looks awake and hears nothing.
  let voice: Voice | null = null
  let stopped = false
  const primary = await startSegmentVoice(h, () => {
    if (stopped || voice !== primary) return
    // The browser cannot tell one voice from another, so it is no way round the check.
    if (caps().lock) return h.onError('Voice check unavailable. Restart Jarvis from the menu.')
    // Nor does it know about his name, or a locked Mac.
    if (caps().localEars) return h.onError('Hearing unavailable. Restart Jarvis from the menu.')
    console.warn('[jarvis] transcription keeps failing — using the browser recogniser from here on')
    primary.stop()
    diag.engine = 'browser'
    voice = startBrowserVoice(h)
  })
  voice = primary
  return {
    stop: () => {
      stopped = true
      voice?.stop()
    },
    live: () => voice?.live() ?? false,
    talking: () => voice?.talking?.() ?? false,
  }
}

/** Consecutive failed transcriptions before giving up on the bridge. */
const MAX_STT_FAILURES = 3

/** How long he stays silent for them to go on, once nothing came of a sound. */
const HOLD_ON_MS = 1800
/** His voice is still in the room, and in the microphone, this long after. */
const FADE_MS = 250
/** For nothing this often in one answer, it is the television: he talks on. */
const MOST_HOLDS = 4

/** VAD, with each segment transcribed by the bridge (on this machine, or Scribe). */
async function startSegmentVoice(h: VoiceHandlers, onBroken: () => void): Promise<Voice> {
  let failures = 0
  const failed = () => {
    if (++failures === MAX_STT_FAILURES) onBroken()
  }
  let lastWake = 0
  let vad: Vad | null = null

  /**
   * Segments waiting for the transcriber, oldest first.
   *
   * This was a boolean — `if (transcribing) return` — and that single line was
   * the worst bug in the pause story. Segments arrive faster than Scribe
   * answers whenever someone speaks in bursts, which is exactly what pausing
   * mid-sentence looks like, so the second half of the thought was not merely
   * mis-timed, it was silently discarded. Queue instead: nothing a person says
   * out loud gets thrown away because the network was busy.
   *
   * Order is preserved because the drain is single-flight, which matters —
   * "London" arriving before "what's the weather in" is worse than either.
   */
  type Clip = Blob | Pcm
  type Heard = { status: number; text: string; as: string; other?: boolean; locked?: boolean; stranger?: boolean; stop?: boolean; maybe?: boolean; unsure?: boolean; print?: number[] | null; seconds?: number; same?: boolean }
  type Waiting = { clip: Clip; early: Promise<Heard> | null; quietAt: number; begun: number; ended: number }
  const pendingAudio: Waiting[] = []

  /** When he was last cut off, and whether what is being said now cuts in on him. */
  let cutAt = 0
  const over = () => h.mode() === 'guard' || Date.now() - cutAt < 5000
  const cutOff = () => {
    cutAt = Date.now()
    silentAt ||= cutAt
    doubt(false)
    h.onSpeechStart()
    letGo(true)
  }

  /** His voice is lowered while it is settled who that is. Twice for nothing in
   *  one answer is his own voice or a noisy room, so he stops minding it. */
  let doubting = false
  let vain = 0
  const doubt = (on: boolean, theirs = true) => {
    if (on === doubting || (on && vain >= 2)) return
    doubting = on
    if (!on && !theirs) vain++
    h.onDoubt?.(on)
  }

  /**
   * Silent while it is settled. His voice over theirs costs them a third of
   * their score, which can put it under the bar. The bar stays where it is.
   * He stops, and the voice is judged on what comes after.
   */
  let holding = false
  let holds = 0
  /** When he fell silent for what is being said now, or 0. */
  let silentAt = 0
  /** What was said over him and not known: it goes in front of what follows. */
  let kept: { clip: Pcm; at: number } | null = null
  let resume: ReturnType<typeof setTimeout> | undefined
  const giveWay = () => {
    clearTimeout(resume)
    if (holding) return h.onHold?.(true)
    if (h.mode() !== 'guard' || !speakingSince() || holds >= MOST_HOLDS) return
    holding = true
    silentAt = Date.now()
    console.warn('[jarvis] that may be them, so he paused')
    h.onHold?.(true)
  }
  const letGo = (theirs = false) => {
    clearTimeout(resume)
    if (!holding) return
    holding = false
    if (theirs) holds = 0
    else {
      holds++
      silentAt = 0
    }
    h.onHold?.(false)
  }
  /** Nothing came of it. They may only have drawn breath, so not at once. */
  const letGoSoon = () => {
    clearTimeout(resume)
    resume = setTimeout(() => {
      if ((vad?.meter().speaking ?? false) || pendingAudio.length || draining) return letGoSoon()
      kept = null
      letGo()
    }, HOLD_ON_MS)
  }

  /** What they said, with what went before it, and how much of the end is only them. */
  const whole = (clip: Clip, from = begun, end = Date.now()): { clip: Clip; clear?: number } => {
    if (clip instanceof Blob || !over() || !silentAt) return { clip }
    const long = clip.samples.length / clip.rate
    const alone = Math.min(long, Math.max(0, (end - silentAt - FADE_MS) / 1000))
    const first = kept && from - kept.at < 4000 && kept.clip.rate === clip.rate ? kept.clip.samples : null
    if (!first && alone >= long) return { clip }
    const all = new Float32Array((first?.length ?? 0) + clip.samples.length)
    if (first) all.set(first)
    all.set(clip.samples, first?.length ?? 0)
    return { clip: { samples: all, rate: clip.rate }, clear: Math.round((all.length / clip.rate - alone) * 1000) }
  }

  const hear = async (one: Clip, signal?: AbortSignal, from?: number, end?: number): Promise<Heard> => {
    const { clip, clear } = whole(one, from, end)
    const as = h.mode() === 'teach' ? 'learn' : Date.now() < openUntil ? 'free' : ''
    if (!(clip instanceof Blob) && !hasSpeech(clip)) return { status: 200, text: '', as }
    const body = clip instanceof Blob ? clip : await toWav(clip)
    signal?.throwIfAborted()
    // Talked over, a bare "stop" is listened for more readily: see /stt.
    const query = as ? `?as=${as}` : over() ? `?over=1${clear === undefined ? '' : `&clear=${clear}`}` : ''
    const his = over() ? speakingNow() : ''
    const res = await fetch(`${BRIDGE_HTTP_URL}/stt${query}`, {
      method: 'POST',
      headers: { 'content-type': body.type || 'audio/webm' },
      body,
      signal,
    })
    const got = res.ok ? ((await res.json()) as Partial<Heard>) : {}
    // His words, made out from under theirs. What came after them is only theirs.
    if (got.text && clear !== undefined && !(clip instanceof Blob) && isEcho(got.text, his, true)) {
      const rest = clip.samples.slice(Math.round((clear / 1000) * clip.rate))
      if (rest.length < clip.rate * 0.6) return { status: 200, text: '', as }
      const again = await fetch(`${BRIDGE_HTTP_URL}/stt?over=1`, {
        method: 'POST',
        headers: { 'content-type': 'audio/wav' },
        body: await toWav({ samples: rest, rate: clip.rate }),
        signal,
      })
      const second = again.ok ? ((await again.json()) as Partial<Heard>) : {}
      return { ...second, status: again.status, text: (second.text ?? '').trim(), as }
    }
    return { ...got, status: res.status, text: withoutHis((got.text ?? '').trim(), his), as }
  }

  /** Somebody is talking over him: is it the one he answers to? */
  const known = async (clip: Pcm): Promise<Whose> => {
    if (Date.now() < openUntil) return { same: true }
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/stt?as=who`, {
        method: 'POST',
        headers: { 'content-type': 'audio/wav' },
        body: await toWav(clip),
      })
      const { same, maybe, other } = res.ok ? ((await res.json()) as Partial<Whose>) : {}
      return { same: same === true, maybe: maybe === true, other: other === true }
    } catch {
      return { same: false }
    }
  }

  /**
   * The guess: at the first short gap, transcribe what there is while still
   * waiting to see whether the speaker goes on. Usually they do not, and the
   * words are ready almost as soon as the wait is over. If they do go on, the
   * guess is called off, so what they really said does not queue behind it.
   */
  let early: Promise<Heard> | null = null
  /** The last thing overheard while asleep. */
  let before = { text: '', at: 0 }
  let guess: AbortController | null = null
  let draining = false

  /** He answers anybody here, so what is said has to be meant for him: see addressed.ts. */
  const open = () => !caps().lock && Boolean(caps().localEars)
  /**
   * His own words, come back through the microphone? Not if the voice has been
   * checked: the next request often repeats what he is saying about the last.
   */
  const echo = (res: Heard) =>
    !(caps().lock && res.as !== 'free') && res.same !== true && isEcho(res.text, speakingNow(), res.other)
  let begun = 0
  /** Follow-ups in a row without his name. */
  let run = 0
  /** Whether what is being put together had his name in it, or was plainly them. */
  let sure = false
  const meant = (res: Heard, from: number, mode: VoiceMode): boolean => {
    if (!open() || res.as === 'free') return true
    const { at, asking } = h.since?.() ?? { at: 0, asking: false }
    // The app settles what counts as an answer to "Shall I, sir?".
    if (asking) return !res.other || named(res.text)
    return forHim(res.text, { held: Boolean(assemble.held()), after: at ? Math.max(0, from - at) : Infinity, busy: mode === 'guard', run, same: res.same, other: res.other })
  }

  /**
   * Transcripts become turns here rather than one-per-segment.
   * See makeAssembler for why.
   */
  const assemble = makeAssembler({
    emit: (text) => {
      diag.dropped = ''
      diag.accepted++
      diag.holding = ''
      const was = sure
      sure = false
      h.onUtterance(text, was)
    },
    partial: (text) => h.onPartial(text),
    busy: () => (vad?.meter().speaking ?? false) || pendingAudio.length > 0,
  })

  /** Shut down, stand by or stop: done now, even while they are still repeating it. */
  const rest = (text: string) => {
    kept = null
    assemble.cancel()
    diag.dropped = ''
    diag.accepted++
    sure = false
    h.onUtterance(text, true)
  }

  /**
   * Send one captured segment to the bridge and act on the words.
   *
   * The mode is re-read here, not at capture time, because a barge-in flips the
   * machine from 'guard' to 'listening' between the segment starting and its
   * transcript arriving — and the transcript belongs to the mode the user is in
   * now, not the one they interrupted.
   */
  const transcribe = async (item: Waiting) => {
    const mode = h.mode()
    if (mode === 'deaf') return
    const t0 = performance.now()
    try {
      const res = await (item.early ?? hear(item.clip, undefined, item.begun, item.ended))
      diag.idleMs = Math.round(performance.now() - t0)
      if (res.status !== 200) {
        diag.restarts++
        diag.lastError = `stt ${res.status}`
        drop(`transcription failed (${res.status})`)
        failed()
        return
      }
      failures = 0
      let said = res.text
      diag.lastError = ''

      // Being taught is not being asked for something, nor the other way about.
      if (mode === 'teach' || res.as === 'learn') {
        if (mode === 'teach' && res.as === 'learn') h.onTaught?.({ text: said, print: res.print, seconds: res.seconds, same: res.same })
        return
      }
      // Not surely them, but all it can do is quieten him.
      if (res.stop) {
        if (!over()) return
        if (h.mode() === 'guard') cutOff()
        return rest('Stop.')
      }
      if (res.stranger && res.maybe && over() && !(item.clip instanceof Blob)) {
        // Perhaps them, over him. He keeps it, and gives them room to go on.
        giveWay()
        if (holding || mode !== 'guard') {
          const { clip } = whole(item.clip, item.begun, item.ended)
          if (!(clip instanceof Blob) && clip.samples.length / clip.rate < 12) kept = { clip, at: Date.now() }
          drop('not surely them, over his voice')
          return letGoSoon()
        }
      }
      if (res.stranger) {
        drop('not the voice he was taught')
        h.onStranger?.(res.unsure === true)
        return
      }

      if (res.locked) {
        drop('the Mac is locked')
        return
      }

      if (!said) {
        drop('nothing intelligible in the segment')
        return
      }

      // His own voice, come back through the microphone. The raised guard
      // threshold stops most of it at the door; this catches the rest.
      if (echo(res)) {
        drop('echo of his own voice')
        return
      }

      kept = null
      diag.heard = said
      diag.heardAt = Date.now()

      if (mode === 'wake') {
        // "Jarvis …" and then "… wake up" is one thing said with a breath in it.
        const both = Date.now() - before.at < JOIN_MS ? `${before.text} ${said}` : said
        before = { text: said, at: Date.now() }
        if (!h.wakes(said) && h.wakes(both)) said = both
        if (h.wakes(said) && Date.now() - lastWake > WAKE_DEBOUNCE) {
          lastWake = Date.now()
          diag.wakes++
          diag.dropped = ''
          diag.accepted++
          before = { text: '', at: 0 }
          pace.heard(item.quietAt)
          h.onWake(afterWake(said), said)
        } else {
          drop(`heard "${said.slice(-40)}" — not his name`)
        }
        return
      }

      if (!meant(res, item.begun, mode)) {
        drop('not meant for him')
        if (!assemble.held()) h.onPartial('')
        return
      }
      const clear = !open() || res.as === 'free' || res.same === true || named(said)
      run = clear ? 0 : run + 1
      sure ||= clear

      // Too brief for him to have been cut off already: see onSoFar.
      if (mode === 'guard' && (caps().lock || open())) cutOff()
      // One thing said is what the menu let in.
      openUntil = 0

      // Not a turn yet — a piece of one. The assembler decides when the thought
      // is finished, reading the words and whether the room is still noisy.
      pace.heard(item.quietAt)
      const so = `${assemble.held()} ${said}`.trim()
      if (isRest(so)) return rest(so)
      assemble.feed(said, vad?.meter().speaking ?? false)
    } catch (err) {
      diag.restarts++
      diag.lastError = String(err)
      drop('could not reach the speech service')
      failed()
    }
  }

  /** One transcription at a time, in the order the segments were spoken. */
  const drain = async () => {
    if (draining) return
    draining = true
    try {
      while (pendingAudio.length) {
        await transcribe(pendingAudio.shift()!)
      }
    } finally {
      draining = false
    }
  }

  /** Talking over him: he stops as soon as the voice is known to be theirs. */
  const cutIn = createCutIn({
    who: known,
    theirs: (from) => {
      if (h.mode() !== 'guard') return
      if (from) {
        // What went before was him. A guess made from it is no use now.
        vad?.dropBefore(from)
        guess?.abort()
        guess = null
        early = null
      }
      console.warn(`[jarvis] cut in on, and stopped ${((Date.now() - begun) / 1000).toFixed(1)}s after a sound began`)
      cutOff()
    },
    perhaps: giveWay,
    notTheirs: () => doubt(false, false),
  })

  vad = await startVad({
    onStart: () => {
      cutIn.begin()
      clearTimeout(resume)
      const mode = h.mode()
      if (!holding && Date.now() - cutAt > 5000) silentAt = 0
      begun = Date.now()
      diag.mode = mode
      diag.sessions++
      if (mode === 'deaf') return
      h.onEarlyOff?.()
      // Standing down mid-thought throws the thought away with it. Otherwise
      // held text would surface as the opening of the *next* conversation.
      if (mode === 'wake') {
        assemble.cancel()
        sure = false
      }
      // The barge-in. In guard mode the user has started talking over him, and
      // because the guard threshold is high this is a real interruption rather
      // than leaked playback — so cut him off now, do not wait for the words.
      // Taught one voice, he waits a moment to hear whose this is. Answering
      // anybody, he waits to hear whether it is meant for him.
      if (mode === 'guard' && !caps().lock && !open()) {
        const since = speakingSince()
        if (since && Date.now() - since < SELF_GUARD_MS) {
          diag.selfGuarded++
          return
        }
        cutOff()
      } else if (mode === 'guard' && speakingSince()) doubt(true)
    },
    onSoFar: (take, at) => {
      if (h.mode() === 'guard' && (caps().lock || open())) void cutIn.hear(() => {
        const clip = take()
        // Once he is silent, only what was said into the silence.
        const alone = silentAt ? Math.round(((Date.now() - silentAt - FADE_MS) / 1000) * clip.rate) : 0
        return alone >= clip.rate * 0.6 && alone < clip.samples.length ? { ...clip, samples: clip.samples.slice(-alone) } : clip
      }, at)
    },
    onPause: (clip) => {
      if (h.mode() === 'deaf') return
      guess = new AbortController()
      early = hear(clip, guess.signal)
      const mine = early
      const from = begun
      mine.then(
        (res) => {
          let mode = h.mode()
          if (early === mine && res.status === 200 && res.stop && over()) {
            if (mode === 'guard') cutOff()
            return rest('Stop.')
          }
          if (early !== mine || (mode !== 'command' && mode !== 'guard') || res.status !== 200 || res.stranger || res.locked || res.as === 'learn') return
          if (!res.text || !meant(res, from, mode)) return
          // Half a request already held is judged with its other half.
          const so = `${assemble.held()} ${res.text}`.replace(/\s+/g, ' ').trim()
          if (echo(res)) return
          if (isRest(so)) return rest(so)
          // Meant for him, and he is talking: he stops as soon as that is known.
          if (mode === 'guard') {
            cutOff()
            mode = h.mode()
          }
          if (over() && isStop(so)) return rest(so)
          if (mode !== 'command') return
          if (worthStarting(so)) h.onEarly?.(so)
          const wait = quickEnd(so)
          if (wait) vad?.endBy(wait)
        },
        () => {},
      )
    },
    onResume: () => {
      h.onEarlyOff?.()
      guess?.abort()
      guess = null
      early = null
    },
    onEnd: (clip, _ms, quietAt) => {
      cutIn.end()
      doubt(false, false)
      if (holding) letGoSoon()
      pendingAudio.push({ clip, early, quietAt, begun, ended: Date.now() })
      guess = null
      early = null
      void drain()
    },
    onLevel: (v) => {
      // Only paint the live level while actually listening for a command, so a
      // dormant reactor stays calm and does not twitch at every room noise.
      const mode = h.mode()
      if (mode !== 'command') return
      // Never over the assembled text. This used to run unconditionally and
      // overwrote a half-built sentence with an ellipsis sixty times a second,
      // so a pause looked like the interface had forgotten what you just said.
      if (assemble.held()) return
      h.onPartial(v > 0.04 ? '…' : '')
    },
    onError: (message) => {
      diag.lastError = 'capture'
      diag.running = false
      h.onError(message)
    },
  }, caps().localEars)
  diag.running = vad.live()

  // Raise the trigger bar exactly while he speaks. The mode is polled rather
  // than pushed because nothing in the app pushes phase changes here, and a
  // 200ms lag on the echo gate is imperceptible.
  const guardPoll = setInterval(() => {
    const mode = h.mode()
    vad?.setGuard(mode === 'guard', caps().lock || open())
    if (mode !== 'guard') {
      vain = 0
      holds = 0
    }
    // He has stood down — by Escape, by the idle timeout, or by dropping back
    // to the wake word. Anything half-said belonged to a conversation that is
    // over, and letting the hold expire later would open the next one with a
    // fragment of the last.
    if ((mode === 'wake' || mode === 'deaf') && assemble.held()) assemble.cancel()
  }, 200)

  return {
    stop: () => {
      clearInterval(guardPoll)
      assemble.cancel()
      vad?.stop()
      diag.running = false
    },
    live: () => vad?.live() ?? false,
    talking: () => (vad?.meter().speaking ?? false) || pendingAudio.length > 0 || draining || Boolean(assemble.held()),
  }
}

/* -------------------------------------------------------------------------- */
/* Browser fallback: SpeechRecognition                                        */
/* -------------------------------------------------------------------------- */

/**
 * The keyless path. Uses the browser's own SpeechRecognition for both detection
 * and transcription, so a student who has configured nothing still gets voice.
 *
 * It is the flakier engine — Chrome throttles it and it can go silent with no
 * event to catch — so a heartbeat watches it and forces a fresh session
 * whenever it stops showing signs of life. That single guard is the difference
 * between "the wake word stopped working halfway through the lesson" and an
 * assistant that keeps listening.
 */
function startBrowserVoice(h: VoiceHandlers): Voice {
  const Ctor =
    (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
  if (!Ctor) {
    h.onError('This browser has no speech recognition — use Chrome or Edge, or add an ElevenLabs key.')
    return { stop: () => {}, live: () => false }
  }

  let stopped = false
  let running = false
  let rec: any = null
  let settled = ''
  let interim = ''
  let started = false
  let barged = false
  let lastWake = 0
  let lastAlive = Date.now()
  let silenceTimer: ReturnType<typeof setTimeout> | null = null

  /** Same assembly rules as the premium path — a pause is not a full stop. */
  const assemble = makeAssembler({
    emit: (text) => {
      diag.dropped = ''
      diag.accepted++
      diag.holding = ''
      h.onUtterance(text)
    },
    partial: (text) => h.onPartial(text),
  })

  const touch = () => {
    lastAlive = Date.now()
  }

  const clearSilence = () => {
    if (silenceTimer) clearTimeout(silenceTimer)
    silenceTimer = null
  }

  const reset = () => {
    clearSilence()
    settled = ''
    interim = ''
    started = false
    barged = false
  }

  const emit = () => {
    const text = `${settled} ${interim}`.replace(/\s+/g, ' ').trim()
    const mode = h.mode()
    reset()
    if (!text || mode === 'deaf') return
    if (isEcho(text, speakingNow())) {
      drop('echo of his own voice')
      return
    }
    diag.heard = text
    diag.heardAt = Date.now()
    if (mode === 'wake') {
      assemble.cancel()
      if (h.wakes(text) && Date.now() - lastWake > WAKE_DEBOUNCE) {
        lastWake = Date.now()
        diag.wakes++
        diag.dropped = ''
        diag.accepted++
        h.onWake(afterWake(text), text)
      } else {
        drop(`heard "${text.slice(-40)}" — not his name`)
      }
      return
    }
    // The recogniser has already endpointed on its own 900ms gap; the assembler
    // decides whether that gap actually ended the thought. `false` because a
    // result only reaches here once the recogniser has gone quiet.
    assemble.feed(text, false)
  }

  const bumpSilence = () => {
    clearSilence()
    // Endpoint on a short quiet gap; the ElevenLabs path tunes this more
    // finely, but a fixed window is plenty for the fallback.
    silenceTimer = setTimeout(emit, 900)
  }

  const onResult = (e: any) => {
    touch()
    const mode = h.mode()
    diag.mode = mode
    if (mode === 'deaf') {
      interim = ''
      return
    }
    let fresh = ''
    interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const chunk = e.results[i][0].transcript as string
      if (e.results[i].isFinal) fresh += chunk
      else interim += chunk
    }
    const heard = `${settled}${fresh} ${interim}`.replace(/\s+/g, ' ').trim()
    if (!heard) return
    if (isEcho(`${fresh} ${interim}`, speakingNow())) {
      interim = ''
      return
    }

    if (mode === 'wake') {
      settled += fresh
      if (h.wakes(heard) && Date.now() - lastWake > WAKE_DEBOUNCE) {
        lastWake = Date.now()
        diag.wakes++
        const trailing = afterWake(heard)
        reset()
        h.onWake(trailing, heard)
      } else if (settled.length > 400) {
        settled = ''
      }
      return
    }

    settled += fresh
    const full = `${settled} ${interim}`.replace(/\s+/g, ' ').trim()
    if (!started || (mode === 'guard' && !barged)) {
      const words = full.split(/\s+/).filter(Boolean).length
      if (mode === 'guard') {
        // An override word cuts through everything below it — "stop" has to
        // work on the first syllable or it is not a stop button.
        if (!OVERRIDE.test(full)) {
          // His own first syllable, same as the premium path. This engine has
          // no energy gate, so without the clock the only defence is the word
          // count below, and a single clear word is exactly what leaks first.
          const since = speakingSince()
          if (since && Date.now() - since < SELF_GUARD_MS) {
            diag.selfGuarded++
            return
          }
          // Two words before this engine believes an interruption. The energy
          // path can be instant because it triggers on loudness the canceller
          // has already had a pass at; here the evidence is a transcript of
          // audio that includes his own playback, and one word of that is not
          // evidence of anything.
          if (words < 2) return
        }
      }
      started = true
      if (mode === 'guard') barged = true
      h.onSpeechStart()
    }
    diag.dropped = ''
    // Show the whole thought, not just the fragment being spoken now — there
    // may be an earlier half of it held by the assembler.
    const carried = assemble.held()
    h.onPartial(carried ? `${carried} ${full}` : full)
    bumpSilence()
  }

  const spin = () => {
    if (stopped || running) return
    rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-GB'
    rec.onstart = () => {
      running = true
      diag.running = true
      diag.sessions++
      touch()
    }
    rec.onresult = onResult
    rec.onerror = (ev: any) => {
      diag.lastError = String(ev.error ?? '')
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        stopped = true
        diag.running = false
        h.onError('Microphone access was refused — voice input is unavailable.')
      }
    }
    rec.onend = () => {
      running = false
      diag.running = false
      touch()
      rec = null
      if (!stopped) setTimeout(spin, 80)
    }
    try {
      rec.start()
    } catch {
      running = false
      setTimeout(spin, 250)
    }
  }

  spin()

  // The heartbeat. If nothing has been heard from the engine for a while it has
  // gone quiet on us — tear it down and build a fresh one.
  const health = setInterval(() => {
    if (stopped) return
    const idle = Date.now() - lastAlive
    diag.idleMs = idle
    if (idle < 15000) return
    diag.restarts++
    try {
      rec?.abort()
    } catch {
      /* already gone */
    }
    rec = null
    running = false
    diag.running = false
    touch()
    spin()
  }, 5000)

  return {
    stop: () => {
      stopped = true
      clearInterval(health)
      clearSilence()
      assemble.cancel()
      diag.running = false
      try {
        rec?.abort()
      } catch {
        /* noop */
      }
    },
    live: () => running,
  }
}
