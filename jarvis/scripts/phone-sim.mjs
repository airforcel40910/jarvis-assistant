/**
 * A pretend telephone call, for testing without a phone company.
 *
 *   node scripts/phone-sim.mjs <out.wav> <step> [step...]
 *
 * Steps: key:123456   press keys        say:words   speak, once he is quiet
 *        over:words   speak over him    wait:3      seconds
 *        noise        a short thump     bye         hang up
 *
 * SIM_PUBLIC=1 calls the public address, by way of the internet, instead of
 * going straight to this Mac.
 *
 * It does what Twilio does: a signed request, then the sound in 20ms pieces,
 * narrowed to a phone line's range with some hiss. What he says back is played
 * out in real time, written to <out.wav> (caller left, Jarvis right) and put
 * through his own ears, to show that it can be understood.
 */
import { execFileSync } from 'node:child_process'
import { Resolver } from 'node:dns/promises'
import https from 'node:https'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { sign } from '../bridge/phone-door.mjs'
import { FRAME, FRAME_MS, forEars, fromMulaw, readWav, rms, toMulaw, toWav } from '../bridge/phone-audio.mjs'

const config = JSON.parse(readFileSync(process.env.JARVIS_PHONE_CONFIG, 'utf8'))
const LOCAL = `127.0.0.1:${process.env.JARVIS_PHONE_PORT ?? 8790}`
const BRIDGE = `http://127.0.0.1:${process.env.JARVIS_BRIDGE_PORT ?? 8787}`
const VOICE = process.env.SIM_VOICE ?? 'Daniel'
const HISS = Number(process.env.SIM_HISS ?? 0.002)
const [out, ...steps] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), 'phone-sim-'))
const t0 = Date.now()
const note = (who, text) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s  ${who.padEnd(7)} ${text}`)

function speech(words) {
  const f = join(dir, 'say.wav')
  execFileSync('say', ['-v', VOICE, '-o', f, '--file-format=WAVE', '--data-format=LEI16@8000', words])
  const { samples } = readWav(readFileSync(f))
  // Nothing much below 300Hz gets down a phone line.
  let low = 0
  const k = 1 - Math.exp((-2 * Math.PI * 300) / 8000)
  return samples.map((s) => (s - (low += k * (s - low))) * 0.6)
}
const spoken = new Map(steps.filter((s) => /^(say|over):/.test(s)).map((s) => [s, speech(s.slice(s.indexOf(':') + 1))]))

const fields = { CallSid: 'CAsimulated', AccountSid: 'ACsimulated', From: config.owner, To: '+440000000000' }
const headers = { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sign(config.token, `${config.url}/call`, fields) }
const body = new URLSearchParams(fields).toString()

// Asked of a public name server, because Tailscale tells its own devices a
// shorter way round, which would prove nothing.
let lookup
if (process.env.SIM_PUBLIC === '1') {
  const dns = new Resolver()
  dns.setServers(['1.1.1.1'])
  const [address] = await dns.resolve4(new URL(config.url).hostname)
  lookup = (_, o, done) => (o.all ? done(null, [{ address, family: 4 }]) : done(null, address, 4))
  console.log(`by way of ${address}`)
}
const call = () =>
  lookup
    ? new Promise((ok, no) =>
        https
          .request(`${config.url}/call`, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) }, lookup }, async (r) => {
            let text = ''
            for await (const c of r) text += c
            ok({ status: r.statusCode, text })
          })
          .on('error', no)
          .end(body),
      )
    : fetch(`http://${LOCAL}/call`, { method: 'POST', headers, body }).then(async (r) => ({ status: r.status, text: await r.text() }))
const { status, text: twiml } = await call()
const ticket = /name="ticket" value="(\w+)"/.exec(twiml)?.[1]
if (!ticket) {
  console.log('not connected:', status, twiml)
  process.exit(1)
}
const wsUrl = /url="([^"]+)"/.exec(twiml)[1]
const ws = new WebSocket(lookup ? wsUrl : `ws://${LOCAL}/audio`, { lookup, headers: { 'x-twilio-signature': sign(config.token, wsUrl) } })
await new Promise((ok, no) => ws.on('open', ok).on('error', no))

let mouth = []
let queue = [] // what the line still has to play: { frame } or { mark }
let rest = Buffer.alloc(0)
const left = []
const right = []
let quietFor = 0
let run = []
let mouthEnded = 0
let over = false
const heard = []
const send = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ ...m, streamSid: 'MZsim' }))

