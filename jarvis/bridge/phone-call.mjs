/**
 * One telephone call, from the code to the goodbye.
 *
 * Everything it touches is handed in, so that it can be tested without a line:
 *   line   { audio(bytes), mark(name), clear(), hangUp() }
 *   voice  (text) => WAV
 *   ears   (WAV, { over, clear }) => { text, stranger, unsure, near, maybe, stop }. `over`: he
 *          was talking as well, until `clear` ms into it, so it should be judged on the
 *          rest. `near` is a voice that may well be theirs; `unsure` is that, or too short
 *          a sound to tell; `maybe` is less than either, and enough only to wait for more.
 *   whose  (WAV) => { same, maybe, other } or { text }. Given for a phone on its speaker, which
 *          hears him as well: he then falls silent for their voice, not for any sound.
 *   now    (text) => { shown, said } | null     plain commands, without Claude
 *   brain  (events) => { ask, interrupt, reply, close }
 *   tryPin (pin) => 'yes' | 'no' | 'out'. Without it, they are already let in.
 *   sound  TELEPHONE or WIDE
 *   left   ({ text } | { unheard }) => {}    said too late to be answered, or an answer not heard out
 *   show   (what) => {}    for a line with a screen: { heard }, { said }, { busy }, { doubt },
 *                          { ask: preview, id }, { asked: id }
 */
import { consent } from '../src/lib/consent.ts'
import { withoutHis } from '../src/lib/cutin.ts'
import { isStop } from '../src/lib/hush.ts'
import { createListener, TELEPHONE } from './phone-audio.mjs'
import { holdFor, isEcho, isGoodbye, readOut, sayable, sentences, withoutName } from './phone-words.mjs'

const CODE_MS = 30_000
const ANSWER_MS = 45_000
/** The bridge gives up on a question at 75 seconds, so this has to be sooner. */
const QUESTION_MS = 70_000
const TONE_AFTER_MS = 2500
const TONE_EVERY_MS = 4000
const LONGEST_MS = 60 * 60_000
/** Talked over: how much is needed to know a voice, and how often to look, in 20ms frames. */
const VOICE_FRAMES = 45
const FIRST_LOOK = 30
const LOOK_EVERY = 15
/** Told to stop, his voice is still coming out of the phone this much longer. */
const FADE_FRAMES = 20
/** How long he stays silent for them to go on, once nothing came of a sound. */
const HOLD_ON_MS = 2000
/** For nothing this often in one answer, it is the television: he talks on. */
const MOST_HOLDS = 4
/** The end of his own voice still arrives for this long after he has finished. */
const TAIL_MS = 900

