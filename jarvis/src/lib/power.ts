/**
 * How awake he is, and the words that change it.
 *
 *   on       the usual: his name wakes him, and he stays open for a follow-up.
 *   standby  silent until a sentence begins with his name. Overhearing it in
 *            the middle of one, or something that only sounds like it, is not
 *            enough.
 *   off      dimmed to yellow and silent, and deaf to everything but "Jarvis, wake up".
 *
 * These are matched here, on this machine, without Claude: turning him off has
 * to work every time, however it is put and however often it is repeated. Only
 * asking about it, or shutting something else down, is left alone. What this
 * misses Claude can still do, with ui_power.
 */
export type Power = 'on' | 'standby' | 'off'
export type Command = 'standby' | 'off' | 'wake'

const NAME = '(?:jarvis|jarvys|jervis|javis|jarviss)'
const CALL = `(?:(?:hey|hi|ok|okay|yo|right|alright)[\\s,]+)?${NAME}`

/** His name opening a sentence, and not a possessive. */
const ADDRESSED = new RegExp(`(?:^|[.!?]\\s+)["'“]?${CALL}(?![\\w'’])[\\s,.:;!?–—-]*`, 'i')

/** Politeness and padding that changes nothing about what was asked. */
const PADDING =
  /\b(?:please|now|sir|thanks|thank you|for (?:the|to)?\s?(?:night|day|evening|now|today)|good ?(?:night|morning|afternoon|evening)|can you|could you|would you|will you|you can|i want you to|i'd like you to|just)\b/g

const STANDBY =
  /(?:\b(?:go|get|switch|change|enter|put yourself|set yourself|be|stay|back)\s+)*(?:\b(?:on|in|to|into|onto)\s+)*\b(?:standby|stand ?bye?)\b(?:\s+mode\b)?/g
const OFF =
  /(?:\b(?:go|switch|change|enter)\s+(?:(?:in|to|into)\s+)*)?\b(?:shut ?down|shutting ?down|shutting (?:yourself|jarvis) (?:down|off)|shut (?:yourself|jarvis) (?:down|off)|power (?:down|off)|power (?:yourself|jarvis) (?:down|off)|(?:turn|switch) (?:yourself|jarvis) off|go to sleep|sleep mode)\b(?:\s+mode\b)?/g
/** These could be about anything, so they need his name beside them. */
const OFF_BY_NAME = /\b(?:shut it (?:down|off)|(?:turn|switch) (?:it )?off|shut off|shot down)\b/g

/** Everything people wrap round an order without changing it. */
const WRAPPING = new RegExp(
  `\\b(?:${[
    "for (?:fuck|god|christ|heaven|goodness|pity)(?:'?s)? ?sake", 'for (?:the )?(?:night|day|evening|now|today)', 'good ?(?:night|morning|afternoon|evening|bye)', 'bye',
    '(?:when )?i (?:just )?(?:said|say|told you|tell you|asked you|ask you)', "i(?:'m| am) (?:telling|asking) you", "i(?:'d| would) like you to", 'i (?:want|need) you to',
    "(?:it's |it is )?time to", "let's", 'go ahead', 'hurry up', 'come on', 'right away', 'straight away', 'at once', 'be quiet', 'shut up', 'never ?mind', 'forget (?:it|that)', 'cancel that',
    "that(?:'s| is|'ll be| will be) (?:all|enough|it)", "(?:we're|i'm|we are|i am) (?:all )?(?:done|finished)",
    'thank you', 'thanks', 'please', 'jarvis', 'sir', 'mate', 'now', 'just', 'can', 'could', 'would', 'will', 'should', 'must', 'need to', 'have to', 'you', 'yourself', 'to', 'and', 'then', 'so', 'well', 'again', 'already',
    'immediately', 'quickly', 'completely', 'fully', 'actually', 'ok', 'okay', 'right', 'alright', 'yes', 'yeah', 'yep', 'no', 'hey', 'hi', 'yo', 'oh', 'um', 'uh', 'er', 'erm', 'ah', 'stop', 'listen', 'go', 'into', 'mode',
    'fuck(?:ing)?', 'bloody', 'damn', 'goddamn', 'hell', 'shit', 'the',
  ].join('|')})\\b(?!')`,
  'g',
)
const bare = (s: string) => s.replace(WRAPPING, ' ').replace(/\s+/g, ' ').trim()

/** "Why won't you", "you still haven't": a complaint that he has not, which is asking again. */
const COMPLAINT =
  /\b(?:why\s+)?(?:(?:you|jarvis)\s+)?(?:still\s+)?(?:didn't|haven't|won't|aren't|did not|have not|will not|are not|you're not|you're still not)\s+(?:(?:you|jarvis|still|just|fucking)\s+)*(?=[§¤])/g
const REFUSED = /\b(?:don't|do not|doesn't|didn't|never|not|no need|without|instead of|rather than)\s+(?:[\w']+\s+){0,3}[§¤]/
/** Asking about it, or wanting it written, said or remembered. */
const ABOUT = /\b(?:how|what|what's|when|if|who|where|which|whether|did|does|is|was|were|remind|write|type|send|message|text|email|search|google|play|say|saying|called|means?)\b/
const TOLD = /\b(?:you|you (?:can|could|should|must|need to|have to)(?: just| now)?|(?:want|need|like|told|tell|asked|telling|asking) (?:you|jarvis) to(?: just)?|time to|let's|go ahead and)\s*$/
const BY_NAME = /\bjarvis\s*$/
const HIS_NAME_ASIDE = /\b(?:make|get|does|did|if|when|is|was|will|should|how|about)\s+jarvis\s*$/
/** After the order: only why, or that they are off. */
const REASON = /^(?:i'm|i am|i'll|i will|i've|i have|we're|we are|we'll|because|cause|cos|until|till|see you|talk to you|speak to you)\b/

/** The order in one sentence, if it is one: the last, should there be several. */
function orderIn(sentence: string): 'standby' | 'off' | null {
  let s = sentence.replace(STANDBY, ' § ').replace(OFF, ' ¤ ')
  if (/\bjarvis\b/.test(s)) s = s.replace(OFF_BY_NAME, ' ¤ ')
  s = s.replace(/\s+/g, ' ').replace(COMPLAINT, ' ')
  const at = Math.max(s.lastIndexOf('§'), s.lastIndexOf('¤'))
  if (at < 0 || REFUSED.test(s)) return null
  const order = s[at] === '§' ? 'standby' : 'off'
  const after = bare(s.slice(at + 1))
  if (after && !REASON.test(after)) return null
  const before = s.slice(0, at).split(/[§¤]/).pop()!
  if (!bare(before)) return order
  if (BY_NAME.test(before)) return HIS_NAME_ASIDE.test(before) ? null : order
  return TOLD.test(before) && !ABOUT.test(before) ? order : null
}

/** Standby or shut down, however it was put. The last thing said is what counts. */
function restIn(text: string): 'standby' | 'off' | null {
  const sentences = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(new RegExp(`\\b${NAME}\\b(?!')`, 'g'), 'jarvis')
    .split(/[.!?]+/)
    .map((s) => s.replace(/[^a-z']+/g, ' ').trim())
  let order: 'standby' | 'off' | null = null
  for (const s of sentences) {
    if (/^(?:(?:no|wait|jarvis|actually)\s+)*(?:don't|do not|cancel that|never ?mind|forget (?:it|that))(?:\s+(?:do that|jarvis|shut down))*$/.test(s)) order = null
    else order = orderIn(s) ?? order
  }
  return order
}

const WAKE = /^(?:wake up|wake|reawaken|re-?awake|awaken|wake yourself up|time to wake up|power up|start up|come back online)$/

export const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(new RegExp(`\\b(?:hey|hi|ok|okay|yo|right|alright)?\\s*${NAME}\\b(?!')`, 'g'), ' ')
    .replace(/[^a-z' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(PADDING, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The power command in what was said, or null. */
export function commandIn(text: string): Command | null {
  return restIn(text) ?? (WAKE.test(plain(text)) ? 'wake' : null)
}

/** Told to rest: obeyed the moment it is made out, not once they stop talking. */
export const isRest = (text: string) => restIn(text) !== null

/** What was asked of him on standby, '' for his name alone, null for nothing. */
export function addressed(text: string): string | null {
  const m = ADDRESSED.exec(text)
  return m ? text.slice(m.index + m[0].length).trim() : null
}

/**
 * While off: his name with "wake up" right beside it, and nothing else will do.
 *
 * Looser about the sound of both words than anywhere else. Only the pair is
 * ever accepted, so a mishearing cannot do harm, while missing it leaves
 * someone calling to an assistant that will not answer.
 */
const SLEEPER = '(?:jarvis|jarvys|jervis|javis|jarviss|jarvis\'s|travis|garvis|jarves|charvis|jarv|java\'s|jovis)'
const RISE = '(?:wake(?:y)?|woke|wait|weak|week|make|awake) ?(?:-|\\s)?up|re-?awaken?|awaken|wake'
const WAKING = new RegExp(
  `\\b${SLEEPER}\\b[\\s,.!?;:–—-]*(?:(?:please|now|time to|can you|could you|it's time to|hey|and|you can)\\s+){0,3}(?:${RISE})\\b|\\b(?:${RISE})\\b[\\s,.!?;:–—-]*(?:(?:now|please|hey|my)[\\s,]+){0,2}${SLEEPER}\\b`,
  'i',
)
export function wokenBy(text: string): boolean {
  return WAKING.test(text.replace(/[’‘]/g, "'"))
}

/** The hour belongs to the farewell. After a shutdown the riff comes first. */
export const greeting = (from: Power) => (from === 'off' ? 'Welcome back, sir.' : 'At your service, sir.')

/** By the clock on this Mac. */
export function farewell(hour: number): string {
  if (hour >= 18 || hour < 4) return 'Good night, sir.'
  return hour < 12 ? 'Good day, sir.' : 'Good afternoon, sir.'
}

const KEY = 'jarvis.power'

/** Survives a reload, a restart of the app and a restart of the Mac. */
export function savedPower(): Power {
  try {
    const p = localStorage.getItem(KEY)
    return p === 'standby' || p === 'off' ? p : 'on'
  } catch {
    return 'on'
  }
}

export function savePower(p: Power) {
  try {
    localStorage.setItem(KEY, p)
  } catch {
    /* then it lasts until the next reload */
  }
}
