/** The parts of ears.mjs that need no model, kept apart so they can be tested. */

/** 16kHz mono 16-bit WAV to samples. The page always sends exactly that. */
export function readWav(b) {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('not a WAV file')
  }
  let ok = false
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4)
    const size = b.readUInt32LE(at + 4)
    const from = at + 8
    if (id === 'fmt ' && from + 16 <= b.length) {
      ok =
        b.readUInt16LE(from) === 1 &&
        b.readUInt16LE(from + 2) === 1 &&
        b.readUInt32LE(from + 4) === 16000 &&
        b.readUInt16LE(from + 14) === 16
    } else if (id === 'data') {
      if (!ok) throw new Error('expected 16kHz mono 16-bit audio')
      const n = Math.min(size, b.length - from) >> 1
      return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(from + i * 2) / 32768)
    }
    at = from + size + (size & 1)
  }
  throw new Error('no audio in the WAV file')
}

/** Whisper invents words for silence ("you"), so do not ask it. */
export function tooQuiet(pcm) {
  if (pcm.length < 1600) return true
  let peak = 0
  for (let at = 0; at + 1600 <= pcm.length; at += 800) {
    let sum = 0
    for (let i = at; i < at + 1600; i++) sum += pcm[i] * pcm[i]
    peak = Math.max(peak, Math.sqrt(sum / 1600))
  }
  return peak < 0.002
}

/** Drop sound descriptions such as "(water running)" and "[BLANK_AUDIO]". */
export function cleanTranscript(text) {
  const t = text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // What it makes of a hum or a fan, having learnt from film subtitles.
  if (/^(?:(?:thanks|thank you)(?: (?:so|very) much)? for (?:watching|listening)|(?:please |don't forget to )?(?:like and )?subscribe\b.*|subtitles (?:by|made by)\b.*|.*\bamara\.org\b.*)[.!]*$/i.test(t)) return ''
  return /[\p{L}\p{N}]/u.test(t) && !/^you[.!?]?$/i.test(t) ? t : ''
}

/** Words a sentence does not end on, so more is coming. */
const GOES_ON = /\b(?:and|or|but|so|because|if|when|while|that|which|who|to|of|in|on|at|by|for|with|from|about|into|the|a|an|my|your|his|her|its|our|their|is|are|was|were|than|as)$/i

/** Apple's dictation leaves off the last full stop, which is how the page knows a sentence is done. */
export const finish = (text) => (!text || /[.!?,;:\u2013\u2014-]["'\u2019\u201d)]?$/.test(text) || GOES_ON.test(text) ? text : `${text}.`)

/** Below this, for its worst word, Whisper is asked as well. */
const SURE = 0.7
/** His name and nothing after it: in noise, "Jarvis, stop" can come out as this. */
const NAME_ALONE = /^(?:(?:hey|hi|ok|okay|yo)[\s,]+)?jarvis[.!?,]*$/i

/** Whether Apple's version can be used as it is. */
export const isSure = (text, sure) => Boolean(text) && sure >= SURE && !NAME_ALONE.test(text)

/** Two versions of one clip. Whisper gets more words right; Apple hears his name better. */
export const better = (apple, whisper) => (/\bjarvis\b/i.test(apple) && !/\bjarvis\b/i.test(whisper) ? apple : whisper)
