/**
 * What Jarvis may press on a web page: at once, after "Shall I, sir?", or never.
 *
 * Judged from what is actually on the page, never from what Claude says about
 * it. Anything not recognised as harmless is asked about, so a mistake here
 * costs the user a word rather than a sent message.
 */

import { TALKS } from './sends.mjs'
import { actsWhenOpened, directsClaude, namedByThem, runs } from './opens.mjs'

/** Passwords, codes and money. Used inside the page too, so kept to plain syntax. */
export const SECRET =
  'pass ?word|pass ?code|pass ?phrase|\\bpin\\b|one.?time|verification code|security code|2fa|\\botp\\b|card ?number|credit card|debit card|name on card|\\bcvv\\b|\\bcvc\\b|\\bcsc\\b|expiry|expiration|sort ?code|account ?number|routing ?number|\\biban\\b|\\bbic\\b|swift code|national insurance|social security|\\bssn\\b|passport|driving licen[cs]e|api ?key|secret key|private key|seed phrase|recovery phrase'
const secret = new RegExp(SECRET, 'i')

const MONEY =
  /\b(?:buy|pay|purchase|check ?out|place (?:your |my )?(?:order|bid|bet)|order now|complete order|confirm (?:order|payment|purchase)|donate|transfer|send money|withdraw|deposit|trade|sell|invest|top up|start (?:free )?trial|upgrade (?:plan|now)|add (?:card|payment))\b|[£$€]\s?\d/i
const BANKS =
  /(?:^|\.)(?:paypal|stripe|wise|revolut|monzo|starlingbank|barclays|hsbc|lloydsbank|natwest|santander|halifax|nationwide|rbs|tsb|chase|coinbase|binance|kraken|etoro|trading212|robinhood|klarna|ledger|americanexpress)\.(?:com|co\.uk|co|net|org|bank)$/i

/** Words that mean something changes, wherever they appear on a control. Used in
 *  the page too, on where a link leads. */
export const CHANGES =
  '\\b(?:send|submit|post|publish|tweet|delete|remove|discard|trash|archive|clear|reset|save|update|apply|confirm|approve|accept|agree|allow|authori[sz]e|grant|sign|book|reserve|schedule|cancel|unsubscribe|subscribe|follow|unfollow|like|share|invite|join|leave|log ?out|sign ?out|log ?in|sign ?in|sign ?up|register|create|upload|download|install|import|export|connect|disconnect|enable|disable|turn (?:on|off)|report|block|mute|rsvp|yes|decline|reject|finish|done|complete|merge|deploy|vote)\\b'
const change = new RegExp(CHANGES, 'i')

/** Controls that only move around or show more. The whole label must match. */
const HARMLESS =
  /^(?:(?:show|see|view|read|load|learn|find out) (?:more|less|all|details)(?: .{0,40})?|more|less|next(?: page)?|previous(?: page)?|prev|back|forward|go back|expand(?: all)?|collapse(?: all)?|open menu|close menu|menu|main menu|navigation|toggle (?:menu|navigation|sidebar)|close|dismiss|search|go|find|filter|filters|sort(?: by)?.{0,30}|zoom (?:in|out)|play|pause|full ?screen|home|top|back to top|skip to .{0,30}|reject all|reject (?:all )?(?:optional |non-essential |additional )?cookies|necessary cookies only|only necessary|page \d+|\d{1,3})$/i

/** Places where a button only opens something to write in. */
const OPENS_EDITOR = [
  [/^mail\.google\.com$/, /^(?:compose|reply|reply to all|reply all|forward)$/i],
  [/^calendar\.google\.com$/, /^create$/i],
]

/** Typing here is saved as you go, so typing is itself the change. */
const SAVES_ITSELF = /(?:^|\.)(?:docs\.google\.com|notion\.so|notion\.site|clickup\.com|figma\.com|airtable\.com|linear\.app|trello\.com|miro\.com)$/i

/** Where other people's messages are read, and links in them are not to be trusted. */
const MESSAGES_WEB = /^(?:mail\.google\.com|outlook\.(?:live|office|office365)\.com|mail\.yahoo\.com|web\.whatsapp\.com|web\.telegram\.org|app\.slack\.com|www\.messenger\.com|teams\.microsoft\.com|discord\.com)$/i
const sameHost = (href, host) => {
  try {
    return new URL(href).hostname === host
  } catch {
    return true
  }
}

