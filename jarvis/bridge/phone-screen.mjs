/**
 * The call screen: a page for the owner's own phone, and the line behind it.
 *
 * Tailscale brings requests here from the owner's devices and nowhere else, and
 * says whose they are in a header it does not let anyone else set. That, the
 * page's own address, and a device that has keyed the code are all needed
 * before a call. The files are phone-app/.
 */
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { createLesson } from './phone-lesson.mjs'

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' }
const FILES = Object.fromEntries(
  ['index.html', 'app.js', 'orb.js', 'mic.js', 'style.css', 'icon.png', 'app.webmanifest'].map((f) => [
    f === 'index.html' ? '/' : `/${f}`,
    { type: TYPES[f.split('.').pop()], body: readFileSync(new URL(`../phone-app/${f}`, import.meta.url)) },
  ]),
)
const BEAT_MS = 8000

const cookie = (req) => /(?:^|;\s*)jarvis=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]

export function serveScreen({ app, door, devices, bridgeUp, start, over, teaching, log = () => {} }) {
  const home = new URL(app.url)
  const socketHome = `${home.protocol.replace('http', 'ws')}//${home.host}`
  const HEADERS = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; manifest-src 'self'; connect-src 'self' ${socketHome}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  }
  /** From one of the owner's devices, by way of Tailscale, to this address. */
  const theirs = (req) => req.headers.host === home.host && req.headers['tailscale-user-login'] === app.login
  const ourPage = (req) => req.headers.origin === home.origin

  const server = http.createServer(async (req, res) => {
    const answer = (status, what, more = {}) => {
      res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', ...more })
      res.end(JSON.stringify(what))
    }
    try {
      if (!theirs(req)) {
        log('call screen: refused a request that was not the owner\'s')
        return answer(403, {})
      }
      if (req.method === 'GET' && FILES[req.url]) {
        res.writeHead(200, { ...HEADERS, 'content-type': FILES[req.url].type })
        return res.end(FILES[req.url].body)
      }
      if (req.method === 'GET' && req.url === '/ready') {
        return answer(200, { known: devices.knows(cookie(req)), awake: await bridgeUp(), digits: door.digits })
      }
      if (req.method === 'POST' && req.url === '/code' && ourPage(req)) {
        let body = ''
        for await (const chunk of req) if ((body += chunk).length > 200) return req.destroy()
        const verdict = door.shut() ? 'out' : door.keypad()(String(JSON.parse(body).code))
        if (verdict !== 'yes') {
          log('call screen: wrong code')
          return answer(403, { shut: door.shut() })
        }
        log('call screen: a new device')
        return answer(200, {}, { 'set-cookie': `jarvis=${devices.add()}; Path=/; Max-Age=${devices.seconds}; HttpOnly; Secure; SameSite=Strict` })
      }
      answer(404, {})
    } catch (err) {
      log(`call screen: request failed: ${err.message}`)
      if (!res.headersSent) answer(400, {})
      else res.end()
    }
  })

  const wss = new WebSocketServer({
    server,
    maxPayload: 64 * 1024,
    verifyClient: ({ req }, done) => {
      const ok = (req.url === '/line' || (teaching && req.url === '/lesson')) && theirs(req) && ourPage(req) && devices.knows(cookie(req))
      if (!ok) log('call screen: refused a line')
      done(ok, 403, 'Forbidden')
    },
  })

  /**
   * A voice lesson. A known device is not enough: a phone left unlocked could
   * otherwise be used to teach him somebody else, so the code comes first.
   */
  function lesson(ws) {
    const send = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))
    let on = null
    const late = setTimeout(() => ws.close(), 15 * 60_000)
    ws.on('message', (data, binary) => {
      if (binary) return on?.audio(data)
      let m
      try {
        m = JSON.parse(data.toString())
      } catch {
        return
      }
      if (on) return void (m?.skip && on.skip())
      if ((door.shut() ? 'out' : door.keypad()(String(m?.code))) !== 'yes') {
        log('call screen: wrong code for a voice lesson')
        send({ refused: true, shut: door.shut() })
        return ws.close()
      }
      log('call screen: a voice lesson')
      on = createLesson({ show: send, log, ...teaching })
    })
    ws.on('close', () => {
      clearTimeout(late)
      on?.drop()
    })
    ws.on('error', () => ws.terminate())
  }

  wss.on('connection', (ws, req) => {
    if (req.url === '/lesson') return lesson(ws)
    log('a call from the call screen')
    const send = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))
    const drop = () => {
      send({ over: true })
      ws.close()
    }
    const call = start(
      {
        audio: (bytes) => ws.readyState === ws.OPEN && ws.send(bytes),
        mark: (mark) => send({ mark }),
        clear: () => send({ clear: true }),
        hangUp: drop,
      },
      drop,
      send,
    )
    // A phone that has gone out of range does not say goodbye.
    let alive = true
    const beat = setInterval(() => {
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
    }, BEAT_MS)
    ws.on('pong', () => (alive = true))
    ws.on('message', (data, binary) => {
      alive = true
      if (binary) return call.audio(data)
      let m
      try {
        m = JSON.parse(data.toString())
      } catch {
        return
      }
      if (typeof m?.mark === 'string') call.heard(m.mark)
      else if (typeof m?.press === 'string') call.press(m.press, m.yes)
    })
    ws.on('close', () => {
      clearInterval(beat)
      over(call, 'hung up')
    })
    ws.on('error', () => ws.terminate())
  })
  return server
}
