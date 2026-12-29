/**
 * Cookie pop-ups: accepted at once, by rule, whenever he is on a page.
 *
 * The user's standing instruction, so nothing is asked. But only for cookies: a
 * button called "Accept" is pressed when what surrounds it is about cookies, and
 * never otherwise. Many sites put the pop-up in a frame from somewhere else,
 * which code in the page cannot see into; there the Mac's own view of the
 * window is used instead (mac/hands.swift).
 */
import { createHelper } from './hands.mjs'

const WHAT = '(?:(?: to)?(?: (?:all|everything|them|these|the|our|additional|optional|analytics|use of))*(?: (?:cookies?|tracking|technologies)(?: (?:and|&) (?:similar )?(?:technologies|tracking))?)?)'
const THEN = '(?:,? (?:and|&) (?:close|continue|proceed|exit|browse|visit(?: the)? site|go to(?: the)? site))?'
/** These say yes to everything. "Accept selected" and "only necessary" do not. */
export const ACCEPT = `^(?:yes,? )?(?:i )?(?:accept|allow|agree|consent)${WHAT}${THEN}[.!]?$`
/** These say yes only where the whole box is plainly about cookies. */
export const SOFT = "^(?:ok(?:ay)?|got it|i understand|understood|continue|sounds good|that'?s (?:ok|okay|fine)|yes,? i(?:'m| am) happy|i(?:'m| am) (?:ok|okay|happy|fine) with (?:that|cookies|all cookies)|yes)[.!]?$"
export const ABOUT = 'cookies?\\b|similar technolog|tracking technolog|(?:our|advertising|ad|\\d+) partners|legitimate interest|personali[sz]ed (?:ads|advertising|content)|consent to (?:the )?(?:use|processing)'
export const FRAMES = 'sp_message|consent|cookie|gdpr|\\bcmp\\b|cmp[.-]|privacy-mgmt|privacy-?cent|truste|trustarc|fundingchoices|didomi|usercentrics|quantcast|onetrust'

/** Runs in the page, after web-page.mjs's COMMON. */
export const COOKIE_JS = String.raw`
const sayYes = new RegExp(${JSON.stringify(ACCEPT)}, 'i'), softYes = new RegExp(${JSON.stringify(SOFT)}, 'i'), about = new RegExp(${JSON.stringify(ABOUT)}, 'i'), frames = new RegExp(${JSON.stringify(FRAMES)}, 'i');
const up = (e) => e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
const words = (e) => { let t = e.innerText || e.textContent || ''; if (e.shadowRoot) t += ' ' + [...e.shadowRoot.children].filter((c) => !/^(STYLE|SCRIPT)$/.test(c.tagName)).map((c) => c.innerText || c.textContent).join(' '); return t };
// The box a button belongs to, if that box is about cookies and nothing else.
const cookieBox = (e, soft) => {
  for (let p = up(e), i = 0; p && i < 14 && !/^(BODY|HTML|MAIN)$/.test(p.tagName); p = up(p), i++) {
    const t = words(p); if (t.length > 9000) return null;
    if (!about.test(t)) continue;
    if (every(p, 'input[type=password]').length) return null;
    const named = [p.id, typeof p.className === 'string' ? p.className : '', p.getAttribute('aria-label')].join(' ');
    for (let q = p, j = 0; q && j < 14 && !/^(BODY|HTML)$/.test(q.tagName); q = up(q), j++) { const c = getComputedStyle(q); if (/fixed|sticky/.test(c.position) || q.matches('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')) return p }
    if (/cookie|consent|gdpr/i.test(named)) return p;
    return !soft && /\bcookies?\b/i.test(t) && t.length < 1500 && /\bcookies?\b/i.test(label(e)) ? p : null;
  }
  return null;
};
const isCookieYes = (e) => { const l = label(e), strong = sayYes.test(l); return (strong || softYes.test(l)) && !!cookieBox(e, !strong) };
`

let hands = null
/** Look through the Mac's own view of Chrome. Returns what it pressed, or null. */
export async function pressInWindow(host) {
  hands ??= createHelper()
  try {
    const r = await hands.ask({ do: 'cookies', host, accept: ACCEPT, soft: SOFT, about: ABOUT }, 9000)
    if (r.pressed) console.log(`[jarvis] accepted a cookie pop-up: ${r.pressed}`)
    return r.pressed || null
  } catch (err) {
    console.warn(`[jarvis] cookie pop-up: ${String(err?.message).slice(0, 100)}`)
    return null
  }
}

/** A page opened for them to look at: no code of ours is in it, so only this way. */
export async function acceptWhenShown(url, press = pressInWindow, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let host
  try {
    host = new URL(url).hostname
  } catch {
    return null
  }
  for (const ms of [1800, 1500, 2500]) {
    await wait(ms)
    const did = await press(host)
    if (did) return did
  }
  return null
}
