/**
 * Function words that nobody ends a request on. Closed-class, so the list is
 * complete in a way a content-word list could never be.
 */
export const CONTINUES =
  /\b(and|or|but|so|because|since|if|when|while|that|which|who|whose|to|of|in|on|at|by|for|with|from|about|into|onto|over|under|between|through|the|a|an|my|your|his|her|its|our|their|is|are|was|were|be|been|do|does|did|have|has|had|can|could|would|should|will|shall|might|must|like|than|then|as|very|really|just|some|any|all|both|either|neither)$/i

/** Often followed, after a breath, by what to say, whom to, or a second thought. */
const MORE_TO_COME =
  /\b(send|write|type|put|enter|paste|add|tell|message|text|email|reply|remind|note|say|ask|call|search|delete|remove|move|change|yes|yeah|no|okay|ok)\b/i
const QUESTION = /^(?:(?:hey |ok |okay )?jarvis[,.]? )?(?:what|what's|whats|who|who's|when|when's|where|where's|why|how|how's|which|is|are|do|does|did|has|have|will)\b/i

/**
 * Worth starting on before the pause is over? Being wrong costs nothing they
 * can see, so this is far readier than quickEnd. A yes or a no is never one:
 * it answers a question of his.
 */
export function worthStarting(text: string): boolean {
  const said = text.trim().replace(/[.?!]+$/, '')
  return said.split(/\s+/).length >= 3 && !/[,;:–—-]$/.test(said) && !CONTINUES.test(said) && !/^(?:yes|yeah|yep|no|nope)\b/i.test(said)
}

/**
 * Quiet needed, in ms, before words already made out count as all of it. 0
 * means the usual wait. The recogniser puts a full stop on everything, so the
 * punctuation proves nothing: only the words are believed.
 */
export function quickEnd(text: string): number {
  const said = text.trim().replace(/[.?!]+$/, '')
  if (/[,;:–—-]$/.test(said) || said.split(/\s+/).length < 3) return 0
  if (CONTINUES.test(said) || MORE_TO_COME.test(said)) return 0
  return QUESTION.test(said) ? 420 : 520
}
