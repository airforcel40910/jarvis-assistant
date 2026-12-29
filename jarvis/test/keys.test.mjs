import test from 'node:test'
import assert from 'node:assert/strict'
import { appServer, scrolling } from '../bridge/apps.mjs'
import { keyVerdict, shortcut, typeVerdict } from '../bridge/keys.mjs'

const press = (said, f = {}, label = '') => keyVerdict(shortcut(said), { host: 'Adobe Acrobat', kind: 'spot', form: {}, ...f }, { known: true, label }).go
const type = (words, f = {}) => typeVerdict({ host: 'Notes', kind: 'text', label: '', form: {}, ...f }, words).go

test('keys, however they are said', () => {
  const is = (s, key, mods = [], times = 1) => { const k = shortcut(s); assert.deepEqual([k.key, k.mods, k.times], [key, mods, times], s) }
  is('cmd+shift+n', 'n', ['shift', 'command']); is('Command Shift N', 'n', ['shift', 'command']); is('⌘⇧N', 'n', ['shift', 'command']); is('cmd-f', 'f', ['command'])
  is('page down x3', 'page down', [], 3); is('Page Down', 'page down'); is('down 5 times', 'down', [], 5); is('Enter', 'return'); is('esc', 'escape'); is('backspace', 'delete'); is('forward delete', 'forward delete')
  is('ctrl+option+left', 'left', ['control', 'option']); is('cmd++', '=', ['command']); is('cmd+plus', '=', ['command']); is('cmd+-', '-', ['command']); is('f5', 'f5'); is('left arrow', 'left')
  for (const s of ['', 'cmd', 'cmd+a+b', 'banana']) assert.throws(() => shortcut(s), /one key/, s)
})
test('a shortcut is judged by what it does', () => {
  for (const [k, l] of [['cmd+shift+n', 'Go to page...'], ['cmd+f', 'Find...'], ['cmd+c', 'Copy'], ['cmd+=', 'Zoom In']]) assert.equal(press(k, {}, l), 'yes', l)
  // The same letters elsewhere do something else.
  for (const [k, l] of [['cmd+shift+n', 'Send'], ['cmd+s', 'Save'], ['cmd+shift+s', 'Save As...'], ['cmd+p', 'Print...'], ['cmd+delete', 'Move to Bin'], ['cmd+q', 'Quit Acrobat'], ['cmd+v', 'Paste'], ['down', 'Archive']]) assert.equal(press(k, {}, l), 'ask', l)
  assert.equal(press('cmd+b', {}, 'Buy now'), 'never')
})
test('moving about is free; confirming, deleting and the unknown are asked about', () => {
  for (const k of ['page down x3', 'home', 'end', 'down', 'shift+left', 'escape', 'tab', 'cmd+c', 'cmd+f']) assert.equal(press(k), 'yes', k)
  for (const k of ['return', 'cmd+return', 'delete', 'forward delete', 'space', 'cmd+j', 'cmd+shift+d', 'f5', 'cmd+down', 'option+up', 'x']) assert.equal(press(k), 'ask', k)
  assert.equal(press('down', { role: 'AXSlider' }), 'ask')
  for (const k of ['cmd+space', 'cmd+tab', 'ctrl+cmd+q', 'cmd+shift+4']) assert.equal(press(k), 'never', k)
})
test('Return is free only in a search or a box that just goes somewhere', () => {
  assert.equal(press('return', { kind: 'search' }), 'yes')
  assert.equal(press('return', { kind: 'text', dialog: true, path: 'Go To Page' }), 'yes')
  assert.equal(press('return', { kind: 'text', dialog: false, path: 'Go To Page' }), 'ask', 'a document may be called anything')
  assert.equal(press('return', { host: 'WhatsApp', kind: 'text', dialog: true, path: 'Go To Page' }), 'ask')
  assert.equal(press('return', { kind: 'text', dialog: true, path: 'Save As' }), 'ask')
})
test('passwords, cards and closed apps stay closed to the keyboard', () => {
  for (const f of [{ locked: true }, { secret: true }, { form: { secretFilled: true } }]) {
    for (const k of ['return', 'a', 'space', 'cmd+v', 'delete']) assert.equal(press(k, f), 'never', `${k} ${JSON.stringify(f)}`)
    assert.equal(type('hello', f), 'never')
  }
  assert.equal(type('hunter2', { label: 'Password' }), 'never')
  assert.equal(type('4111 1111 1111 1111'), 'never')
  for (const host of ['Passwords', 'Ledger Live', 'Terminal', 'Google Chrome']) { assert.equal(type('x', { host }), 'never', host); assert.equal(press('down', { host }), 'never', host) }
  for (const k of ['down', 'page down', 'tab', 'escape']) { assert.equal(press(k, { host: 'System Settings' }), 'yes', k); assert.equal(press(k, { host: 'NordVPN' }), 'ask', k) }
  for (const [k, o] of [['down', { role: 'AXSlider' }], ['down', { role: 'AXRadioGroup' }], ['space', {}], ['return', {}]]) assert.equal(press(k, { host: 'System Settings', ...o }), 'ask', k)
})
test('in Claude no key can answer what Claude is asking', () => {
  for (const k of ['return', 'y', '1', 'tab', 'shift+tab', 'down', 'escape', 'space', 'cmd+return']) assert.equal(press(k, { host: 'Claude', waiting: false }), 'never', k)
  assert.equal(press('page down', { host: 'Claude', waiting: false }), 'yes')
})
test('typing: into a box is free, over something or into nowhere is asked about', () => {
  assert.equal(type('hello'), 'yes')
  assert.equal(type('hello', { selected: 12 }), 'ask')
  assert.equal(type('e', { kind: 'spot' }), 'ask')
  assert.equal(type('16', { kind: 'text', selected: 1, dialog: true, path: 'Go To Page' }), 'yes')
})
test('scrolling sideways, a little, and over a place', () => {
  assert.deepEqual(scrolling({ value: 'left 2' }), { to: 'left', times: 2 })
  assert.deepEqual(scrolling({ value: 'down a little' }), { to: 'down', n: undefined, place: undefined, times: 1, part: 0.25 })
  assert.deepEqual(scrolling({ value: 'down 3 at 20%, 50%' }), { to: 'down', x: 20, y: 50, times: 3 })
  assert.equal(scrolling({ value: 'down left' }).place, 'side')
})

