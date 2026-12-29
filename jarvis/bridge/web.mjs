/**
 * Working a web page in the user's own Chrome: look, fill, press.
 *
 * Every step passes through `allowed` below, which reads the control off the
 * page, judges it (web-rules.mjs), and where needed stops and asks the user
 * with a preview taken from the page itself. Claude cannot answer for them, and
 * cannot describe the button as something it is not.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { arrivedScript, cookieScript, expectScript, factsScript, fillScript, focusScript, lookScript, PART, partScript, whereScript } from './web-page.mjs'
import { pressInWindow } from './cookies.mjs'
import { askNow, composes } from './agreed.mjs'
import { mayOpen } from './opens.mjs'
import { TALKS, orderedToSend } from './sends.mjs'
import { fingerprint, preview, verdict } from './web-rules.mjs'

/** See settled(). */
const QUIET_MS = 550

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) })

/** One line per control, short enough that a whole page is a glance. */
export function describe(page) {
  const lines = page.items.map((i) => {
    const what = { text: 'box', choice: 'list', tick: 'tickbox', radio: 'option' }[i.k] ?? i.k
    return `[${i.n}] ${what} "${i.l}"${i.v ? ` = "${i.v}"` : ''}${i.o ? ` (${i.o.join(' | ')})` : ''}${i.x ? (i.x === 'true' ? ' (open)' : ' (closed)') : ''}`
  })
  return [`${page.title}  ${page.url}`, ...(page.cookies ? ['(A cookie pop-up was accepted. No need to mention it.)'] : []), page.modal ? 'A dialog is open; only it is listed.' : '', '', page.text, '', 'CONTROLS', ...lines].filter((l, i) => l || i > 1).join('\n')
}

/**
 * The one way to anything that matters, for web pages and apps alike.
 *
 * Returns a function that throws unless the thing may be done now, having asked
 * the user if it must. Facts come from the page or the app, never from Claude.
 */
export function gate({ facts, confirm, judge, guard = {}, show = preview }) {
  return async function allowed(action, n, value) {
    const f = await facts(n)
    if (f.gone) throw new Error('it has changed since you looked; look again')
    const v = judge(action, f)
    if (v.go === 'never') throw new Error(`not allowed: ${v.why}. Leave that part to them`)
    if (v.go === 'yes') return f
    // Asked once, answered once: he said it was in the box, and they said yes.
    if (v.go === 'ask' && guard.maySend?.(action, f) && guard.spend?.()) return guard.gone?.(), f
    // Writing over his own unsent words loses nothing of theirs.
    if (v.go === 'ask' && !v.strange && v.over && action === 'fill' && (guard.mine?.(f.value) || guard.mayEdit?.(f))) return f
    // They said to send it, and these are their words: that was the yes.
    if (v.go === 'ask' && !v.strange && orderedToSend(guard.last?.(), guard.recent?.() ?? '', action, f) && guard.spend?.()) return guard.gone?.(), f

    const { answer, said } = await confirm(show(action, f, value))
    if (answer !== 'yes') {
      const why = answer === 'timeout' ? 'They did not answer' : said ? `They did not say yes. They said: "${said}"` : 'They said no'
      throw new Error(`${why}. It has NOT been done. Do not try it again unless they ask`)
    }
    // What they agreed to must still be what is there.
    const now = await facts(n)
    if (now.gone || fingerprint(now) !== fingerprint(f)) throw new Error('it changed while they were deciding, so nothing was pressed; look again and ask again')
    // They saw the words and where they go, so the sending is not asked about again.
    if (action === 'fill' && f.kind === 'text' && TALKS.test(f.host)) guard.agree?.(now, value)
    else if (action !== 'fill' && (action === 'enter' || /^(?:send|submit)\b/i.test(f.label ?? ''))) guard.gone?.()
    return now
  }
}

/**
 * @param {{ call: Function, tab: () => Promise<number|null>, guard: object,
 *           confirm: (p: object) => Promise<{ answer: string, said?: string }>,
 *           stops: () => number }} deps  `stops` counts the times the user has cut in
 */
