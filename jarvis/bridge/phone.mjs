/**
 * Jarvis by telephone.
 *
 * A separate process, and to the bridge just another client. The bridge itself
 * stays private to this Mac. There are two ways in, each on its own port so that
 * opening one can never open the other:
 *
 *   8790  a real number, through Twilio. The internet may reach this one.
 *   8791  the call screen (phone-screen.mjs), for the owner's own devices.
 *
 * Settings are in ~/.jarvis/phone.key, a name policy.mjs already keeps Claude
 * from reading: { pin, app: { url, login }, owner, token, url }. The last three
 * are for a real number. Without the file, this does not start.
 */
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { createCall } from './phone-call.mjs'
import { TELEPHONE, WIDE } from './phone-audio.mjs'
import { createDevices, createDoor } from './phone-door.mjs'
import { serveScreen } from './phone-screen.mjs'

const PORT = Number(process.env.JARVIS_PHONE_PORT ?? 8790)
const SCREEN_PORT = Number(process.env.JARVIS_SCREEN_PORT ?? 8791)
const BRIDGE = `127.0.0.1:${Number(process.env.JARVIS_BRIDGE_PORT ?? 8787)}`
const FILE = process.env.JARVIS_PHONE_CONFIG ?? join(homedir(), '.jarvis', 'phone.key')
/** For simulated calls only, whose voice is a synthetic one. Never set by the app. */
const ANY_VOICE = process.env.JARVIS_PHONE_ANY_VOICE === '1'
const ORIGIN = { origin: 'http://localhost:5173' }

const log = (text) => console.log(`[phone] ${text}`)

let config
try {
  config = JSON.parse(readFileSync(FILE, 'utf8'))
  if (!config.pin) throw new Error('there is no code')
  if (config.token) {
    for (const k of ['owner', 'url']) if (!config[k]) throw new Error(`"${k}" is missing`)
    if (!config.url.startsWith('https://')) throw new Error('"url" must be https')
  } else if (!config.app) throw new Error('neither a number nor the call screen')
} catch (err) {
  console.error(`[phone] not set up: ${err.message}`)
  process.exit(1)
}
const door = createDoor(config)
if (ANY_VOICE) log('WARNING: the voice check is off for calls (testing)')

// --- the bridge, as a client ------------------------------------------------

const post = (path, type, body) =>
  fetch(`http://${BRIDGE}${path}`, { method: 'POST', headers: { ...ORIGIN, 'content-type': type, 'x-jarvis-from': 'phone' }, body, signal: AbortSignal.timeout(30_000) })

async function voice(text) {
  const res = await post('/tts', 'application/json', JSON.stringify({ text }))
  if (!res.ok) throw new Error(`voice ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}
async function ears(wav, how = '') {
  const res = await post(ANY_VOICE && how !== 'as=learn' ? '/stt?as=free' : `/stt?${how}`, 'audio/wav', wav)
  if (!res.ok) throw new Error(`hearing ${res.status}`)
  return res.json()
}
/** Their voice as it sounds on the call screen. */
const onScreen = {
  ears: (wav, { over, clear } = {}) => ears(wav, `on=phone${over ? '&over=1' : ''}${clear === undefined ? '' : `&clear=${clear}`}`),
  whose: (wav) => ears(wav, 'as=who&on=phone'),
}
const teaching = {
  learn: (wav) => ears(wav, 'as=learn'),
  save: async (prints, kinds) => (await post('/voiceprint', 'application/json', JSON.stringify({ act: 'save', place: 'phone', prints, kinds }))).json(),
}
async function now(text) {
  const res = await post('/do', 'application/json', JSON.stringify({ text }))
  return res.status === 200 ? res.json() : null
}

/** Kept for the Mac to take up. Tried again, for this is the only copy. */
async function left(what, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const ok = await post('/left', 'application/json', JSON.stringify(what)).then((r) => r.ok, () => false)
    if (ok) return void (what.text && log('the end of the call was kept'))
    await new Promise((r) => setTimeout(r, 2000))
  }
  log('the last words of the call could not be kept')
}

function brain(on) {
  const ws = new WebSocket(`ws://${BRIDGE}/?via=phone`, ORIGIN)
  const waiting = []
  let closed = false
  const send = (m) => (ws.readyState === ws.OPEN ? ws.send(JSON.stringify(m)) : ws.readyState === ws.CONNECTING && waiting.push(m))
  ws.on('open', () => waiting.splice(0).forEach(send))
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString())
    if (m.type === 'text') on.text(m.ask, m.delta)
    else if (m.type === 'done') on.done(m.ask, m.text)
    else if (m.type === 'error') on.failed(m.ask, m.message)
    else if (m.type === 'confirm') on.confirm(m.id, m.preview)
    else if (m.type === 'capture') send({ type: 'reply', id: m.id, error: 'there is no camera on a telephone call' })
  })
  const gone = () => {
    if (!closed) on.lost()
    closed = true
  }
  ws.on('close', gone)
  ws.on('error', gone)
  return {
    ask: (id, text) => send({ type: 'ask', id, text }),
    interrupt: () => send({ type: 'interrupt' }),
    reply: (id, answer) => send({ type: 'reply', id, ...answer }),
    close: () => {
      closed = true
      // Over before the bridge had even answered.
      for (const m of waiting.splice(0)) if (m.type === 'ask') void left({ text: m.text })
      ws.close()
    },
  }
}