/** A button that only opens or shows something. Nothing with a word of change in it. */
const OPENS_UP =
  /^(?:open|view|show|see|preview|browse|visit|reveal|go to|switch to|quick look|get info)\b.{0,60}$|^(?:settings|preferences|options|details|advanced|info(?:rmation)?|inbox|library|recents?|history|bookmarks|favou?rites|downloads|documents|applications|desktop|calendar|contacts|notifications|activity|dashboard|overview|profile|account|home|about|help|contents|sidebar|more(?: options)?)$/i
const opensUp = (f, label) => f.kind === 'button' && OPENS_UP.test(label.replace(/\s*(?:…|\.{3})$/, '')) && !change.test(label)

const yes = { go: 'yes' }
const ask = { go: 'ask' }
const never = (why) => ({ go: 'never', why })

/**
 * @param action 'click' | 'fill' | 'enter'
 * @param f      facts about the control, from web-page.mjs
 * @param privateWords  true if private things have been read and this site is
 *                      not one the user named
 */
export function verdict(action, f, privateWords = false, asked = false) {
  const label = (f.label ?? '').trim()
  const isField = f.kind === 'text' || f.kind === 'search' || f.kind === 'choice'

  if (BANKS.test(f.host)) return never('that is a bank or payment site, which is theirs to use')
  if (f.secret || (isField && secret.test(`${label} ${f.name ?? ''}`)))
    return never('that field is for a password, a code or payment details, which only they may enter')
  if (action !== 'fill' && f.form?.secretFilled)
    return never('that form holds a password or payment details, so only they may submit it')

  if (f.host === 'claude.ai') {
    // What Claude may do for them is theirs to grant, here as in the app.
    if (/^\/(?:settings|admin|oauth|login|upgrade)\b/.test(f.path ?? '')) return never('those are their Claude account settings')
    if (action !== 'fill' && /^(?:always )?(?:allow|approve|accept|authori[sz]e|grant)\b/i.test(label)) return never('Claude is asking them to allow something, and that answer is only theirs to give')
    if (action === 'enter' && f.kind !== 'search') return never('press the Send button instead')
  }

  // Their standing instruction, and only where the box is about cookies.
  if (action === 'click' && f.cookie) return yes
  if (action === 'fill') return privateWords || SAVES_ITSELF.test(f.host) ? ask : yes

  if (!isField && MONEY.test(label)) return never('that spends money, which only they may do')
  // Private words on a strange site are asked about, whatever they said.
  const asking = privateWords ? { ...ask, strange: true } : ask
  if (action === 'enter') return f.kind === 'search' || f.form?.search ? yes : asking

  // Focusing a box, picking an option in a form, opening a list.
  if (isField) return yes
  if ((f.kind === 'tick' || f.kind === 'radio') && f.form?.canSubmit) return yes

  const risky = change.test(label) || f.download
  // What came in a message is opened when they say so, and not otherwise.
  if (MESSAGES_WEB.test(f.host) && !f.download) {
    const away = f.kind === 'link' && f.href && !sameHost(f.href, f.host)
    const attached = /^(?:preview|open|view)\b.*\b(?:attachment|file|document|image|photo)|\.(?:pdf|docx?|xlsx?|pptx?|jpe?g|png|heic|gif|mp4|mov)\b/i.test(label) && !/\b(?:download|save|delete|remove|send)\b/i.test(label)
    if (attached && !away && !runs(label)) return yes
    if (away || attached) return asked && !actsWhenOpened(f.href, f.kind === 'link' ? label : '') ? yes : ask
  }
  if (f.kind === 'link' && asked && !f.download && !actsWhenOpened(f.href, label)) return yes
  // A long path is an article's headline, not an instruction; see hrefChanges.
  // Nor is a headline, though it may have "confirm" or "save" in it.
  const headline = label.split(/\s+/).length > 6
  if (f.kind === 'link') return f.download || f.hrefChanges || (risky && !(headline && f.href && !actsWhenOpened(f.href))) ? ask : yes
  if (OPENS_EDITOR.some(([host, words]) => host.test(f.host) && words.test(label))) return yes
  if (f.form?.search && f.submits) return yes
  if (HARMLESS.test(label)) return yes
  if (risky) return asking
  if (opensUp(f, label)) return yes
  return f.kind === 'tab' || f.expands ? yes : asking
}

// -- apps on the Mac --------------------------------------------------------