function segment() {
  const all = run
  run = []
  if (all.length < 12) return
  const s = new Float32Array(all.length * FRAME)
  all.forEach((f, i) => s.set(f, i * FRAME))
  const at = Date.now()
  heard.push(
    fetch(`${BRIDGE}/stt?as=free`, { method: 'POST', headers: { origin: 'http://localhost:5173', 'content-type': 'audio/wav' }, body: forEars(s) })
      .then((r) => r.json())
      .then(({ text }) => text && console.log(`${((at - t0) / 1000 - 0.5).toFixed(1).padStart(6)}s  Jarvis  "${text}"`)),
  )
}

ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString())
  if (m.event === 'media') {
    rest = Buffer.concat([rest, Buffer.from(m.media.payload, 'base64')])
    for (; rest.length >= FRAME; rest = rest.subarray(FRAME)) queue.push({ frame: fromMulaw(rest.subarray(0, FRAME)) })
  } else if (m.event === 'mark') queue.push({ mark: m.mark.name })
  else if (m.event === 'clear') {
    const had = queue.some((q) => q.frame)
    for (const q of queue) if (q.mark) send({ event: 'mark', mark: { name: q.mark } })
    queue = []
    rest = Buffer.alloc(0)
    if (had) note('line', 'he stopped talking')
  }
})
ws.on('close', () => {
  if (!over) note('line', 'Jarvis hung up')
  over = true
})

const trips = []
let pinged = 0
ws.on('pong', () => trips.push(performance.now() - pinged))
const pings = setInterval(() => {
  pinged = performance.now()
  ws.ping()
}, 1000)

send({ event: 'connected', protocol: 'Call', version: '1.0.0' })
send({ event: 'start', sequenceNumber: '1', start: { streamSid: 'MZsim', callSid: fields.CallSid, tracks: ['inbound'], customParameters: { ticket }, mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 } } })
note('line', 'connected')

let frames = 0
const began = performance.now()
const clock = setInterval(() => {
  while (frames * FRAME_MS < performance.now() - began) {
    frames++
    const mine = Float32Array.from(mouth.shift() ?? new Float32Array(FRAME), (s) => s + (Math.random() - 0.5) * 2 * HISS)
    if (mouth.length === 0 && mouthEnded === 0) mouthEnded = Date.now()
    send({ event: 'media', media: { track: 'inbound', payload: toMulaw(mine).toString('base64') } })
    while (queue[0]?.mark) send({ event: 'mark', mark: { name: queue.shift().mark } })
    const his = queue.shift()?.frame ?? new Float32Array(FRAME)
    left.push(mine)
    right.push(his)
    // The working tone is quiet; his voice is not.
    if (rms(his) > 0.035) {
      if (!run.length && mouthEnded > 1000) {
        note('line', `he answers ${((Date.now() - mouthEnded) / 1000).toFixed(1)}s after the caller stopped`)
        mouthEnded = 1
      }
      quietFor = 0
      run.push(his)
    } else {
      quietFor++
      if (run.length) run.push(his)
      if (quietFor === 25) segment()
    }
  }
}, 5)

const open = (samples) => {
  mouthEnded = 0
  for (let i = 0; i < samples.length; i += FRAME) {
    const f = new Float32Array(FRAME)
    f.set(samples.subarray(i, i + FRAME))
    mouth.push(f)
  }
}
/** Until he has said something and been quiet for a while. */
async function hisTurn(limit = 60) {
  const until = Date.now() + limit * 1000
  while (!over && Date.now() < until && !(mouthEnded === 1 && quietFor > 90 && !queue.some((q) => q.frame))) await sleep(50)
}

mouthEnded = 1
for (const step of steps) {
  if (over) break
  const [, what, arg = ''] = /^(\w+):?(.*)$/s.exec(step)
  if (what === 'wait') await sleep(Number(arg) * 1000)
  if (what === 'key') {
    await hisTurn(8)
    note('caller', 'keys the code')
    mouthEnded = 1
    quietFor = 0
    for (const digit of arg) {
      send({ event: 'dtmf', dtmf: { track: 'inbound_track', digit } })
      await sleep(120)
    }
  }
  if (what === 'say') {
    await hisTurn()
    if (over) break
    note('caller', `"${arg}"`)
    open(spoken.get(step))
  }
  if (what === 'over') {
    while (!over && !run.length) await sleep(20)
    await sleep(900)
    note('caller', `(over him) "${arg}"`)
    open(spoken.get(step))
  }
  if (what === 'noise') {
    while (!over && !run.length) await sleep(20)
    await sleep(700)
    note('caller', '(a thump)')
    open(Float32Array.from({ length: 2400 }, () => (Math.random() - 0.5) * 0.4))
    mouthEnded = 1
  }
  if (what === 'bye') break
}
await hisTurn(20)
over = true
clearInterval(clock)
clearInterval(pings)
segment()
ws.close()
await Promise.all(heard)

const n = left.length * FRAME
const both = new Float32Array(n * 2)
left.forEach((f, i) => f.forEach((s, j) => (both[(i * FRAME + j) * 2] = s)))
right.forEach((f, i) => f.forEach((s, j) => (both[(i * FRAME + j) * 2 + 1] = s)))
const wav = toWav(both, 8000)
wav.writeUInt16LE(2, 22)
wav.writeUInt32LE(32000, 28)
wav.writeUInt16LE(4, 32)
writeFileSync(out, wav)
rmSync(dir, { recursive: true, force: true })
trips.sort((a, b) => a - b)
note('line', `over; round trip ${Math.round(trips[trips.length >> 1] ?? 0)}ms, worst ${Math.round(trips.at(-1) ?? 0)}ms`)
