/** The words of a telephone call: when they have finished, and what can be read aloud. */
import { reading } from '../src/lib/voicelock.ts'

/** Whether these words are only his own, come back through the phone's speaker. */
export const isEcho = (text, spoken) => Boolean(text && spoken) && reading(spoken, text).true >= 0.75

const CONTINUES =
  /\b(and|or|but|so|because|since|if|when|while|that|which|who|to|of|in|on|at|by|for|with|from|about|into|the|a|an|my|your|his|her|its|our|their|is|are|was|were|be|do|does|did|have|has|can|could|would|should|will|must|like|than|then|as|very|really|just|some|any)$/i

/**
 * How long to wait for more, the rules of `holdFor` in src/lib/voice.ts. A line
 * has more gaps in it than a room, so a little longer. `answering` is a reply to
 * "Shall I, sir?", where one word is the whole of it.
 */
export function holdFor(text, answering = false) {
  const t = text.trim()
  if (/[,;:–—-]$/.test(t) || CONTINUES.test(t)) return 1700
  if (answering) return 150
  if (/[.!?]$/.test(t)) return 150
  return t.split(/\s+/).length <= 2 ? 1500 : 450
}

export const withoutName = (text) =>
  text.replace(/^\s*(?:(?:hey|hi|ok|okay|yo)[\s,]+)?(?:jarvis|jarvys|jervis|javis|jarviss)\b[\s,.:;!?–—-]*/i, '').trim()

const BYE =
  /^(?:(?:ok|okay|right|great|perfect|lovely|no|thanks|thank you|cheers)\s+)*(?:goodbye|good bye|bye|bye bye|hang up|end the call|that's all|that is all|that'll be all|that will be all|speak later|talk later|good night)(?:\s+(?:for now|then|now|thanks|thank you|please|jarvis|sir))*$/

export const isGoodbye = (text) => BYE.test(text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim())

/** The same cleaning as `shape` in src/lib/tts.ts: only words are read out. */
export const sayable = (text) =>
  text
    .replace(/^\s*Sources?:.*$/gim, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s]*[^\s.,;:!?)\]]/g, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/([^,\s])\s+(sir)(\s*[.,!?;:]|\s*$)/gi, '$1, $2$3')
    .replace(/\s+/g, ' ')
    .trim()

const ABBREVIATION = /\b(?:mr|mrs|ms|dr|prof|st|vs|etc|e\.g|i\.e|no|approx)\.$/i

/** Cuts an answer into sentences as it arrives. */
export function sentences(emit) {
  let held = ''
  return {
    add(delta) {
      held += delta
      let from = 0
      for (const m of held.matchAll(/[.!?]["'”’)\]]?(?=\s)|\n\n/g)) {
        const end = m.index + m[0].length
        if (ABBREVIATION.test(held.slice(from, end))) continue
        emit(held.slice(from, end))
        from = end
      }
      held = held.slice(from)
    },
    end() {
      if (held.trim()) emit(held)
      held = ''
    },
  }
}

const ROWS = 8
const LONG = 400

/**
 * What a window would have shown, said aloud. There is no screen on a call, so
 * anything left out has to be owned up to before the question is put.
 */
export function readOut({ title, site, rows = [], said }) {
  const lines = rows.slice(0, ROWS).map(([k, v]) => `${k ? `${k}: ` : ''}${aloud(String(v)).slice(0, LONG)}`.replace(/[.\s]*$/, '.'))
  const missing = rows.length > ROWS || rows.some(([, v]) => aloud(String(v)).length > LONG)
  // The question often says the title over again, and once is enough.
  const again = said.toLowerCase().includes(title.toLowerCase())
  return [
    ...(again ? [] : [`${title}.`]),
    ...(site && site !== 'Files on this Mac' ? [`${site}.`] : []),
    ...lines,
    ...(missing ? ['That is not the whole of it. The rest is too long to read out.'] : []),
    said,
  ]
}

/** A file's place as a person would say it: "Documents, Letters, to Ann.txt". */
const aloud = (v) => (/^(?:~|\/)\/?[^\n]*$/.test(v) && v.includes('/') ? v.replace(/^~?\//, '').split('/').join(', ') : v)
