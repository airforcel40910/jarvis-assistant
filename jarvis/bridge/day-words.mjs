/**
 * Timers, reminders, alarms and notes, understood here without Claude.
 *
 * As in mac-words.mjs the whole utterance has to be the command. A time that is
 * not plainly understood returns null and goes to Claude: a reminder at the
 * wrong hour is worse than one that takes two seconds longer to set.
 */
import { sayTime } from './glance.mjs'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

export function number(s) {
  const t = s.trim().toLowerCase().replace(/-/g, ' ')
  if (/^\d{1,4}(?:\.\d)?$/.test(t)) return Number(t)
  if (/^an?$/.test(t)) return 1
  if (ONES.includes(t)) return ONES.indexOf(t)
  const [a, b, c] = t.split(' ')
  const ten = TENS.indexOf(a)
  if (ten < 0 || c) return null
  if (!b) return (ten + 2) * 10
  const one = ONES.indexOf(b)
  return one > 0 && one < 10 ? (ten + 2) * 10 + one : null
}
const N = `(?:\\d{1,4}(?:\\.\\d)?|an?|(?:${TENS.join('|')})(?:[ -](?:${ONES.slice(1, 10).join('|')}))?|${[...ONES].reverse().join('|')})`
const unit = (u) => (/^s/i.test(u) ? 1000 : /^m/i.test(u) ? MIN : HOUR)
const UNIT = '(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)'
const SPAN = `(?:half an hour|(?:a )?quarter of an hour|three[ -]quarters of an hour|(?:${N}) and a half ${UNIT}|(?:${N})[ -]${UNIT}(?: and a half)?(?:(?:,? and|,)? (?:${N})[ -]${UNIT}){0,2})`