function made({ focus = {}, label = '', answer = 'no', said = '', pic: shot, raw = false, move = false, app = 'Adobe Acrobat' } = {}) {
  let pic = { failed: 'x' }
  const log = [], asked = []
  let looks = 0
  const helper = { stop: () => log.push({ do: 'stop' }), ask: async (q) => {
    log.push(q)
    const f = { n: 1, host: app, kind: 'spot', label: '', path: 'Doc', form: { fields: [] }, waiting: false, ...focus }
    switch (q.do) {
      case 'trusted': return { trusted: true }
      case 'apps': return { apps: ['Adobe Acrobat', 'Clock', 'WhatsApp', 'Terminal', 'Passwords'], front: app }
      case 'look': return { url: app, title: 'Doc', items: [{ n: 1, k: 'button', l: '' }], text: '' }
      case 'focus': return { ...f, n: move && looks++ ? 2 : 1 }
      case 'facts': return f
      case 'shortcut': return { known: true, label, way: label && `File > ${label}` }
      case 'menu': return { n: 1, way: q.path.join(' > ') }
      case 'picture': return pic ?? { denied: true }
      case 'spot': return { n: 1, x: 5, y: 5 }
      default: return { ok: true, seen: true }
    }
  } }
  const s = appServer({ guard: { last: () => said, recent: () => said, spend: () => true }, confirm: async (p) => { asked.push(p); return { answer } }, installed: () => [], helper })
  const T = s.instance._registeredTools
  return { log, asked, run: async (...steps) => { if (!raw && !asked.read) { asked.read = true; await T.app_look.handler({ app }, {}); pic = shot }; return T.app_do.handler({ app, steps }, {}) }, did: (k) => log.filter((q) => q.do === k) }
}
const words = (r) => r.content[0].text
test('nothing is pressed or typed until they say yes', async () => {
  for (const [step, does] of [[{ do: 'key', value: 'cmd+s' }, 'keys'], [{ do: 'type', value: 'hi' }, 'type']]) {
    const no = made({ label: 'Save' }); assert.match(words(await no.run(step)), /NOT been done/); assert.equal(no.did(does).length, 0); assert.equal(no.asked.length, 1)
    const yes = made({ label: 'Save', answer: 'yes' }); await yes.run(step); assert.equal(yes.did(does).length, 1)
  }
  const s = made({ label: 'Save' }); await s.run({ do: 'key', value: 'cmd+s' })
  assert.deepEqual(s.asked[0].rows[0], ['Does', 'File > Save'])
})
test('if the cursor moved while they were deciding, nothing is pressed', async () => {
  const m = made({ label: 'Save', answer: 'yes', move: true })
  assert.match(words(await m.run({ do: 'key', value: 'cmd+s' })), /cursor moved/); assert.equal(m.did('keys').length, 0)
})
test('Return in a chat is a message: shown with whose it is, and once ordered not asked twice', async () => {
  const focus = { kind: 'text', chat: 'Mark', value: 'on my way', form: { fields: [['Message', 'on my way']] } }
  const m = made({ app: 'WhatsApp', focus }); await m.run({ do: 'key', value: 'return' })
  assert.equal(m.asked[0].title, 'Send this message'); assert.equal(m.did('keys').length, 0)
  const o = made({ app: 'WhatsApp', focus, said: 'Tell Mark on my way and send it' }); await o.run({ do: 'key', value: 'return' })
  assert.equal(o.asked.length, 0); assert.equal(o.did('keys').length, 1)
})
test('Terminal and closed apps take no keys at all', async () => {
  for (const app of ['Terminal', 'Passwords']) for (const step of [{ do: 'key', value: 'return' }, { do: 'type', value: 'ls' }]) {
    const m = made({ app, answer: 'yes' }); assert.equal((await m.run(step)).isError, true); assert.equal(m.did('keys').length + m.did('type').length, 0, app)
  }
})
test('a menu with no way to it says so, and one given in the wrong place still works', async () => {
  assert.match(words(await made().run({ do: 'menu' })), /menu needs the way/)
  const m = made({ focus: { kind: 'button', label: 'Go to page...' } })
  assert.match(words(await m.run({ do: 'menu', on: 'View → Go to page' })), /chose View > Go to page/); assert.deepEqual(m.did('menu')[0].path, ['View', 'Go to page'])
})
test('a window that names nothing is shown as a picture, and aimed at by it', async () => {
  const m = made({ pic: { data: 'AAAA', w: 1000, h: 500 } })
  assert.match(words(await m.run({ do: 'click', value: '500, 250 px' })), /no picture of that window/)
  const r = await m.run({ do: 'click', value: '500, 250 px', about: 'the Print button' })
  assert.equal(r.content[1].type, 'image'); assert.deepEqual([m.did('spot')[0].x, m.did('spot')[0].y], [50, 50])
  assert.deepEqual(m.asked[0].rows[0], ['Looks to me like', 'the Print button'])
  assert.match(words(await m.run({ do: 'click', value: '5000, 250 px' })), /outside the picture/)
  assert.match(words(await made().run({ do: 'key', value: 'page down' })), /cannot see this window yet/)
})

