import test from 'node:test'
import assert from 'node:assert/strict'
import { isErrand } from '../bridge/errand.mjs'

const APPS = ['Spotify', 'Google Chrome', 'Notes', 'Calendar', 'Mail', 'zoom.us', 'System Settings', 'Terminal', 'Claude', 'NordVPN', 'Messages', 'Music', 'Visual Studio Code', 'WhatsApp', 'Finder', 'Preview', 'Photos']
const is = (t) => isErrand(t, APPS)

test('loosely worded commands are errands', () => {
  for (const t of [
    'Turn it down to about a third.', 'Turn the volume right down for me would you', "It's a bit loud, Jarvis", 'Make it a bit quieter'.replace('Make', 'Get'), 'Volume to half please',
    'Get Spotify up for me', 'Fire up WhatsApp for me would you', 'Could you go ahead and close Spotify for me?', 'Go back to Notes', 'I want you to open Chrome',
    'Put Chrome on the bigger screen.', 'Stick WhatsApp over on the other monitor', 'Send Chrome to the other screen', 'Shove Notes onto the MacBook screen',
    'Skip this song for me would you', 'Stop the music now',
  ]) assert.ok(is(t), t)
})
test('anything with more to it is not', () => {
  for (const t of [
    'Who wrote Dracula?', 'What is seventeen percent of two hundred and forty?', 'Any important emails?', 'What does Tom want?', 'Catch me up on my messages.',
    "Don't shut down, just drop the volume to twenty.", 'Close everything.', 'Close all my apps', 'Open Notes and write down milk', 'Open WhatsApp and message Mum', "Tell Mum on WhatsApp that seven is fine", 'Send Mum a WhatsApp',
    'Open the photo Mum sent', 'Open the contract', 'Open my trip plan note', 'Open the note called trip plan', 'Open the last email in Mail', 'Open the link in WhatsApp', 'Open the Notes folder',
    'Open Terminal for me would you', 'Get System Settings up', 'Turn NordVPN off', 'Close NordVPN for me', 'Open Claude and start a new chat', 'Fire up Claude for me',
    'Turn the volume down in ten minutes', 'If Spotify is open close it', 'Is Spotify open?', 'Why is the volume so low?', 'Why did you close Spotify?', 'How do I close Chrome', 'What song is playing?',
    'Play Hello by Adele', 'Close it', 'Yes', 'Go ahead', 'Do it again', 'Open Spotify then close Chrome', 'Close the deal with Sarah', 'Start the car', 'Shut down', 'Go to sleep', 'Turn the lights down', '', 'Read my notes',
  ]) assert.ok(!is(t), t)
  assert.ok(!is(undefined))
})