/** "An hour and twenty minutes" in milliseconds, or null. */
export function span(s) {
  const t = s.trim().toLowerCase()
  if (!new RegExp(`^${SPAN}$`).test(t)) return null
  if (t === 'half an hour') return HOUR / 2
  if (/quarters of/.test(t)) return 45 * MIN
  if (/quarter of/.test(t)) return 15 * MIN
  let m = new RegExp(`^(${N}) and a half (${UNIT})$`).exec(t)
  if (m) return (number(m[1]) + 0.5) * unit(m[2])
  let all = 0
  for (m of t.matchAll(new RegExp(`(${N})[ -](${UNIT})( and a half)?`, 'g'))) all += (number(m[1]) + (m[3] ? 0.5 : 0)) * unit(m[2])
  return all > 0 && all <= 7 * DAY ? all : null
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const PARTS = { morning: 9, lunchtime: 12, afternoon: 15, evening: 18, night: 21 }

/** A clock time on its own: hours, minutes, and whether am or pm was settled. */
function clock(s) {
  const t = s.trim().toLowerCase().replace(/\b([ap])\.? ?m\b\.?/g, '$1m').replace(/ o'?clock\b/, '').replace(/ in the morning$/, ' am').replace(/ (?:in the (?:afternoon|evening)|at night)$/, ' pm')
  if (/^(?:noon|midday)$/.test(t)) return { h: 12, m: 0, sure: true }
  if (t === 'midnight') return { h: 0, m: 0, sure: true, late: true }
  let m = /^(\d{1,2})(?:[:. ]?([0-5]\d))? ?(am|pm)?$/.exec(t)
  let h, min, half
  if (m) [h, min, half] = [Number(m[1]), Number(m[2] ?? 0), m[3]]
  else if ((m = new RegExp(`^(half|(?:a )?quarter|${N})(?: minutes?)? (past|to) (${N})(?: (am|pm))?$`).exec(t))) {
    const by = m[1] === 'half' ? 30 : /quarter/.test(m[1]) ? 15 : number(m[1])
    h = number(m[3])
    if (by === null || by > 59 || h === null || (m[1] === 'half' && m[2] === 'to')) return null
    min = m[2] === 'past' ? by : 60 - by
    if (m[2] === 'to') h = h === 1 ? 12 : h - 1
    half = m[4]
  } else if ((m = new RegExp(`^(${N})(?: (?:oh )?(${N}))?(?: (am|pm))?$`).exec(t))) {
    h = number(m[1])
    min = m[2] ? number(m[2]) : 0
    half = m[3]
  } else return null
  if (!Number.isInteger(h) || !Number.isInteger(min) || min > 59 || h > 23 || (half && (h < 1 || h > 12))) return null
  if (half) h = (h % 12) + (half === 'pm' ? 12 : 0)
  return { h, m: min, sure: Boolean(half) || h > 12 || h === 0 }
}

const on = (day, h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
const later = (day, n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n)

/** "In ten minutes", "at half past five", "tomorrow at nine": the moment, or null. */
export function moment(s, now = Date.now()) {
  const t = s.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/,/g, '').replace(/\s+/g, ' ')
  let m = /^in (.+?)(?:'s? time)?$/.exec(t)
  if (m) {
    const ms = span(m[1])
    return ms ? now + ms : null
  }
  const today = new Date(now)
  let day = null, rest = t
  if ((m = /^(?:(today|tomorrow|(?:on |this |next )?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b ?)(.*)$/.exec(t)) || (m = /^(.+?) (today|tomorrow|(?:on |this )?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))$/.exec(t)?.map((x, i, a) => (i ? a[3 - i] : x)))) {
    const word = m[1].replace(/^(?:on|this) /, '')
    // "Next Friday" means one thing to some people and another to the rest.
    if (/^next /.test(word)) return null
    day = word === 'today' ? today : word === 'tomorrow' ? later(today, 1) : later(today, (DAYS.indexOf(word) - today.getDay() + 7) % 7 || 7)
    rest = m[2].trim()
  }
  const other = day && day !== today
  if (!rest) return other ? on(day, 9, 0) : null
  if ((m = /^(?:at |in the )?(morning|lunchtime|afternoon|evening|night)$/.exec(rest)) && day) {
    const at = on(day, PARTS[m[1]], 0)
    return at > now ? at : null
  }
  if (!day && (m = /^(?:this (morning|afternoon|evening)|(tonight))$/.exec(rest))) {
    const at = on(today, m[2] ? 20 : PARTS[m[1]], 0)
    return at > now ? at : null
  }
  let part = null
  if ((m = /^(?:in the )?(morning|afternoon|evening) at (.+)$/.exec(rest))) [, part, rest] = m
  else if ((m = /^(?:at )?(.+?) (tonight|this (?:morning|afternoon|evening))$/.exec(rest) ?? /^(tonight|this (?:morning|afternoon|evening)) at (.+)$/.exec(rest)?.map((x, i, a) => (i ? a[3 - i] : x)))) {
    part = m[2].replace('this ', '')
    rest = m[1]
  }
  const c = clock(rest.replace(/^at /, ''))
  if (!c) return null
  let { h } = c
  if (part && !c.sure) h = (h % 12) + (part === 'morning' ? 0 : 12)
  const sure = c.sure || part !== null
  if (c.late) return on(later(day ?? today, 1), 0, 0)
  if (other) return on(day, sure || h >= 7 ? h : h + 12, c.m)
  // Today: the next time the clock shows it. Past both, it must be tomorrow.
  const tries = sure ? [h] : h === 12 ? [12, 24] : [h, h + 12]
  for (const x of tries) if (on(today, x, c.m) > now) return on(today, x, c.m)
  return day ? null : on(later(today, 1), sure || h >= 7 ? h : h + 12, c.m)
}

const NAME = '(?:jarvis|jarvys|jervis|javis|jarviss)'
const tidy = (text) =>
  text
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(new RegExp(`^(?:(?:hey|hi|ok|okay|yo)[\\s,]+)?${NAME}\\b(?!')[\\s,.!:;-]*`, 'i'), '')
    .replace(new RegExp(`[\\s,]+${NAME}[.!?]*$`, 'i'), '')
    .replace(/^(?:(?:please|can you|could you|will you|would you|i want you to|i'd like you to|go ahead and)[\s,]+)+/i, '')
    .replace(/(?:[\s,]+(?:please|sir|thanks|thank you))+[.!?]*$/i, '')
    .replace(/[\s.!?,;:]+$/, '')

/** "Call my mum", said back to them. */
export const toThem = (s) =>
  s.replace(/\b(?:i'm|i am|my|mine|myself|me|i)\b/gi, (w) => ({ "i'm": "you're", 'i am': 'you are', my: 'your', mine: 'yours', myself: 'yourself', me: 'you', i: 'you' })[w.toLowerCase()])

const WHEN_AT = /\b(?:in|at|on|today|tomorrow|tonight|this|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi
/** Something to do with a time at one end of it: "call Dad at five". */
function split(s, now) {
  let m = /^(.+?),? (?:to|that|about) (.+)$/i.exec(s)
  for (let from = 0; m; ) {
    const at = moment(m[1], now)
    if (at) return { at, what: m[2] }
    from = m[1].length + 1
    const more = /^(.*?),? (?:to|that|about) (.+)$/i.exec(s.slice(from))
    m = more && more[1] ? [null, s.slice(0, from) + more[1], more[2]] : null
  }
  const body = /^(?:to|that|about) (.+)$/i.exec(s)?.[1]
  if (!body) return null
  for (const w of body.matchAll(WHEN_AT)) {
    const at = w.index > 1 ? moment(body.slice(w.index), now) : null
    if (at) return { at, what: body.slice(0, w.index).replace(/[\s,]+$/, '') }
  }
  return null
}

const KIND = { timer: 'timer', timers: 'timer', reminder: 'reminder', reminders: 'reminder', alarm: 'alarm', alarms: 'alarm' }

/** What was asked, or null. */
export function dayIn(text, now = Date.now()) {
  const t = tidy(String(text ?? ''))
  if (!t || t.length > 1200) return null
  const low = t.toLowerCase()
  let m

  // -- notes. First, so that "note that the timer is broken" is one.
  if ((m = /^(?:(?:take|make|write|create|add|leave) (?:me )?(?:a |another )?(?:quick |new )?note|note(?: down)?|jot down|write (?:this|that) down|add (?:this |that )?to my notes)\b[\s,:;.–—-]*(?:(?:that|saying|to say|of the fact that)\b[\s,:]*)?(.*)$/is.exec(t))) {
    const what = m[1].trim()
    // "Make a note of that", or one with a name or a place, takes some thought.
    if (what.length < 3 || /^(?:(?:of |about )?(?:this|that|it|them|these|those|everything|what|how)\b|(?:in|on|called|titled|named|about|from|for|of|app)\b)/i.test(what)) return null
    return { do: 'note', what: what.replace(/^to (?=\w)/i, '') }
  }
  if (t.length > 200) return null

  // -- what there is
  if (/^(?:how (?:long|much time)(?: is|'s)?(?: there)?(?: left)?(?: is left)?(?: on (?:my |the )?timers?)?|(?:check|what's on) (?:my |the )timers?)$/.test(low) && /left|timer/.test(low)) return { do: 'left' }
  if ((m = /^(?:what|which|show(?: me)?|list|tell me|read(?: me)?|do i have any)(?:'s| are| is)?(?: all)?(?: of)?(?: my| the)? (timers?|reminders?|alarms?)(?: (?:do i have|have i got|are (?:there|set|on|running)|do i have set))?$/.exec(low))) return { do: 'list', kind: KIND[m[1]] }

  // -- calling it off
  if ((m = /^(?:cancel|stop|delete|remove|clear|turn off|get rid of|forget) (?:(all) )?(?:of )?(?:my |the |that |this )?(?:(.+?) )?(timers?|reminders?|alarms?)(?: (?:to|for|about) (.+))?$/.exec(low))) {
    const every = Boolean(m[1]) || (/s$/.test(m[3]) && !m[2] && !m[4])
    const kind = KIND[m[3]]
    // Several reminders at once is worth a question first.
    if (every && kind !== 'timer') return null
    return { do: 'cancel', kind, ...(every ? { all: true } : {}), ...(m[2] || m[4] ? { which: (m[2] ?? m[4]).replace(/^(?:last|current) /, '') } : {}) }
  }

  // -- timers
  const SET = '(?:(?:set|start|put on|put|create|make|begin|give me|run)(?: me)? )?(?:a |an |another |the )?(?:new )?'
  if ((m = new RegExp(`^${SET}(?:(.+?) )?timer (?:for |of |to )?(${SPAN})(?: (?:for|called|named|to) (.+))?$`).exec(low)) || (m = new RegExp(`^${SET}(${SPAN})(?: long)? timer(?: (?:for|called|named|to) (.+))?$`).exec(low)?.reduce((a, x, i) => ((a[[0, 2, 3][i]] = x), a), []))) {
    const ms = span(m[2])
    if (ms && !(m[1] && /\b(?:timer|cancel|stop|and|for|set|start|not|never|no|if|when)\b|don.t/.test(m[1]))) return { do: 'timer', ms, what: (m[3] ?? m[1] ?? '').replace(/^(?:the|my) /, '') }
  }

  // -- alarms
  if ((m = /^(?:(?:set|put on|create|make)(?: me)? )?(?:an |another )?alarm (?:for |at )?(.+)$/i.exec(t)) || (m = /^wake me(?: up)? (.+)$/i.exec(t))) {
    const at = moment(/^(?:in|at|tomorrow|today|on|this|tonight)\b/i.test(m[1]) ? m[1] : `at ${m[1]}`, now) ?? moment(m[1], now)
    return at ? { do: 'alarm', at, what: '' } : null
  }

  // -- reminders
  let s = null
  if ((m = /^(?:remind me|(?:set|make|create|add)(?: me)? a (?:new )?reminder|give me a reminder)[\s,]+(.+)$/i.exec(t))) s = m[1].replace(/^for (?=.+ to )/i, '')
  else if ((m = /^(.+?),? remind me ((?:to|that|about) .+)$/i.exec(t))) s = `${m[1]} ${m[2]}`
  if (s) {
    const got = split(s, now) ?? (/^for /i.test(s) ? null : split(s.replace(/^for /i, ''), now))
    return got && got.what.trim().length > 1 ? { do: 'reminder', at: got.at, what: got.what.trim() } : null
  }
  return null
}

const words = (n) => (n < 20 ? ONES[n] : n < 100 ? `${TENS[Math.floor(n / 10) - 2]}${n % 10 ? ` ${ONES[n % 10]}` : ''}` : String(n))
const some = (n, one) => `${words(n)} ${one}${n === 1 ? '' : 's'}`

/** Milliseconds as he would say them. */
export function saySpan(ms) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return some(s, 'second')
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), left = s % 60
  if (h) return [some(h, 'hour'), m ? some(m, 'minute') : ''].filter(Boolean).join(' and ')
  return [some(m, 'minute'), left && m < 10 ? some(left, 'second') : ''].filter(Boolean).join(' and ')
}

/** "At five thirty", "tomorrow at nine", "on Friday at three". */
export function sayWhen(at, now = Date.now()) {
  const d = new Date(at), today = new Date(now)
  const away = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / DAY)
  const half = d.getHours() < 12 ? 'in the morning' : d.getHours() < 18 ? 'in the afternoon' : 'in the evening'
  const time = `at ${d.getHours() === 0 && !d.getMinutes() ? 'midnight' : d.getHours() === 12 && !d.getMinutes() ? 'midday' : `${sayTime(d)} ${half}`}`
  if (away === 0) return time
  if (away === 1) return `tomorrow ${time}`
  const name = d.toLocaleDateString('en-GB', { weekday: 'long', ...(away > 6 ? { day: 'numeric', month: 'long' } : {}) })
  return `on ${name} ${time}`
}
