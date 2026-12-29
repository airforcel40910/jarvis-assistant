/**
 * "Put hello in the box and send it": the order is the yes.
 *
 * Asking again after that is asking twice. But it only stands in for an answer
 * where nothing is left to check: they said to send, the words going out are the
 * words they said, and it goes where they said. Anything he wrote himself, any
 * email, anything with more than one box filled in, and any doubt is still shown
 * and asked about. One order sends once.
 */
const SEND = /\b(?:send|press (?:send|enter|return)|hit (?:send|enter|return)|click (?:on )?(?:the )?send|sent it)\b/
const NOT = /\b(?:don'?t|do not|never|without|before|not to|rather than|instead of|until|unless|if)\b[^.!?]{0,40}\b(?:send|sending|sent)\b|\b(?:draft|show me first|let me (?:see|check|read)|read it (?:back|to me)|check with me|ask me)\b/
const ASKING = /^(?:did|have|has|had|was|were|when|who|why|what|how|is|are|should|shall)\b/
/** Where a message goes to one conversation, and not to the world. */
export const TALKS = /^(?:messages|whatsapp|telegram|signal|slack|microsoft teams|discord|messenger|claude|chatgpt|claude\.ai|chatgpt\.com|chat\.openai\.com|web\.whatsapp\.com|web\.telegram\.org|app\.slack\.com|www\.messenger\.com|teams\.microsoft\.com|discord\.com|gemini\.google\.com)$/i
export const ASSISTANTS = /^(?:claude|chatgpt|claude\.ai|chatgpt\.com|chat\.openai\.com|gemini\.google\.com)$/i
const NAMELESS = /^(?:WhatsApp|Telegram|Messages|Messenger|Slack|Teams|Discord|Signal|Claude|ChatGPT|Gemini|Jarvis|Chrome|Google|I|It|The|This|That|My|Send|Yes|And|A)$/

export const plain = (s) => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/(?<!\p{L})'|'(?!\p{L})/gu, ' ').replace(/\s+/g, ' ').trim()
const list = (s) => plain(s).split(' ').filter(Boolean)

/** All but a word or so in ten of `text`, in order and close together, in `said`. */
function spoken(text, said) {
  const want = list(text)
  const got = list(said)
  if (!want.length) return false
  for (let from = 0; from < got.length; from++) {
    if (got[from] !== want[0]) continue
    let at = from
    let hits = 0
    for (const w of want) {
      const next = got.slice(at, at + 4).indexOf(w)
      if (next < 0) continue
      at += next + 1
      hits++
    }
    if (hits >= want.length - Math.floor(want.length / 10) && at - from <= want.length + 3) return true
  }
  return false
}

/**
 * @param last    the user's own last words
 * @param recent  those and what they said just before, as one string
 * @param f       facts about the control, from the page or the app
 */
export function orderedToSend(last, recent, action, f) {
  const now = plain(last)
  if (!SEND.test(now) || NOT.test(now) || ASKING.test(now)) return false
  const presses = action === 'enter' ? f.kind === 'text' : action === 'click' && f.kind === 'button' && /^send(?: (?:message|prompt|now))?$/i.test((f.label ?? '').trim())
  if (!presses || f.secret || f.form?.secretFilled || f.people?.length) return false
  const talks = TALKS.test(f.host)
  const filled = (f.form?.fields ?? []).filter(([k, v]) => String(v).trim() && !(talks && /\bsearch\b/i.test(k)))
  // A form with several answers in it is more than one thing said.
  if (!talks && (filled.length !== 1 || action === 'enter')) return false
  const text = action === 'enter' && String(f.value ?? '').trim() ? f.value : filled.length === 1 ? filled[0][1] : ''
  if (!spoken(text, recent)) return false
  if (!talks || ASSISTANTS.test(f.host)) return true

  // Whose conversation is open has to be known, and has to be the one named.
  const chat = f.chat ?? ''
  if (!chat || /picked in the list/.test(chat)) return f.host.includes('.') && !names(recent, text).length
  const called = new Set(list(chat).filter((w) => w.length > 2))
  const who = names(recent, text)
  return who.length === 0 || who.every((w) => called.has(plain(w)))
}

/** The people an order names: "to Mark", "message Anna". Their capitals survive. */
function names(said, text) {
  const own = new Set(list(text))
  return [...String(said).matchAll(/\b(?:[Tt]o|[Tt]ell|[Mm]essage|[Tt]ext|[Aa]sk|[Ww]hats[Aa]pp|[Rr]eply to|[Ff]or|[Oo]pen|[Ww]ith)\s+(\p{Lu}[\p{L}'’-]+)/gu)]
    .map((m) => m[1].replace(/['’]s$/, ''))
    .filter((w) => !NAMELESS.test(w) && !own.has(plain(w)))
}
