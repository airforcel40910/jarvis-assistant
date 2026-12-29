/**
 * The only code Jarvis runs inside a web page. Fixed, written here, and never
 * composed by Claude: what varies is passed in as data.
 *
 * `look` numbers the controls and keeps the numbers in the page. A number belongs
 * to one control for as long as the page lasts, however often it is looked at: a
 * number that moved would press the wrong thing.
 */
import { COOKIE_JS } from './cookies.mjs'
import { CHANGES, SECRET } from './web-rules.mjs'

const COMMON = String.raw`
const secret = new RegExp(${JSON.stringify(SECRET)}, 'i');
const changes = new RegExp(${JSON.stringify(CHANGES)}, 'i');
// Addresses go without what follows the ?, which can hold keys and is withheld
// by the extension in any case.
const bare = (u) => { try { const x = new URL(u, location.href); return (x.origin === 'null' ? x.protocol : x.origin) + x.pathname } catch { return '' } };
const tidy = (s, n) => (s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const shown = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > 0.05 };
const own = (l, e) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); return c.textContent };
const label = (e) => {
  const by = (e.getAttribute('aria-labelledby') || '').split(/\s+/).map((i) => i && document.getElementById(i)?.textContent).filter(Boolean).join(' ');
  const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || e.isContentEditable;
  const lab = field && (e.labels?.[0] ? own(e.labels[0], e) : '');
  const press = e.tagName === 'INPUT' && /^(submit|button|reset|image)$/.test(e.type) ? e.value || e.alt || e.type : '';
  return tidy(e.getAttribute('aria-label') || by || lab || press || e.getAttribute('placeholder') || (!field && e.innerText) || e.getAttribute('title') || e.querySelector?.('img[alt]')?.alt || e.getAttribute('data-tooltip') || (field && e.name) || '', 120).replace(/\s*\((?:[⌘⇧⌥⌃]|Ctrl|Alt|Shift)[^)]*\)$/, '');
};
const isSecret = (e) => e.type === 'password' || /^(cc-|current-password|new-password|one-time-code)/.test(e.autocomplete || '') || ((/^(INPUT|TEXTAREA)$/.test(e.tagName)) && secret.test([label(e), e.name, e.id, e.placeholder].join(' ').replace(/[-_]+/g, ' ')));
const kind = (e) => {
  const t = e.tagName, r = e.getAttribute('role') || '';
  if (t === 'SELECT') return 'choice';
  if (t === 'TEXTAREA' || e.isContentEditable || r === 'textbox') return 'text';
  if (r === 'searchbox' || (t === 'INPUT' && e.type === 'search')) return 'search';
  if (t === 'INPUT') { if (e.type === 'checkbox') return 'tick'; if (e.type === 'radio') return 'radio'; if (/^(submit|button|reset|image)$/.test(e.type)) return 'button'; if (e.type === 'file') return 'file'; return /\b(search|q|query|s)\b/i.test([e.name, label(e), e.getAttribute('role')].join(' ')) && !e.form?.querySelector('textarea') ? 'search' : 'text' }
  if (r === 'tab') return 'tab'; if (r === 'checkbox') return 'tick'; if (r === 'switch') return 'switch'; if (r === 'radio') return 'radio';
  if (t === 'A' && e.href) return 'link'; return 'button';
};
const value = (e) => isSecret(e) ? (e.value ? '(hidden)' : '') : e.tagName === 'SELECT' ? e.selectedOptions[0]?.text || '' : /^(checkbox|radio)$/.test(e.type) ? (e.checked ? 'yes' : '') : e.isContentEditable ? e.innerText : e.value ?? '';
const EDITABLE = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]),textarea,select,[contenteditable=""],[contenteditable=true],[role=textbox]';
const CONTROLS = 'a[href],button,summary,' + EDITABLE + ',input[type=submit],input[type=button],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[role=radio],[role=combobox]';
const every = (root, sel, out = []) => { for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) every(e.shadowRoot, sel, out) } return out };
`

/**
 * The extension cuts an answer off at about a thousand characters, so the whole
 * is kept in the page and collected in parts: `length|part`, then partScript.
 */
