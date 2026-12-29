/**
 * Finding in a note the words somebody said aloud.
 *
 * Capitals, line breaks, curly quotes and, if need be, punctuation are let go,
 * for none of them can be heard. Places are counted as macOS counts them.
 */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]').replace(/[-–—]/g, '[-–—]')
const all = (text, rx) => [...text.matchAll(rx)].filter((m) => m[0]).map((m) => [m.index, m.index + m[0].length])

function literal(text, said) {
  const words = said.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const edge = (body) => new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu')
  const exact = all(text, edge(words.map(esc).join('[\\s\\ufffc]+')))
  if (exact.length) return exact
  const heard = said.match(/[\p{L}\p{N}]+(?:['’‘][\p{L}\p{N}]+)*/gu)
  return heard ? all(text, edge(heard.map((w) => [...w.replace(/['’‘]/g, '')].join("['’‘]?")).join('[^\\p{L}\\p{N}]+'))) : []
}

/** Every place that says it. "first words ... last words" is all between them too. */
export function passages(text, said) {
  const whole = literal(text, said)
  if (whole.length) return whole
  const ends = said.split(/\s*(?:\.{3}|…)\s*/)
  if (ends.length !== 2 || !ends[0] || !ends[1]) return []
  const last = literal(text, ends[1])
  return literal(text, ends[0]).map(([a, b]) => [a, last.find(([c]) => c >= b)?.[1]]).filter(([, b]) => b)
}

function widen(text, [a, b], to) {
  const stop = to === 'sentence' ? /[.!?](?=\s)|[\n\u2028\u2029]/g : /[\n\u2028\u2029]/g
  let start = 0, end = text.length
  for (const m of text.matchAll(stop)) {
    const after = m.index + 1
    if (after <= a) start = after
    else if (m.index >= b - 1) { end = /[.!?]/.test(m[0]) ? after : m.index; break }
  }
  while (start < a && /\s/.test(text[start])) start++
  while (end > b && /\s/.test(text[end - 1])) end--
  return [start, end]
}

/**
 * The places meant. `which`: a number, "first", "last" or "all", and "line" or
 * "sentence" for the whole of it. Several and not said which is for them to say.
 */
export function chosen(text, said, which = '') {
  const w = String(which ?? '').toLowerCase()
  const to = /\b(?:line|paragraph|item)\b/.test(w) ? 'line' : /\bsentence\b/.test(w) ? 'sentence' : null
  let found = passages(text, said)
  if (!found.length) throw new Error(`“${said}” is not written there. Read it with app_look and more, and give the words exactly as they stand`)
  if (to) found = found.map((r) => widen(text, r, to)).filter((r, i, l) => !i || r[0] !== l[i - 1][0])
  if (/\ball|every\b/.test(w)) return found
  const nth = /\blast\b/.test(w) ? found.length : /\bfirst\b/.test(w) ? 1 : Number(/\d+/.exec(w)?.[0] ?? 0)
  if (nth) {
    if (!found[nth - 1]) throw new Error(`“${said}” is there only ${found.length} times`)
    return [found[nth - 1]]
  }
  if (found.length > 1) {
    const near = found.slice(0, 6).map(([a, b], i) => `${i + 1}: “${text.slice(Math.max(0, a - 25), b + 25).replace(/\s+/g, ' ').trim()}”`)
    throw new Error(`“${said}” is there ${found.length} times (${near.join('; ')}). Give more of the words, or which one in on: a number, or all`)
  }
  return found
}
