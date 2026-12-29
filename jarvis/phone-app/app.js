const $ = (id) => document.getElementById(id)
const VOICE_RATE = 24000

const STATUS = {
  loading: 'Connecting',
  asleep: 'Your Mac is on, but Jarvis is not running',
  away: 'Cannot reach your Mac. Check that it is awake and that Tailscale is on',
  code: '',
  ready: 'Ready',
  dialling: 'Calling',
  listening: 'Listening',
  thinking: 'Working',
  speaking: 'Speaking',
  paused: 'Your iPhone paused the microphone',
  asking: 'Waiting for your answer',
  lesson: 'Read each line aloud',
}

/** What the screen shows. A call is on when `line` is set. */
let line = null
let ctx = null
let stream = null
let lock = null
let muted = false
let thinking = false
let asking = null

// --- what he says -----------------------------------------------------------
let playing = new Set()
let marks = [] // { name, at }: reported once playing has got that far
let until = 0
/** Sentences whose sound is still being made. */
let coming = 0

function play(bytes) {
  const pcm = new Int16Array(bytes)
  if (!pcm.length) return
  const buffer = ctx.createBuffer(1, pcm.length, VOICE_RATE)
  const out = buffer.getChannelData(0)
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  if (his) source.connect(his.ear)
  const at = Math.max(ctx.currentTime + 0.03, until)
  source.start(at)
  until = at + buffer.duration
  playing.add(source)
  source.onended = () => playing.delete(source)
}
function hush() {
  for (const s of playing) s.stop()
  playing = new Set()
  until = 0
  coming = 0
  for (const m of marks.splice(0)) tell({ mark: m.name })
}
function report() {
  while (marks.length && ctx.currentTime >= marks[0].at) tell({ mark: marks.shift().name })
  if (line) show(micPaused() ? 'paused' : asking ? 'asking' : marks.length ? 'speaking' : thinking || coming ? 'thinking' : 'listening')
}

// --- how loud, for the picture only -----------------------------------------
// Listens beside the call and is never part of it. The sums are the
// wallpaper's: micLevel in src/lib/audio.ts, and the speaker in src/lib/tts.ts.
let mine = null
let his = null
function meter(size, smooth, skip, gain) {
  try {
    const ear = ctx.createAnalyser()
    ear.fftSize = size
    ear.smoothingTimeConstant = smooth
    return { ear, skip, gain, bins: new Uint8Array(ear.frequencyBinCount) }
  } catch {
    return null
  }
}
function loudness(phase) {
  const m = !line ? null : phase === 'speaking' ? his : muted ? null : mine
  if (!m) return 0
  m.ear.getByteFrequencyData(m.bins)
  let sum = 0
  for (let i = m.skip; i < m.bins.length; i++) sum += m.bins[i]
  return Math.min(1, (sum / (m.bins.length - m.skip) / 255) * m.gain)
}

// --- the call ---------------------------------------------------------------
const tell = (m) => line?.readyState === WebSocket.OPEN && line.send(typeof m === 'object' && !(m instanceof ArrayBuffer) ? JSON.stringify(m) : m)
const micPaused = () => !stream || stream.getAudioTracks().some((t) => t.muted || t.readyState === 'ended')

let ticking = 0

/** Starts the microphone, from inside a tap. True if it did. */
async function openMic() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'
    // Made and started inside the tap, or the iPhone keeps it silent.
    ctx = new AudioContext()
    void ctx.resume()
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    await ctx.audioWorklet.addModule('/mic.js')
    await ctx.resume()
  } catch (err) {
    await tidy()
    show('ready', err.name === 'NotAllowedError' ? 'Jarvis needs the microphone. Allow it, then try again' : `The microphone would not start (${err.name})`)
    return false
  }
  return true
}
/** Its sound, in the pieces the Mac wants. */
function fromMic(got) {
  const from = ctx.createMediaStreamSource(stream)
  const low = ctx.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 7000
  const mic = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 })
  from.connect(low).connect(mic)
  mine = meter(512, 0.75, 4, 3.2)
  his = meter(256, 0.8, 2, 3.5)
  if (mine) from.connect(mine.ear)
  mic.port.onmessage = ({ data }) => got(data)
}

