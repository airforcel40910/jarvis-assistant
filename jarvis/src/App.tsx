import { useEffect, useRef } from 'react'
import { Scene } from './scene/Scene'
import { Hud } from './ui/Hud'
import { Boot } from './ui/Boot'
import { Ignition } from './ui/Ignition'
import { Diagnostics } from './ui/Diagnostics'
import { useStore } from './store'
import { createLesson, timeOfDay, type Kind } from './lib/lesson'
import { lockCommand, type LockCommand } from './lib/voicelock'
import { letIn, startVoice, WAKE, type Voice, type VoiceMode } from './lib/voice'
import { FOLLOW_MS } from './lib/addressed'
import { consent } from './lib/consent'
import { isStop } from './lib/hush'
import { enter } from './lib/entrance'
import { addressed, commandIn, farewell, greeting, wokenBy, type Power } from './lib/power'
import { createSpeaker, cycleVoice, currentVoiceName, hold, lower } from './lib/tts'
import * as sfx from './lib/sfx'
import * as pace from './lib/pace'
import * as music from './lib/music'
import * as hands from './lib/hands'
import { listenForClap } from './lib/clap'
import * as camera from './lib/camera'
import * as kokoro from './lib/kokoro'
import { TTS_ENGINE } from './config'
import { attention } from './lib/fillers'
import {
  ask,
  warm,
  interrupt,
  reportMic,
  reportPower,
  watchServers,
  watchPanels,
  watchBlades,
  watchCapture,
  watchConfirm,
  type Answer,
  type Preview,
  watchFeed,
  watchNotice,
  noticed,
  type Notice,
  watchUi,
  watchConnection,
  connectedLabels,
  usingBridge,
  type Msg,
  draft,
  undraft,
} from './lib/brain'
import { startAnalyser, micLevel, micLost, micName, muteMic } from './lib/audio'
import { caps, probeCapabilities, setLock } from './lib/capabilities'
import { env } from './config'
import { MIRROR, follow, lead } from './lib/mirror'
import { BRIDGE_HTTP_URL } from './config'
import { DEMO, WALLPAPER, demoLevel, runDemo, exposeControls, paced, tellHost } from './lib/wallpaper'

/**
 * The conversation.
 *
 * This used to be a sequential loop — greet, await a capture, await an answer,
 * repeat — with the microphone opened and closed around each step. That shape
 * cannot be interrupted: while it is awaiting the answer, nothing is listening,
 * so there is no way for the user to get a word in.
 *
 * It is an event machine now. The voice loop runs continuously and pushes
 * events at us; every one of them is legal in every phase. Saying anything at
 * all stops him talking, and whatever you say next becomes the new turn.
 */


/** Set while he is listening, so that a page loaded afresh goes on doing so. */
const LISTENING = 'jarvis.listening'
/** Quiet for this long is a fair moment to load the page afresh. */
const LULL_MS = 10 * 60 * 1000
/** One request with a breath in it: "put hello in the box … and send it". */
const GOES_ON = /^(?:and|then|also|plus)\b|^(?:please )?(?:send|press send|hit send|press enter|submit)(?: it| that| this)?(?: please| now)?[.!]?$/i
const GOES_ON_MS = 9000

/** How long the wallpaper runs before quietly reloading itself. */
const REFRESH_MS = 12 * 60 * 60 * 1000

/** How long "Shall I, sir?" waits. Silence is a no. */
const ANSWER_MS = 45_000

const plain = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, '<br>')
const previewHtml = (p: Preview) =>
  `<div class="hud-label">${plain(p.site)}</div>` +
  p.rows.map(([k, v]) => `<div class="hud-row"><span class="hud-label">${plain(k)}</span><span class="hud-main">${plain(v)}</span></div>`).join('')

/** crypto.randomUUID needs a secure context, which a LAN address over plain
 *  http is not. Not worth failing a whole turn over an id. */
