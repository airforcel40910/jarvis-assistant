/**
 * Is he the one being spoken to?
 *
 * For when he answers anyone at an unlocked Mac, with no check of whose voice it
 * is. The room is full of talk that is not for him: a television, a phone call,
 * somebody else. So he wants his name, unless the words plainly carry on from
 * what he has just said or heard.
 */
const NAME = "(?:jarvis|jarvys|jervis|javis|jarviss|travis|java's|jarv)"
const CALL = `(?:(?:hey|hi|ok|okay|yo|right|alright|so|and|now|no|yes|yeah|please|thanks|thank you|stop|wait)[\\s,.!]+){0,2}`
const FIRST = new RegExp(`(?:^|[.!?]\\s+)["'“]?${CALL}${NAME}\\b(?!['’]s?\\b)`, 'i')
const LAST = new RegExp(`\\b${NAME}[\\s.,!?"”]*$`, 'i')

/** His name at either end of what was said, not merely mentioned in it. */
export const named = (text: string) => FIRST.test(text.trim()) || LAST.test(text.trim())

/** A follow-up may leave his name out for this long after he finishes. */
export const FOLLOW_MS = 12_000
/** So many follow-ups in a row, then he wants to hear his name again. A
 *  television could otherwise keep a conversation going all evening. */
export const FOLLOW_MOST = 8

const HUSH = /^(?:(?:please|no|ok|okay)[\s,]+)?(?:stop|stop it|stop talking|wait|hold on|enough|that's enough|quiet|be quiet|shut up|never ?mind|cancel|cancel that|pause)[.!]?$/i

export type Around = {
  /** Something is already half said, and this goes on from it. */
  held?: boolean
  /** From when he finished to when they began, in ms. */
  after: number
  /** He is thinking or talking. */
  busy: boolean
  /** Follow-ups without his name since it was last heard. */
  run?: number
  /** Plainly the voice he was taught, or plainly another. */
  same?: boolean
  other?: boolean
}

export function forHim(text: string, a: Around): boolean {
  if (named(text)) return true
  if (a.other) return false
  if (a.held) return true
  // Cutting in on him takes his name, a word that can only be meant for him, or their own voice.
  if (a.busy) return a.same === true || HUSH.test(text.trim())
  return a.after < FOLLOW_MS && (a.same === true || (a.run ?? 0) < FOLLOW_MOST)
}
