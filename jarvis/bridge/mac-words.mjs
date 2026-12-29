/**
 * Commands simple enough not to need Claude.
 *
 * "Open Spotify" has one meaning, so it is matched here and done at once,
 * instead of going out to a model and back. The whole utterance has to be the
 * command: anything with more to it returns null and becomes a question.
 */

const NAME = '(?:jarvis|jarvys|jervis|javis|jarviss)'
const POLITE =
  /\b(?:please|sir|thanks|thank you|for me|now|right now|could you|can you|would you|will you|i want you to|i'd like you to|go ahead and|just)\b/g

/** Lower case, his name and the courtesies gone. Dots inside words survive. */
export function plain(text) {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(new RegExp(`\\b(?:hey|hi|ok|okay|yo)?[\\s,]*${NAME}\\b`, 'g'), ' ')
    .replace(/[“”"!?,;:]+/g, ' ')
    .replace(/\.(?=\s|$)/g, ' ')
    .replace(POLITE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const SITES = {
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  'my email': 'https://mail.google.com',
  'my emails': 'https://mail.google.com',
  'my inbox': 'https://mail.google.com',
  'google calendar': 'https://calendar.google.com',
  'my calendar': 'https://calendar.google.com',
  'my google drive': 'https://drive.google.com',
  'my drive': 'https://drive.google.com',
  youtube: 'https://www.youtube.com',
  'you tube': 'https://www.youtube.com',
  github: 'https://github.com',
  linkedin: 'https://www.linkedin.com',
  instagram: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  reddit: 'https://www.reddit.com',
  netflix: 'https://www.netflix.com',
  amazon: 'https://www.amazon.co.uk',
  wikipedia: 'https://en.wikipedia.org',
  skool: 'https://www.skool.com',
  'hacker news': 'https://news.ycombinator.com',
  'bbc news': 'https://www.bbc.co.uk/news',
}

/** What people call an app, where that is not its name. */
const ALIASES = {
  chrome: 'google chrome',
  'vs code': 'visual studio code',
  vscode: 'visual studio code',
  settings: 'system settings',
  'system preferences': 'system settings',
  zoom: 'zoom.us',
  'app store': 'app store',
  'find my': 'findmy',
  'voice memos': 'voicememos',
  quicktime: 'quicktime player',
  'click up': 'clickup',
  'chat gpt': 'chatgpt',
  "what's app": 'whatsapp',
  'whats app': 'whatsapp',
  'google drive app': 'google drive',
  'the calculator': 'calculator',
}

const key = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** The installed app someone means, or null. `apps` is a list of app names. */
export function findApp(said, apps) {
  const name = said.replace(/^(?:the|my)\s+/, '').replace(/\s+app$/, '')
  const want = key(ALIASES[said] ?? ALIASES[name] ?? name)
  return want ? (apps.find((a) => key(a) === want) ?? null) : null
}

/** "bbc dot co dot uk" and "bbc.co.uk" alike, or null. */
export function findSite(said) {
  const s = said.replace(/^the\s+/, '').replace(/\s+(?:website|site|web ?page|page)$/, '')
  if (Object.hasOwn(SITES, s)) return SITES[s]
  const host = s.replace(/\s*\bdot\b\s*/g, '.').replace(/^(?:www\.|https?:\/\/)+/, '')
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|io|ai|app|dev|co|uk|tv|me|info|gov|edu|eu|fm|gg|news|shop)$/.test(host)
    ? `https://${host}`
    : null
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const TEENS = ['eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = { ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, 'a hundred': 100, 'one hundred': 100, hundred: 100, half: 50, 'half way': 50, halfway: 50, full: 100, max: 100, maximum: 100 }
function number(s) {
  const t = s.replace(/\s*(?:%|per ?cent)$/, '').trim()
  if (/^\d{1,3}$/.test(t)) return Math.min(100, Number(t))
  if (Object.hasOwn(TENS, t)) return TENS[t]
  if (ONES.includes(t)) return ONES.indexOf(t)
  if (TEENS.includes(t)) return 11 + TEENS.indexOf(t)
  const [a, b] = t.split(/[\s-]/)
  return TENS[a] < 100 && ONES.indexOf(b) > 0 ? TENS[a] + ONES.indexOf(b) : null
}

const STEP = 12
const LITTLE = 6

/**
 * "Lower the volume to 20%", "go down to thirty percent", "up by 10".
 * "Down 20%" with no "by" means to 20, as people mostly mean it.
 */
function level(t) {
  const thing = "(?:(?:the |my |your )?(?:(?:mac ?book|mac|computer|laptop|speaker|system|master)(?:'?s)? )?(?:volume|sound|audio)(?: level)?(?: on (?:the |my )?(?:mac ?book|mac|computer|laptop)(?: pro)?)?|it|yourself|your voice)"
  if (new RegExp(`^(?:what(?:'s| is)|tell me|check) ${thing}(?: (?:at|on|set to|level))?(?: at)?$`).test(t) && /volume|sound level/.test(t)) return { do: 'volume' }
  const verb = '(?:set|turn|put|change|make|bring|take|get|move|adjust|lower|reduce|decrease|drop|cut|increase|raise|boost|go)'
  const m =
    new RegExp(`^(?:${verb} )?(?:(down|up) )?(?:${thing} ?)?(?:(?:go |back )?(down|up) ?)?(?:(to|by|at|on) )?(.+)$`).exec(t) ?? null
  const n = m && number(m[4])
  if (n === null || n === undefined) {
    const last = new RegExp(`^(.+?) (?:${thing})$`).exec(t)
    return last && /per ?cent|%/.test(last[1]) && number(last[1]) !== null ? { do: 'volume', to: number(last[1]) } : null
  }
  // A bare number could be about anything. It has to name the sound, or be a
  // percentage going somewhere.
  const sound = /\b(?:volume|sound|audio)\b/.test(t)
  const percent = /(?:%|per ?cent)$/.test(t)
  const moves = /\b(?:down|up|lower|reduce|decrease|drop|cut|increase|raise|boost|turn)\b/.test(t)
  if (!sound && !(percent && moves) && !/^turn (?:it|yourself|your voice) (?:down|up) (?:to|by) /.test(t)) return null
  if (m[3] !== 'by') return { do: 'volume', to: n }
  const less = /\b(?:down|lower|reduce|decrease|drop|cut)\b/.test(t)
  const more = /\b(?:up|increase|raise|boost)\b/.test(t)
  return less === more ? null : { do: 'volume', by: less ? -n : n }
}

const SCREEN = "(?:screen|display|monitor)"
const WHICH = "(?:big|bigger|biggest|large|larger|largest|small|smaller|smallest|little|external|other|next|second|secondary|main|primary|first|left|left hand|right|right hand)"
/** ASUS, and what it is heard as: Assas, a sus, Aces, Azus, a Seuss. */
export const ASUS = "(?:an? ?|ae|ay)-?[szc]+[aeiou]+[sz]+"
const MAKE = `(?:${ASUS}|mac ?book(?: pro)?|laptop|built[- ]in)`
/** "The bigger screen", "my ASUS", "the MacBook's display". */
const DISPLAY = `(?:the |my |your )?((?:${WHICH} )?${MAKE}(?:'?s)?(?: ${SCREEN})?|(?:mac(?:'?s)?|computer(?:'?s)?|${WHICH})(?: one)? ${SCREEN}|${SCREEN})`
const PLACE = new RegExp(`^(move|put|send|throw|bring|drag|shift|get|take|place|transfer|switch|pop|stick|open|open up|launch|start|show|show me) (.+?) (?:back |over |across |up )?(?:to|on|onto|on to|in) ${DISPLAY}$`)

/** Moving a window or a tab to a screen, or opening an app on one. */
function placing(t, apps) {
  const m = PLACE.exec(t)
  if (!m) return null
  const to = m[3]
  const opens = /^(?:open|launch|start|show)/.test(m[1])
  const tab = /^(?:the |my |this |that )?(.*?) ?(?:chrome |browser )?tab$/.exec(m[2])
  if (tab) {
    const which = tab[1].replace(/^(?:google )?chrome$/, '')
    if (/^(?:all|every|both|other|others|new|\d+|two|three|four|five)\b/.test(which)) return null
    return { do: 'place', tab: { '': 'this', current: 'this', open: 'this', active: 'this', prev: 'previous' }[which] ?? which, to }
  }
  if (/^(?:it|that|this|(?:this|that|the|the current|my) (?:window|app))$/.test(m[2])) return opens ? null : { do: 'place', app: null, it: /^(?:it|that)$/.test(m[2]), to }
  const all = /^(?:all |every )/.test(m[2])
  const app = findApp(m[2].replace(/^(?:all|every) (?:of )?(?:my |the )?/, '').replace(/^(?:the|my) /, '').replace(/(?:'s)? windows?$/, ''), apps)
  if (!app) return null
  return opens ? { do: 'app', name: app, to } : { do: 'place', app, ...(all ? { all } : {}), to }
}

const OPENS = '(?:open up|open|launch|start up|start|bring up|pull up|show me|show|go to|switch over to|switch to|switch|change to|change|use|give me|get me|take me to|put)'
const IS_CHROME = '(?:google )?chrome(?: browser)?'
/**
 * Chrome in one of its profiles. "Profile" is a word for other things too, so
 * unless Chrome is named it has to be one that he `knows` there is.
 */
function profiled(t, knows) {
  if (new RegExp(`^(?:(?:what|which) (?:${IS_CHROME} )?profiles? (?:do i have|have i got|are there|am i (?:in|on|using)|is (?:this|open)|is ${IS_CHROME} (?:in|on|using))(?: (?:in|on|for) ${IS_CHROME})?|(?:list|show|show me|what are) (?:all )?(?:of )?(?:my |the )?${IS_CHROME} profiles)$`).test(t)) return { do: 'profile', act: 'which' }
  // The screen may come last or in the middle.
  let to, m
  const place = (x) => { to = x; return '' }
  let s = t.replace(new RegExp(`,? (?:and (?:put|move) it )?(?:on|onto|on to|to) ${DISPLAY}$`), (_, d) => place(d))
  if (!to) s = s.replace(new RegExp(`(?<=\\b(?:chrome|window|browser)) (?:on|onto|on to) ${DISPLAY}(?= (?:in|with|using|under|as)\\b)`), (_, d) => place(d))
  const chrome = /\bchrome\b/.test(s)
  const which =
    (m = new RegExp(`^${OPENS} (?:up )?(?:my |the )?(a new |another |new )?${IS_CHROME}(?: (window))?(?: profile)? (?:in|with|using|under|as|to|into|on|for) (?:my |the )?(.+?)( profile)?(?: window)?$`).exec(s)) ? { name: m[3], sure: Boolean(m[4]) || /chrome profile/.test(s), fresh: m[1] }
    : (m = new RegExp(`^${OPENS} (?:a )?(new )?(?:window (?:in|with|for) )?(?:my |the )?(.+?) (?:${IS_CHROME} )?profile(?: window)?(?: (?:in|on|of) ${IS_CHROME})?$`).exec(s)) ? { name: m[2], sure: chrome, fresh: m[1] }
    : (m = new RegExp(`^(?:switch|change) (?:my |the )?(?:${IS_CHROME} )?profiles? to (?:my |the )?(.+?)(?: (?:one|profile))?$`).exec(s)) ? { name: m[1], sure: chrome }
    : (m = new RegExp(`^${OPENS} (?:up )?(?:a )?(new )?(?:my |the )?(.+?) ${IS_CHROME}(?: window)?$`).exec(s)) ? { name: m[2], sure: false, fresh: m[1] }
    : null
  if (!which || /^(?:a|an|new|another|different|other|every|all|both|guest)$|\b(?:and|tabs?)\b/.test(which.name) || (!which.sure && !knows(which.name))) return null
  return { do: 'profile', profile: which.name, ...(which.fresh ? { fresh: true } : {}), ...(to ? { to } : {}) }
}

function one(t, apps, knows = () => false) {
  let m = profiled(t, knows) ?? placing(t, apps)
  if (m) return m
  // -- sound
  const little = /\b(?:a (?:little|bit|touch)(?: bit)?|slightly)\b/.test(t)
  const v = t.replace(/\b(?:a (?:little|bit|touch)(?: bit)?|slightly|a lot)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^(?:turn (?:it|the (?:volume|sound|music)) up|turn up(?: the)?(?: volume| sound| music)?|(?:volume|sound) up|louder|make it louder|increase the volume|raise the volume)$/.test(v))
    return { do: 'volume', by: little ? LITTLE : STEP }
  if (/^(?:turn (?:it|the (?:volume|sound|music)) down|turn down(?: the)?(?: volume| sound| music)?|(?:volume|sound) down|quieter|make it quieter|decrease the volume|lower the volume)$/.test(v))
    return { do: 'volume', by: little ? -LITTLE : -STEP }
  if ((m = level(v))) return m
  if (/^(?:mute|mute (?:it|the (?:sound|volume|mac|computer)))$/.test(t)) return { do: 'mute', on: true }
  if (/^(?:unmute|un-mute|unmute (?:it|the (?:sound|volume|mac|computer)))$/.test(t)) return { do: 'mute', on: false }

  // -- music
  if (/^(?:play|play (?:some |the |my )?music|resume|resume (?:the )?(?:music|song)|start the music|unpause)$/.test(t)) return { do: 'music', what: 'play' }
  if (/^(?:pause|pause (?:it|(?:the )?(?:music|song|spotify))|stop (?:the )?(?:music|song))$/.test(t)) return { do: 'music', what: 'pause' }
  if (/^(?:next|skip|next (?:song|track)|play the next (?:song|track)|skip (?:it|this|this song|this track|the song|to the next (?:song|track)))$/.test(t)) return { do: 'music', what: 'next' }
  if (/^(?:previous (?:song|track)|go back a (?:song|track)|play the (?:previous|last) (?:song|track)|last song)$/.test(t)) return { do: 'music', what: 'previous' }
  if (/^(?:what(?:'s| is) (?:this song|this|playing|playing now|the name of this song)|what song is (?:this|playing|that))$/.test(t) && t !== "what's this" && t !== 'what is this') return { do: 'music', what: 'now' }

  // -- a song by name. Only where it is plainly one; the rest goes to Claude.
  if (
    (m = /^(?:search|look|find)(?: up)?(?: (?:on )?spotify)? for (.+?)(?: (?:on|in) spotify)? and (?:play|(?:click|press|hit) play)(?: (?:it|on it))?$/.exec(t)) && /spotify/.test(t) ||
    (m = /^(?:open spotify and )?(?:play|put on) (?:me )?(?:the (?:song|track) )?(.+?) (?:on|in|from|using) spotify$/.exec(t)) ||
    (m = /^open spotify and (?:play|put on) (?:me )?(?:the (?:song|track) )?(.+)$/.exec(t)) ||
    (m = /^(?:play|put on) (?:me )?the (?:song|track) (.+)$/.exec(t)) ||
    (m = /^play (.+ by .+)$/.exec(t))
  ) {
    const some = /^(?:some|something by|songs? by|music by|anything by) (.+)$/.exec(m[1])
    if (some && !/\b(?:music|songs?|playlist|jazz|pop|rock|classical|chill\w*|relaxing)\b/.test(some[1])) return { do: 'song', what: some[1].replace(/^by /, ''), kind: 'artist' }
    if (!some && !/\b(?:playlists?|albums?|podcast|radio|liked|my|music|video|youtube|songs)\b|^(?:it|this|that|something|anything)$/.test(m[1])) return { do: 'song', what: m[1], kind: 'track' }
    return null
  }

  // -- searches that name where to look
  if ((m = /^(?:google|search google for|search on google for|do a google search for|look up on google) (.+)$/.exec(t)) && !/^(?:drive|docs|calendar|chrome|sheets|slides|maps)\b/.test(m[1]))
    return { do: 'web', url: `https://www.google.com/search?q=${encodeURIComponent(m[1])}`, name: `Google for ${m[1]}` }
  if ((m = /^(?:search youtube for|search on youtube for|youtube|find on youtube) (.+)$/.exec(t)))
    return { do: 'web', url: `https://www.youtube.com/results?search_query=${encodeURIComponent(m[1])}`, name: `YouTube for ${m[1]}` }

  // -- Chrome tabs. Several at once is a question for Claude, who asks first.
  if (/^(?:open |start |make |give me )?(?:a |another )?(?:new|blank|fresh)(?: blank| empty)?(?: chrome| google chrome| browser)? tab(?: in (?:google )?chrome)?$/.test(t)) return { do: 'tab', act: 'new' }
  if (/^(?:re-?open|bring back|restore) (?:the |that |my )?(?:last |closed |last closed )?tab(?: (?:i|you) (?:just )?closed)?$/.test(t)) return { do: 'tab', act: 'back' }
  if ((m = /^(?:open|open up|go to|load) (.+?) (?:in|on) (?:a |another )?(?:new |separate )?(?:chrome |browser )?tab(?: in (?:google )?chrome)?$/.exec(t)) || (m = /^open (?:a |another )?new (?:chrome |browser )?tab (?:and (?:go to|open|load)|with|for|to|on) (.+)$/.exec(t))) {
    const url = findSite(m[1])
    if (url) return { do: 'web', url, name: m[1].replace(/^my /, 'your ') }
  }
  if ((m = /^(close|shut|switch to|go to|show(?: me)?|open|bring up) (?:the |my |this |that )?(.*?) ?(?:chrome |browser )?tab(?: in (?:google )?chrome)?$/.exec(t))) {
    const act = /^(?:close|shut)$/.test(m[1]) ? 'close' : 'show'
    const which = m[2].replace(/^(?:google )?chrome$/, '') || (/ (?:this|the|that) (?:chrome |google chrome |browser )?tab/.test(t) || act === 'close' ? 'this' : '')
    const said = { current: 'this', open: 'this', active: 'this', 'next one': 'next', prev: 'previous', other: 'others' }[which] ?? which
    if (said && said !== 'others' && !/^(?:all|every|both|other|\d+|two|three|four|five)\b/.test(said) && !(act === 'show' && said === 'this')) return { do: 'tab', act, which: said }
  }
  if ((m = /^(next|previous) tab$/.exec(t))) return { do: 'tab', act: 'show', which: m[1] }

  // -- closing. "Shut down" is his own, see src/lib/power.ts; "shut Notes" is not.
  if ((m = /^(?:close|close down|quit|exit|shut) (.+)$/.exec(t))) {
    if (/^(?:it|that|this|that app|it again)$/.test(m[1])) return { do: 'close', name: null }
    const app = findApp(m[1], apps)
    if (app) return { do: 'close', name: app }
  }

  // -- apps and pages
  if ((m = /^(?:open|open up|launch|start|start up|bring up|pull up|go to|take me to|switch to|show me) (.+)$/.exec(t))) {
    const what = m[1]
    // "My calendar" is the account; "Calendar" is the app.
    const site = Object.hasOwn(SITES, what) && /^my /.test(what)
    const app = site ? null : findApp(what, apps)
    if (app) return { do: 'app', name: app }
    const url = findSite(what)
    if (url) return { do: 'web', url, name: what.replace(/^my /, 'your ') }
  }
  return null
}

const WIDGET = [
  ['weather', /weather|forecast/],
  ['clock', /clock|time|date/],
  ['next', /next(?: up)?|calendar|diary|events?|appointments?|meetings?/],
  ['tasks', /tasks?|click ?up|to ?dos?/],
  ['music', /music|songs?|spotify|now playing/],
  ['battery', /(?:devices? )?batter(?:y|ies)(?: levels?)?|devices?/],
  ['activity', /activity|jarvis/],
  ['timers', /timers?|reminders?|alarms?|timers and reminders/],
  ['claude', /claude(?:'s)?(?: tasks?| work| jobs?)?|(?:background )?(?:work|jobs?)|working on/],
]
/** The wallpaper's widgets: "hide my widgets", "set my weather to Leeds". */
export function widgetWords(t) {
  let m
  if ((m = /^(hide|show|show me|turn off|turn on|remove|bring back|put back|put away) (?:all )?(?:of )?(?:my |the |your )?(.*?) ?widgets?$/.exec(t)) || (m = /^turn (?:my |the )?(.*?) ?widgets? (off|on)$/.exec(t)?.map((x, i, a) => (i ? a[3 - i] : x)))) {
    const act = /^(?:show|show me|turn on|bring back|put back|on)$/.test(m[1]) ? 'show' : 'hide'
    if (!m[2] || m[2] === 'wallpaper' || m[2] === 'all') return { do: 'widgets', act, which: 'all' }
    const which = WIDGET.find(([, w]) => new RegExp(`^(?:${w.source})$`).test(m[2]))?.[0]
    return which ? { do: 'widgets', act, which } : null
  }
  if (/^(?:refresh|update|reload) (?:all )?(?:my |the )?(?:wallpaper )?widgets?$/.test(t)) return { do: 'widgets', act: 'refresh' }
  if ((m = /^(?:set|change) (?:my |the )?(?:weather|town|city|weather town|weather location)(?: widget)? (?:to|for) (?!be\b)(.{2,40})$/.exec(t) ?? /^my (?:town|city) is (.{2,40})$/.exec(t))) return { do: 'widgets', act: 'town', town: m[1] }
  return null
}

/** The actions in an utterance that is nothing but commands, or null. */
export function actionsIn(text, apps, knows) {
  const t = plain(text)
  if (!t || t.length > 120) return null
  const whole = widgetWords(t) ?? one(t, apps, knows)
  if (whole) return [whole]
  // "Open Spotify and turn the volume down": both halves, or neither.
  const parts = t.split(/\s+(?:and then|then|and)\s+/)
  if (parts.length < 2 || parts.length > 4) return null
  const verb = /^(?:open(?: up)?|launch|start|close|quit)\b/.exec(parts[0])?.[0]
  const all = parts.map((p) => one(p, apps, knows) ?? (verb ? one(`${verb} ${p}`, apps) : null))
  return all.every(Boolean) ? all : null
}
