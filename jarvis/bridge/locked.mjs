/**
 * Is the Mac's screen locked?
 *
 * With the voice check off, being at an unlocked Mac is what shows it is them.
 * So he must know, and when he cannot tell he takes it to be locked.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const FRESH = 600

/** True, false, or null when the answer does not say. */
export const readLock = (plist) => {
  const m = /<key>IOConsoleLocked<\/key>\s*<(true|false)\/>/.exec(plist)
  return m ? m[1] === 'true' : null
}

const ask = async () => (await run('/usr/sbin/ioreg', ['-n', 'Root', '-d1', '-a'], { timeout: 1500, maxBuffer: 20e6 })).stdout

export function createScreenLock({ look = ask, clock = Date.now } = {}) {
  let last = false
  let at = -Infinity
  let asking = null
  return {
    /** Asked of the Mac itself, at most every half second or so. */
    now() {
      if (clock() - at < FRESH) return Promise.resolve(last)
      asking ??= look()
        .then(readLock, () => null)
        .then((is) => {
          if (is === null) console.warn('[jarvis] cannot tell whether the screen is locked: taking it to be')
          last = is ?? true
          at = clock()
          return last
        })
        .finally(() => (asking = null))
      return asking
    },
    /** As it was when last asked. */
    last: () => last,
  }
}
