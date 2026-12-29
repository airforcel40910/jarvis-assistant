/**
 * How long a real reply takes, from the end of their last word to the start of
 * his first, and where the time went. Written to the log as numbers, no words.
 */
type Step = [name: string, ms: number]

let from = 0
let steps: Step[] = []
let tell: (steps: Step[]) => void = () => {}

export const onPace = (f: (steps: Step[]) => void) => {
  tell = f
}

/** Their words are known; they stopped talking at `quietAt`. Later parts of one request move it on. */
export function heard(quietAt: number, now = performance.now()) {
  from = quietAt
  steps = [['words', now - quietAt]]
}

/** A stage reached, counted from the end of their speech. Only the first time each. */
export function reached(name: string, now = performance.now()) {
  if (from && !steps.some(([n]) => n === name)) steps.push([name, now - from])
}

/** He is answering, aloud or by having done it. `needs` guards against other speech, such as a greeting. */
export function finished(name: string, needs = '', now = performance.now()) {
  if (!from || (needs && !steps.some(([n]) => n === needs))) return
  reached(name, now)
  const all = steps
  from = 0
  steps = []
  tell(all)
}

/** Talked over, or not for him. */
export function dropped() {
  from = 0
  steps = []
}