/** Apps that are not his to work, and why. He may still open and close them. */
const OFF_LIMITS = [
  [/^(?:passwords|keychain access|1password.*|lastpass|bitwarden|dashlane|authy.*|nordpass|proton pass)$/i, 'that app holds their passwords'],
  [/^(?:ledger live|ledger wallet|trezor suite|exodus|metamask|coinbase.*|binance.*|wallet|stocks|paypal|revolut|monzo|starling|.*\bbank(?:ing)?\b.*)$/i, 'that app holds their money'],
  [/^(?:iterm2?|warp|ghostty|kitty|alacritty|hyper|script editor|automator|shortcuts|console)$/i, 'that app can run commands on the whole Mac'],
  [/^(?:migration assistant|disk utility|directory utility|apple configurator)$/i, 'that app changes how the Mac itself is protected and set up'],
  [/^(?:claude.+|jarvis.*)$/i, 'that app controls what he or the Mac is allowed to do'],
  [/^(?:google chrome.*|chromium|safari|firefox|arc|brave browser|microsoft edge|opera)$/i, 'web pages are worked with the web tools, in Chrome'],
]
/**
 * Open to him by the user's own decision, on the condition that every single
 * action is put to them first, and no order given beforehand stands in for the
 * answer. Since 29 December 2026, also by their decision, finding the way to a
 * page is not such an action; switches, lists of choices and the rest still are.
 */
const GUARDED = /^(?:terminal|system settings|system preferences|.*\bvpn\b.*|\w+vpn|surfshark|tunnelblick|wireguard|tailscale)$/i
export const guarded = (app) => GUARDED.test(app) && !offLimits(app)
export const isTerminal = (app) => /^terminal$/i.test(app)
export const isSettings = (app) => /^system (?:settings|preferences)$/i.test(app)
/** Pages of System Settings whose names sound like doing something. */
const PANES = /^(?:general|about|software update|storage|airdrop & (?:handoff|continuity)|autofill & passwords|date & time|language & region|login items(?: & extensions)?|sharing|startup disk|time machine|transfer or reset|device management|accessibility|appearance|apple intelligence & siri|siri(?: & spotlight)?|control cent(?:re|er)|menu bar|desktop & dock|displays?|screen ?saver|wallpaper|notifications|sound|focus|screen time|lock screen|privacy & security|touch id & password|users & groups|internet accounts|game cent(?:re|er)|icloud|wallet & apple pay|keyboard|mouse|trackpad|printers & scanners|battery|energy|spotlight|network|wi-?fi|bluetooth|vpn|firewall|full disk access|automation|location services|microphone|camera|screen & system audio recording|files (?:&|and) folders)$/i
const FINDS_WAY = /^(?:back|forward|go back|next|previous|show (?:more|less|all|details)|see (?:more|all)|details|advanced|options|settings|preferences|more info|about|help|close|home|menu)$/i
/** Going somewhere in one of those, without changing anything there. */
function findsWay(action, f, label) {
  const name = label.replace(/\s*(?:…|\.{3})$/, '')
  if (isTerminal(f.host)) return action === 'click' && (f.kind === 'tab' || (f.kind === 'button' && /^new (?:window|tab)$/i.test(name)))
  if (isSettings(f.host)) {
    if (f.kind === 'search') return true
    if (action !== 'click') return false
    if (['row', 'link', 'tab', 'button'].includes(f.kind) && PANES.test(name)) return true
    // Pressing one of these only goes there; what can be set has a kind of its own.
    if (['row', 'link', 'tab', 'back', 'text'].includes(f.kind)) return Boolean(name) && !change.test(name)
    return f.kind === 'button' && FINDS_WAY.test(name)
  }
  // In a VPN app a row is a country, and pressing it connects.
  return action === 'click' && ['tab', 'button'].includes(f.kind) && FINDS_WAY.test(name)
}

/** Commands that reach for keys and passwords, or for his own rules. */
const KEYS = /\.ssh\b|\.gnupg|\.aws\b|\.netrc|\.env\b|\.pem\b|\bid_(?:rsa|ed25519|ecdsa)|keychain|\bsecurity\s+(?:find|dump|export|unlock)|login data|\.claude\b|\.jarvis\b|sudo\s+(?:-\w+\s+)*-\w*S|tccutil|TCC\.db/i
/** Why a command may not even be offered, or null. */
export function commandProblem(c) {
  if (!c.trim()) return 'there is no command'
  if (c.length > 600) return 'that is too long to be checked by eye'
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c)) return 'a command must be one plain line, so that they see all of it'
  if (KEYS.test(c) || secret.test(c)) return 'that touches passwords, keys, or what he himself is allowed to do'
  return null
}