test('a window he has not read is read before it is clicked or typed into', async () => {
  for (const step of [{ do: 'type', value: 'hi' }, { do: 'click', value: '50%, 50%' }, { do: 'click', on: '20, 30 px' }]) {
    const m = made({ raw: true, answer: 'yes' })
    assert.match(words(await m.run(step)), /Nothing has been done yet/); assert.equal(m.did('type').length + m.did('mouse').length, 0)
    if (step.on) continue
    await m.run(step); assert.equal(m.did('type').length + m.did('mouse').length, 1, 'the second time it is known')
  }
  const m = made({ raw: true, label: 'Go to page...' }); await m.run({ do: 'key', value: 'cmd+shift+n' }); assert.equal(m.did('keys').length, 1, 'a shortcut is looked up in the menus as it is')
})
test('dials: free in Clock and the like, asked about where they change something', async () => {
  const dial = { kind: 'dial', label: 'Timer hours', value: '0 hours' }
  const c = made({ app: 'Clock', focus: dial }); assert.match(words(await c.run({ do: 'fill', on: 1, value: '1' })), /which now says/); assert.equal(c.asked.length, 0)
  const o = made({ focus: { ...dial, label: 'Brightness', value: '20' } }); await o.run({ do: 'fill', on: 1, value: '90' })
  assert.deepEqual(o.asked[0].rows, [['Now', '20'], ['To', '90']]); assert.equal(o.did('fill').length, 0)
  assert.equal(type('1', { host: 'Clock', kind: 'dial' }), 'yes'); assert.equal(type('1', { kind: 'dial' }), 'ask')
  assert.equal(type('1', { host: 'Clock', kind: 'dial', locked: true }), 'never')
})