async function dial() {
  if (line || document.body.dataset.state === 'dialling') return
  show('dialling')
  words('', '')
  if (!(await openMic())) return

  const ws = new WebSocket(`${location.origin.replace('http', 'ws')}/line`)
  ws.binaryType = 'arraybuffer'
  line = ws
  let answered = false
  let overSaid = false
  fromMic((data) => tell(muted ? new ArrayBuffer(data.byteLength) : data))
  ws.onopen = () => {
    answered = true
    show('listening')
    ticking = setInterval(report, 50)
  }
  ws.onmessage = ({ data }) => {
    if (data instanceof ArrayBuffer) return play(data)
    const m = JSON.parse(data)
    if (m.mark) {
      // A moment for it to leave the speaker as well.
      marks.push({ name: m.mark, at: until + (ctx.outputLatency || 0.1) })
      coming = Math.max(0, coming - 1)
    }
    if (m.clear) hush()
    if (m.said) {
      coming++
      words(null, m.said)
    }
    if (m.heard) words(m.heard, '')
    if (m.doubt) words('He was not sure that was you', null)
    if ('busy' in m) thinking = m.busy
    if (m.ask) question(m.id, m.ask)
    if (m.asked) question(null)
    if (m.over) overSaid = true
  }
  ws.onclose = async () => {
    if (line !== ws) return
    await tidy()
    if (answered) show('ready', overSaid ? 'Call ended' : 'The call was cut off')
    else void check()
  }
  wake()
}

// --- teaching him the voice -------------------------------------------------
let teaching = null

async function learn(code) {
  show('dialling')
  if (!(await openMic())) return
  const ws = new WebSocket(`${location.origin.replace('http', 'ws')}/lesson`)
  teaching = ws
  let after = 'The lesson was cut off. Nothing has changed'
  ws.onopen = () => ws.send(JSON.stringify({ code }))
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.refused) after = m.shut ? 'Too many wrong codes. Try again in an hour' : 'That is not the code'
    if (m.card) {
      if (document.body.dataset.state !== 'lesson') {
        show('lesson')
        fromMic((sound) => ws.readyState === WebSocket.OPEN && ws.send(sound))
        void wake()
      }
      $('lesson-n').textContent = `${m.card.n} of ${m.card.of}`
      $('lesson-how').textContent = m.card.how
      $('lesson-text').textContent = m.card.text
      $('lesson-note').textContent = m.card.note
    }
    if (m.finished) {
      const { error, knew, of } = m.finished
      after = !error
        ? `Learnt. He recognised ${knew} of ${of} clips. Give him a call`
        : error === 'not the voice he knows'
          ? 'That did not sound like the voice he learnt on your Mac. Nothing has changed'
          : error === 'no voice learnt'
            ? 'Teach him your voice on the Mac first'
            : 'He could not get a clear impression. Try again somewhere quieter'
      ws.close()
    }
  }
  ws.onclose = async () => {
    if (teaching !== ws) return
    teaching = null
    await tidy()
    show('ready', after)
  }
}
async function stopLesson() {
  const ws = teaching
  teaching = null
  ws?.close()
  await tidy()
  show('ready', 'Lesson stopped. Nothing has changed')
}

async function tidy() {
  clearInterval(ticking)
  line = null
  thinking = false
  muted = false
  $('mute').setAttribute('aria-pressed', 'false')
  $('mute').textContent = 'Mute'
  question(null)
  marks = []
  for (const s of playing) s.stop()
  playing = new Set()
  until = 0
  coming = 0
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  mine = his = null
  await ctx?.close().catch(() => {})
  ctx = null
  await lock?.release().catch(() => {})
  lock = null
}

