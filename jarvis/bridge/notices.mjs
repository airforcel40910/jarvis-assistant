/**
 * Things he says without having been asked: a timer is up, Claude has finished.
 *
 * The page speaks them when there is a gap in the conversation and says so back.
 * If nobody does in time, the Mac shows a notification instead, so that nothing
 * due is ever lost because the page was asleep.
 */
const WAIT = 8000

export function createNotices({ send, notify, wait = WAIT }) {
  const open = new Map()
  let n = 0
  const close = (id) => {
    const it = open.get(id)
    if (!it) return false
    clearTimeout(it.timer)
    open.delete(id)
    it.done?.()
    return true
  }
  return {
    /** `done` is called once it has been passed on, one way or the other. */
    tell({ kind, said, shown = said }, done) {
      const id = `n${Date.now().toString(36)}${++n}`
      const msg = { type: 'notice', id, kind, said, shown }
      const again = async () => {
        if (!open.has(id)) return
        try {
          await notify(shown)
          close(id)
        } catch (err) {
          console.warn(`[jarvis] no notification: ${String(err?.message).split('\n').pop().slice(0, 100)}`)
          open.get(id).timer = setTimeout(again, 60_000)
          open.get(id).timer.unref?.()
        }
      }
      open.set(id, { msg, done, timer: setTimeout(again, wait) })
      send(msg)
      return id
    },
    /** The page has begun to say it. */
    noticed: close,
    /** For a page that has just connected. */
    waiting: () => [...open.values()].map((x) => x.msg),
  }
}

/**
 * Rings what falls due. On a locked Mac what a reminder is about is kept back:
 * he says there is one, and says the rest when the Mac is unlocked.
 */
export function createBell({ alarms, ring, notices, locked, clock = Date.now, every = 1000 }) {
  const ringing = new Set()
  const hinted = new Set()
  let looked = 0
  async function look() {
    const due = alarms.due().filter((x) => !ringing.has(x.id))
    if (!due.length || (due.every((x) => hinted.has(x.id)) && clock() - looked < 5000)) return
    looked = clock()
    const secret = await locked()
    for (const x of due) {
      if (ringing.has(x.id)) continue
      if (secret && x.kind === 'reminder') {
        if (!hinted.has(x.id)) notices.tell({ kind: 'reminder', said: ring(x, clock(), true) })
        hinted.add(x.id)
        continue
      }
      ringing.add(x.id)
      notices.tell({ kind: x.kind, said: ring(x, clock(), secret) }, () => {
        alarms.remove(x.id)
        ringing.delete(x.id)
        hinted.delete(x.id)
      })
    }
  }
  const timer = setInterval(() => void look().catch((err) => console.warn('[jarvis] bell:', err.message)), every)
  timer.unref?.()
  return { look, stop: () => clearInterval(timer) }
}