// --- the line ---------------------------------------------------------------

const xml = (res, inside) => {
  res.writeHead(200, { 'content-type': 'text/xml', 'cache-control': 'no-store' })
  res.end(`<?xml version="1.0" encoding="UTF-8"?><Response>${inside}</Response>`)
}

/** The one call there can be: { call, drop }. */
let live = null

const bridgeUp = () => fetch(`http://${BRIDGE}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)

/** Starts a call on a line, and forgets it when it is over. */
function start(line, drop, more) {
  const call = createCall({ line, voice, ears, now, brain, left, log, ...more })
  live = { call, drop }
  return call
}
const over = (call, why) => {
  call?.end(why)
  if (call && live?.call === call) live = null
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'POST' || req.url !== '/call') {
      res.writeHead(404)
      return res.end()
    }
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 16_384) {
        res.writeHead(413)
        res.end()
        return req.destroy()
      }
    }
    const fields = Object.fromEntries(new URLSearchParams(body))
    const { ticket, refused } = door.ring(fields, req.headers['x-twilio-signature'])
    if (refused) {
      log(`refused a call: ${refused}`)
      if (refused === 'not signed by Twilio') {
        res.writeHead(403)
        return res.end()
      }
      return xml(res, '<Reject/>')
    }
    if (live) return xml(res, '<Reject reason="busy"/>')
    if (!(await bridgeUp())) return xml(res, '<Say>Jarvis is not running on the Mac.</Say>')
    log('a call from the owner\'s number')
    xml(res, `<Connect><Stream url="${config.url.replace(/^http/, 'ws')}/audio"><Parameter name="ticket" value="${ticket}"/></Stream></Connect>`)
  } catch (err) {
    log(`request failed: ${err.message}`)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
})

const wss = new WebSocketServer({
  server,
  maxPayload: 64 * 1024,
  verifyClient: ({ req }, done) => {
    const ok = /^\/audio\/?$/.test(req.url ?? '') && door.soundSigned(req.headers['x-twilio-signature'])
    if (!ok) log('refused a sound connection')
    done(ok, 403, 'Forbidden')
  },
})

wss.on('connection', (ws) => {
  let call = null
  let sid = null
  const late = setTimeout(() => ws.close(), 5000)
  const send = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ ...m, streamSid: sid }))

  ws.on('message', (raw) => {
    let m
    try {
      m = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (m.event === 'start' && !call) {
      clearTimeout(late)
      if (live || !door.admit(m.start?.customParameters?.ticket, m.start?.callSid)) {
        log('refused a sound connection: no such call')
        return ws.close()
      }
      sid = m.start.streamSid
      call = start(
        {
          audio: (bytes) => {
            // In pieces, so that no one message is large.
            for (let at = 0; at < bytes.length; at += 4000) {
              send({ event: 'media', media: { payload: bytes.subarray(at, at + 4000).toString('base64') } })
            }
          },
          mark: (name) => send({ event: 'mark', mark: { name } }),
          clear: () => send({ event: 'clear' }),
          hangUp: () => ws.close(),
        },
        () => ws.close(),
        { sound: TELEPHONE, tryPin: door.keypad(), digits: door.digits },
      )
      return
    }
    if (!call) return
    if (m.event === 'media' && typeof m.media?.payload === 'string') call.audio(Buffer.from(m.media.payload, 'base64'))
    else if (m.event === 'dtmf') call.digit(String(m.dtmf?.digit ?? ''))
    else if (m.event === 'mark') call.heard(String(m.mark?.name ?? ''))
    else if (m.event === 'stop') ws.close()
  })
  ws.on('close', () => {
    clearTimeout(late)
    over(call, 'hung up')
  })
  ws.on('error', () => ws.close())
})

// Both listen on this Mac only. Tailscale brings calls to them.
function listen(what, port, name) {
  what.on('error', (err) => {
    console.error(`[phone] could not listen on ${port}: ${err.message}`)
    process.exit(1)
  })
  what.listen(port, '127.0.0.1', () => log(`${name} on 127.0.0.1:${port}`))
}
if (config.token) listen(server, PORT, 'waiting for calls')
if (config.app) {
  const screen = serveScreen({
    app: config.app,
    door,
    devices: createDevices(join(dirname(FILE), 'phone-devices.key')),
    bridgeUp,
    log,
    start: (line, drop, show) => {
      // Their own device again: the last call was lost, or is on another one.
      if (live) {
        const last = live
        over(last.call, 'taken over')
        last.drop()
      }
      return start(line, drop, { sound: WIDE, show, ...onScreen })
    },
    teaching,
    over,
  })
  listen(screen, SCREEN_PORT, 'call screen')
}