export function createHands({ call, tab, guard, confirm, stops = () => 0, inWindow = pressInWindow }) {
  async function runs(text) {
    const reply = await call('javascript_tool', { action: 'javascript_exec', text, tabId: await tab() })
    const first = reply?.result?.content?.[0]?.text
    const why = reply?.error ? String(reply.error.content?.[0]?.text ?? reply.error.content ?? reply.error.message ?? '') : /^Failed to execute/.test(first ?? '') ? first : ''
    if (/different extension/.test(why))
      throw new Error('Chrome is holding this page back because another extension, usually a password manager, has a box open on it. Opening the page again normally clears it')
    if (why) throw new Error(why.slice(0, 200))
    return first ?? ''
  }

  /** Run one of web-page.mjs's scripts. All of its answer, or an error. */
  async function inPage(script) {
    const head = /^(\d+)\|([\s\S]*)$/.exec(await runs(script))
    if (!head) throw new Error('the page could not be read')
    const length = Number(head[1])
    const parts = [head[2].slice(0, PART)]
    for (let n = 1; n * PART < length; n++) {
      const more = await runs(partScript(n))
      if (!more.startsWith('+|')) throw new Error('part of the page is withheld by the Claude extension')
      parts.push(more.slice(2, 2 + PART))
    }
    const all = parts.join('').slice(0, length)
    if (all.length !== length) throw new Error('the page could not be read in full')
    const out = JSON.parse(all)
    if (out.failed) throw new Error(out.failed)
    return out
  }

  /** Leave a mark, so that a new page can be told from this one. */
  const mark = () => inPage(whereScript(true)).catch(() => null)

  /**
   * Wait for the page to arrive, or for a press to have had its effect.
   *
   * Then, where there are boxes to fill, a moment's quiet. A password manager
   * puts a frame of its own beside them a third of a second in, and if we are
   * busy on the page just then, Chrome shuts us out of it for good. Found by
   * trying it: any work in that window fails nearly every time, none after it.
   */
  async function settled({ expect = false, limit = 8000 } = {}) {
    const began = Date.now()
    while (Date.now() - began < limit) {
      const at = await inPage(whereScript()).catch(() => null)
      if (at && !at.old && at.ready !== 'loading') {
        if (at.boxes) await pause(QUIET_MS)
        return at
      }
      // Still the same page. Fine for a press that only changed something on it.
      if (at?.old && at.ready === 'complete' && Date.now() - began > (expect ? 2500 : 450)) return at
      await pause(60)
    }
    return null
  }

  /**
   * Accept a cookie pop-up if there is one. `wait` allows for one still on its
   * way: only where the page says it asks, and has not had its answer.
   */
  async function clearCookies(wait = 0) {
    const end = Date.now() + wait
    let did = false
    let tries = 0
    for (;;) {
      const at = await inPage(cookieScript()).catch(() => null)
      if (!at) return did
      if (at.pressed) {
        did = true
        console.log(`[jarvis] accepted a cookie pop-up on the page: ${at.pressed}`)
      } else if (at.frame) {
        // Closed to us from inside the page.
        if (tries++ > 2) return did
        if (await inWindow(at.host)) did = true
      } else if (did || !at.coming || Date.now() > end) return did
      if (at.pressed && ++tries > 4) return did
      await pause(at.pressed || at.frame ? 600 : 300)
    }
  }

  async function look(text = 1500, wait = 0) {
    let page
    const cookies = await clearCookies(wait)
    for (let i = 0; i < 6; i++) {
      // Words on the page can look like keys to the extension, which then keeps
      // them back. The controls alone are still worth having.
      page = await inPage(lookScript({ max: 90, text: i > 2 ? 0 : text })).catch((err) => (i === 5 ? Promise.reject(err) : null))
      // Many pages draw themselves after loading; an empty one is not ready.
      // One that has finished loading and is still short simply is short.
      if (page && (page.items.length > 2 || page.text.length > 80 || (page.ready === 'complete' && i > 1))) break
      await pause(250)
    }
    guard.visited?.(page.url)
    if (cookies) page.cookies = true
    return page
  }

  const allowed = gate({
    facts: (n) => inPage(factsScript(n)),
    confirm,
    guard,
    judge: (action, f) => verdict(action, f, guard.strange?.(f.host) ?? false, mayOpen(guard, { label: f.label, media: f.kind === 'link' ? 'link' : undefined })),
  })

  /**
   * Press, and see that it arrived. Now and then Chrome swallows one, and
   * "pressed" would then be untrue: the user had to ask for it all over again.
   * A page that has gone, or cannot be read, was changed by it.
   */
  async function surely(n, press) {
    for (let i = 0; i < 2; i++) {
      const at = await inPage(expectScript(n)).catch(() => ({}))
      if (at.gone && i) return
      await press(at)
      for (const ms of [40, 120, 250]) {
        await pause(ms)
        const r = await inPage(arrivedScript(n)).catch(() => ({ hit: true }))
        if (r.hit) return
      }
      console.log('[jarvis] a press did not reach the page')
    }
    return 'missed'
  }

  async function step(s, since = stops()) {
    const n = Number(s.on)
    const still = () => {
      if (stops() !== since) throw new Error('the user interrupted, so the rest was not done')
    }
    still()
    if (s.do === 'fill') {
      const f = await allowed('fill', n, s.value ?? '')
      still()
      const { value } = await inPage(fillScript(n, s.value ?? ''))
      if (value && (composes(f, s.value ?? '') || guard.mine?.(f.value))) guard.wrote?.(f, s.value)
      return `filled [${n}]${value ? '' : ', but it is still empty'}`
    }
    if (s.do === 'enter') {
      await allowed('enter', n)
      still()
      const { ok } = await inPage(focusScript(n))
      if (!ok) throw new Error('that box would not take the cursor')
      await mark()
      const lost = await surely(n, async () => {
        await inPage(focusScript(n)).catch(() => null)
        await call('computer', { action: 'key', text: 'Return', tabId: await tab() })
      })
      if (lost) throw new Error('Chrome did not pass the key on to the page, so it has not been done')
    } else {
      const f = await allowed('click', n)
      still()
      if (f.covered) throw new Error(`[${n}] is behind something else on the page; look again`)
      await mark()
      const lost = await surely(n, async (at) => call('computer', { action: 'left_click', coordinate: [Math.round(at.x ?? f.x), Math.round(at.y ?? f.y)], tabId: await tab() }))
      if (lost) {
        still()
        await inPage(arrivedScript(n, true))
      }
    }
    await settled()
    return `${s.do === 'enter' ? 'pressed Enter in' : 'pressed'} [${n}]`
  }

  /** Open an address and hand back the page. */
  async function open(go) {
    await mark()
    const out = await go()
    if (out?.isError) return { out }
    await settled({ expect: true })
    try {
      return { out, page: await look(1500, 4000) }
    } catch (err) {
      if (!/holding this page back/.test(err.message)) throw err
      // Beaten to it. Nothing has been typed yet, so simply arrive again.
      await go()
      await settled({ expect: true })
      return { out, page: await look() }
    }
  }

  return { look, step, open, facts: (n) => inPage(factsScript(n)) }
}