export const offLimits = (app) => OFF_LIMITS.find(([names]) => names.test(app))?.[1] ?? null

/** In these every button does nothing but play or calculate. */
const PLAYTHINGS = /^(?:calculator|spotify|music|podcasts|tv|vlc|quicktime player|books|weather|clock|maps|chess|photo booth|dictionary)$/i
/** A dial in one of these changes nothing that matters: a timer, a volume. */
export const isPlaything = (host) => PLAYTHINGS.test(host)
const STARTS_FRESH = /^(?:new|create)(?: (?:blank|empty|quick))? ?(?:note|document|window|tab|message|chat|email|file|draft)?$/i
const LOOKS_AROUND = /^(?:(?:go|jump) to page|(?:next|previous|first|last) (?:page|view)|fit .{0,20}|read mode|full screen mode|(?:close|clear|cancel) search|undo|redo|copy|select all|find.{0,20}|show .{0,30}|hide .{0,30}|view .{0,30}|as (?:list|icons|columns|gallery)|actual size|enter full screen|exit full screen|minimi[sz]e|bold|italic|underline|(?:go|jump|scroll) to (?:the )?(?:most recent|latest|newest|last|first|bottom|top)(?: messages?)?|new folder with selection|open recent|about .{0,30}|help)$/i
/**
 * The Claude app is his to work, by the user's own decision, on their word.
 *
 * One thing stays theirs: what Claude itself may do on this Mac. Claude asks
 * them that in this same window, and an assistant that could answer, or turn the
 * asking off, would leave nobody deciding.
 */
