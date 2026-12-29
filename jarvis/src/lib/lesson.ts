import { plain } from './power.ts'
import { reading } from './voicelock.ts'

/**
 * Teaching him one voice, as it is at this time of day.
 *
 * Long sentences read out in the evening do not teach him the same person saying
 * a quick "Hey Jarvis" in the morning. So this is mostly short phrases, said several
 * times each, in whatever voice they have now; it is added to what he already
 * knows instead of replacing it; every part is kept as soon as it is done; and
 * it ends by testing itself.
 *
 * Kept apart from the page so that a whole session can be tried in a second.
 */

/** What one clip sounded like. `same`: would he have answered to it? */
export type Taught = { text: string; print?: number[] | null; seconds?: number; same?: boolean }
/** What was being practised. Each is learnt as a voice of its own. */
export type Kind = 'wake' | 'short' | 'talk' | 'away' | 'quiet' | 'loud' | 'own' | 'test'
type Style = { kind: Kind; how: string; volume: number; cue: string; times?: number; lines: string[] }

export type When = 'morning' | 'day' | 'evening'
export const timeOfDay = (hour: number): When => (hour >= 4 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'day' : 'evening')

export const STYLES: Style[] = [
  { kind: 'wake', times: 3, how: 'Say it three times, with a breath between', volume: 50, cue: 'First, my name, sir. Each one three times, with a breath between. Do not put on a voice. Just as you are.', lines: [
    'Hey Jarvis',
    'Jarvis',
    'Jarvis, wake up',
    'Good morning, Jarvis',
    'Hey Jarvis, are you there?',
    'Jarvis, are you awake?',
  ] },
  { kind: 'short', times: 3, how: 'Three times each, the way you would really say it', volume: 50, cue: 'Now short ones, sir. Three times each, and no effort at all.', lines: [
    'Yes, go ahead',
    'No, not that one',
    'What time is it?',
    'Turn it down a bit',
    'Open my calendar',
    'Play some music',
    'Read me my messages',
    'That is all, thank you',
  ] },
  { kind: 'talk', how: 'Your voice exactly as it is now', volume: 50, cue: 'Longer ones now, once each. Mumble if you feel like it.', lines: [
    'Jarvis, what have I got on today?',
    'What is the weather going to be like this morning?',
    'Did anything important come in overnight?',
    'Open the browser and put it on the bigger screen.',
    'Give me a minute, I have only just woken up.',
    'Remind me what I was working on last night.',
    'Jarvis, start a new session in the Claude app.',
    'Put the news on, and keep the volume low.',
  ] },
  { kind: 'away', times: 3, how: 'Turn away, lie back or cross the room. Three times each', volume: 60, cue: 'Now move away from the microphone, sir. Lie back, or cross the room. Three times each.', lines: [
    'Hey Jarvis, wake up',
    'Jarvis, can you hear me?',
    'Turn the volume up',
    'Stop the music',
  ] },
  { kind: 'quiet', times: 3, how: 'Half asleep and quiet. Three times each', volume: 25, cue: 'Come back, and speak quietly, as if you had only just opened your eyes. Three times each.', lines: [
    'Hey Jarvis',
    'Good morning, Jarvis',
    'What is the time?',
    'Not yet, leave it',
  ] },
  { kind: 'loud', times: 3, how: 'Louder, as if you had to say it twice. Three times each', volume: 80, cue: 'Louder now, as if I had ignored you. Three times each.', lines: [
    'Jarvis, wake up!',
    'Hey Jarvis!',
    'Jarvis, listen to me!',
  ] },
  { kind: 'own', how: 'Answer in your own words, for ten seconds or so', volume: 50, cue: 'A few questions, sir. Just talk to me normally.', lines: [
    'How did you sleep?',
    'What do you need to get done today?',
    'What are you having for breakfast?',
    'What would you like me to do better?',
  ] },
  { kind: 'test', how: 'The test: say it once, as you would any day', volume: 50, cue: 'Last part. A real test, sir. Once each, and I will tell you whether I knew you.', lines: [
    'Hey Jarvis, good morning',
    'Jarvis, wake up please',
    'Open my messages',
    'What is on today?',
    'Jarvis, turn it up',
    'Yes, do that please',
    'Close that window',
    'Hey Jarvis, play something',
  ] },
]
export const LINES = STYLES.flatMap((s) => s.lines.map((text, i) => ({ text, how: s.how, kind: s.kind, volume: s.volume, times: s.times ?? 1, cue: i ? '' : s.cue, last: i === s.lines.length - 1 })))

