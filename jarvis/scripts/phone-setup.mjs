/**
 * Sets up calling Jarvis, in ~/.jarvis/phone.key, readable by this account alone.
 * The code is kept only as a hash. Nothing typed here is logged or sent anywhere.
 *
 *   node scripts/phone-setup.mjs            the call screen: asks for a code
 *   node scripts/phone-setup.mjs --number   a real number too, through Twilio
 *   node scripts/phone-setup.mjs --code     a new code; every device keys it again
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { hashPin } from '../bridge/phone-door.mjs'

const FILE = process.env.JARVIS_PHONE_CONFIG ?? join(homedir(), '.jarvis', 'phone.key')

/** 07700 900123, 0044 7700... and +44 7700... are all the same number. */
export function ukNumber(said) {
  const n = said.replace(/[^\d+]/g, '').replace(/^00/, '+').replace(/^\+440/, '+44').replace(/^0/, '+44')
  return /^\+447\d{9}$/.test(n) ? n : null
}
/** This Mac's private address and whose it is, from Tailscale itself. */
export function fromTailscale(status) {
  const name = status.Self?.DNSName?.replace(/\.$/, '')
  const login = status.User?.[status.Self?.UserID]?.LoginName
  if (status.BackendState !== 'Running' || !name || !login) throw new Error('Tailscale is not connected. Open it, sign in, and run this again')
  return { url: `https://${name}:8443`, login }
}
const tailscale = () =>
  JSON.parse(execFileSync(process.env.TAILSCALE ?? '/Applications/Tailscale.app/Contents/MacOS/Tailscale', ['status', '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 }))
export const obvious = (pin) => /^(\d)\1+$/.test(pin) || '01234567890123456789'.includes(pin) || '98765432109876543210'.includes(pin)

async function main() {
  if (!process.stdin.isTTY) throw new Error('run this in Terminal')
  let hidden = false
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  const write = rl._writeToOutput.bind(rl)
  rl._writeToOutput = (s) => (hidden ? undefined : write(s))
  rl.on('SIGINT', () => {
    console.log('\nStopped. Nothing was saved.')
    process.exit(1)
  })
  const ask = (q, secret) =>
    new Promise((resolve) => {
      hidden = false
      rl.question(q, (a) => {
        hidden = false
        if (secret) console.log()
        resolve(a.trim())
      })
      hidden = Boolean(secret)
    })
  const until = async (q, check, wrong, secret) => {
    for (;;) {
      const good = check(await ask(q, secret))
      if (good) return good
      console.log(`  ${wrong}`)
    }
  }

  let kept = {}
  try {
    kept = JSON.parse(readFileSync(FILE, 'utf8'))
  } catch {
    /* the first time */
  }
  const number = process.argv.includes('--number')
  const next = { ...kept, app: fromTailscale(tailscale()) }

  console.log('\nCalling Jarvis. Codes and tokens stay hidden as you type them.\n')
  if (number) {
    next.owner = await until('Your own mobile number: ', ukNumber, 'That is not a UK mobile number.')
    next.url = next.app.url.replace(':8443', '')
    next.token = await until('Twilio Auth Token (hidden): ', (t) => /^[0-9a-f]{32}$/i.test(t) && t, 'An Auth Token is 32 letters and numbers.', true)
  }
  if (!kept.pin || process.argv.includes('--code')) {
    let pin
    for (;;) {
      pin = await until('Choose a code of 6 to 10 digits (hidden): ', (p) => /^\d{6,10}$/.test(p) && !obvious(p) && p, 'It needs 6 to 10 digits, and not an obvious run.', true)
      if ((await ask('The same code again (hidden): ', true)) === pin) break
      console.log('  Those did not match.')
    }
    next.pin = hashPin(pin)
    rmSync(join(dirname(FILE), 'phone-devices.key'), { force: true })
  }
  rl.close()
  writeFileSync(FILE, JSON.stringify(next), { mode: 0o600 })
  chmodSync(FILE, 0o600)
  console.log(`\nSaved. Now restart Jarvis from his menu bar icon.\n\nOn your iPhone, in Safari:\n\n  ${next.app.url}\n`)
  if (number) console.log(`In Twilio, "A call comes in" is:\n\n  ${next.url}/call\n`)
}

if (process.argv[1]?.endsWith('phone-setup.mjs')) {
  await main().catch((err) => {
    console.error(`\n${err.message}`)
    process.exit(1)
  })
}
