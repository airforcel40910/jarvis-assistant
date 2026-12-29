import test from 'node:test'
import assert from 'node:assert/strict'
import { actionsIn } from '../bridge/mac-words.mjs'
import { createScreens, pick } from '../bridge/screens.mjs'

const mac = { id: 1, name: 'Built-in Retina Display', builtin: true, x: 0, y: 0, w: 1728, h: 1117 }
const asus = { id: 2, name: 'ASUS VG289Q1A', builtin: false, x: 1728, y: -265, w: 2560, h: 1440 }
const both = [mac, asus]
const apps = ['Google Chrome', 'Spotify', 'Notes', 'WhatsApp', 'Music']
const only = (t) => { const a = actionsIn(t, apps); return a?.length === 1 ? a[0] : a }

test('names people give a screen', () => {
  for (const s of ['ASUS', 'the asus screen', 'a sus', 'Assas', 'a-sus', 'Aces', 'Azus', 'Asos', 'Aesus', 'a Seuss', 'the bigger a sus screen', 'bigger', 'the bigger screen', 'big', 'external monitor', 'monitor', 'second screen', 'right', 'ASUS VG289Q1A']) assert.equal(pick(s, both, 1)?.id, 2, s)
  for (const s of ['MacBook', "macbook's screen", 'laptop screen', 'built-in display', 'smaller screen', 'main screen', 'left', 'the mac screen']) assert.equal(pick(s, both, 2)?.id, 1, s)
  assert.equal(pick('other', both, 1).id, 2)
  assert.equal(pick('other', both, 2).id, 1)
  for (const s of ['samsung', 'kitchen screen', 'other']) assert.equal(pick(s, [...both, { ...asus, id: 3, name: 'Dell' }], 1), null, s)
})
test('ways of asking for a window to be moved', () => {
  for (const t of ['Jarvis, move Chrome to the ASUS.', 'Move Google Chrome over to my ASUS screen please', 'Put the Chrome window on the asus', 'Could you send Chrome to the ASUS display?', 'Jarvis, move Chrome to the Assas.', 'Move Chrome to the Aces screen.', 'Move Chrome to the A-Sus.']) {
    const a = only(t); assert.equal(a?.do, 'place', t); assert.equal(a.app, 'Google Chrome', t); assert.equal(pick(a.to, both, 1).id, 2, t)
  }
  assert.deepEqual(only('Move this window to the other screen'), { do: 'place', app: null, it: false, to: 'other screen' })
  assert.deepEqual(only('Move it back to the MacBook'), { do: 'place', app: null, it: true, to: 'macbook' })
  assert.deepEqual(only('Move all my Chrome windows to the bigger screen'), { do: 'place', app: 'Google Chrome', all: true, to: 'bigger screen' })
  assert.deepEqual(only('Open Google Chrome on my bigger ASUS screen'), { do: 'app', name: 'Google Chrome', to: 'bigger asus screen' })
  assert.deepEqual(actionsIn('Open Google Chrome and move it to the bigger screen', apps), [{ do: 'app', name: 'Google Chrome' }, { do: 'place', app: null, it: true, to: 'bigger screen' }])
})
test('and a single tab', () => {
  assert.deepEqual(only('Move this tab to the ASUS'), { do: 'place', tab: 'this', to: 'asus' })
  assert.deepEqual(only('Move the Gmail tab to the bigger screen'), { do: 'place', tab: 'gmail', to: 'bigger screen' })
  assert.equal(only('Move the other tabs to the ASUS'), null)
})
test('other sentences are left alone', () => {
  for (const t of ['Move this to the bin', 'Send this to Luca', 'Move my meeting to Tuesday', 'Put it on the calendar', 'Send Chrome to the kitchen screen']) assert.equal(only(t), null, t)
  assert.equal(only('Open Chrome').to, undefined)
  assert.equal(only('Turn the volume to 40%').do, 'volume')
  assert.equal(only('Switch to the Gmail tab').do, 'tab')
})

const fake = (place, tab = {}) => {
  const asked = []
  let alone = tab.alone ?? true, at = { x: 800, y: 500 }
  const hands = () => ({ stop() {}, async ask(q) {
    asked.push(q.do)
    if (q.do === 'screens') return { screens: both, app: q.app || 'Notes', on: 1 }
    if (q.do === 'menu') return { n: 9 }
    if (q.do === 'press') return ((alone = true), {})
    if (place.moved && !tab.stuck) at = { x: 3000, y: 400 }
    return { of: 1, ...place }
  } })
  return { asked, s: createScreens(hands, { show: async () => {}, where: async () => ({ alone, ...at }) }) }
}
test('it says a window moved only when it did', async () => {
  assert.match((await fake({ moved: 1 }).s.window({ app: 'Notes', to: 'asus' })).shown, /^Moved Notes to the ASUS screen/)
  assert.equal((await fake({ moved: 0, why: 'it would not move' }).s.window({ app: 'Notes', to: 'asus' })).failed, true)
  assert.match((await fake({ moved: 1 }).s.window({ app: 'Notes', to: 'samsung' })).said, /Which screen/)
})
test('a tab among others is let out first, and checked with Chrome', async () => {
  const a = fake({ moved: 1 }, { alone: false })
  assert.match((await a.s.tab({ tab: '7', title: 'Mail', to: 'asus' })).shown, /^Moved Mail/)
  assert.deepEqual(a.asked, ['screens', 'menu', 'press', 'place'])
  assert.deepEqual(fake({ moved: 1 }).asked, [])
  assert.equal((await fake({ moved: 1 }, { stuck: true }).s.tab({ tab: '7', title: 'Mail', to: 'asus' })).failed, true)
})
