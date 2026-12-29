/**
 * The keyboard: which key was meant, and whether he may press it.
 *
 * A shortcut is judged by what it does, not by its letters: the helper looks it
 * up in the app's own menus, and "Save" by keyboard is asked about exactly as
 * "Save" by hand is. One that no menu explains is asked about too, unless it
 * only moves around.
 */
import { appVerdict, guarded, isPlaything, isSettings, isTerminal, looksUp, offLimits } from './web-rules.mjs'

const MODS = { cmd: 'command', command: 'command', '⌘': 'command', meta: 'command', shift: 'shift', '⇧': 'shift', option: 'option', opt: 'option', alt: 'option', '⌥': 'option', ctrl: 'control', control: 'control', '⌃': 'control' }
const NAMES = {
  enter: 'return', '↩': 'return', esc: 'escape', backspace: 'delete', '⌫': 'delete', del: 'delete', 'forwarddelete': 'forward delete', spacebar: 'space', pageup: 'page up', pgup: 'page up', pagedown: 'page down', pgdn: 'page down', pgdown: 'page down',
  uparrow: 'up', downarrow: 'down', leftarrow: 'left', rightarrow: 'right', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', '↑': 'up', '↓': 'down', '←': 'left', '→': 'right',
  plus: '=', minus: '-', comma: ',', period: '.', dot: '.', slash: '/', equals: '=',
}
const KEYS = new Set(['return', 'escape', 'delete', 'forward delete', 'space', 'tab', 'page up', 'page down', 'home', 'end', 'up', 'down', 'left', 'right', ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)])
const MOVES = new Set(['page up', 'page down', 'home', 'end', 'up', 'down', 'left', 'right'])
const SIGNS = { command: '⌘', shift: '⇧', option: '⌥', control: '⌃' }

/** "cmd+shift+n", "Command Shift N", "⌘⇧N" or "page down x3". */
export function shortcut(said) {
  let s = String(said ?? '').trim().toLowerCase()
  const many = /\s*(?:[x×]\s*(\d{1,3})|(\d{1,3})\s*times)$/.exec(s)
  if (many) s = s.slice(0, many.index)
  s = s.replace(/([⌘⇧⌥⌃])/g, ' $1 ').replace(/\+\s*$/, ' plus').replace(/\b(page|pg|forward|arrow|up|down|left|right) (up|down|left|right|delete|arrow)\b/g, '$1$2')
  const parts = s.split(/[\s+]+|(?<=\w)-(?=\w)/).filter((p) => p && p !== 'key' && p !== 'and')
  const mods = [], rest = []
  for (const p of parts) (Object.hasOwn(MODS, p) ? mods : rest).push(MODS[p] ?? NAMES[p] ?? p)
  if (rest.length !== 1 || !(KEYS.has(rest[0]) || [...rest[0]].length === 1)) throw new Error('a key press needs one key, with any modifiers, like “cmd+shift+n”, “page down x3” or “return”')
  const key = rest[0], order = ['control', 'option', 'shift', 'command'].filter((m) => mods.includes(m))
  if (parts.includes('plus') && !order.includes('shift') && !order.includes('command')) order.push('shift')
  return { key, mods: order, times: Math.max(1, Math.min(MOVES.has(key) ? 100 : 20, Number(many?.[1] ?? many?.[2] ?? 1))), shown: order.map((m) => SIGNS[m]).join('') + (key.length === 1 ? key.toUpperCase() : `${order.length ? ' ' : ''}${key[0].toUpperCase()}${key.slice(1)}`) }
}

const yes = { go: 'yes' }, ask = { go: 'ask' }, blind = { go: 'ask', strange: true }
const never = (why) => ({ go: 'never', why })
/** These belong to the Mac, not to the app in front. */
const SYSTEM = new Set(['command+tab', 'command+space', 'option+command+escape', 'control+command+q', 'shift+command+q', 'option+shift+command+q', 'shift+command+3', 'shift+command+4', 'shift+command+5'])
/** Known everywhere, for apps whose menus leave them out. */
const EVERYWHERE = new Set(['command+c', 'command+a', 'command+f', 'command+g', 'shift+command+g', 'command+=', 'shift+command+=', 'command+-', 'command+0', 'command+o', 'command+,'])
/** All that may be pressed in the Claude app: a letter or an arrow could answer its questions. */
const IN_CLAUDE = new Set(['page up', 'page down', 'command+f', 'command+n'])
/** Moving a slider, or along a list of options, is choosing. */
const CHOOSES = /^AX(?:Slider|Incrementor|RadioButton|RadioGroup|PopUpButton|ComboBox|DateField|Stepper|TabGroup)$/
/** Sixteen figures in a row are somebody's card. */
const CARD = /(?:\d[ -]?){13,19}/