export const PART = 900
const wrap = (body, arg) =>
  `await (async (arg) => { let out; try { out = JSON.parse(await (async () => { ${COMMON}\n${body} })()) } catch (e) { out = { failed: String(e && e.message || e) } } window.__jarvisOut = JSON.stringify(out); return window.__jarvisOut.length + '|' + window.__jarvisOut.slice(0, ${PART}) })(${JSON.stringify(arg ?? null)})`
export const partScript = (n) => `'+|' + (window.__jarvisOut || '').slice(${n * PART}, ${(n + 1) * PART})`

export const lookScript = (arg) =>
  wrap(
    String.raw`
const modal = [...document.querySelectorAll('[aria-modal=true],dialog[open]')].filter(shown).pop();
const root = modal || document;
let all = every(root, CONTROLS).filter((e) => shown(e) && !e.disabled && !(e.parentElement?.closest('a[href],button') && !e.matches(EDITABLE)));
const near = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight };
if (all.length > arg.max) { const first = new Set([...all.filter(near), ...all.filter((e) => !near(e))].slice(0, arg.max)); all = all.filter((e) => first.has(e)) }
const book = (window.__jarvis ||= { ids: new WeakMap(), at: new Map(), last: 0 });
const number = (e) => { let n = book.ids.get(e); if (!n) { n = ++book.last; book.ids.set(e, n); book.at.set(n, new WeakRef(e)) } return n };
const items = all.map((e) => { const k = kind(e), v = tidy(value(e), 160); const o = { n: number(e), k, l: label(e) }; if (v && !['link', 'button', 'tab'].includes(k)) o.v = v; if (k === 'choice') o.o = [...e.options].slice(0, 20).map((x) => tidy(x.text, 40)); if (e.getAttribute('aria-expanded')) o.x = e.getAttribute('aria-expanded'); return o });
const main = modal || document.querySelector('main,[role=main],article') || document.body;
return JSON.stringify({ url: bare(location.href), title: tidy(document.title, 120), modal: !!modal, items, text: (main.innerText || '').replace(/\n\s*\n+/g, '\n').trim().slice(0, arg.text), ready: document.readyState });`,
    arg,
  )

/** Accept a cookie pop-up the page itself holds, or say that a frame holds one. */
export const cookieScript = () =>
  wrap(
    COOKIE_JS +
      String.raw`
const host = location.hostname;
const yes = every(document, 'button,a,[role=button],input[type=button],input[type=submit]').filter((e) => shown(e) && !e.disabled && isCookieYes(e));
// "Accept all" before plain "Accept", and either before "OK".
const rank = (e) => { const l = label(e); return (/(all|everything)/i.test(l) ? 0 : 2) + (sayYes.test(l) ? 0 : 4) };
const pick = yes.sort((a, b) => rank(a) - rank(b))[0];
if (pick) { pick.click(); return JSON.stringify({ host, pressed: label(pick) }) }
const big = (e) => { const r = e.getBoundingClientRect(); return r.width > 200 && r.height > 60 && r.bottom > 0 && r.top < innerHeight };
const frame = every(document, 'iframe').some((e) => shown(e) && big(e) && frames.test([e.id, e.name, e.title, e.src, e.className].join(' ')) && !/recaptcha|captcha/i.test(e.src));
// A box shut to the page's own code, but known by its name.
const shut = [...document.querySelectorAll('*')].some((e) => e.tagName.includes('-') && !e.shadowRoot && frames.test(e.tagName + ' ' + e.id) && shown(e) && big(e));
if (frame || shut) return JSON.stringify({ host, frame: true });
let coming = false;
if (typeof window.__tcfapi === 'function') coming = await new Promise((done) => { setTimeout(() => done(true), 150); try { window.__tcfapi('getTCData', 2, (d) => done(!(d && (d.eventStatus === 'tcloaded' || d.eventStatus === 'useractioncomplete')))) } catch { done(true) } });
else coming = document.readyState !== 'complete' || [...document.scripts].some((s) => /onetrust|cookielaw|cookiebot|didomi|usercentrics|trustarc|quantcast|sourcepoint|sp-prod|privacy-mgmt|cookieyes|iubenda|osano|consent/i.test(s.src));
if (coming && document.readyState === 'complete') { window.__jarvisCookies ||= Date.now(); coming = typeof window.__tcfapi === 'function' || Date.now() - window.__jarvisCookies < 2500 }
return JSON.stringify({ host, coming });`,
  )

