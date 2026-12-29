import test from 'node:test'
import assert from 'node:assert/strict'
import { actionsIn } from '../bridge/mac-words.mjs'
import { createProfiles, matchProfile, profileOf, profilesIn } from '../bridge/profiles.mjs'

const state = { profile: { info_cache: {
  Default: { name: 'Personal', gaia_given_name: 'Sam', user_name: 'sam@example.com' },
  'Profile 1': { name: 'Work' },
  'Profile 2': { name: 'morninglight.co.uk', gaia_given_name: 'Sam', user_name: 's@morninglight.co.uk' },
  'Profile 3': { name: 'harbourworks-c.com', gaia_given_name: 'Harbour', user_name: 'x@harbourworks-c.com' },
  '../evil': { name: 'Evil' },
} } }
const all = profilesIn(state), dirs = (s) => matchProfile(s, all).map((p) => p.dir)
const apps = ['Google Chrome', 'Notes', 'Spotify'], says = (t) => actionsIn(t, apps, (n) => matchProfile(n, all).length > 0)

test('profiles are matched by what people call them', () => {
  assert.equal(all.length, 4)
  assert.equal(all[0].label, 'Sam (Personal)'); assert.equal(all[1].label, 'Work'); assert.equal(all[3].spoken, 'Harbour')
  for (const [s, d] of Object.entries({ personal: 'Default', 'my Work profile': 'Profile 1', 'morning light': 'Profile 2', harbour: 'Profile 3', harbor: 'Profile 3', 'Harbour Works': 'Profile 3', 'morning lite': 'Profile 2' })) assert.deepEqual(dirs(s), [d], s)
  for (const s of ['', 'my profile', 'linkedin', 'evil', 'banana']) assert.deepEqual(dirs(s), [], s)
})
test('the ways of asking, with and without a screen', () => {
  const p = (profile, o = {}) => [{ do: 'profile', profile, ...o }]
  for (const [t, want] of [
    ['Jarvis, open Chrome in my personal profile.', p('personal')],
    ['Open Chrome in my personal profile on the ASUS.', p('personal', { to: 'asus' })],
    ['Open Chrome on the bigger screen in my work profile', p('work', { to: 'bigger screen' })],
    ['Open Google Chrome with the Harbour profile on my MacBook', p('harbour', { to: 'macbook' })],
    ['Switch to my work profile.', p('work')],
    ['Switch Chrome to my personal profile', p('personal')],
    ['Switch Chrome profile to work', p('work')],
    ['Open my personal Chrome profile on the other screen', p('personal', { to: 'other screen' })],
    ['Open a new Chrome window in my work profile', p('work', { fresh: true })],
    ['Open Chrome in work', p('work')],
    ['Open my personal Chrome', p('personal')],
    ['Open Chrome in my banana profile', p('banana')],
    ['Open Chrome in my personal profile and move it to the ASUS', p('personal', { to: 'asus' })],
    ['Which Chrome profiles do I have?', [{ do: 'profile', act: 'which' }]],
    ['Which profile is Chrome in?', [{ do: 'profile', act: 'which' }]],
  ]) assert.deepEqual(says(t), want, t)
})
test('other things keep their meaning', () => {
  for (const t of ['Open my LinkedIn profile', 'Show me his profile', 'Open the Gmail tab in Chrome', 'Open Chrome', 'Open Chrome on the ASUS', 'Move Chrome to the bigger screen', 'Open YouTube in Chrome', 'Delete my work profile', 'Open Chrome and go to the news']) assert.notEqual(says(t)?.[0]?.do, 'profile', t)
})
test('a title says whose window it is', () => {
  assert.equal(profileOf('New tab - Google Chrome – Sam (Personal)', all).dir, 'Default')
  assert.equal(profileOf('Work – Personal', all), null)
  assert.equal(profileOf("Who's using Chrome?", all), null)
})

/** A made-up Chrome. `lands` is the profile that really comes up. */
function chrome({ open = [], lands, tick = true, screen } = {}) {
  let wins = [...open]
  const ran = [], title = (d) => `New tab - Google Chrome – ${all.find((p) => p.dir === d).label}`
  const ask = async (q) => {
    if (q.raise !== undefined) wins = [wins[q.raise], ...wins.filter((_, i) => i !== q.raise)]
    return { windows: wins.map(title), menu: all.map((p) => ({ title: p.label, on: tick && p.dir === wins[0] })) }
  }
  const c = createProfiles({ read: async () => all, tries: 2, make: () => ({ ask, stop() {} }), sh: async (_, a) => { ran.push(a[3]); wins = [lands ?? a[3].split('=')[1], ...wins] }, place: { window: async () => screen ?? { shown: 'Moved Google Chrome to the ASUS screen.' } } })
  return { ...c, ran }
}
test('it opens, or switches, and says which it really was', async () => {
  const a = chrome({ open: ['Profile 1'] })
  assert.equal((await a.open({ profile: 'personal', to: 'asus' })).said, 'Your Personal profile is open on the ASUS screen, sir.')
  assert.deepEqual(a.ran, ['--profile-directory=Default'])
  const b = chrome({ open: ['Profile 1', 'Default'] })
  assert.match((await b.open({ profile: 'personal' })).shown, /^Switched to/); assert.equal(b.ran.length, 0)
  const c = chrome({ open: ['Default'] })
  assert.match((await c.open({ profile: 'personal', fresh: true })).shown, /^Opened/); assert.equal(c.ran.length, 1)
})
test('it never claims what it could not see', async () => {
  for (const o of [{ lands: 'Profile 1' }, { tick: false }]) { const r = await chrome(o).open({ profile: 'personal' }); assert.ok(r.failed); assert.match(r.said, /cannot confirm/) }
  const r = await chrome({ screen: { failed: true, shown: 'x', said: 'Which screen, sir?' } }).open({ profile: 'work', to: 'attic' })
  assert.ok(r.failed); assert.match(r.said, /Which screen/)
  const n = chrome(); assert.match((await n.open({ profile: 'banana' })).said, /no profile called banana/); assert.equal(n.ran.length, 0)
})
