/**
 * One yes is enough.
 *
 * He puts words in a box, says so, and asks "Shall I, sir?". The yes to that is
 * the yes to sending, so the safety check must not put the same question again.
 * It is worked out here from what he really asked and what they really said,
 * never from what Claude reports of it.
 */
import { consent } from '../src/lib/consent.ts'
import { TALKS, ASSISTANTS, plain } from './sends.mjs'

const SENDS = /\b(?:send|submit|post)\b/i
const HOLDS = /\b(?:not|don't|hold off|wait|without|before|instead of|leave)\b.{0,30}\b(?:send|sending|submit|post)/i
const OPENS = /\b(?:open|show|view|play|bring up|pull up|go to|take you to|switch to)\b/i
/** "Does that read well?", "Happy with that?", and "Shall I, sir?" itself. */
const APPROVES = /^(?:and )?(?:shall|should|may) i(?:,? sir)?\?$|\b(?:happy with|sound|read|look|all right|alright|good to go|go ahead|will that do|approve|is that (?:right|good|okay|ok|fine))\b/i
const WORKS_ON_IT = /\b(?:write|draft|add|change|reword|shorten|include|redo|open|look (?:at|into|for)|read (?:it|that|the))\b/i

/** What his last reply asked, if it ended by asking something. `drafted`: words of his are waiting in a box. */
export function offered(reply, drafted = false) {
  const text = String(reply ?? '').replace(/[’‘]/g, "'").trim()
  if (!text.endsWith('?')) return { drafted }
  const q = text.split(/(?<=[.!?]["”'»)]{0,2})\s+|\n+/).at(-1).trim()
  const about = drafted || /\bprompt\b/i.test(text)
  return {
    drafted,
    either: /\bor\b/i.test(q),
    send: !HOLDS.test(q) && (SENDS.test(q) || (about && APPROVES.test(q) && !WORKS_ON_IT.test(q))),
    open: OPENS.test(q) && !SENDS.test(q),
  }
}

/** Their answer, less words that add nothing to a yes: "yes, send that to Claude Code as it is". */
const bare = (said) =>
  String(said ?? '')
    .replace(/[’‘]/g, "'")
    .replace(/\b(?:just )?(?:as (?:it|that) is|as is|for me|then|right away|straight away)\b/gi, ' ')
    .replace(/\b(?:to|in|into) (?:the )?(?:claude|cloud)(?: code)?(?: (?:chat|session|app))?\b/gi, ' ')
    .replace(/\b(send|submit|post) (?:the|that|this) prompt\b/gi, '$1 it')
const YES = /\b(?:yes|yeah|yep|yup|sure|ok|okay|go ahead|go for it|please do|certainly|of course|absolutely|definitely)\b/i

/**
 * What they agreed to: { send, open }.
 * `over`: said while he was speaking, when his own "send it" may be what was
 * heard. Then only a word he did not say himself will do.
 */
export function agreedTo(offer, said, over = false) {
  const no = { send: false, open: false }
  if (!offer || consent(bare(said)) !== 'yes' || (over && !YES.test(said))) return no
  const says = SENDS.test(said)
  return {
    // "Send it now, or wait?" is not answered by "yes".
    send: offer.send ? !offer.either || says : Boolean(offer.drafted && says),
    open: Boolean(offer.open && !offer.either),
  }
}

/** "Wait", "leave it there", "don't send it yet". At the start of what they say, or of a
 *  part of it, so that "say I cannot wait" is not one. */
const HOLD =
  /(?:^|[.,;!?]\s*|\b(?:but|please|jarvis|just|no|yes)[,\s]+)(?:wait(?! for (?!me\b))|hold on|hold off|hang on|hold it|not yet|never ?mind|forget it)\b|(?:^|[.,;!?]\s*|\b(?:but|and|then|so|please|jarvis|just|no|yes)[,\s]+)leave (?:it|that|them)(?! out)\b|^(?:(?:no|please|jarvis)[,\s]+)*(?:stop|cancel)\b|\b(?:leave|keep) (?:it|that) (?:there|in the box|for now|unsent)\b|\b(?:don't|do not|not to|never|without|before (?:you|we|i)|rather than|hold off(?: on)?) (?:\w+ ){0,2}?(?:send|sending|submit|submitting|post|posting)\b|\b(?:not|isn't) (?:be )?(?:sent|send)\b|\b(?:let me (?:see|check|read|look|hear)|show me first|read it (?:back|to me|out)|check with me|ask me)\b|\bi(?:'ll| will) send it\b/i
/** Something else altogether, which is asked about like any first draft. */
const AFRESH = /\b(?:new|another|different|separate|second|next) (?:prompt|message|one|draft)\b|\b(?:write|draft|compose) (?:me |him |her |them )?(?:a|an) (?:\w+ ){0,2}(?:prompt|message)\b|\b(?:scrap|bin|delete) (?:it|that|this)\b|\bstart (?:again|afresh|over)\b/i
/** Wanting to know something, rather than wanting it changed. */
const WONDERS = /^(?:(?:so|and|but|jarvis|sorry)[,\s]+)*(?:what(?!(?:'s)? about| if)|why (?!not|don't)|how (?!about)|when|where|who|which|did|does|has|have|is|are|was|were)\b/i

/**
 * "Shall I, sir?" "Make it shorter." The change is the yes to sending as well,
 * once it has been made. What else they may have meant: 'hold' or nothing.
 */
export function amends(offer, said) {
  const t = String(said ?? '').replace(/[’‘]/g, "'").trim()
  if (!offer?.send || !t) return null
  if (HOLD.test(t)) return 'hold'
  if (/^(?:no|nope|nah|negative)[\s,.!]*(?:thanks|thank you|jarvis|sir)?[\s.!]*$/i.test(t)) return 'hold'
  return AFRESH.test(t) || WONDERS.test(t) ? null : 'edit'
}

export const same = (a, b) => {
  const [x, y] = [plain(a), plain(b)]
  // Long writing is read only so far.
  return x !== '' && (x === y || (Math.min(x.length, y.length) > 3000 && (x.startsWith(y) || y.startsWith(x))))
}
const place = (f) => JSON.stringify([f.host, f.path ?? '', f.chat ?? ''])
const SENDER = /^(?:send|submit|queue)(?: (?:a |the |your )?(?:message|prompt|reply|now))?$/i

/** Did his reply give these words, and the name of whoever this conversation is with? */
export function readOut(f, text, reply) {
  const all = ` ${plain(reply)} `
  const names = plain(f.chat).split(' ').filter((w) => w.length > 2)
  return TALKS.test(f.host) && plain(text) !== '' && all.includes(` ${plain(text)} `) && names.some((w) => all.includes(` ${w} `)) && !/picked in the list/.test(f.chat)
}

/** Is this the sending of `draft`, in the box and the conversation where he put it? */
export function sendsDraft(action, f, draft, rewritten, reply = '') {
  const presses = action === 'enter' ? f.kind === 'text' : action === 'click' && f.kind === 'button' && SENDER.test((f.label ?? '').trim())
  // An email is always shown, with who it goes to.
  if (!presses || f.secret || f.form?.secretFilled || f.people?.length) return false
  const helper = ASSISTANTS.test(f.host)
  // Not yet in a box when they said yes. A prompt to an assistant may go. To a
  // person, only the very words he had just read out, to somebody he named.
  if (!draft) return helper || readOut(f, action === 'enter' ? f.value : (f.form?.fields ?? []).filter(([, v]) => String(v).trim()).map(([, v]) => v).join(' '), reply)
  if (draft.host !== f.host) return false
  const talks = TALKS.test(f.host)
  if (!helper && (draft.chat ?? '') !== (f.chat ?? '')) return false
  // Who it goes to has to be known, in an app where it goes to a person.
  if (!helper && talks && !f.host.includes('.') && (!f.chat || /picked in the list/.test(f.chat))) return false
  const filled = (f.form?.fields ?? []).filter(([, v]) => String(v).trim())
  if (!talks && filled.length > 1) return false
  const there = [...(action === 'enter' ? [f.value] : []), ...filled.map(([, v]) => v)]
  if (there.some((v) => same(v, draft.text))) return true
  // They may have put a word right themselves. He may not, after the yes.
  return !rewritten && place(draft) === place(f)
}

/** Is this writing meant to be sent, rather than a name typed in a form? */
export const composes = (f, text) => f.kind === 'text' && !f.secret && (TALKS.test(f.host) || (plain(text).split(' ').length >= 4 && !(f.form?.fields?.length > 1)))

/** Told to Claude after words have been put in a box and not sent. */
export const askNow = (state) =>
  state === 'yes'
    ? 'The words are in the box and have NOT been sent. They have already said yes: send it now, without asking again.'
    : state === 'edit'
    ? 'The change is in the box and has NOT been sent. The change they asked for was also their yes: send it now, without asking, and then tell them in a few words that it is changed and has gone. Do not say "Shall I, sir?". Only if they told you to wait or not to send, leave it.'
    : state === 'hold'
    ? 'The words are in the box and have NOT been sent. They told you not to send: leave it there, say so in a few words, and do not ask "Shall I, sir?".'
    : 'The words are in the box and have NOT been sent. If they have already told you to send it, send it now. If they said to leave it there, leave it. Otherwise say in a few words that it is in the box, and where, end with exactly "Shall I, sir?", and stop. Their yes sends it, and so does a change they ask for: make it, press Send at once, and never ask a second time.'