/** Every line stays up at least this long, however soon it is read. */
export const LINE_MS = 12_000
/** Nothing said for this long, and it waits for them instead. */
const QUIET_MS = 90_000
/** Shorter than this is a cough or a click. "Jarvis" is about half a second. */
export const LONG_ENOUGH = 0.35
/** Fewer than this many good clips is not a voice, only a sample. */
export const ENOUGH = 8
/** Talking freely, this much is an answer. */
const ANSWER_S = 5
/** Misheard this often, the fault is his: take what was said and move on. */
const PATIENCE = 2

const SAYS: [Word, RegExp][] = [
  ['stop', /^(?:stop|cancel|never mind|nevermind|forget it|(?:stop|cancel) (?:the )?(?:training|lesson)|that's enough)$/],
  ['pause', /^(?:pause|hold on|wait|give me a (?:minute|moment|second)|(?:pause|hold) (?:the )?(?:training|lesson)(?: please)?)$/],
  ['ready', /^(?:(?:i'm|i am|yes i'm|yes i am|okay i'm|ok i'm)? ?ready(?: now| when you are)?|yes|continue|carry on|resume|go on|go ahead|start|begin|let's go|okay|ok)$/],
  ['next', /^(?:next|next (?:one|line)|skip|skip (?:it|this|that|this one|that one))$/],
]
type Word = 'stop' | 'pause' | 'ready' | 'next'
export const instruction = (said: string): Word | null => SAYS.find(([, r]) => r.test(plain(said).replace(/^jarvis /, '')))?.[0] ?? null

export type Card = { n: number; of: number; text: string; how: string; note: string; volume: number; loud?: number }
type Saved = { error?: string; knew?: number; of?: number }
type Tools = {
  /** Say it aloud. False if he was called away meanwhile. */
  say: (line: string) => Promise<boolean>
  listen: () => void
  show: (card: Card) => void
  chime: () => void
  /** Add these to what he knows. Everything so far each time, not only what is new. */
  save: (prints: number[][], kinds: Kind[]) => Promise<Saved>
  /** A short phrase came out as other words: worth knowing, since he then ignores it. */
  misheard?: (line: string, as: string) => void
  /** The session is over; say this last. */
  finish: (line: string) => void
}

const words = (s: string) => s.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []
/** How much of what was said belongs to the line, though it be said three times over. */
const honest = (line: string, said: string) => {
  const own = new Set(words(line))
  const got = words(said)
  return got.length ? got.filter((w) => own.has(w)).length / got.length : 0
}

export function createLesson(t: Tools) {
  const prints: number[][] = []
  const kinds: Kind[] = []
  let over = false
  let kept = false
  let fresh = 0
  let tried = 0
  let knew = 0
  let hear: (c: Taught) => void = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined

  const card = (i: number, note = '', text = LINES[i].text): Card => ({ n: i + 1, of: LINES.length, how: LINES[i].how, volume: LINES[i].volume, text, note })
  const end = (line: string) => {
    if (over) return
    over = true
    clearTimeout(timer)
    t.finish(line)
  }
  /** Keep what there is. A session cut short is still worth something. */
  const keep = async (): Promise<string | undefined> => {
    if (prints.length < ENOUGH || fresh === prints.length) return undefined
    const n = prints.length
    const r = await t.save([...prints], [...kinds])
    if (r.error) return r.error
    fresh = n
    kept = true
    return undefined
  }
  const stop = async () => {
    hear = () => {}
    clearTimeout(timer)
    await keep()
    end(kept ? 'Very good, sir. I have kept what you gave me.' : 'Very good, sir. Nothing has changed.')
  }

  /** Nothing goes on until they say so. */
  const waitFor = (i: number, note: string) =>
    new Promise<void>((go) => {
      clearTimeout(timer)
      t.show(card(i, note, ''))
      hear = ({ text }) => {
        const w = instruction(text)
        if (w === 'stop') return void stop()
        if (w === 'ready') go()
      }
    })

  const line = (i: number) =>
    new Promise<void>((next) => {
      const { text, kind, times } = LINES[i]
      const since = Date.now()
      let said = ''
      let talked = 0
      let count = 0
      let misses = 0
      let done = false
      const paused = () => void waitFor(i, 'Paused. Say “I’m ready” to carry on, or “stop the lesson” to finish here.').then(show)
      const quiet = () => {
        clearTimeout(timer)
        timer = setTimeout(paused, QUIET_MS)
      }
      const show = () => {
        hear = take
        t.show(card(i, count ? `${count} of ${times}` : ''))
        quiet()
      }
      const learn = (c: Taught) => {
        if (!c.print || (c.seconds ?? 0) < LONG_ENOUGH) return false
        prints.push(c.print)
        // The test is of short phrases, and what it missed is learnt as one.
        kinds.push(kind === 'test' ? 'short' : kind)
        return true
      }
      const finished = (note = 'Got it.') => {
        done = true
        t.chime()
        t.show(card(i, `${note} ${i + 1 < LINES.length ? 'The next one is coming.' : 'That was the last one.'}`))
        clearTimeout(timer)
        timer = setTimeout(next, Math.max(1500, since + LINE_MS - Date.now()))
      }
      const take = (c: Taught) => {
        const w = instruction(c.text)
        if (w === 'stop') return void stop()
        if (w === 'next') {
          clearTimeout(timer)
          return next()
        }
        // Still saying it when the card had enough: more is only better.
        if (done) {
          if (times > 1 && honest(text, c.text) >= 0.5) learn(c)
          return
        }
        if (w === 'pause') return paused()
        quiet()

        if (kind === 'own') {
          if (!c.text) return
          learn(c)
          talked += c.seconds ?? 0
          return talked < ANSWER_S ? t.show(card(i, 'Go on')) : finished()
        }
        // Somebody else talking, or his own ears at fault. Never ask for ever.
        if (honest(text, c.text) < 0.5) {
          if (!c.print || (c.seconds ?? 0) < LONG_ENOUGH) return
          const short = c.text.split(/\s+/).length <= 4
          if (c.text && short && (times > 1 || kind === 'test')) t.misheard?.(text, c.text)
          if (++misses < PATIENCE || !short) {
            said = ''
            return t.show(card(i, 'Once more, please'))
          }
        }

        if (kind === 'test') {
          if (!count++) {
            tried++
            if (c.same) knew++
          }
          if (c.same) return finished('Yes, that is you.')
          learn(c)
          return count < 3 ? t.show(card(i, 'I missed that one, and have learnt from it. Once more')) : finished('Noted.')
        }
        if (times > 1) {
          // Two said in one breath arrive as one clip.
          if (learn(c)) count += Math.max(1, Math.round(words(c.text).length / words(text).length))
          return count < times ? t.show(card(i, count ? `${count} of ${times}` : 'A little longer, please')) : finished()
        }
        said = `${said} ${c.text}`
        learn(c)
        return reading(text, said).read < 0.7 && misses < PATIENCE ? t.show(card(i, 'Go on')) : finished()
      }
      show()
    })

  const run = async () => {
    const minutes = Math.ceil((LINES.length * (LINE_MS + 1500)) / 60_000)
    if (!(await t.say(`Certainly, sir. About ${minutes} minutes, in your voice exactly as it is now. I keep each part as we go, and add it to what I know. Say, I'm ready, when you are.`)) || over) return
    t.listen()
    await waitFor(0, 'Say “I’m ready” to begin. You can say “pause the lesson”, “skip this one” or “stop the lesson”.')
    for (let i = 0; i < LINES.length && !over; i++) {
      hear = () => {}
      const { kind, cue, text, last } = LINES[i]
      if (cue || kind === 'own') {
        t.show(card(i, 'One moment', ''))
        if (!(await t.say([cue, kind === 'own' ? text : ''].filter(Boolean).join(' '))) || over) return
        t.listen()
      }
      await line(i)
      if (over) return
      if (last) {
        hear = () => {}
        const wrong = await keep()
        if (wrong === 'not the voice he knows') return end('That did not sound like the voice I know, sir, so I have changed nothing. To start afresh, say, forget my voice, and then, learn my voice.')
      }
    }
    if (over) return
    hear = () => {}
    if (!kept) return end('I could not get a clear impression of your voice, sir. Shall we try again somewhere quieter?')
    const missed = tried - knew
    end(
      !tried
        ? 'Thank you, sir. All of that is learnt, though we skipped the test.'
        : `Thank you, sir. In the test I knew you at once ${missed ? `${knew} times out of ${tried}, and I have learnt from the ${missed === 1 ? 'one' : 'ones'} I missed` : `all ${tried} times`}.`,
    )
  }
  return {
    run,
    hear: (c: Taught) => {
      if (!over) hear(c)
    },
    /** Called away: standby, shutdown, Stop. The parts already done are kept. */
    drop: () => {
      over = true
      clearTimeout(timer)
    },
  }
}
