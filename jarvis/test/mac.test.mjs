import test from 'node:test'
import assert from 'node:assert/strict'
import { actionsIn } from '../bridge/mac-words.mjs'
import { openable } from '../bridge/mac.mjs'

const APPS = ['Spotify', 'Google Chrome', 'Notes', 'Calendar', 'Mail', 'zoom.us', 'System Settings', 'Visual Studio Code', 'Google Drive', 'ClickUp', 'WhatsApp', 'Finder']
const acts = (t) => actionsIn(t, APPS)

test('apps, by the names people use', () => {
  for (const [t, name] of Object.entries({ 'Jarvis, open Spotify.': 'Spotify', 'Could you open Chrome for me, please?': 'Google Chrome', 'Launch VS Code.': 'Visual Studio Code', 'Open Zoom.': 'zoom.us', 'Open the Notes app.': 'Notes', 'Open settings.': 'System Settings', 'Open Click Up.': 'ClickUp' }))
    assert.deepEqual(acts(t), [{ do: 'app', name }], t)
})
test('closing apps', () => {
  for (const [t, name] of Object.entries({ 'Close Spotify.': 'Spotify', 'Jarvis, quit Chrome, please.': 'Google Chrome', 'Close the Notes app.': 'Notes', 'Shut Zoom.': 'zoom.us', 'Close it.': null }))
    assert.deepEqual(acts(t), [{ do: 'close', name }], t)
  assert.deepEqual(acts('Close Spotify and Notes.'), [{ do: 'close', name: 'Spotify' }, { do: 'close', name: 'Notes' }])
  for (const t of ['Shut down.', 'Close all my apps.', 'Close the deal with Sarah.', 'How do I quit Chrome?', 'Close to home.']) assert.equal(acts(t), null, t)
})
test('web pages', () => {
  assert.equal(acts('Open YouTube.')[0].url, 'https://www.youtube.com')
  assert.equal(acts('Go to bbc.co.uk')[0].url, 'https://bbc.co.uk')
  assert.equal(acts('Open bbc dot co dot uk.')[0].url, 'https://bbc.co.uk')
  assert.equal(acts('Open my calendar.')[0].url, 'https://calendar.google.com')
  assert.equal(acts('Google the best pizza in London.')[0].url, 'https://www.google.com/search?q=the%20best%20pizza%20in%20london')
  assert.equal(acts('Search YouTube for guitar lessons.')[0].url, 'https://www.youtube.com/results?search_query=guitar%20lessons')
})
test('sound', () => {
  assert.deepEqual(acts('Turn it down.'), [{ do: 'volume', by: -12 }])
  assert.deepEqual(acts('Turn the volume up a little.'), [{ do: 'volume', by: 6 }])
  assert.deepEqual(acts('Set the volume to 40%.'), [{ do: 'volume', to: 40 }])
  assert.deepEqual(acts('Volume twenty five percent.'), [{ do: 'volume', to: 25 }])
  assert.deepEqual(acts('Mute.'), [{ do: 'mute', on: true }])
})
test('music', () => {
  for (const [t, what] of Object.entries({ 'Play some music.': 'play', 'Pause.': 'pause', 'Next song.': 'next', 'Skip this song, please.': 'next', "What's playing?": 'now', 'What song is this?': 'now' }))
    assert.deepEqual(acts(t), [{ do: 'music', what }], t)
})
test('two at once', () => {
  assert.deepEqual(acts('Open Spotify and turn the volume down.'), [{ do: 'app', name: 'Spotify' }, { do: 'volume', by: -12 }])
  assert.deepEqual(acts('Open Notes and Spotify.'), [{ do: 'app', name: 'Notes' }, { do: 'app', name: 'Spotify' }])
})
test('anything more goes to Claude', () => {
  for (const t of ['Open the email from Sarah.', 'How do I open Spotify?', 'Open the pod bay doors.', 'Play Bohemian Rhapsody.', 'What is Google Chrome?', 'Open Spotify and find me something relaxing.', "What's on my calendar?", 'Start a timer.', 'Next week, what have I got on?', 'Pause for a moment and tell me about Rome.', "What's this?", 'Google Drive search for the contract', 'Is the volume too high?', ''])
    assert.equal(acts(t), null, t)
})
test('only web addresses can be opened', () => {
  for (const u of ['https://example.com/a?b=c', 'spotify:search:queen']) assert.equal(openable(u), true, u)
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'x-apple.systempreferences:', 'spotify:track:1', 'https://a:b@example.com', '-a Terminal', 'ssh://host']) assert.equal(openable(u), false, u)
})

test('volume as a percentage, however it is put', () => {
  const v = (s) => { const a = actionsIn(s, ['Notes', 'Music']); return a && a.length === 1 && a[0].do === 'volume' ? (a[0].to ?? (a[0].by === undefined ? 'ask' : `by ${a[0].by}`)) : null }
  const all = {
    'Set the volume to 30%.': 30, 'Volume 30': 30, 'Volume to thirty percent': 30, 'Lower the volume to 20%': 20, 'Reduce the volume to 20 percent': 20,
    'Jarvis, bring the volume down to 40%.': 40, 'Decrease the volume to fifteen': 15, 'Increase the volume to 70%': 70, 'Raise the volume to 70': 70,
    'Turn it down to 25%': 25, 'Turn it up to 60 percent': 60, 'Go down to 30%': 30, 'Drop the volume to 10%': 10, 'Set my MacBook volume to 45%': 45,
    'Set the volume on my MacBook to 45%': 45, 'Make the volume 50 percent': 50, 'Turn the sound down to twenty-five percent': 25, 'Put the volume on 35%': 35,
    'Volume down by 10 percent': 'by -10', 'Turn it up by 5 percent': 'by 5', 'Lower the volume by 20%': 'by -20', 'Turn the volume down 20%': 20, 'What is the volume?': 'ask', "What's the volume at?": 'ask',
    'Set volume at 1%': 1, 'Set the volume to 100%': 100, 'Turn the Mac volume down to 30%': 30, 'Thirty percent volume': 30, 'Turn your voice down to 30%': 30,
  }
  for (const [s, want] of Object.entries(all)) assert.equal(v(s), want, s)
  for (const s of ['Thirty percent', 'Set a timer to 30', 'Go to 10', 'Set the price to 20%', 'Reduce my bill by 20%', 'Is 30 percent a lot?', 'Make it 50', 'Increase sales by 10%', 'Open Notes', 'What is it?']) assert.equal(v(s), null, s)
})