const FIND = String.raw`
const e = window.__jarvis?.at.get(arg.n)?.deref(); if (!e || !e.isConnected) return JSON.stringify({ gone: true });
`

export const factsScript = (n) =>
  wrap(
    COOKIE_JS +
      FIND +
      String.raw`
e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 30));
const k = kind(e), form = e.form || e.closest('form');
const holds = (b) => every(b, EDITABLE).some((x) => shown(x) && tidy(value(x), 5));
let box = form || e.closest('[role=dialog],dialog,[aria-modal=true]');
const chips = (b) => [...b.querySelectorAll('[email],[data-hovercard-id*="@"]')].filter(shown);
// No form to go by: take the nearest surroundings with something written in
// them, then widen until whoever it is addressed to is in as well.
if (!box) { let near = null; for (let p = e.parentElement, i = 0; p && p !== document.documentElement && i < 40; p = p.parentElement, i++) { if (!holds(p)) continue; near ||= p; if (chips(p).length) { near = p; break } } box = near }
const fields = box ? every(box, EDITABLE).filter((x) => shown(x) && x !== null) : [];
const people = box ? [...new Set(chips(box).map((x) => x.getAttribute('email') || x.getAttribute('data-hovercard-id')))].slice(0, 30) : [];
const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + Math.min(r.height / 2, 200);
let top = document.elementFromPoint(x, y); while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
if (k === 'link' && e.target && e.target !== '_self') e.target = '_self';
return JSON.stringify({ host: location.hostname, path: location.pathname, title: tidy(document.title, 120), kind: k, label: label(e), cookie: isCookieYes(e), name: tidy(e.name || e.id, 60), secret: isSecret(e), href: k === 'link' ? bare(e.href).slice(0, 300) : undefined, hrefChanges: k === 'link' && changes.test((new URL(e.href).pathname.length < 60 ? new URL(e.href).pathname : '').concat(' ', new URL(e.href).search.slice(0, 200)).replace(/[-_/.?=&+%]+/g, ' ')), download: k === 'link' && e.hasAttribute('download'),
  submits: !!form && (e.type === 'submit' || (e.tagName === 'BUTTON' && !e.getAttribute('type'))), expands: e.hasAttribute('aria-expanded') || e.tagName === 'SUMMARY' || !!e.getAttribute('aria-haspopup'), people,
  form: box ? { action: form ? bare(form.getAttribute('action') || '') : '', search: !!form && (form.getAttribute('role') === 'search' || (fields.length > 0 && fields.every((f) => ['search', 'choice'].includes(kind(f))) && fields.some((f) => kind(f) === 'search'))), canSubmit: !!form && !!form.querySelector('button:not([type=button]),input[type=submit]'), secretFilled: fields.some((f) => isSecret(f) && f.value), fields: fields.map((f) => [label(f) || 'Text', tidyLines(value(f))]).filter(([, v]) => v).slice(0, 25) } : null,
  x, y, covered: !(top && (e === top || e.contains(top) || top.contains(e))) });
function tidyLines(s) { return String(s).replace(/[ \t]+/g, ' ').trim().slice(0, 4000) }`,
    { n },
  )

export const fillScript = (n, value) =>
  wrap(
    FIND +
      String.raw`
const v = arg.value; e.focus();
if (e.tagName === 'SELECT') { const o = [...e.options].find((o) => tidy(o.text, 200).toLowerCase() === String(v).toLowerCase()) || [...e.options].find((o) => tidy(o.text, 200).toLowerCase().includes(String(v).toLowerCase())); if (!o) return JSON.stringify({ failed: 'there is no such choice' }); e.value = o.value }
else if (e.isContentEditable) { const s = getSelection(); s.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(e); s.addRange(r); document.execCommand('insertText', false, String(v)) }
else if (/^(INPUT|TEXTAREA)$/.test(e.tagName)) { const P = e.tagName === 'INPUT' ? HTMLInputElement : HTMLTextAreaElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, String(v)) }
else return JSON.stringify({ failed: 'that is not something to type in' });
e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 30));
return JSON.stringify({ value: tidy(value(e), 200) });`,
    { n, value },
  )