const partOfDay = (h) => (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')

export function createCall({ line, voice, ears, whose, now, brain, tryPin, digits, sound = TELEPHONE, show, left: leave = () => {}, log = () => {}, times = {} }) {
  const codeMs = times.code ?? CODE_MS
  const answerMs = times.answer ?? ANSWER_MS

  let state = 'locked'
  let ended = false
  let mind = null
  const tell = (what) => !ended && show?.(what)
  const timers = new Set()
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (!ended) fn()
    }, ms)
    timers.add(t)
    return t
  }
  const stop = (t) => {
    clearTimeout(t)
    timers.delete(t)
  }

  // --- speaking -----------------------------------------------------------
  // Sound is sent as soon as it is made and queues on the line. A mark after
  // each sentence comes back once it has been heard, which is how he knows what
  // was and was not. Marks also come back for what is cleared, hence `take`.
  let take = 0
  let seq = 0
  let unheard = []
  let making = Promise.resolve()

  const speaking = () => unheard.length > 0
  /**
   * He has stopped because they spoke, and does not know yet what they want. What
   * he goes on to think of waits here, or he would begin again over the top of
   * them. It is said if nothing comes of it, and never if something does.
   */
  let yielding = false
  let cutShort = []
  function giveWay() {
    if (yielding) return
    onQuiet = null
    clearAt = clock + FADE_FRAMES
    cutShort = hush()
    yielding = true
  }
  /** `first` may say something before he goes on. */
  function carryOn(first) {
    stop(resume)
    kept = null
    const left = cutShort
    cutShort = []
    yielding = false
    first?.()
    for (const l of left) say(l.words, l.wav)
    if (question && left.length) waitForAnswer(question)
  }
  const letItGo = () => {
    stop(resume)
    kept = null
    cutShort = []
    yielding = false
  }
  /** The last of what they have heard him say, and when he was last heard saying it. */
  let lately = []
  /** That, and what is coming out of the phone now. Not what is only queued: all of
   *  a long answer has nearly any request's words in it somewhere. */
  const aloud = () => [...lately, ...unheard.slice(0, 2).map((i) => i.words)].join(' ')
  let quietSince = 0

  /** `made` is its sound, when this is something he was stopped from saying. */
  function say(text, made) {
    const words = sayable(text)
    if (!words || ended) return
    const mine = take
    const wav = made ?? voice(words)
    wav.catch(() => {})
    if (yielding) return void cutShort.push({ words, wav })
    const item = { name: `${mine}:${++seq}`, words, wav }
    unheard.push(item)
    tell({ said: words })
    making = making.then(async () => {
      try {
        const made = sound.forLine(await wav)
        if (mine !== take || ended) return
        line.audio(made)
      } catch (err) {
        log(`voice failed: ${err.message}`)
      }
      if (mine === take && !ended) line.mark(item.name)
    })
  }

  /** Stops at once. Returns what had not been heard. */
  function hush() {
    const left = unheard
    lately = [...lately, ...left.slice(0, 2).map((i) => i.words)].slice(-3)
    take++
    unheard = []
    if (left.length) quietSince = Date.now()
    line.clear()
    return left
  }

  let onQuiet = null
  function heard(name) {
    const at = unheard.findIndex((i) => i.name === name)
    if (at < 0) return
    lately = [...lately, ...unheard.splice(0, at + 1).map((i) => i.words)].slice(-2)
    if (!unheard.length) {
      quietSince = Date.now()
      holds = 0
      // What was collected while he spoke was him, if it is known to have been.
      if (over?.him) listener.restart()
      over = null
      const fn = onQuiet
      onQuiet = null
      fn?.()
    }
  }
  const whenQuiet = (fn) => (speaking() ? (onQuiet = fn) : fn())

  // --- ending -------------------------------------------------------------
  function end(why) {
    if (ended) return
    ended = true
    for (const t of timers) clearTimeout(t)
    if (state === 'open') lastWords()
    if (question) mind?.reply(question.id, { answer: 'no' })
    question = null
    mind?.close()
    log(`call over: ${why}`)
  }
  /**
   * The line went while something was still being said. Whatever they had said
   * and he had not got to is kept, so that it can be taken up at the Mac.
   */
  function lastWords() {
    if (speaking() || cutShort.length) leave({ unheard: true })
    // Known to be theirs, and waiting for more.
    if (held) late.push(held)
    held = ''
    const rest = listener.speaking && !speaking() ? listener.latest(listener.length) : null
    void turn.then(async () => {
      if (rest && rest.length >= sound.frame * 30) {
        const got = await ears(sound.forEars(rest), {}).catch(() => null)
        if (got?.text && !got.stop) late.push(got.text)
      }
      const text = late.join(' ').trim()
      if (text && !isStop(text) && !isGoodbye(text)) leave({ text })
    })
  }
  const late = []
  function goodbye(words, why) {
    state = 'leaving'
    if (question) settle({ answer: 'no' })
    if (busy) mind?.interrupt()
    busy = null
    letItGo()
    hush()
    say(words)
    const go = () => {
      line.hangUp()
      end(why)
    }
    whenQuiet(go)
    later(go, 8000)
  }

  // --- the code -----------------------------------------------------------
  let keyed = ''
  const codeTimer = tryPin ? later(() => state === 'locked' && goodbye('Goodbye.', 'no code'), codeMs) : null

  function digit(d) {
    if (state !== 'locked') return
    if (d === '*') return void (keyed = '')
    if (/^\d$/.test(d)) keyed += d
    if (keyed.length < digits) return
    const pin = keyed
    keyed = ''
    const verdict = tryPin(pin)
    if (verdict === 'out') return goodbye('Goodbye.', 'wrong code')
    hush()
    if (verdict === 'no') return say('That is not the code. Once more, please.')
    stop(codeTimer)
    log('code accepted')
    open()
  }

  function open() {
    state = 'open'
    mind = brain(events)
    later(() => goodbye('The hour is up, sir. Do call again.', 'an hour'), LONGEST_MS)
    say(`${partOfDay(new Date().getHours())}, sir.`)
  }

  // --- thinking -----------------------------------------------------------
  let asks = 0
  /** The question being answered: { id, text, spoke }. */
  let busy = null
  let tone = null

  const tick = () => {
    stop(tone)
    if (!busy) return
    tone = later(() => {
      if (busy && !speaking() && !yielding && !question && !listener.speaking) line.audio(sound.tone())
      tone = later(tick, TONE_EVERY_MS - TONE_AFTER_MS)
    }, TONE_AFTER_MS)
  }

  function idle() {
    busy = null
    stop(tone)
    tell({ busy: false })
  }

  async function respond(text) {
    const mine = { id: `p${++asks}`, text, spoke: false, cut: null }
    busy = mine
    tell({ busy: true })
    const done = await now(text).catch(() => null)
    // The line went before it could be put to him.
    if (ended && busy === mine && !done) leave({ text })
    if (busy !== mine || ended) return
    if (done) {
      idle()
      return say(done.said || done.shown || 'Done, sir.')
    }
    mine.cut = sentences((s) => {
      mine.spoke = true
      say(s)
    })
    tick()
    mind.ask(mine.id, text)
  }

  const events = {
    text: (id, delta) => busy?.id === id && busy.cut?.add(delta),
    done(id, whole) {
      if (busy?.id !== id) return
      busy.cut?.end()
      if (!busy.spoke && whole) say(whole)
      idle()
    },
    failed(id, message) {
      if (id && busy?.id !== id) return
      idle()
      say(`I'm afraid that did not work, sir. ${message ?? ''}`)
    },
    confirm(id, preview) {
      if (question) settle({ answer: 'no' })
      question = { id, at: Date.now(), timer: null, limit: null }
      const mine = question
      question.limit = later(() => question === mine && settle({ answer: 'timeout' }), QUESTION_MS)
      // On a screen they can read it for themselves; otherwise all of it is said.
      tell({ ask: preview, id })
      for (const l of show ? [preview.said] : readOut(preview)) say(l)
      waitForAnswer(mine)
    },
    lost() {
      if (state === 'open') goodbye('I have lost touch with the Mac, sir. Please call again.', 'the bridge went away')
    },
  }

  // --- "Shall I, sir?" ----------------------------------------------------
  let question = null

  function waitForAnswer(q) {
    whenQuiet(() => {
      if (question !== q) return
      stop(q.timer)
      const late = () => {
        if (question !== q) return
        if (listener.speaking || held || hearing) q.timer = later(late, 500)
        else {
          settle({ answer: 'timeout' })
          say('I have left it, sir.')
        }
      }
      q.timer = later(late, answerMs)
    })
  }
  function settle(answer) {
    const q = question
    question = null
    if (!q) return
    stop(q.timer)
    stop(q.limit)
    tell({ asked: q.id })
    mind.reply(q.id, answer)
    tick()
  }

  // --- listening ----------------------------------------------------------
  let held = ''
  let heldFrom = 0
  let hold = null
  let hearing = 0
  let began = 0
  /** Counted in frames: now, and when he can no longer be heard behind them. */
  let clock = 0
  let clearAt = 0
  /** Said over him and not known: it goes in front of what follows. { samples, from } */
  let kept = null
  let resume = null
  let holds = 0
  let turn = Promise.resolve()
  /** Something heard while he speaks: him, or them? { look, looking, him }: `him` is how much of it was. */
  let over = null
  /** Refused for their voice, since they were last known. */
  let doubts = 0
  let doubted = false

  function look() {
    if (!over || over.looking || listener.length < over.look) return
    const mine = over
    mine.looking = true
    void whose(sound.forEars(listener.latest(VOICE_FRAMES))).catch(() => ({})).then((r) => {
      mine.looking = false
      mine.look = listener.length + LOOK_EVERY
      if (over !== mine || ended) return
      const same = r.same ?? Boolean(r.text && !isEcho(r.text, aloud()))
      if (r.other) over.him = listener.length
      if (!same && !(r.maybe && holds < MOST_HOLDS)) return
      over = null
      // Only their part of it is kept, and never less than was just listened to.
      if (mine.him) listener.latest(Math.max(VOICE_FRAMES, listener.length - mine.him + VOICE_FRAMES / 2), true)
      log(same ? 'talked over, so he stopped' : 'that may be them, so he paused')
      giveWay()
    })
  }

  const listener = createListener({
    busy: speaking,
    checked: Boolean(whose),
    onStart() {
      began = Date.now()
      stop(hold)
      if (speaking() && whose) over = { look: FIRST_LOOK, looking: false }
      else if (speaking()) giveWay()
    },
    onEnd(heardNow, enough) {
      let samples = heardNow
      let from = began
      const overHim = Boolean(whose) && (over !== null || from < quietSince + TAIL_MS)
      over = null
      let clear
      if (whose && (yielding || clock < clearAt + 250)) {
        const n = sound.frame
        const alone = Math.min(samples.length, Math.max(0, clock - clearAt) * n)
        if (kept) {
          samples = new Float32Array(kept.samples.length + heardNow.length)
          samples.set(kept.samples)
          samples.set(heardNow, kept.samples.length)
          from = kept.from
          kept = null
        }
        // 50 frames to the second, 20ms each.
        if (alone < samples.length) clear = Math.round(((samples.length - alone) / n) * 20)
      }
      hearing++
      turn = turn.then(async () => {
        let got = { text: '' }
        try {
          if (enough) got = await ears(sound.forEars(samples), { over: overHim || clear !== undefined, clear })
          // His words, made out from under theirs. What came after them is only theirs.
          if (got.text && clear !== undefined && isEcho(got.text, aloud())) {
            const rest = samples.subarray(Math.round(clear / 20) * sound.frame)
            got = rest.length < sound.frame * 30 ? { text: '' } : await ears(sound.forEars(rest), { over: true })
          }
        } catch (err) {
          log(`hearing failed: ${err.message}`)
          got = { text: '', deaf: true }
        }
        hearing--
        if (ended) {
          if (got.text && !got.stop && !((overHim || clear !== undefined) && isEcho(got.text, aloud()))) late.push(got.text)
        } else if (state === 'open') took(got, from, overHim || clear !== undefined, samples)
      })
    },
  })

  /**
   * Their words were not used, because the voice was not surely theirs. Said
   * aloud, or he seems to have stopped listening.
   * A near miss is always owned up to. Other sounds, which may be a
   * television, are remarked on once, unless an answer is being waited for.
   */
  function doubt(unsure, near) {
    tell({ doubt: true })
    const first = !doubted
    doubted = true
    if (near) doubts++
    // What he is already saying comes first, and will do.
    if (speaking() || !(near || (unsure && (question || (!busy && (first || !show)))))) return
    if (question) {
      say(show ? 'I could not be sure that was you, sir. Say it again, or press yes or no on the screen.' : 'I could not be sure that was you, sir. Yes or no?')
      return waitForAnswer(question)
    }
    say(
      doubts < 2
        ? 'I could not be sure that was you, sir. Once more.'
        : doubts > 2
        ? "I'm still listening, sir, but I'm not sure it's you."
        : show
          ? "I can hear you, sir, but I still can't be sure it's you. A longer sentence helps, and so does teaching me your voice on this phone."
          : "I can hear you, sir, but I still can't be sure it's you. A longer sentence helps.",
    )
  }

  function took({ text, stranger, unsure, near, maybe, stop: told, deaf }, from, overHim, samples) {
    // Not surely them, but all it can do is quieten him.
    if (told) text = 'Stop.'
    if (overHim && isEcho(text, aloud())) text = ''
    if (overHim && text) text = withoutHis(text, aloud())
    if (!text && maybe && overHim && holds < MOST_HOLDS && samples.length < sound.frame * 600) {
      // Perhaps them, over him. He keeps it, and gives them room to go on.
      if (speaking()) giveWay()
      if (yielding) {
        kept = { samples, from }
        const soon = () => {
          stop(resume)
          resume = later(() => {
            if (listener.speaking || hearing) return soon()
            holds++
            // They had their chance to go on: own up to not knowing, then carry on.
            carryOn(() => near && doubt(unsure, near))
          }, HOLD_ON_MS)
        }
        return soon()
      }
    }
    if (!text) {
      if (deaf) say('I did not catch that, sir.')
      const own = () => stranger && (near || !overHim) && doubt(unsure, near)
      if (yielding && !held) {
        if (whose) holds++
        carryOn(own)
      } else if (!deaf) own()
      if (held) release()
      return
    }
    doubted = false
    doubts = 0
    holds = 0
    stop(resume)
    kept = null
    if (speaking()) giveWay()
    cutShort = []
    held = `${held} ${text}`.trim()
    heldFrom ||= from
    release()
  }

  function release() {
    stop(hold)
    // Still talking, or words not yet made out: more of the same is coming.
    if (listener.speaking || hearing) return
    hold = later(() => {
      const text = held
      const from = heldFrom
      held = ''
      heldFrom = 0
      utterance(text, from)
    }, holdFor(held, question !== null))
  }

  function utterance(text, from) {
    if (state !== 'open') return
    letItGo()
    tell({ heard: text })
    if (question) {
      // Begun before he had asked, so it cannot be the answer.
      const answer = from < question.at ? 'unclear' : consent(text)
      return settle({ answer, said: answer === 'yes' ? '' : text })
    }
    if (isGoodbye(text)) return goodbye('Good day, sir.', 'they said goodbye')
    if (isStop(text)) {
      if (busy) mind.interrupt()
      idle()
      return void hush()
    }
    const said = withoutName(text)
    if (busy) {
      // New words replace the old request, unless they only carry it on.
      const first = busy
      mind.interrupt()
      idle()
      hush()
      if (!said) return say('Sir?')
      return void respond(!first.spoke && /^(?:and|also|then)\b/i.test(said) ? `${first.text} ${said}` : said)
    }
    if (!said) return say('Sir?')
    void respond(said)
  }

  let left = new Float32Array(0)
  function audio(bytes) {
    // Nothing is listened to until the code is right.
    if (ended || state !== 'open') return
    const coming = sound.decode(bytes)
    const all = new Float32Array(left.length + coming.length)
    all.set(left)
    all.set(coming, left.length)
    let at = 0
    for (const n = sound.frame; at + n <= all.length; at += n) {
      clock++
      listener.frame(all.slice(at, at + n))
      look()
    }
    left = all.slice(at)
  }

  /** A button pressed on the screen, for the question it was shown with. */
  function press(id, yes) {
    if (question?.id !== id) return
    onQuiet = null
    letItGo()
    hush()
    if (over) listener.restart()
    over = null
    settle({ answer: yes === true ? 'yes' : 'no' })
  }

  if (tryPin) say('Your code, please.')
  else open()
  return { audio, digit, heard, press, end, get state() { return ended ? 'over' : state } }
}