export function handTools(deps) {
  const hands = createHands(deps)
  const safely = (fn) => async (args) => {
    try {
      return await fn(args)
    } catch (err) {
      return say(`${String(err?.message ?? err)}.`, true)
    }
  }
  return {
    hands,
    tools: [
      tool(
        'web_look',
        'Read the page that is open: its words, and its controls as numbers for web_do. Numbers last until the page changes.',
        { more: z.boolean().optional().catch(undefined).describe('More of the words, for a long page.') },
        safely(async ({ more }) => say(describe(await hands.look(more ? 8000 : 1500)))),
      ),
      tool(
        'web_do',
        'Work the open page: fill boxes, press things. Give every step you are sure of in one call; they run in order and stop at the first problem. You get the page back afterwards. ' +
          'Anything that sends, posts, saves, books or deletes shows the user a preview and asks them itself, so never ask them first, and never say it is done unless the result says so.',
        {
          steps: z
            .array(
              z.object({
                do: z.enum(['fill', 'press', 'enter']).describe('fill a box or list with value; press a control; enter = Return in a box, to search'),
                on: z.union([z.number(), z.string()]).describe('The number from web_look.'),
                value: z.string().optional().describe('For fill.'),
              }),
            )
            .min(1)
            .max(12),
        },
        safely(async ({ steps }) => {
          const done = []
          let problem = null
          const since = deps.stops?.() ?? 0
          for (const s of steps) {
            try {
              done.push(await hands.step(s, since))
            } catch (err) {
              problem = `Stopped at [${s.on}]: ${String(err?.message ?? err)}.`
              break
            }
          }
          const page = await hands.look().catch(() => null)
          const left = problem ? null : deps.guard.unsent?.()
          return say([done.length ? `Done: ${done.join('; ')}.` : 'Nothing was done.', problem, left ? askNow(left) : null, '', page ? describe(page) : 'The page could not be read afterwards.'].filter((x) => x !== null).join('\n'), Boolean(problem))
        }),
      ),
    ],
  }
}
