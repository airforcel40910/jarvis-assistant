import test from 'node:test'
import assert from 'node:assert/strict'
import { actionsIn } from '../bridge/mac-words.mjs'
import { createTabs, match } from '../bridge/tabs.mjs'

const apps = ['Google Chrome', 'Notes', 'Spotify']
const T = [
  { id: '1', title: 'Inbox', url: 'https://mail.google.com/x', win: 0, on: false, at: 1 },
  { id: '2', title: 'Cats on YouTube', url: 'https://www.youtube.com/a', win: 0, on: true, at: 2 },
  { id: '3', title: 'How YouTube works', url: 'https://www.bbc.co.uk/b', win: 0, on: false, at: 3 },
  { id: '4', title: 'My board', url: 'https://app.clickup.com/c', win: 1, on: true, at: 1 },
]
const ids = (w) => match(w, T).map((t) => t.id).join()

test('tab commands are understood', () => {
  const is = (said, want) => assert.deepEqual(actionsIn(said, apps), want && [want], said)
  for (const s of ['Jarvis, close this tab.', 'Close the tab', 'close that tab please', 'Close the current tab', 'close tab']) is(s, { do: 'tab', act: 'close', which: 'this' })
  for (const s of ['Open a new tab', 'new tab', 'Open a new Chrome tab', 'open another new tab in Google Chrome']) is(s, { do: 'tab', act: 'new' })
  is('Close the YouTube tab', { do: 'tab', act: 'close', which: 'youtube' })
  is('Close the second tab', { do: 'tab', act: 'close', which: 'second' })
  is('Switch to the ClickUp tab', { do: 'tab', act: 'show', which: 'clickup' })
  is('go to the next tab', { do: 'tab', act: 'show', which: 'next' })
  is('Reopen the last tab', { do: 'tab', act: 'back' })
  is('open YouTube in a new tab', { do: 'web', url: 'https://www.youtube.com', name: 'youtube' })
  is('close Chrome', { do: 'close', name: 'Google Chrome' })
})
test('closing several is never done on the spot', () => {
  for (const s of ['close all my tabs', 'close all tabs', 'close the other tab', 'close every tab', 'close two tabs', 'close the tabs']) assert.equal(actionsIn(s, apps), null, s)
})
test('the right tab is meant', () => {
  assert.equal(ids('this'), '2'); assert.equal(ids('next'), '3'); assert.equal(ids('previous'), '1')
  assert.equal(ids('last'), '3'); assert.equal(ids('first'), '1'); assert.equal(ids('ninth'), '')
  assert.equal(ids('youtube'), '2'); assert.equal(ids('click up'), '4'); assert.equal(ids('inbox'), '1'); assert.equal(ids('zebra'), '')
})
test('a closed tab can be brought back, one that stayed cannot', async () => {
  const t = createTabs(async (q) => ({ still: q.ids.filter((i) => i === '1') }))
  assert.deepEqual((await t.close([T[0], T[1]])).map((x) => x.id), ['1'])
  assert.equal(t.takeBack(), T[1].url); assert.equal(t.takeBack(), null)
})
