/**
 * A head start on a question.
 *
 * While the pause at the end of somebody's words is still being listened to,
 * they are sent as a draft and Claude starts on them. Nothing he says or shows
 * leaves here, and no tool runs, until the page says that was all of it. If
 * they go on talking the draft is thrown away and nobody ever knows.
 */
export function headStart({ send, abandon, lateMs = 4000 }) {
  /** @type {{ id: string, text: string, held: object[], settle: (ok: boolean) => void, sure: Promise<boolean>, timer: any, running: boolean } | null} */
  let now = null

  const over = (ok) => {
    const was = now
    now = null
    clearTimeout(was.timer)
    was.settle(ok)
    return was
  }
  const drop = () => {
    if (!now) return false
    // Asked and not yet finished: it has to be stopped, not just forgotten.
    abandon(over(false).running)
    return true
  }

  return {
    /** Claude is starting on words that may not be all of them. */
    begin(id, text) {
      drop()
      let settle
      const sure = new Promise((r) => (settle = r))
      // A page that never makes up its mind must not leave a tool waiting.
      now = { id, text, held: [], settle, sure, running: false, timer: setTimeout(drop, lateMs) }
    },
    /** That was all of it: let go what he has said so far. False if this was not the draft. */
    confirm(id, text) {
      if (!now || now.id !== id || now.text !== text) return false
      for (const msg of over(true).held) send(msg)
      return true
    },
    drop,
    /** Claude has been given this question. */
    started(id) {
      if (now?.id === id) now.running = true
    },
    /** It needs no Claude. False if it was already confirmed, and so does. */
    forget(id) {
      if (now?.id !== id) return false
      over(false)
      return true
    },
    /** Send this, or keep it back while its question is a draft. */
    pass(msg) {
      if (!now || msg.ask !== now.id) return send(msg)
      now.held.push(msg)
      if (msg.type === 'done' || msg.type === 'error') now.running = false
    },
    /** Resolves once a tool may run: false if the question was taken back. */
    sure: () => now?.sure ?? Promise.resolve(true),
    is: (id) => now?.id === id,
  }
}