const typed = (k) => [...k.key].length === 1 && !k.mods.includes('command') && !k.mods.includes('control')
export const isTyping = typed
const PRIVATE = 'a password or payment details are being entered there, which only they may do'
const closed = (f) => f.locked || f.secret || f.form?.secretFilled

/** Typing into whatever has the cursor. */
export function typeVerdict(f, value) {
  const why = offLimits(f.host)
  if (why) return never(why)
  if (isTerminal(f.host)) return never('in Terminal, use step command')
  if (closed(f)) return never(PRIVATE)
  if (CARD.test(value)) return never('that looks like a card number, which only they may enter')
  const box = f.kind === 'text' || f.kind === 'search'
  // The label of a box may say it is for a code, though it does not hide it.
  const v = appVerdict('fill', { ...f, value: '' })
  if (v.go === 'never' || guarded(f.host)) return v
  if (/^claude$/i.test(f.host)) return box ? appVerdict('fill', f) : never('put the cursor in the message box with fill instead')
  if (looksUp(f) || (f.kind === 'dial' && isPlaything(f.host))) return yes
  // With no box known, a letter may be a command: in some apps "e" archives.
  if (!box) return blind
  return f.selected > 0 ? ask : yes
}

/** @param item the menu choice the shortcut stands for: { known, label } */
export function keyVerdict(k, f, item = {}) {
  const why = offLimits(f.host)
  if (why) return never(why)
  if (isTerminal(f.host)) return never('in Terminal, use step command')
  const combo = [...k.mods, k.key].join('+')
  if (SYSTEM.has(combo)) return never('that shortcut belongs to the Mac itself, not to the app')
  if (/^claude$/i.test(f.host) && !IN_CLAUDE.has(combo)) return never('in Claude, a key may answer its question about what it is allowed to do. Use fill, enter and press')
  if (typed(k)) return typeVerdict(f, k.key)
  const moves = MOVES.has(k.key)
  if (closed(f) && !((moves || k.key === 'escape' || k.key === 'tab') && !k.mods.includes('command'))) return never(PRIVATE)
  if (item.label) return appVerdict('click', { host: f.host, kind: 'button', label: item.label, form: f.form, waiting: f.waiting, path: f.path })
  if (isSettings(f.host) && !CHOOSES.test(f.role ?? '') && ((moves && !k.mods.length) || (k.key === 'escape' && !k.mods.length) || (k.key === 'tab' && k.mods.every((m) => m === 'shift')))) return yes
  if (guarded(f.host)) return blind
  if (k.key === 'return') return !k.mods.length && (f.kind === 'search' || looksUp(f)) ? yes : ask
  if (k.key === 'space' && !k.mods.length && f.kind === 'text') return yes
  if (k.key === 'escape' && !k.mods.length) return yes
  if (k.key === 'tab' && k.mods.every((m) => m === 'shift')) return yes
  if (moves && !k.mods.includes('control')) {
    if (f.kind === 'dial' && isPlaything(f.host)) return yes
    if (CHOOSES.test(f.role ?? '')) return ask
    if (/^finder$/i.test(f.host) && k.key === 'down' && k.mods.join() === 'command' && !['text', 'search'].includes(f.kind)) return yes
    // In Finder that opens what is selected; elsewhere Option moves a line about.
    if (/^(?:up|down)$/.test(k.key) && (k.mods.includes('option') || (k.mods.includes('command') && !['text', 'search'].includes(f.kind)))) return ask
    return yes
  }
  if (EVERYWHERE.has(combo)) return yes
  return ask
}

/** What they are shown before a yes. */
export function keyPreview(f, { k, item, value }) {
  const into = f.kind === 'spot' ? 'wherever the cursor is' : f.label || 'the box with the cursor'
  const where = [...(f.chat ? [['To', f.chat]] : []), ['Window', f.path || f.host]]
  if (value !== undefined)
    return { title: 'Type this', site: f.host, rows: [['Text', value], ['Into', into], ...where, ...(f.selected > 0 ? [['Replaces', `${f.selected} selected characters`]] : [])], said: `${f.selected > 0 ? 'Type over what is selected' : 'Type that'} in ${f.host}. Shall I, sir?` }
  const does = item?.way || (k.key === 'return' ? 'Return: it may confirm or send what is there' : /delete/.test(k.key) ? 'Deletes' : 'I could not tell what this does here')
  return { title: `Press ${k.shown}${k.times > 1 ? ` ${k.times} times` : ''}`, site: f.host, rows: [['Does', does], ['With', into], ...where, ...(f.form?.fields ?? []).slice(0, 12)].map(([a, b]) => [String(a).slice(0, 40), String(b).slice(0, 4000)]), said: `${item?.label ? `${item.label.replace(/(?:…|\.{3})$/, '')}, by keyboard,` : `Press ${k.key}`} in ${f.host}. Shall I, sir?` }
}
