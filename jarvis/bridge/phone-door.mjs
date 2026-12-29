/**
 * Who may come in by telephone.
 *
 * Four locks, each of which has to open: the request was signed by Twilio, it
 * is from the owner's number, the sound belongs to that same call, and the
 * caller keyed the code. Caller ID can be faked, so it is never enough alone.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'

const same = (a, b) => {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Twilio's signature: the address, then every field in order, keyed with the account's token. */
export function sign(token, url, fields = {}) {
  const text = url + Object.keys(fields).sort().map((k) => k + fields[k]).join('')
  return createHmac('sha1', token).update(text, 'utf8').digest('base64')
}

export const signed = (token, url, fields, signature) =>
  typeof token === 'string' && token.length > 0 && typeof signature === 'string' && same(sign(token, url, fields), signature)

export function hashPin(pin, salt = randomBytes(16).toString('hex')) {
  if (!/^\d{6,10}$/.test(pin)) throw new Error('the code must be 6 to 10 digits')
  return { salt, hash: scryptSync(pin, salt, 32).toString('hex'), digits: pin.length }
}

export const pinIs = (kept, pin) => same(scryptSync(pin, kept.salt, 32).toString('hex'), kept.hash)

const TRIES = 3
const SHUT_AFTER = 6
const SHUT_MS = 60 * 60_000
const TICKET_MS = 30_000

/** `config`: { owner, token, url, pin }. `url` is the public address, with no slash at the end. */
export function createDoor(config, { now = Date.now } = {}) {
  const tickets = new Map()
  let wrong = 0
  let shutUntil = 0

  const shut = () => now() < shutUntil

  return {
    shut,
    /** A call has come in. Returns a one-use ticket for its sound, or why not. */
    ring(fields, signature) {
      if (!signed(config.token, `${config.url}/call`, fields, signature)) return { refused: 'not signed by Twilio' }
      if (fields.From !== config.owner) return { refused: 'not the owner\'s number' }
      if (shut()) return { refused: 'shut after too many wrong codes' }
      if (!fields.CallSid) return { refused: 'no call id' }
      for (const [k, t] of tickets) if (t.until < now()) tickets.delete(k)
      const ticket = randomBytes(32).toString('hex')
      tickets.set(ticket, { call: fields.CallSid, until: now() + TICKET_MS })
      return { ticket }
    },
    /** The sound's own connection, before it is accepted. */
    soundSigned(signature) {
      const url = `${config.url.replace(/^http/, 'ws')}/audio`
      return signed(config.token, url, {}, signature) || signed(config.token, `${url}/`, {}, signature)
    },
    /** Spends the ticket. It must belong to the call it arrived with. */
    admit(ticket, call) {
      const t = tickets.get(ticket)
      tickets.delete(ticket)
      return Boolean(t && t.call === call && t.until >= now())
    },
    digits: config.pin.digits,
    /** One call's attempts at the code: 'yes', 'no', or 'out' when there are no more. */
    keypad() {
      let tries = 0
      return (pin) => {
        if (shut() || tries >= TRIES) return 'out'
        if (pinIs(config.pin, pin)) {
          wrong = 0
          return 'yes'
        }
        tries++
        if (++wrong >= SHUT_AFTER) {
          wrong = 0
          shutUntil = now() + SHUT_MS
          return 'out'
        }
        return tries >= TRIES ? 'out' : 'no'
      }
    },
  }
}

const REMEMBER_MS = 30 * 24 * 60 * 60_000
const MOST_DEVICES = 5

/**
 * Devices that have keyed the code, so that it is not wanted for every call.
 * Only a hash of each one's token is kept. Deleting the file forgets them all.
 */
export function createDevices(file, { now = Date.now } = {}) {
  const hash = (token) => createHash('sha256').update(token).digest('hex')
  const read = () => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')).filter((d) => d.until > now())
    } catch {
      return []
    }
  }
  return {
    seconds: REMEMBER_MS / 1000,
    add() {
      const token = randomBytes(32).toString('hex')
      writeFileSync(file, JSON.stringify([...read(), { hash: hash(token), until: now() + REMEMBER_MS }].slice(-MOST_DEVICES)), { mode: 0o600 })
      chmodSync(file, 0o600)
      return token
    },
    knows: (token) => typeof token === 'string' && token.length > 0 && read().some((d) => same(d.hash, hash(token))),
  }
}
