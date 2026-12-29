/**
 * Learning how the owner sounds through their own phone, whose microphone is
 * nothing like the one on the desk. A couple of minutes, read off the screen.
 *
 * He says nothing during it, so that he cannot be learnt by mistake. Whoever
 * starts it has to key the code again: see phone-screen.mjs. What is learnt is
 * kept beside the voice from the desk, and only if the two are alike.
 */
import { reading } from '../src/lib/voicelock.ts'
import { createListener, WIDE } from './phone-audio.mjs'

const PARTS = [
  { kind: 'usual', how: 'Your ordinary voice, holding the phone as you normally would', lines: [
    'Hey Jarvis, what is on my calendar for tomorrow afternoon?',
    'Open Spotify and play something with a good guitar riff.',
    'The quick brown fox jumps over the lazy dog by the river.',
    'Find the last email about the website and tell me what it says.',
    'Put the kettle on, because I will be home before the rain starts.',
    'Could you tell me what the weather will be like this weekend?',
  ] },
  { kind: 'short', how: 'Short ones, just as you would really say them', lines: [
    'Yes, go ahead please.',
    'No, not that one.',
    'What time is it now?',
    'Hey Jarvis, are you there?',
    'Turn the volume down.',
    'Thank you, that is all.',
  ] },
  { kind: 'away', how: 'Now with the phone at arm’s length, or on a table', lines: [
    'Jarvis, read me the latest messages from the group chat.',
    'Show me the contract, and read the second paragraph aloud.',
    'Remind me what I was meant to be doing tonight.',
    'Close everything on the left screen and open my notes.',
  ] },
  { kind: 'quiet', how: 'Phone close again, and speak quietly', lines: [
    'Turn the music down, everyone else has gone to bed.',
    'What time is my first meeting in the morning?',
    'No, leave that for now. I will do it later.',
    'Good night Jarvis, I will see you in the morning.',
  ] },
]
export const LINES = PARTS.flatMap(({ kind, how, lines }) => lines.map((text) => ({ kind, how, text })))
/** A shorter clip than this says too little about a voice. */
const LONG_ENOUGH = 0.45
/** Fewer clips than this is a sample and not a voice. */
export const ENOUGH = 12

/** `learn` (WAV) => { text, print, seconds }; `save` (prints, kinds) => { error, knew, of }. */
export function createLesson({ show, learn, save, log = () => {}, pause = 700 }) {
  const prints = []
  const kinds = []
  let i = 0
  let said = ''
  let state = 'reading'
  let turn = Promise.resolve()

  const card = (note = '') => show({ card: { n: i + 1, of: LINES.length, how: LINES[i].how, text: LINES[i].text, note } })
  const finish = async () => {
    state = 'over'
    let r = { error: 'too little to go on' }
    if (prints.length >= ENOUGH) r = await save(prints, kinds).catch(() => ({ error: 'unreachable' }))
    log(`voice lesson: ${r.error ?? `recognised ${r.knew} of ${r.of}`}`)
    show({ finished: { error: r.error, knew: r.knew, of: r.of } })
  }
  const next = () => {
    said = ''
    if (++i >= LINES.length) return void finish()
    state = 'reading'
    card()
  }

  const listener = createListener({
    onStart() {},
    onEnd(samples, enough) {
      if (!enough || state !== 'reading') return
      const at = i
      turn = turn.then(async () => {
        const c = await learn(WIDE.forEars(samples)).catch(() => null)
        if (state !== 'reading' || at !== i) return
        if (!c) return card('I missed that. Once more, please')
        if (!c.text) return
        const { true: honest } = reading(LINES[i].text, c.text)
        // Somebody else talking is not part of the line.
        if (honest < 0.5) return card('Once more, please')
        said = `${said} ${c.text}`
        if (c.print && c.seconds >= LONG_ENOUGH) {
          prints.push(c.print)
          kinds.push(LINES[i].kind)
        }
        if (reading(LINES[i].text, said).read < 0.7) return card('Go on')
        state = 'between'
        card('Got it')
        setTimeout(() => state === 'between' && next(), pause)
      })
    },
  })
  card()

  let left = new Float32Array(0)
  return {
    audio(bytes) {
      if (state === 'over') return
      const coming = WIDE.decode(bytes)
      const all = new Float32Array(left.length + coming.length)
      all.set(left)
      all.set(coming, left.length)
      let at = 0
      for (; at + WIDE.frame <= all.length; at += WIDE.frame) listener.frame(all.slice(at, at + WIDE.frame))
      left = all.slice(at)
    },
    skip: () => state === 'reading' && next(),
    drop: () => (state = 'over'),
  }
}
