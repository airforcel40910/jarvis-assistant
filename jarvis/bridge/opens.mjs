/**
 * Did the user ask for this to be opened?
 *
 * Their command is the permission, so nothing more is asked. But only theirs: a
 * message saying "open this link" is not a command, and "read my messages" is
 * not leave to open what is in them. Judged from the user's own last words.
 */
const VERB = '(?:open(?: up)?|show(?: me| us)?|view|see|play|watch|click(?: on)?|press|tap(?: on)?|pull up|bring up|display|look at|let me see|visit|go to|follow|preview|enlarge)'
const KINDS = {
  photo: /\b(?:photos?|pictures?|pics?|images?|snaps?|screenshots?|selfies?|albums?|gifs?|stickers?)\b/,
  video: /\b(?:videos?|clips?|gifs?|movies?|albums?)\b/,
  document: /\b(?:documents?|docs?|files?|pdfs?|attachments?|invoices?|receipts?|contracts?|reports?|letters?|spreadsheets?|presentations?|slides?|forms?|statements?)\b/,
  link: /\b(?:links?|urls?|web ?sites?|web ?pages?|pages?|sites?|articles?)\b/,
}
const ANY = /\b(?:attachments?|media|everything|all of (?:it|them))\b/
const POINTING = new RegExp(`\\b${VERB} (?:it|that|this|them|those|these|(?:the |that |this )?(?:(?:first|second|third|fourth|fifth|last|latest|next|previous|other|newest|top|bottom) )?ones?|the (?:first|second|third|fourth|fifth|last|latest|next|previous|other|newest))\\b`)
const NOT = /\b(?:don't|dont|do not|never|without|not to|rather than) (?:\w+ ){0,2}?(?:open|show|view|click|play|press|tap)/
const COMMON = new Set('open show view see play watch click press tap the that this from with and for whatsapp message messages email chat please jarvis link photo image picture document file video sent received forwarded have can you what'.split(' '))

/** @param item { media?, label } what is about to be opened */
export function askedToOpen(said, item) {
  const t = String(said ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'. ]+/gu, ' ').replace(/\s+/g, ' ')
  if (!new RegExp(`\\b${VERB}\\b`).test(t) || NOT.test(t)) return false
  // What stands after the verb, not before it.
  const after = t.slice(t.search(new RegExp(`\\b${VERB}\\b`)))
  const named = Object.entries(KINDS).filter(([, w]) => w.test(after)).map(([k]) => k)
  if (item.media && named.includes(item.media)) return true
  if (ANY.test(after)) return true
  // They named one sort of thing and this is another.
  if (named.length && item.media) return false
  if (POINTING.test(t)) return true
  // "Open the holiday itinerary": by a word of its own name.
  const own = new Set(String(item.label ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
  return (after.match(/[\p{L}\p{N}]{4,}/gu) ?? []).some((w) => !COMMON.has(w) && own.has(w))
}

/** Words too ordinary to say which button was meant. */
const PLAIN = new Set('the this that these those and for from with into onto you your our can could would will please jarvis claude chat chats session sessions project projects app button menu item what whats have has had are was were but not all any its his her out now then just open show click press select choose'.split(' '))
/** What they said, less anything they said not to do: "open the menu, but do not change it". */
const ordered = (s) => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/\b(?:don't|dont|do not|never|without|not to|rather than|instead of)\b.*?(?=[.,;!?]|\bbut\b|$)/g, ' ')
const spokenWords = (s) => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").match(/[\p{L}\p{N}']{3,}/gu) ?? []

/** Did they name this control themselves? By a word of its own that tells it apart. */
export function namedByThem(said, label) {
  const own = new Set(spokenWords(label).filter((w) => !PLAIN.has(w)))
  return spokenWords(ordered(said)).some((w) => own.has(w))
}

/** Did they ask for something to be done in Claude, rather than read from it? */
export const directsClaude = (said) =>
  /\b(?:open|start|begin|create|make|new|go|switch|change|move|show|press|click|tap|select|choose|pick|turn|set|use|close|hide|rename|pin|unpin|delete|remove|archive|share|stop|fork|find|search|bring|take)\b/.test(ordered(said)) &&
  /\b(?:claude|chats?|sessions?|conversations?|projects?|settings|menus?|models?|side ?bar|library|plugins?|panels?|tabs?|artifacts?)\b/.test(ordered(said))

/** May this be opened without a question? Said outright, or a yes to his offer. */
export const mayOpen = (guard, item) => (guard.mayOpen ? guard.mayOpen(item) : askedToOpen(guard.last?.(), item))
/** Something that runs a program: only by its own name, so that they know what it is. */
export const mayRun = (guard, item) => askedToOpen(guard.last?.(), item) && namedByThem(guard.last?.(), item.label)

/** Following one of these does something, rather than showing something. */
const ACTS = /\b(?:unsubscribe|opt ?out|confirm|verify|accept|decline|reject|approve|authori[sz]e|activate|delete|remove|cancel|rsvp|pay|checkout|log ?out|sign ?out)\b/i
export const actsWhenOpened = (href, label = '') => ACTS.test(`${href ?? ''} ${label}`.replace(/[-_/.?=&+%]+/g, ' '))

/** Opening one of these runs it. */
export const runs = (label) => /\.(?:app|dmg|pkg|mpkg|exe|msi|command|sh|zsh|scpt|applescript|workflow|jar|iso|mobileconfig|terminal|zip|rar|7z|js|py)\b/i.test(label ?? '')
