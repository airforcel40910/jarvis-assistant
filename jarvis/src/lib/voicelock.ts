import { plain } from './power.ts'

/**
 * Teaching him one voice, and the words that change whether he minds.
 *
 * Matched here and never by Claude, like the power commands, so that nothing
 * said on a page or in a message can turn the check off.
 */
export type LockCommand = 'learn' | 'on' | 'off' | 'stricter' | 'looser' | 'forget'

const SAID: [LockCommand, RegExp][] = [
  ['learn', /^(?:(?:please |start |begin |let's )?(?:learn|relearn|re-learn|train|remember|memori[sz]e|recogni[sz]e|train on|learning|training)(?: to recogni[sz]e)? my (?:(?:morning|evening|daytime|current) )?voice(?: again)?|(?:start |begin |set up |do )?(?:the |a |my )?voice (?:training|recognition session|training session|setup))$/],
  ['on', /^(?=.*\bonly\b)(?:(?:only )?(?:answer|listen|respond|reply)(?: only)?(?: to)? (?:only )?(?:me|my voice)(?: only)?)$|^(?:(?:turn|switch) (?:on )?(?:the |my )?voice (?:lock|check|recognition)(?: on)?|start checking my voice)$/],
  ['off', /^(?:(?:answer|listen|respond|reply)(?: to)? (?:anyone|anybody|everyone|everybody)|(?:turn|switch) (?:off )?(?:the |my )?voice (?:lock|check|recognition)(?: off)?|stop checking (?:my voice|voices))$/],
  ['stricter', /^be (?:stricter|more strict) (?:about|with) (?:my |the )?voices?$/],
  ['looser', /^be (?:less strict|more relaxed|more lenient) (?:about|with) (?:my |the )?voices?$/],
  ['forget', /^(?:forget|delete) my voice$/],
]

export function lockCommand(text: string): LockCommand | null {
  const t = plain(text)
  return SAID.find(([, r]) => r.test(t))?.[0] ?? null
}

const words = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

/** How much of the line has been read, and how much of what was said is in it. */
export function reading(line: string, said: string): { read: number; true: number } {
  const want = words(line)
  const got = words(said)
  const left = [...got]
  let hit = 0
  for (const w of want) {
    const i = left.indexOf(w)
    if (i < 0) continue
    left.splice(i, 1)
    hit++
  }
  return { read: hit / want.length, true: got.length ? hit / got.length : 0 }
}