const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `id${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/** The same mishearings voice.ts accepts for the wake word — otherwise a turn
 *  that woke him as "travis" gets that word sent on to the model as a question. */
const NAME = '(?:jarvis|jarvys|jervis|travis|jarviss|java\'s|jarv)'
/** A bare vocative — "Jarvis", "hey jarvis" — with nothing asked. */
const BARE_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}[\\s,.!?]*$`, 'i')
/** A leading vocative on a real command: "Jarvis, what's the weather". */
const LEADING_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}\\b[\\s,.:!?-]*`, 'i')

export default function App() {
  const store = useStore
  const phase = useStore((s) => s.phase)
  const history = useRef<Msg[]>([])
  const speaker = useRef<ReturnType<typeof createSpeaker> | null>(null)
  const voice = useRef<Voice | null>(null)
  /** He has been listening since this page opened. */
  const heard = useRef(false)

  /**
   * Monotonic turn counter. Every await in a turn checks it on the way out:
   * if it has moved, that turn was superseded by a barge-in and must not touch
   * the phase, the speaker, or the busy state on its way to the floor.
   */
  const turn = useRef(0)
  const booting = useRef(false)
  const voicePoll = useRef<ReturnType<typeof setInterval> | null>(null)

  // -- helpers --------------------------------------------------------------

  /** While speaking, follow JARVIS's own output rather than the mic, so the orb
   *  lip-syncs instead of reacting to room noise. */
  const loudness = () => {
    const { phase, power } = store.getState()
    if (DEMO) return demoLevel(phase)
    // Shut down, he shows no sign of hearing the room.
    if (power === 'off' && phase === 'dormant') return 0
    if (beat.current) return beat.current()
    return phase === 'speaking' && speaker.current ? speaker.current.level() : micLevel()
  }

  /** The question "Shall I, sir?" that is open right now, if any. */
  const asking = useRef<((a: Answer) => void) | null>(null)

  /**
   * Show what is about to happen on a web page, ask, and wait. Resolves once:
   * by voice, by the window's buttons, or as a no after a while.
   */
  const confirm = (p: Preview): Promise<Answer> =>
    new Promise((resolve) => {
      asking.current?.({ answer: 'no' })
      const s = store.getState()
      const mine = turn.current
      const answering = speaker.current
      const spk = createSpeaker()
      const show = (on: boolean) => {
        tellHost({ preview: on ? p : null })
        if (!on) s.closeBlade('confirm')
        // In a browser tab there is no window of ours to float, so use a blade.
        else if (!WALLPAPER) s.pushBlade({ id: 'confirm', title: p.title, kind: 'markup', html: previewHtml(p), size: 'wide', hold: 'sticky' })
      }
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = (a: Answer) => {
        if (asking.current !== finish) return
        asking.current = null
        if (timer) clearTimeout(timer)
        spk.cancel()
        show(false)
        // Back to the answer that was in progress.
        if (mine === turn.current) {
          speaker.current = answering
          s.setCaption('')
          s.setPhase('tooling')
        }
        resolve(a)
      }
      asking.current = finish
      show(true)
      sfx.play('listen')
      speaker.current = spk
      s.setPhase('speaking')
      spk.say(p.said)
      void Promise.race([spk.end(), new Promise((r) => setTimeout(r, 15_000))]).then(() => {
        if (asking.current !== finish) return
        s.setPhase('listening')
        finishedAt.current = Date.now()
        // Silence is a no; being half way through a sentence is not silence.
        const late = () => {
          if (voice.current?.talking?.()) timer = setTimeout(late, 500)
          else finish({ answer: 'timeout' })
        }
        timer = setTimeout(late, ANSWER_MS)
      })
    })

  /** The music he comes back to after a shutdown, while it plays. */
  const riff = useRef<AbortController | null>(null)
  /** How loud it is, so that the reactor moves to it. */
  const beat = useRef<(() => number) | null>(null)

  const silence = () => {
    riff.current?.abort()
    riff.current = null
    beat.current = null
    speaker.current?.cancel()
    speaker.current = null
  }

  const goDormant = () => {
    endLesson()
    asking.current?.({ answer: 'no' })
    silence()
    turn.current++
    const s = store.getState()
    s.setCaption('')
    s.setActiveTool(null)
    music.working(false)
    music.duck(false)
    sfx.duck(false)
    s.setPhase('dormant')
    sessionStorage.removeItem(LISTENING)
  }

  /** When he last changed how awake he is. */
  const restedAt = useRef(0)

  /** Change how awake he is, saying so first. See lib/power.ts. */
  const setPower = async (to: Power) => {
    const from = store.getState().power
    // Already resting: they were still repeating it.
    if (from === to && to !== 'on') return
    restedAt.current = Date.now()
    endLesson()
    asking.current?.({ answer: 'no' })
    const mine = ++turn.current
    silence()
    const s = store.getState()
    // Drop whatever answer was on its way.
    if (s.phase === 'thinking' || s.phase === 'tooling' || s.phase === 'speaking') interrupt()
    s.setPower(to)
    if (usingBridge) reportPower(to)
    s.setCaption('')
    s.setActiveTool(null)
    music.working(false)
    // Free the voice's memory while he is off, and fetch it back on waking.
    // Going off, that waits until he has finished saying goodnight.
    const engine = (path: 'rest' | 'wake') =>
      usingBridge && fetch(`${BRIDGE_HTTP_URL}/${path}`, { method: 'POST' }).catch(() => {})
    if (from === 'off') void engine('wake')

    const hour = new Date().getHours()
    s.setPhase(to === 'on' ? 'waking' : 'speaking')
    if (to === 'on') sfx.play('wake')
    const line = to === 'on' ? greeting(from) : to === 'off' ? farewell(hour) : 'Standing by, sir.'
    if (from === 'off' && to === 'on' && usingBridge) {
      const mineToStop = (riff.current = new AbortController())
      const late = setTimeout(() => mineToStop.abort(), 40_000)
      let greeted = false
      const show = await enter(line, mineToStop.signal, () => {
        greeted = true
        if (mine === turn.current) store.getState().setPhase('speaking')
      }).catch(() => null)
      if (show && riff.current === mineToStop) beat.current = show.level
      await show?.over
      clearTimeout(late)
      if (riff.current === mineToStop) {
        riff.current = null
        beat.current = null
      }
      if (mine !== turn.current) return
      if (greeted) return listen()
    }
    const spk = createSpeaker()
    speaker.current = spk
    spk.say(line)
    // He hears nothing until this is over, so it may not be allowed to hang.
    await Promise.race([spk.end(), new Promise((r) => setTimeout(r, 12_000))])
    if (mine !== turn.current) return
    speaker.current = null
    if (to === 'on') return listen()
    if (to === 'off') {
      s.clearScreen('all')
      void engine('rest')
    }
    goDormant()
  }

  /** True if these words were a power command, which is then under way. */
  const powerCommand = (said: string): boolean => {
    const command = commandIn(said)
    if (!command) return false
    void setPower(command === 'wake' ? 'on' : command)
    return true
  }

  // -- whose voice he answers -------------------------------------------------

  /** The voice lesson under way, if there is one. See lib/lesson.ts. */
  const lesson = useRef<ReturnType<typeof createLesson> | null>(null)
  const noted = useRef(0)
  const endLesson = () => {
    lesson.current?.drop()
    lesson.current = null
    store.getState().setLesson(null)
  }

  const setVoiceLock = async (act: LockCommand | 'add', prints?: number[][], kinds?: Kind[]) => {
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/voiceprint`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ act, prints, kinds, when: timeOfDay(new Date().getHours()) }),
        signal: AbortSignal.timeout(10_000),
      })
      const now = (await res.json()) as { on: boolean; known: boolean; error?: string; knew?: number; of?: number }
      setLock(now.on)
      return now
    } catch {
      return { on: Boolean(caps().lock), known: false, error: 'unreachable' }
    }
  }

  /** Say one line of his own, then wait for an answer. */
  const tellThem = async (line: string) => {
    const mine = ++turn.current
    silence()
    const s = store.getState()
    s.setCaption('')
    s.pushTurn({ id: newId(), role: 'jarvis', text: line })
    s.setPhase('speaking')
    const spk = createSpeaker()
    speaker.current = spk
    spk.say(line)
    await Promise.race([spk.end(), new Promise((r) => setTimeout(r, 15_000))])
    if (mine !== turn.current) return false
    speaker.current = null
    return true
  }

  const teach = async () => {
    if (!caps().canLearn) {
      if (await tellThem('I am not able to learn a voice on this machine, sir.')) listen()
      return
    }
    endLesson()
    lesson.current = createLesson({
      say: tellThem,
      listen: () => store.getState().setPhase('listening'),
      show: (card) => {
        // How far, and never what was said.
        console.warn(`[jarvis] voice lesson: ${card.n} of ${card.of}${card.text ? '' : ', waiting'}${card.note ? ` (${card.note.slice(0, 40)})` : ''}`)
        store.getState().setLesson(card)
      },
      chime: () => sfx.play('done'),
      save: (prints, kinds) => setVoiceLock('add', prints, kinds),
      // Only a phrase he asked them to read, and what it came out as.
      misheard: (line, as) => console.warn(`[jarvis] voice lesson: heard “${as.slice(0, 40)}” for “${line}”`),
      finish: (line) => {
        // Cleared first: left behind, he would hear nothing else.
        endLesson()
        void tellThem(line).then((said) => said && listen())
      },
    })
    void lesson.current.run()
  }

  /** True if this was about whose voice he answers, which is then under way. */
  const voiceCommand = (said: string): boolean => {
    const act = usingBridge ? lockCommand(said) : null
    if (!act) return false
    store.getState().pushTurn({ id: newId(), role: 'user', text: said })
    if (act === 'learn') {
      void teach()
      return true
    }
    void (async () => {
      if (act === 'forget') {
        const { answer } = await confirm({ title: 'Forget your voice', site: 'Jarvis', rows: [['What goes', 'What he learnt of your voice'], ['Afterwards', 'He answers anyone']], said: 'That will delete what I know of your voice. Shall I, sir?' })
        if (answer !== 'yes') {
          if (await tellThem('Very good, sir. Nothing has changed.')) listen()
          return
        }
      }
      const now = await setVoiceLock(act)
      const line = now.error
        ? now.error === 'no voice learnt' ? 'I have not learnt your voice yet, sir. Say, learn my voice.' : 'I could not change that, sir.'
        : { on: 'I will answer only to you, sir.', off: 'I will answer to anyone, sir, by my name. Not while the Mac is locked.', stricter: 'I will be more particular, sir.', looser: 'I will be less particular, sir.', forget: 'Forgotten, sir. I will answer to anyone.' }[act]
      if (await tellThem(line)) listen()
    })()
    return true
  }

  /**
   * Listen, for as long as it takes.
   *
   * There is no time limit, by order: he goes on standby when told to and never
   * by himself. A limit used to run out while people were still talking.
   */
  const listen = () => {
    sessionStorage.setItem(LISTENING, '1')
    const s = store.getState()
    s.setCaption('')
    s.setPhase('listening')
    sfx.play('listen')
    finishedAt.current = Date.now()
    if (nameTimer.current) clearTimeout(nameTimer.current)
    store.setState({ nameFirst: false })
    if (!caps().lock && caps().localEars) nameTimer.current = setTimeout(() => store.setState({ nameFirst: true }), FOLLOW_MS)
  }

  /** When he last finished: a follow-up needs no name for a moment after. */
  const finishedAt = useRef(0)
  const nameTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // -- what he says without being asked ---------------------------------------

  const notices = useRef<Notice[]>([])
  const telling = useRef(false)
  const came = useRef(new Map<string, number>())
  const told = useRef(new Set<string>())

  /** Nobody is talking, and nothing is being asked, taught or played. */
  const idle = () => {
    const { phase } = store.getState()
    return (phase === 'dormant' || phase === 'listening') && !asking.current && !lesson.current && !riff.current && !voice.current?.talking?.()
  }
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

  /** Which of these he may say now. Resting, he keeps Claude's news for later. */
  const sayable = (n: Notice) => {
    const { power } = store.getState()
    return power === 'on' || n.kind === 'timer' || n.kind === 'alarm' || (power === 'standby' && n.kind === 'reminder')
  }

  const onNotice = (n: Notice) => {
    if (told.current.has(n.id) || notices.current.some((x) => x.id === n.id)) return
    // Shut down, only what was set to ring may sound. The Mac shows the rest.
    if (store.getState().power === 'off' && !sayable(n)) return
    came.current.set(n.id, Date.now())
    notices.current.push(n)
    void tellNotices()
  }

  /** In a gap in the conversation, never over anybody. False if they spoke instead. */
  const tellOne = async (n: Notice): Promise<boolean> => {
    do {
      while (!idle()) await pause(300)
      noticed(n.id)
      for (let i = n.kind === 'alarm' ? 3 : 1; i > 0; i--) {
        sfx.play(n.kind === 'claude' ? 'done' : 'wake')
        await pause(600)
      }
    } while (!idle())
    const resting = store.getState().phase === 'dormant'
    if (!(await tellThem(n.said))) return false
    if (resting) goDormant()
    else listen()
    return true
  }

  const tellNotices = async () => {
    if (telling.current) return
    telling.current = true
    try {
      while (notices.current.length) {
        const at = notices.current.findIndex(sayable)
        if (at < 0) {
          await pause(1000)
          continue
        }
        const [n] = notices.current.splice(at, 1)
        told.current.add(n.id)
        // Not something to read out but something to talk about, so it is an
        // ordinary answer. One from hours ago has had its day.
        if (n.kind === 'brief' || n.kind === 'recap') {
          if (Date.now() - (came.current.get(n.id) ?? 0) > 6 * 3_600_000) continue
          while (!idle()) await pause(300)
          if (store.getState().power !== 'on') {
            told.current.delete(n.id)
            notices.current.push(n)
            continue
          }
          noticed(n.id)
          await respond(n.kind === 'brief' ? 'Give me my morning brief.' : 'Give me my end of day recap.')
          continue
        }
        // An alarm goes on until somebody answers it, up to a point.
        for (let i = n.kind === 'alarm' ? 4 : 1; i > 0; i--) {
          if (!(await tellOne(n)) || i === 1) break
          const now = turn.current
          await pause(15_000)
          if (now !== turn.current) break
        }
      }
    } finally {
      telling.current = false
    }
  }

  // -- one turn -------------------------------------------------------------

  /**
   * "Open Spotify" needs no thought, so the Mac does it before Claude hears a
   * word. Null means these words were more than a plain command.
   */
  const doNow = async (said: string): Promise<{ shown: string; said: string } | null> => {
    if (!usingBridge) return null
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/do`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: said }),
        signal: AbortSignal.timeout(20_000),
      })
      return res.status === 200 ? await res.json() : null
    } catch {
      return null
    }
  }

  /** The request being worked on, and one that was talked over before its answer. */
  const doing = useRef('')
  const cut = useRef<{ text: string; at: number } | null>(null)
  const spokeAt = useRef(Date.now())
  /** When he was last cut off, and that nothing has been asked since. */
  const cutIn = useRef({ turn: -1, at: 0 })
  /** "Stop" is for him if he was cut off by it, is still busy, or had only just finished. */
  const stoppable = () => {
    const { phase } = store.getState()
    if (phase !== 'listening') return true
    return (cutIn.current.turn === turn.current && Date.now() - cutIn.current.at < 10_000) || Date.now() - finishedAt.current < 3000
  }

  const respond = async (said: string): Promise<void> => {
    doing.current = said
    const mine = ++turn.current
    const stale = () => mine !== turn.current

    const s = store.getState()
    s.setCaption('')
    s.setPhase('thinking')
    pace.reached('asked')
    const done = await doNow(said)
    if (stale()) return
    if (done) {
      undraft()
      if (done.said) pace.reached('answer')
      else pace.finished('done')
      s.pushTurn({ id: newId(), role: 'user', text: said })
      s.pushTurn({ id: newId(), role: 'jarvis', text: done.shown })
      sfx.play('done')
      // Done is its own answer. He speaks only when there is something to tell.
      if (done.said) {
        s.setPhase('speaking')
        const spk = createSpeaker()
        speaker.current = spk
        spk.say(done.said)
        await spk.end()
        if (stale()) return
        speaker.current = null
      }
      listen()
      return
    }
    // Last turn's panels and blades go now, before the new answer starts
    // putting its own up. Anything the model marked sticky survives.
    s.clearPanels()
    s.clearBlades()
    s.setCaption('')
    s.pushTurn({ id: newId(), role: 'user', text: said })
    s.setPhase('thinking')

    const spk = createSpeaker()
    speaker.current = spk
    sfx.duck(true)
    music.duck(true)

    const turnId = newId()
    let started = false

    try {
      const { text } = await ask(said, history.current, {
        onText: (delta) => {
          if (stale()) return
          if (!started) {
            started = true
            pace.reached('answer')
            store.getState().setPhase('speaking')
            // The answer arriving is what ends the tool phase — a timer would
            // clear the readout while a slow tool was still running.
            store.getState().setActiveTool(null)
            music.working(false)
            store.getState().pushTurn({ id: turnId, role: 'jarvis', text: '' })
          }
          store.getState().appendToLastTurn(delta)
          spk.push(delta)
        },
        onTool: (name) => {
          if (stale()) return
          // Only claim the tooling phase while he has nothing to say yet.
          // Setting it unconditionally pinned the machine in 'tooling' for the
          // rest of any answer that called a tool after it started talking,
          // which also broke the reactor's lip-sync for the remainder.
          pace.reached('first tool')
          if (!started) store.getState().setPhase('tooling')
          store.getState().setActiveTool(name)
          sfx.play('tool')
          music.working(true)
          // No spoken filler: a stock phrase before every search wears thin, and
          // making its audio would hold up the answer. The badge says it instead.
        },
      })

      if (stale()) return

      // The bridge keeps conversation state in its own session, so history is
      // only threaded through on the direct path.
      if (!usingBridge) {
        history.current.push({ role: 'user', content: said })
        history.current.push({ role: 'assistant', content: text || '…' })
        if (history.current.length > 16) {
          history.current = history.current.slice(-16)
        }
      }

      await spk.end()
      if (stale()) return
      sfx.play('done')
    } catch (err) {
      if (stale()) return
      console.error(err)
      sfx.play('error')
      store
        .getState()
        .setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      if (!stale()) {
        speaker.current = null
        sfx.duck(false)
        music.duck(false)
        store.getState().setActiveTool(null)
        music.working(false)
        // Stay open. Having to say his name again to add one more sentence is
        // the difference between a conversation and a vending machine.
        listen()
      }
    }
  }

  // -- voice events ---------------------------------------------------------

  /** What the voice loop should do with what it hears, derived from phase. */
  const mode = (): VoiceMode => {
    const { phase, power } = store.getState()
    // Saying goodnight. Talking over it must not bring him back.
    if (power !== 'on' && phase !== 'dormant') return 'deaf'
    if (lesson.current) return phase === 'listening' ? 'teach' : 'deaf'
    // The riff is not somebody talking to him.
    if (riff.current) return 'deaf'
    switch (phase) {
      case 'offline':
      case 'boot':
        return 'deaf'
      case 'dormant':
        return 'wake'
      case 'waking':
      case 'listening':
        return 'command'
      default:
        return 'guard' // thinking, tooling, speaking
    }
  }

  /** Overheard while dormant: is it for him? Stricter the deeper he rests. */
  const wakes = (said: string) => {
    const { power } = store.getState()
    if (power === 'off') return wokenBy(said)
    // His name alone, just after, is the end of "Jarvis, standby, Jarvis…".
    if (power === 'standby') return Boolean(addressed(said)) || (addressed(said) === '' && Date.now() - restedAt.current > 6000)
    return WAKE.test(said)
  }

  const onWake = (trailing: string, said = '') => {
    const { phase, power } = store.getState()
    if (phase === 'offline' || phase === 'boot') return

    if (power === 'off') {
      void setPower('on')
      return
    }
    if (said && powerCommand(said)) return
    if (power === 'standby') {
      store.getState().setPower('on')
      if (usingBridge) reportPower('on')
      trailing = addressed(said) ?? trailing
    }

    store.getState().setError(null)
    sfx.play('wake')

    // "Jarvis, what's happening in AI this week" in one breath. Waiting for a
    // greeting he didn't need is the most common way an assistant wastes time.
    if (trailing) {
      if (voiceCommand(trailing)) return
      void respond(trailing)
      return
    }

    store.getState().setPhase('waking')

    // Answer to his name. Deliberately NOT awaited any more: the microphone is
    // already open and the echo filter knows his voice, so the user can talk
    // straight over the greeting instead of waiting it out.
    const greeting = createSpeaker()
    speaker.current = greeting
    greeting.say(attention())
    void greeting.end()

    listen()
  }

  /**
   * Someone started talking. This is the whole point of the rewrite: he stops,
   * immediately, whatever he was doing.
   */
  const onSpeechStart = () => {
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    // Answering before he has finished asking. Hear them out; the work that is
    // waiting on the answer must not be thrown away.
    if (asking.current) {
      silence()
      store.getState().setPhase('listening')
      return
    }

    const wasBusy =
      phase === 'thinking' || phase === 'tooling' || phase === 'speaking'

    silence()
    if (wasBusy) {
      pace.dropped()
      // Nothing had been said yet, so this may be the rest of the same request.
      if (phase !== 'speaking' && doing.current) cut.current = { text: doing.current, at: Date.now() }
      // Abandon the answer in flight. The turn counter moves in respond()'s
      // replacement; bumping it here covers the case where nothing replaces it.
      cutIn.current = { turn: ++turn.current, at: Date.now() }
      interrupt()
      store.getState().setActiveTool(null)
      music.working(false)
      sfx.duck(false)
      music.duck(false)
    }
    store.getState().setPhase('listening')
  }

  /**
   * Probably all of it, so he may start working it out. Only for what would go
   * to Claude: not an answer to him, nor anything settled on this page.
   */
  const onEarly = (text: string) => {
    if (store.getState().phase !== 'listening' || asking.current || lesson.current || cut.current) return
    const said = text.replace(LEADING_NAME, '').trim()
    if (said && !commandIn(text) && !lockCommand(text)) draft(said)
  }

  const onUtterance = (text: string, sure = true) => {
    spokeAt.current = Date.now()
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    if (powerCommand(text)) return

    if (asking.current) {
      const answer = consent(text)
      // Answering anybody, a yes has to be plainly theirs. What the room says in
      // the meantime neither approves nor cancels anything; a no always stops it.
      if (!sure && !caps().lock && caps().localEars && answer !== 'no') {
        if (answer === 'yes') {
          noted.current = Date.now()
          store.getState().setCaption('Say “yes, Jarvis”, sir, or press the button.')
        }
        return
      }
      asking.current({ answer, said: answer === 'yes' ? '' : text })
      return
    }

    // Told to stop, he does, and says nothing. Neither is it the first half of
    // anything: what was stopped must not start again with the next words.
    if (isStop(text) && stoppable()) {
      if (store.getState().phase !== 'listening') onSpeechStart()
      cut.current = null
      undraft()
      console.warn('[jarvis] told to stop, and stopped')
      listen()
      return
    }

    if (voiceCommand(text)) return

    // People keep using his name as a vocative once they're already talking to
    // him. Strip it rather than sending "jarvis" to the model as a question.
    if (BARE_NAME.test(text)) {
      listen()
      return
    }
    const said = text.replace(LEADING_NAME, '').trim()
    if (!said) {
      listen()
      return
    }

    // "… and send it", after a breath: the first half was stopped by it, so do
    // both. On its own it would have to be asked for all over again.
    const first = cut.current
    cut.current = null
    void respond(first && Date.now() - first.at < GOES_ON_MS && GOES_ON.test(said) ? `${first.text} ${said}` : said)
  }

  /** Ignored, but it may have been them: say so rather than seem deaf. */
  const onStranger = (unsure: boolean) => {
    if (!unsure || store.getState().phase !== 'listening') return
    noted.current = Date.now()
    store.getState().setCaption('I was not sure that was you, sir. Please say it again.')
  }

  const onPartial = (text: string) => {
    if ((!text || text === '…') && Date.now() - noted.current < 4000) return
    store.getState().setCaption(text)
  }

  const onVoiceError = (message: string) => {
    store.getState().setError(message)
  }

  // -- power on -------------------------------------------------------------

  const powerOn = async () => {
    // The ignition button and the space bar can both land here, and the phase
    // only moves after the first await — so without this a double press boots
    // twice, arming two voice loops and two download polls.
    if (booting.current) return
    booting.current = true

    try {
      await ignite()
    } catch (err) {
      // The guard must not outlive a failed boot. Audio unlock can be refused,
      // the microphone prompt dismissed, the bridge unreachable at the wrong
      // moment — and with the flag still latched the ignition button was dead
      // for the rest of the page, recoverable only by reloading. Reset it and
      // put the button back so the user can simply press it again.
      booting.current = false
      console.error('[jarvis] power-up failed:', err)
      store.getState().setPhase('offline')
      store
        .getState()
        .setError(
          err instanceof Error
            ? `Power-up failed: ${err.message}`
            : 'Power-up failed. Click to try again.',
        )
    }
  }

  const ignite = async () => {
    const s = store.getState()

    // Must happen inside the click handler — browsers won't start an
    // AudioContext or speech synthesis without a user gesture.
    await sfx.unlockAudio()
    // The score. Must be started from inside this click handler for the same
    // reason as the rest of the audio. A wallpaper comes up quietly instead.
    if (!WALLPAPER) {
      sfx.play('boot')
      music.enable()
      music.playBoot()
      music.startAmbient()
    }

    s.setPhase('boot')

    watchServers((servers) => store.getState().setConnected(servers))
    watchConfirm(confirm)
    watchPanels((panel) => store.getState().pushPanel(panel))
    watchBlades((blade) => store.getState().pushBlade(blade))

    /**
     * JARVIS asking to see something.
     *
     * Announced on screen for as long as it takes, with whatever he said he was
     * looking for. The camera's own light is on too, but a hardware light that
     * appears with no explanation is exactly the thing that makes people
     * distrust an assistant — so the interface says it before they have to ask.
     */
    watchCapture(async (req) => {
      const note =
        req.mode === 'watch'
          ? req.when === 'past'
            ? req.reason || 'reviewing the last few seconds'
            : `${req.reason || 'watching'} · ${req.seconds}s`
          : req.reason || 'taking a look'
      store.getState().setLooking(note)

      // The past is only available if something has been remembering it, and
      // that only happens while the camera is on screen. Answering plainly
      // beats opening the camera and recording the next few seconds instead,
      // which is a different question from the one that was asked.
      if (req.mode === 'watch' && req.when === 'past' && camera.bufferedSeconds() < 1) {
        store.getState().setLooking(null)
        return {
          error:
            'There is no recent footage — the camera has to be open on screen ' +
            'for me to remember what just happened. Ask me to open the camera, ' +
            'and I can watch from then on.',
        }
      }

      // Held for the whole capture. Without this the stream can be torn down by
      // whoever else was using it half way through a six-second watch.
      let held = false
      try {
        await camera.holdCamera()
        held = true
        if (req.mode === 'look') return camera.grabFrame()
        if (req.when === 'past') {
          const grid = camera.recentGrid(req.seconds, 9)
          return grid ?? { error: 'There is not enough recent footage to review.' }
        }
        return await camera.watchAhead(req.seconds, 9)
      } catch (err) {
        return {
          error:
            (err as DOMException)?.name === 'NotAllowedError'
              ? 'The camera is not permitted, so I cannot see anything.'
              : `The camera could not be read: ${(err as Error)?.message ?? err}`,
        }
      } finally {
        if (held) camera.releaseCamera()
        store.getState().setLooking(null)
      }
    })

    // The interface is JARVIS's to drive. These arrive out of band, pushed
    // mid-turn the way panels are, so a command can retint the reactor or put
    // something into orbit while he is still speaking the sentence about it.
    watchNotice(onNotice)
    watchFeed((feed) => store.setState({ feed }))
    watchUi((op, args) => {
      const s = store.getState()
      const a = (args ?? {}) as Record<string, never>
      switch (op) {
        case 'patch':
          s.applyUi(args)
          break
        case 'orbit':
          if (a.action === 'add') s.addOrbit(args)
          else if (a.action === 'remove') s.removeOrbit(String(a.id))
          else s.clearOrbits()
          break
        case 'effect':
          s.fireEffect(a.kind)
          break
        case 'reset':
          s.resetUi()
          break
        case 'power':
          if (a.to === 'standby' || a.to === 'off') void setPower(a.to)
          break
        case 'screen':
          s.clearScreen(a.what ?? 'all')
          break
        default:
          console.warn('[jarvis] unknown ui op:', op, args)
      }
    })
    // In bridge mode the conversation lives in the agent session, which is tied
    // to the socket — so a drop silently wipes his memory while the transcript
    // on screen still shows it. Better to say so than to let him quietly forget.
    watchConnection((state) => {
      if (state === 'lost') {
        store.getState().setError('Bridge connection lost — reconnecting.')
      } else if (state === 'reconnected') {
        // What was said is kept by the bridge now: see talk.mjs.
        store.getState().setError(null)
      }
    })
    const warming = warm().catch((err: Error) => s.setError(err.message))

    if (!usingBridge && !env.anthropicKey) {
      s.setError(
        'No Anthropic API key — copy .env.example to .env.local and set VITE_ANTHROPIC_API_KEY.',
      )
    }

    // Pull the neural voice down during the boot sequence so the first
    // "Hey Jarvis" isn't waiting on an 86MB download. Deliberately not awaited
    // — if it's slow, JARVIS comes up on the system voice and swaps over the
    // moment the model is ready.
    if (TTS_ENGINE === 'kokoro') {
      void kokoro.load()
      voicePoll.current = setInterval(() => {
        const p = kokoro.loadProgress()
        if (kokoro.isReady() || kokoro.isUnavailable()) {
          store.getState().setBootNote('')
          if (voicePoll.current) clearInterval(voicePoll.current)
          voicePoll.current = null
        } else if (p > 0 && p < 1) {
          store.getState().setBootNote(`voice ${Math.round(p * 100)}%`)
        }
      }, 200)
    }

    // Long enough for the four-beat start-up sequence in Boot.tsx to play —
    // status bar, rings, suit schematic, reactor power-up — before the live
    // interface takes over. Kept a touch under the boot cue so the music is
    // still rising as the reactor lands.
    await new Promise((r) => setTimeout(r, WALLPAPER ? 2500 : 9200)) // boot sequence
    await warming
    store.getState().setConnected(connectedLabels())

    // The analyser is what makes the reactor pulse with your voice. It needs a
    // getUserMedia stream; speech recognition does not, and gets its own. So a
    // failure here costs the animation and nothing else — saying "voice input
    // is unavailable" was both alarming and untrue.
    try {
      await startAnalyser()
    } catch {
      console.warn(
        '[jarvis] no microphone stream — the reactor will not pulse with your ' +
          'voice. Speech recognition is unaffected.',
      )
    }

    // Ask the bridge which speech engines exist before the loop starts, so the
    // first turn already uses ElevenLabs when a key is present and the browser
    // fallback when it is not — no flag, no reload. The HUD label is set only
    // after this resolves, or it always reports the browser fallback voice
    // even when ElevenLabs is the one actually about to speak.
    await probeCapabilities()
    store.getState().setVoice(currentVoiceName())

    // One voice loop, started once, running until the page closes.
    voice.current = await startVoice({
      mode,
      wakes,
      onWake,
      onSpeechStart,
      onDoubt: lower,
      onHold: hold,
      onPartial,
      onStranger,
      onTaught: (clip) => lesson.current?.hear(clip),
      onUtterance,
      onEarly,
      onEarlyOff: undraft,
      since: () => ({ at: finishedAt.current, asking: Boolean(asking.current) }),
      onError: onVoiceError,
    })

    // Listening when the page was last loaded: he was not told to stop.
    const was = store.getState().power === 'on' && sessionStorage.getItem(LISTENING)
    store.getState().setPhase(was ? 'listening' : 'dormant')
    if (store.getState().power === 'off' && usingBridge) {
      void fetch(`${BRIDGE_HTTP_URL}/rest`, { method: 'POST' }).catch(() => {})
    }
  }

  // -- clap to start --------------------------------------------------------

  /**
   * A clap brings him up, as an alternative to the button.
   *
   * Only while the ignition screen is showing, and torn down the moment he
   * boots — the microphone is about to belong to the voice loop, and two
   * analysers arguing over the same stream is how you get an assistant that
   * hears half of what you say.
   *
   * Deliberately silent about failure. If the microphone is refused, or has not
   * been granted yet, the button is still right there; announcing an error
   * about a feature nobody asked for would be worse than quietly doing without.
   */
  useEffect(() => {
    if (phase !== 'offline' || WALLPAPER) return
    let live: { stop: () => void } | null = null
    let gone = false
    void listenForClap(() => {
      if (!gone) void powerOn()
    }).then((l) => {
      if (gone) l.stop()
      else live = l
    })
    return () => {
      gone = true
      live?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // -- level pump + keys ----------------------------------------------------

  useEffect(() => {
    let raf = 0

    const pump = () => {
      // A mirror is told the level by the first page.
      if (!MIRROR || DEMO) store.getState().setLevel(loudness())
      if (!WALLPAPER) raf = requestAnimationFrame(pump)
    }
    pump()
    const stopPacing = WALLPAPER ? paced(store.getState, pump) : null

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      // V auditions the next British voice installed on this machine. Which
      // ones exist varies per Mac, so hearing them beats trusting a ranking.
      // Bare V only — ⌘V and ⌃V are paste, and swallowing those was rude.
      if (
        e.key === 'v' &&
        !e.repeat &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault()
        const name = cycleVoice()
        store.getState().setVoice(name)
        silence()
        const demo = createSpeaker()
        speaker.current = demo
        demo.say(`Voice set to ${name.replace(/\(.*?\)/g, '').trim()}. At your service, sir.`)
        void demo.end()
        return
      }

      // G puts the camera on and starts tracking hands. Off by default and
      // never implicit: a webcam that turns itself on because an interface
      // thought it might be useful is not a trade anyone agreed to.
      if (e.key === 'g' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const on = store.getState().gestures
        if (on) {
          hands.disableHands()
          store.getState().setGestures(false)
        } else {
          store.getState().setError(null)
          void hands
            .enableHands()
            .then(() => store.getState().setGestures(true))
            .catch((err: Error) => {
              store.getState().setGestures(false)
              store
                .getState()
                .setError(
                  err?.name === 'NotAllowedError'
                    ? 'Camera access denied — gesture control is unavailable.'
                    : `Gesture control failed to start: ${err?.message ?? err}`,
                )
            })
        }
        return
      }

      // T speaks a fixed line, bypassing the wake word, the recogniser and the
      // model entirely. When "I can't hear him" is the report, this is the one
      // keypress that separates a broken voice engine from a broken voice loop
      // — and it prints the verdict rather than making you infer it.
      if (e.key === 't' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        silence()
        const t = createSpeaker()
        speaker.current = t
        t.say('Audio test. If you can hear this, speech output is working, sir.')
        void t.end().then(() => {
          const d = (window as unknown as Record<string, Record<string, unknown>>).__tts
          console.info('[jarvis] audio test →', d)
          if (d && d.started === 0 && d.rescued === 0) {
            store.getState().setError(
              `No sound produced. engine=${d.engine} voice=${d.voice} error=${d.lastError || 'none'}`,
            )
          }
        })
        return
      }

      // Escape stands the whole thing down — the one thing the old build had
      // no key for at all.
      if (e.key === 'Escape') {
        e.preventDefault()
        if (store.getState().phase !== 'offline') goDormant()
        return
      }

      // Space starts a turn without the wake word. Worth using while filming so
      // a missed wake word doesn't cost a take.
      if (e.code !== 'Space' || e.repeat) return
      e.preventDefault()

      const phase = store.getState().phase
      if (phase === 'offline') {
        void powerOn()
      } else if (phase === 'boot') {
        /* ignore — the boot sequence owns the phase until it finishes */
      } else if (
        phase === 'thinking' ||
        phase === 'tooling' ||
        phase === 'speaking'
      ) {
        onSpeechStart()
        listen()
      } else {
        onWake('')
      }
    }
    window.addEventListener('keydown', onKey)

    return () => {
      cancelAnimationFrame(raf)
      stopPacing?.()
      window.removeEventListener('keydown', onKey)
      if (voicePoll.current) clearInterval(voicePoll.current)
      voice.current?.stop()
      speaker.current?.cancel()
      // The camera must not outlive the page that turned it on.
      hands.disableHands()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Nobody can click a wallpaper: he starts himself, and tries again if the
  // bridge or the microphone was not ready the first time.
  useEffect(() => {
    if (!WALLPAPER) return
    if (DEMO) return runDemo((p) => store.getState().setPhase(p))
    if (MIRROR) return follow()
    const unlead = lead(loudness)
    const press = (key: string, code: string) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code }))
    exposeControls({
      talk: () => {
        // Whoever is at this Mac may speak once, so nobody is ever locked out.
        letIn()
        press(' ', 'Space')
      },
      stop: () => press('Escape', 'Escape'),
      mute: muteMic,
      power: (p) => void setPower(p),
      answer: (yes) => asking.current?.({ answer: yes ? 'yes' : 'no' }),
      refresh: () => {
        if (/^(?:dormant|listening)$/.test(store.getState().phase)) location.reload()
      },
    })
    const start = () => {
      if (store.getState().phase === 'offline') void powerOn()
    }
    start()
    let deaf = 0
    let mic = ''
    const retry = setInterval(() => {
      if (usingBridge && micName() && micName() !== mic && reportMic(micName())) mic = micName()
      // Up, yet no longer listening: he would look awake and answer nobody. Only
      // if he could hear before, or a Mac with no microphone would reload for ever.
      const { phase } = store.getState()
      if (voice.current?.live() && !micLost()) {
        heard.current = true
        deaf = 0
      } else if (heard.current && (phase === 'dormant' || phase === 'listening') && ++deaf >= 2) {
        console.warn('[jarvis] no longer listening, starting afresh')
        location.reload()
        return
      }
      // He is up for weeks at a time, and the animation's clock loses precision
      // as it grows. Start afresh now and then, while nobody is talking to him.
      const lull = phase === 'dormant' || (phase === 'listening' && !lesson.current && Date.now() - spokeAt.current > LULL_MS && !voice.current?.talking?.())
      if (performance.now() > REFRESH_MS && lull) location.reload()
      else start()
    }, 4000)
    const tell = () => {
      const { phase, power, error } = store.getState()
      tellHost({ phase, power, error })
    }
    tell()
    const unsubscribe = store.subscribe((s, was) => {
      if (s.phase !== was.phase || s.power !== was.power || s.error !== was.error) tell()
    })
    return () => {
      clearInterval(retry)
      unlead()
      unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <Scene />
      <Hud />
      {!WALLPAPER && <Boot />}
      <Diagnostics />
      {!WALLPAPER && <Ignition onStart={() => void powerOn()} />}
    </>
  )
}