/** Listen for a press on this control, to tell one that arrived from one that did not. */
export const expectScript = (n) =>
  wrap(
    FIND +
      String.raw`
const w = (window.__jarvisPress = { n: arg.n, hit: false });
const heard = (ev) => { if (ev.composedPath().includes(e) || e.contains(ev.target) || (ev.type === 'keydown' && ev.key === 'Enter')) w.hit = true };
for (const t of ['pointerdown', 'mousedown', 'click', 'keydown']) addEventListener(t, heard, { capture: true, passive: true });
setTimeout(() => { for (const t of ['pointerdown', 'mousedown', 'click', 'keydown']) removeEventListener(t, heard, { capture: true }) }, 4000);
const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 200) });`,
    { n },
  )
/** Whether it arrived. `press` has the page press it itself, as the last resort. */
export const arrivedScript = (n, press = false) =>
  wrap(
    String.raw`
const w = window.__jarvisPress; if (!w || w.n !== arg.n) return JSON.stringify({ hit: true });
if (!w.hit && arg.press) { const e = window.__jarvis?.at.get(arg.n)?.deref(); if (e?.isConnected) { e.click(); w.hit = true } }
return JSON.stringify({ hit: w.hit });`,
    { n, press },
  )

export const focusScript = (n) => wrap(FIND + `e.focus(); return JSON.stringify({ ok: document.activeElement === e || e.contains(document.activeElement) });`, { n })
/** Where the tab is. `old` says it is still the page `mark` was left on. */
export const whereScript = (mark = false) =>
  wrap(`const old = !!window.__jarvisOld; if (arg) window.__jarvisOld = true; const boxes = !!document.querySelector('input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=password],input[type=number]'); return JSON.stringify({ ready: document.readyState, old, boxes });`, mark)

/**
 * How a Claude chat stands: working, answered, or asking to be allowed
 * something. Only looks. It keeps its answer apart from `look`'s, because it
 * runs by itself, perhaps in the middle of something else on the page.
 */
export const chatScript = () =>
  `(() => { let out; try {
  const all = (s) => [...document.querySelectorAll(s)];
  const names = all('button').filter((b) => b.getClientRects().length).map((b) => (b.getAttribute('aria-label') || b.innerText || '').replace(/\\s+/g, ' ').trim());
  const rows = all('[data-testid=user-message],[data-testid=assistant-message]');
  const last = rows.at(-1), users = all('[data-testid=user-message]'), theirs = all('[data-testid=assistant-message]');
  const words = (e) => (e ? e.innerText : '');
  out = { url: location.origin + location.pathname, title: document.title, ready: document.readyState,
    busy: names.some((l) => /^stop( response| generating| claude)?$/i.test(l)) || all('[data-is-streaming=true]').length > 0,
    asks: names.filter((l) => /^(yes, )?(always )?(allow|deny|approve|reject)\\b/i.test(l)).slice(0, 6),
    prompt: words(users.at(-1)).slice(0, 600), rows: rows.length, answered: Boolean(last && last === theirs.at(-1)), reply: last === theirs.at(-1) ? words(last).slice(-16000) : '',
    trouble: all('[role=alert],[data-testid=failed-send-status-region]').map(words).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 200) };
  } catch (e) { out = { failed: String(e && e.message || e) } } window.__jarvisSeen = JSON.stringify(out); return window.__jarvisSeen.length + '|' + window.__jarvisSeen.slice(0, ${PART}) })()`
export const chatPartScript = (n) => `'+|' + (window.__jarvisSeen || '').slice(${n * PART}, ${(n + 1) * PART})`
