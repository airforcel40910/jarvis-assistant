/** Enough words that the voice for the rest is ready before these run out. */
const MIN_HEAD = 24
/** A tail shorter than this is not worth a join. */
const MIN_TAIL = 14
/** A sentence this short is quicker to say whole. */
const SHORT = 60

/**
 * Where to cut the opening sentence of an answer so he can start on it early,
 * or 0 to wait. Making the voice takes time in proportion to the words, so a
 * long first sentence is a long silence; its first clause is not.
 */
export function firstClause(text: string): number {
  const end = /[.!?]["'’”)\]]?(\s|$)/.exec(text)
  const sentence = end ? text.slice(0, end.index + 1) : text
  if (end && sentence.trim().length <= SHORT) return 0
  for (const m of sentence.matchAll(/[,;:](?=\s)|\s[—–](?=\s)/g)) {
    const cut = m.index + m[0].length
    const tail = sentence.slice(cut)
    if (sentence.slice(0, cut).trim().length < MIN_HEAD) continue
    // Wait to see what follows: "…, sir" belongs to the words before it.
    if (tail.trim().length < MIN_TAIL) return 0
    if (/^\s*sir\b/i.test(tail)) continue
    return cut
  }
  return 0
}