async function hangUp() {
  const ws = line
  await tidy()
  ws?.close()
  show('ready', 'Call ended')
}

/** Keeps the screen on: the iPhone stops the microphone when it goes off. */
async function wake() {
  try {
    lock = await navigator.wakeLock?.request('screen')
  } catch {
    /* on low battery it says no */
  }
}

// --- the screen -------------------------------------------------------------
function show(state, note) {
  const s = document.body.dataset
  if (s.state === state && !note) return
  s.state = state
  $('status').textContent = note ?? STATUS[state]
  const on = ['dialling', 'listening', 'thinking', 'speaking', 'paused', 'asking'].includes(state)
  $('call').hidden = !['ready', 'asleep', 'away'].includes(state)
  $('call').textContent = state === 'ready' ? 'Call' : 'Try again'
  $('end').hidden = $('mute').hidden = !on
  $('code').hidden = state !== 'code'
  $('teach').hidden = state !== 'ready'
  $('lesson').hidden = state !== 'lesson'
}
function words(you, him) {
  if (you !== null) $('you').textContent = you
  if (him !== null) $('him').textContent = him
}
function question(id, p) {
  asking = id
  $('ask').hidden = !id
  if (!id) return
  $('ask-title').textContent = p.title
  $('ask-site').textContent = p.site ?? ''
  $('ask-said').textContent = p.said
  $('ask-rows').replaceChildren(
    ...(p.rows ?? []).flatMap(([k, v]) => {
      const dt = document.createElement('dt')
      const dd = document.createElement('dd')
      dt.textContent = k
      dd.textContent = v
      return [dt, dd]
    }),
  )
  $('ask').scrollTop = 0
}

async function check() {
  toTeach(false)
  show('loading')
  try {
    const res = await fetch('/ready', { signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error(String(res.status))
    const { known, awake } = await res.json()
    show(!awake ? 'asleep' : known ? 'ready' : 'code')
    if (awake && !known) $('pin').focus()
  } catch {
    show('away')
  }
}

let forLesson = false
function toTeach(yes) {
  forLesson = yes
  $('code-why').textContent = yes ? 'Enter your code to start the lesson' : 'Enter your code'
}
$('teach').onclick = () => {
  toTeach(true)
  show('code')
  $('pin').focus()
}
$('lesson-skip').onclick = () => teaching?.send(JSON.stringify({ skip: true }))
$('lesson-stop').onclick = stopLesson
$('call').onclick = () => (document.body.dataset.state === 'ready' ? dial() : check())
$('end').onclick = hangUp
$('mute').onclick = () => {
  muted = !muted
  $('mute').setAttribute('aria-pressed', String(muted))
  $('mute').textContent = muted ? 'Unmute' : 'Mute'
}
$('yes').onclick = () => asking && tell({ press: asking, yes: true })
$('no').onclick = () => asking && tell({ press: asking, yes: false })
$('code').onsubmit = async (e) => {
  e.preventDefault()
  const code = $('pin').value
  $('pin').value = ''
  if (forLesson) {
    toTeach(false)
    $('pin').blur()
    return learn(code)
  }
  try {
    const res = await fetch('/code', { method: 'POST', body: JSON.stringify({ code }) })
    if (res.ok) return show('ready')
    const { shut } = await res.json()
    $('status').textContent = shut ? 'Too many wrong codes. Try again in an hour' : 'That is not the code'
  } catch {
    show('away')
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  if (line) {
    void ctx?.resume()
    void wake()
  } else if (!teaching && document.body.dataset.state !== 'code') void check()
})
void check()

// Last and on its own, so that nothing about the picture can stop a call.
import('/orb.js')
  .then(({ start }) => start($('orb').firstElementChild, () => document.body.dataset.state, loudness))
  .catch((err) => {
    console.warn('no picture', err)
    $('orb').classList.add('plain')
  })