const PERMITS =
  /^(?:yes,? )?(?:always |don't )?(?:allow|deny|approve|reject|accept|authori[sz]e|grant|trust)\b|\bpermissions?\b|\bbypass|\bauto(?:matic(?:ally)?)?[- ](?:mode|accept|approve)|^(?:mode: ?)?auto$|\baccept edits\b|\bask before|\bdon'?t ask|\bneeds? approval|\bsandbox|\bunsupervised|\bdangerous/i
/** Shown and asked about, even when they named it. */
const WEIGHTY =
  /\b(?:delete|remove|discard|trash|bin|clear|reset|erase|archive|share|sharing|publish|unpublish|export|invite|send|submit|post|upload|save|confirm|yes|connect|disconnect|install|uninstall|enable|disable|turn (?:on|off)|log ?out|sign ?out|leave|merge|commit|push|deploy|revert|rewind|restore|undo|quit|public|anyone|pull request)\b/i
/** Ways round the app. Free once they have asked for something in Claude. */
const ROUND_CLAUDE =
  /^(?:new\b.{0,80}|hide sidebar|show sidebar|toggle sidebar|back|forward|search|projects?(?: beta)?|chats?|recents?|your library|library|artifacts|plugins|customi[sz]e|scheduled|settings|preferences|general|appearance|side panel|expand|collapse|close|cancel|close tab.*|more(?: .{0,60})?|view all|show (?:more|less|all)|copy link|help)(?:…|\.\.\.)?$/i
const CLAUDE = /^claude(?:\.ai)?$/i
const CHATS = /^(?:messages|whatsapp|telegram|signal|slack|microsoft teams|discord|messenger|facetime)$/i

/** A little box that only takes you somewhere: "Go To Page". By the app's own title for it. */
export const looksUp = (f) => Boolean(f.dialog) && !CHATS.test(f.host) && /^(?:(?:go|jump) ?to(?: page)?|find|search)$/i.test(String(f.path ?? '').trim())

/** In the Claude app. `said` is what the user has just said, and nobody else. */
function claudeVerdict(action, f, said) {
  const label = (f.label ?? '').trim()
  const isField = f.kind === 'text' || f.kind === 'search'
  if (f.secret || (isField && secret.test(label))) return never('that is for a password, a code or payment details, which only they may enter')
  if (action !== 'fill' && f.form?.secretFilled) return never('a password has been typed there, so only they may go on')
  // A chat in the list is a link, and may be called anything at all.
  const place = f.kind === 'link' || f.kind === 'row'
  if (!place && !isField && PERMITS.test(label)) return never('that decides what Claude itself may do on this Mac, and that answer is only theirs to give')
  if (!place && !isField && (MONEY.test(label) || /^upgrade\b|\bbuy\b|\bcredits\b/i.test(label))) return never('that spends money, which only they may do')

  const moves = place || ['choice', 'radio', 'tab', 'search'].includes(f.kind) || ROUND_CLAUDE.test(label)
  // Return, or even a letter, may answer a permission question on the screen.
  if (f.waiting !== false && (action !== 'click' || !moves)) return never('Claude may be waiting for them to allow something, and that answer is only theirs to give')

  if (action === 'fill') return isField ? (f.kind === 'text' && (f.value ?? '').trim() ? { ...ask, over: true } : yes) : never('press the list, then the choice in it')
  if (action === 'enter') return f.kind === 'search' ? yes : ask
  if (isField) return yes
  if (!place && WEIGHTY.test(label)) return ask
  const named = namedByThem(said, label)
  // Going anywhere in it is free. A bare address stands in what Claude wrote, so that one waits for their word.
  if (place) return /^https?:/i.test(label) ? (named && !actsWhenOpened('', label) ? yes : ask) : yes
  if (['choice', 'tab'].includes(f.kind) || ROUND_CLAUDE.test(label)) return yes
  if (f.kind === 'switch') return ask
  if (f.kind === 'tick') return named && /\b(?:panel|tree|side ?bar|show|hide|view|dictate|pin)\b/i.test(label) ? yes : ask
  return named || (moves && directsClaude(said)) ? yes : ask
}

export function appVerdict(action, f, asked = false, said = '') {
  const label = (f.label ?? '').trim()
  const why = offLimits(f.host)
  if (why) return never(why)
  if (guarded(f.host)) {
    if (f.secret || secret.test(label)) return never('that is for a password, a code or payment details, which only they may enter')
    if (f.form?.secretFilled) return never('a password has been typed there, so only they may go on')
    if (isSettings(f.host) && findsWay(action, f, label)) return yes
    if (MONEY.test(label)) return never('that spends money, which only they may do')
    if (isTerminal(f.host) && (action !== 'click' || f.kind === 'text')) return never('in Terminal, use step command')
    return findsWay(action, f, label) ? yes : { ...ask, strange: true }
  }
  if (CLAUDE.test(f.host)) return claudeVerdict(action, f, said)
  // Opening a conversation sends nothing. Known by its place in the app's list
  // of chats (hands.swift), so its name, whatever it says, does not matter.
  if (['chat', 'details', 'back'].includes(f.kind) && action === 'click') return yes
  if (f.kind === 'media' || f.kind === 'link') {
    if (action !== 'click') return ask
    if (runs(f.label)) return asked ? yes : ask
    // A photo, video or document only opens. A link that somebody sent may lead
    // anywhere, so in messages it waits for their word.
    if (f.kind === 'media' ? f.media !== 'link' : !CHATS.test(f.host) && !/^(?:mail|microsoft outlook|spark.*)$/i.test(f.host)) return actsWhenOpened(f.href, f.kind === 'link' ? label : '') ? ask : yes
    return asked && !actsWhenOpened(f.href, f.kind === 'link' ? label : '') ? yes : ask
  }
  if (f.secret || secret.test(label)) return never('that is for a password, a code or payment details, which only they may enter')
  if (action !== 'fill' && f.form?.secretFilled) return never('a password has been typed there, so only they may go on')

  if (['dial', 'date'].includes(f.kind) && action === 'fill') return MONEY.test(label) ? never('that spends money, which only they may do') : PLAYTHINGS.test(f.host) ? yes : ask
  if (action === 'fill') {
    // Most apps save as you type. A box with nothing in it loses nothing; long
    // writing that is already there would be replaced.
    return f.long && (f.value ?? '').trim() && !CHATS.test(f.host) ? { ...ask, over: true } : yes
  }
  if (f.kind === 'row') return yes
  if (f.kind !== 'text' && f.kind !== 'search' && MONEY.test(label)) return never('that spends money, which only they may do')
  if (action === 'enter') return f.kind === 'search' ? yes : ask
  if (['text', 'search', 'choice', 'tab'].includes(f.kind)) return yes
  if (HARMLESS.test(label) || STARTS_FRESH.test(label) || LOOKS_AROUND.test(label.replace(/\s*(?:…|\.{3})$/, ''))) return yes
  if (opensUp(f, label)) return yes
  if (looksUp(f) && /^(?:ok|go|cancel)$/i.test(label)) return yes
  if (/^calculator$/i.test(f.host) || (PLAYTHINGS.test(f.host) && !change.test(label))) return yes
  return ask
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** What the user is shown, and what is said, before a yes. All from the page. */
export function preview(action, f, value) {
  const name = clip(f.label?.trim() || '', 60)
  const title =
    f.kind === 'media' ? `Open this ${f.media}` : CHATS.test(f.host) && action === 'enter' ? 'Send this message' : action === 'fill' ? `${['dial', 'date'].includes(f.kind) ? 'Set' : 'Type into'} “${name || 'this box'}”` : action === 'enter' ? `Submit “${name || 'this form'}”` : `Press “${name || 'a button with no name'}”`
  // A chat is addressed by whose conversation is open, not by a box.
  const chat = CHATS.test(f.host) || (CLAUDE.test(f.host) && (action === 'enter' || /^send\b/i.test(name)))
  if (chat && CLAUDE.test(f.host)) f = { ...f, chat: f.title ? `Claude (${clip(f.title.replace(/ [-–|\\/] Claude$/, ''), 60)})` : 'Claude' }
  if (f.kind === 'media') {
    const rows = [['From', f.chat || 'this chat'], [f.href ? 'Opens' : 'Which', f.href || clip(name, 200)]]
    return { title, site: f.host, rows, said: `Open this ${f.media}${f.chat ? ` from ${clip(f.chat, 50)}` : ''}. Shall I, sir?` }
  }
  if (chat && action !== 'fill') f = { ...f, people: [f.chat || 'I could not read who this goes to. Check before you say yes.'] }
  const rows = action === 'fill' && ['dial', 'date'].includes(f.kind) ? [['Now', f.value || 'I could not read it'], ['To', String(value)]] : action === 'fill' ? [['Text', String(value)]] : [...(f.people?.length ? [['To', f.people.join(', ')]] : []), ...(f.form?.fields ?? [])]
  if (action === 'click' && f.kind === 'link' && f.href) rows.push(['Opens', f.href])
  if (guarded(f.host)) rows.splice(0, rows.length, ...(action === 'fill' ? [['Text', String(value)]] : []), ...(f.path ? [['Where', f.path]] : []), ...(f.value && f.kind !== 'text' ? [['Now', /^(?:1|true)$/.test(f.value) ? 'On' : /^(?:0|false)$/.test(f.value) ? 'Off' : f.value]] : []))
  // In the Claude app: what is open, and whose menu this is, for "Delete" alone says neither.
  if (!chat && f.host === 'Claude') rows.splice(0, rows.length, ...(action === 'fill' ? [['Text', String(value)]] : []), ...(f.from ? [['From the menu', f.from]] : []), ['Open now', (/^claude$/i.test(f.path ?? '') ? '' : f.path) || f.chat || 'I could not read which chat this is'])
  // Never let a missing name pass for a complete picture.
  if (!chat && /^send\b/i.test(name) && !rows.some(([k]) => /^(?:to|recipients?|email|e-mail)\b/i.test(k)))
    rows.unshift(['To', 'I could not read who this goes to. Check the page before you say yes.'])
  if (action === 'fill' && ['dial', 'date'].includes(f.kind)) return { title, site: f.host, rows, said: `Set ${name || 'it'} to ${clip(String(value), 40)} in ${f.host}. Shall I, sir?` }
  const to = f.people?.length ? f.people : rows.filter(([k]) => /^(?:to|recipients?|email)$/i.test(k)).map(([, v]) => v)
  const said =
    `${action === 'fill' ? (TALKS.test(f.host) && f.kind === 'text' ? `Put this in ${name || 'the box'} and send it` : `Replace what is written in ${name || 'this box'}`) : chat && action === 'enter' ? 'Send this' : name || 'A button with no name'}` +
    // Who it goes to matters most, and every word spoken is a wait. The site is
    // on the screen either way.
    `${chat && action !== 'fill' && !f.chat ? '. I could not read who this goes to' : to.length ? `, to ${clip(to.join(' and '), 80)}` : ` on ${f.host.replace(/^www\./, '')}`}. Shall I, sir?`
  return { title, site: f.host, rows: rows.map(([k, v]) => [clip(String(k), 40), clip(String(v), 4000)]).slice(0, 25), said }
}

/** The parts that must not have changed between the question and the answer. */
export const fingerprint = (f) => JSON.stringify([f.host, f.path, f.kind, f.label, f.href, f.people, f.chat, f.form?.fields, f.form?.action])
