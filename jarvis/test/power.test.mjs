import test from 'node:test'
import assert from 'node:assert/strict'
import { addressed, commandIn, farewell, greeting, isRest, wokenBy } from '../src/lib/power.ts'

const all = (list, want) => { for (const t of list) assert.equal(commandIn(t), want, t) }

test('ways of saying standby', () =>
  all(['Jarvis, stand by.', 'Standby.', 'Go on standby, please.', 'Go into standby mode.', 'Jarvis, go to standby.', 'Stand by, Jarvis.', 'Put yourself on standby for now.', 'Enter standby mode'], 'standby'))
test('ways of saying shut down', () =>
  all(['Jarvis, shut down.', 'Shut down for the night.', 'Jarvis, shutdown. Goodnight.', 'Okay Jarvis, you can shut down now, thank you.', 'Power down.', 'Go to sleep, Jarvis.', 'Turn yourself off.', 'Go into shutdown mode.', 'Could you shut yourself down, please?'], 'off'))
test('ways of saying wake up', () =>
  all(['Jarvis, wake up.', 'Wake up, Jarvis!', 'Jarvis, wake up now please.', 'Jarvis, reawaken.', 'Good morning Jarvis, wake up.'], 'wake'))
test('talking about these things is not asking for them', () =>
  all(['How do I shut down my Mac?', 'Shut down the computer.', 'Remind me to shut down the server.', 'What does standby mean?', 'What time should I wake up?', 'Wake up call at seven.', 'Turn off the lights.', 'Goodnight.', 'Is my flight on standby?', 'Thank you.', ''], null))
test('on standby, only a sentence that opens with his name counts', () => {
  assert.equal(addressed("Jarvis, what's the time?"), "what's the time?")
  assert.equal(addressed('Hey Jarvis.'), '')
  assert.equal(addressed('So that was that. Jarvis, play some music.'), 'play some music.')
  for (const t of ['I was telling Jarvis about it.', "Jarvis's voice is good.", 'Travis, come here.', 'What is for dinner?', '']) assert.equal(addressed(t), null, t)
})
test('off, only his name with wake up counts', () => {
  for (const t of ['Jarvis, wake up.', 'Wake up, Jarvis.', 'Good morning. Jarvis, wake up.', 'Hey Jarvis, wake up please.', 'Jarvis. Wake up.', 'Jarvis wake up Jarvis wake up', 'Jarvis, wake up, wake up.', 'Travis, wake up.', 'Jarvis, wait up.', 'Jarvis, can you wake up?', 'Right then, Jarvis, wake up mate']) assert.equal(wokenBy(t), true, t)
  for (const t of ['Wake up.', 'Jarvis.', "Jarvis, what's the time?", 'Hey Jarvis, are you there?', 'I told Jarvis I need to wake up at seven.', 'Wake up, Alex.']) assert.equal(wokenBy(t), false, t)
})
test('welcome back only after a shutdown, and the farewell goes by the clock', () => {
  assert.equal(greeting('off'), 'Welcome back, sir.')
  for (const from of ['on', 'standby']) assert.doesNotMatch(greeting(from), /welcome|good/i)
  const at = { 'Good day': [4, 8, 11], 'Good afternoon': [12, 15, 17], 'Good night': [18, 21, 23, 0, 3] }
  for (const [line, hours] of Object.entries(at)) for (const h of hours) assert.equal(farewell(h), `${line}, sir.`, `${h}:00`)
})

test('said over and over, crossly, or in passing, it still counts', () => {
  all([
    'Jarvis shut down Jarvis shut down', 'Jarvis, shut down. Jarvis, shut down. Jarvis, shut down.', 'Shut down shut down shut down.', 'Jarvis. Jarvis. Shut down.', 'Shut down, Jarvis, shut down!',
    'Jarvis, I said shut down.', 'I told you to shut down.', 'Jarvis, for fuck\'s sake, shut down.', 'No, Jarvis, stop. Shut down now.', 'Why won\'t you shut down?', 'Jarvis, you still haven\'t shut down.',
    'Jarvis, I\'m done for the day, you can shut down.', 'Jarvis, shut down, I\'m going to bed.', 'Okay that\'s all, shut down.', 'What\'s the weather? Jarvis, shut down.', 'What\'s the weather like Jarvis shut down',
    'I want you to shut down right now.', 'Jarvis, shut it down.', 'Jarvis, turn off.', 'Jarvis, power off.', 'Go into sleep mode.', 'Jarvis, standby. Jarvis, shut down.', 'Let\'s shut down.', 'Jarvis, time to shut down.',
  ], 'off')
  all([
    'Jarvis standby Jarvis standby', 'Jarvis, standby. Standby. Jarvis, go to standby.', 'Go on standby, go on standby.', 'Jarvis, I need you to go into standby mode.', 'I said stand by.', 'Jarvis stand by stand by stand by',
    'Jarvis, just go to standby please, I\'m on a call.', 'Why aren\'t you on standby?', 'Right, that\'s enough, standby.', 'Jarvis, get back on standby.', 'You should go on standby now.', 'Jarvis, stand bye.',
  ], 'standby')
})
test('but not when it is about something else, or asked not to', () =>
  all([
    'Jarvis, shut down the computer.', 'Jarvis, shut down my Mac.', 'Shut down Chrome.', 'Jarvis, don\'t shut down.', 'Do not go on standby.', 'Jarvis, shut down. No, don\'t.', 'How do I make Jarvis shut down?', 'What happens if you shut down?',
    'Jarvis, remind me to shut down.', 'Why did the factory shut down?', 'They shut down.', 'The shop is shutting down.', 'Put my flight on standby.', 'Stand by me.', 'Play Stand By Me.', 'Jarvis, what does standby mean?', 'Turn off the lights.', 'Turn it off.', 'Shut it down.',
    'Jarvis, turn off the lights.', 'Send a message to Sam saying I want you to shut down.', 'When does the power station shut down?', 'Jarvis, shut down the server and restart it.', 'Did you shut down?', 'Remind me to', 'You didn\'t shut down Chrome.', 'I need to put the kids to sleep.', 'Search for government shut down.',
  ], null))
test('asking for it to be made out at once covers rest, never waking', () => {
  assert.equal(isRest('Jarvis shut down Jarvis shut down'), true)
  assert.equal(isRest('Jarvis, wake up.'), false)
})
