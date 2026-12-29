/**
 * Which requests are a mere errand: one plain command about an app, the sound,
 * the music or a screen, worded too loosely for `doNow` but needing no thought.
 *
 * Those go to a smaller, quicker Claude. On 26 December 2026 it did all 16 of
 * them right in a little over half the time, but got sums wrong and gave up
 * early on longer jobs, so anything with the least doubt stays with the main one.
 */
import { findApp } from './mac-words.mjs'

const tidy = (text) => text.toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9%'. ]+/g, ' ').replace(/\.(?= |$)/g, ' ').replace(/\b(?:hey |ok |okay )?jarvis\b(?!')/g, ' ').replace(/\bgo ahead and\b/, ' ').replace(/\s+/g, ' ').trim()

/** Words that mean there is more to it: something to read, write, find, judge or leave alone. */
const MORE = new RegExp(
  `\\b(?:${[
    "don't", "didn't", "doesn't", "isn't", "won't", "can't", 'not', 'never', 'no', 'without', 'unless', 'except', 'instead', 'if', 'when', 'while', 'until', 'after', 'before', 'once', 'because', 'then', 'and', 'or', 'but', 'later', 'tomorrow', 'tonight', 'minutes?', 'hours?', 'every\\w*', 'all', 'both', 'each', 'rest', 'others?', 'same',
    'who', 'what', "what's", 'why', 'how', 'which', 'where', 'whether', 'should', 'did', 'does', 'do i', 'is there', 'are there', 'any', 'tell', 'say', 'explain', 'remember', 'remind',
    'send', 'write', 'type', 'reply', 'read', 'find', 'search', 'look', 'check', 'show me', 'delete', 'remove', 'save', 'move the (?:file|folder)', 'rename', 'copy', 'paste', 'create', 'make', 'add', 'book', 'buy', 'pay', 'call', 'message', 'messages', 'emails?', 'notes? (?:about|called|on|from)', 'files?', 'folders?', 'documents?', 'photos?', 'pictures?', 'links?', 'tabs?', 'chats?', 'projects?', 'sessions?', 'prompts?', 'profiles?', 'settings', 'passwords?', 'install', 'update', 'by', 'from', 'of', 'called', 'named', 'about (?:the|my|a) (?!third|half|quarter|bit|little)',
  ].join('|')})\\b`,
)
const SOUND = /\b(?:volume|sound|louder|quieter|softer)\b|\bturn (?:it|that|this|things) (?:right |way |back )?(?:up|down)\b|\b(?:too|so|bit|very) (?:loud|quiet)\b/
const MUSIC = /\b(?:pause|resume|skip|stop|play|put on|next|carry on with)\b.*\b(?:music|song|track|tune|playing|spotify)\b/
const APP = /\b(?:open|launch|start|load|run|close|quit|exit|kill|fire up|bring up|pull up|get|shut|switch to|go to|go back to|pop)\b/
const SCREEN = /\b(?:put|move|shift|stick|throw|chuck|shove|send|get|bring|pop|drag|have)\b.*\b(?:screen|monitor|display|asus|macbook)\b/
/** These ask before every step, or work on private things. They get the main one's care. */
const CARE = /^(?:terminal|system settings|claude|.*vpn.*|.*password.*|keychain.*|.*wallet.*)$/i

/** The one installed app these words name, or null. */
function appIn(words, apps) {
  const found = new Set()
  for (let size = 3; size > 0 && !found.size; size--)
    for (let i = 0; i + size <= words.length; i++) {
      const said = words.slice(i, i + size).join(' ')
      if (size === 1 && said.length < 4) continue
      if (/^(?:open|close|start|launch|quit|bring|switch|move|screen|music|sound|volume|again|bigger|other|down|back|right|left|please|that|this|with|over|onto|the|for me|play)$/.test(said)) continue
      const app = findApp(said, apps)
      if (app) found.add(app)
    }
  return found.size === 1 ? [...found][0] : null
}

export function isErrand(text, apps) {
  if (typeof text !== 'string' || text.length > 120) return false
  const t = tidy(text), words = t.split(' ')
  // "Send Chrome to the other screen" sends nothing to anybody.
  const rest = SCREEN.test(t) ? t.replace(/\bsend\b/, '').replace(/\bother (?=screen|monitor|display|one)/, '') : t
  if (!t || words.length > 14 || MORE.test(rest)) return false
  if (/[?]\s*$/.test(text) && !/^(?:can|could|would|will) you\b/.test(t)) return false
  if (SOUND.test(t) || MUSIC.test(t)) return true
  if (!APP.test(t) && !SCREEN.test(t)) return false
  const app = appIn(words, apps)
  return Boolean(app && !CARE.test(app))
}
