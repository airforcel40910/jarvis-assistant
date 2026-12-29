import test from 'node:test'
import assert from 'node:assert/strict'
import { dayIn, moment, saySpan, sayWhen, span, toThem } from '../bridge/day-words.mjs'

const NOW = new Date(2026, 11, 28, 17, 40).getTime() // a Monday
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime()
const MIN = 60_000

test('lengths of time', () => {
  for (const [s, min] of [['10 minutes', 10], ['ten minutes', 10], ['twenty-five minutes', 25], ['an hour', 60], ['half an hour', 30], ['an hour and a half', 90], ['one and a half hours', 90], ['1 hour 20 minutes', 80], ['an hour and twenty minutes', 80], ['90 seconds', 1.5], ['a quarter of an hour', 15], ['fourteen mins', 14]]) assert.equal(span(s), min * MIN, s)
  for (const s of ['', 'ten', 'a while', 'ten apples', '10 minutes and jam']) assert.equal(span(s), null, s)
})
test('moments', () => {
  const said = { 'in 20 minutes': NOW + 20 * MIN, 'at 6': at(28, 18), 'at 5': at(29, 17), 'at 5pm': at(29, 17), 'at 6:30': at(28, 18, 30), 'at half past six': at(28, 18, 30), 'at quarter to seven': at(28, 18, 45), 'tomorrow at 9': at(29, 9), 'tomorrow at 3': at(29, 15), 'at nine tomorrow': at(29, 9), 'tomorrow morning': at(29, 9), 'tomorrow': at(29, 9), 'tonight': at(28, 20), 'at eight tonight': at(28, 20), 'on friday at 3 pm': new Date(2027, 0, 1, 15).getTime(), 'at midnight': at(29, 0), 'at 7 am': at(29, 7), 'at 9 p.m.': at(28, 21), 'at six thirty': at(28, 18, 30), 'tomorrow at eight in the evening': at(29, 20) }
  for (const [s, t] of Object.entries(said)) assert.equal(moment(s, NOW), t, `${s} ${new Date(moment(s, NOW))}`)
  for (const s of ['this morning', 'later', 'at the office', 'next friday', 'on friday 13th', 'in the car', 'at 25', 'soon']) assert.equal(moment(s, NOW), null, s)
})
test('timers', () => {
  const t = (s) => dayIn(s, NOW)
  assert.deepEqual(t('Jarvis, set a timer for 10 minutes.'), { do: 'timer', ms: 10 * MIN, what: '' })
  assert.deepEqual(t('Set a ten minute timer please'), { do: 'timer', ms: 10 * MIN, what: '' })
  assert.deepEqual(t('Set a timer for 12 minutes for the pasta'), { do: 'timer', ms: 12 * MIN, what: 'pasta' })
  assert.deepEqual(t('Start a pasta timer for 12 minutes'), { do: 'timer', ms: 12 * MIN, what: 'pasta' })
  assert.deepEqual(t('Can you set another timer for half an hour?'), { do: 'timer', ms: 30 * MIN, what: '' })
  assert.deepEqual(t('How long is left on the timer?'), { do: 'left' })
  assert.deepEqual(t('How long left?'), { do: 'left' })
  assert.deepEqual(t('Cancel the timer'), { do: 'cancel', kind: 'timer' })
  assert.deepEqual(t('Cancel all my timers'), { do: 'cancel', kind: 'timer', all: true })
  assert.deepEqual(t('Cancel the pasta timer'), { do: 'cancel', kind: 'timer', which: 'pasta' })
  for (const s of ['Set a timer', 'How long is the film?', 'What is a timer?', 'How long is left on my contract?', 'Do not set a timer for ten minutes', 'Set a timer for the pasta']) assert.equal(t(s), null, s)
})
test('reminders and alarms', () => {
  const t = (s) => dayIn(s, NOW)
  assert.deepEqual(t('Remind me in 20 minutes to call Dad.'), { do: 'reminder', at: NOW + 20 * MIN, what: 'call Dad' })
  assert.deepEqual(t('Remind me to call Dad in 20 minutes.'), { do: 'reminder', at: NOW + 20 * MIN, what: 'call Dad' })
  assert.deepEqual(t('Hey Jarvis, remind me to send the invoice to Mark tomorrow at 9.'), { do: 'reminder', at: at(29, 9), what: 'send the invoice to Mark' })
  assert.deepEqual(t('Remind me at 6:30 to take the bins out'), { do: 'reminder', at: at(28, 18, 30), what: 'take the bins out' })
  assert.deepEqual(t('Tomorrow at nine remind me to ring the bank'), { do: 'reminder', at: at(29, 9), what: 'ring the bank' })
  assert.deepEqual(t('Remind me at quarter to seven to go'), { do: 'reminder', at: at(28, 18, 45), what: 'go' })
  assert.deepEqual(t('Set an alarm for 7am'), { do: 'alarm', at: at(29, 7), what: '' })
  assert.deepEqual(t('Wake me up at half past seven tomorrow'), { do: 'alarm', at: at(29, 7, 30), what: '' })
  assert.deepEqual(t('What reminders do I have?'), { do: 'list', kind: 'reminder' })
  assert.deepEqual(t('Cancel the reminder to call dad'), { do: 'cancel', kind: 'reminder', which: 'call dad' })
  for (const s of ['Remind me to call Dad', 'Remind me what we said about Mark', 'Remind me when I get home to eat', 'Cancel all my reminders', 'Remind me every day at nine to stretch', 'Remind Mark at 5 to call']) assert.equal(t(s), null, s)
})
test('notes keep their own words', () => {
  const t = (s) => dayIn(s, NOW)
  assert.deepEqual(t('Take a note: ring Sam about the Leeds venue.'), { do: 'note', what: 'ring Sam about the Leeds venue' })
  assert.deepEqual(t('Jarvis, make a note that the boiler code is F28'), { do: 'note', what: 'the boiler code is F28' })
  assert.deepEqual(t('Make a note to buy milk'), { do: 'note', what: 'buy milk' })
  for (const s of ['Take a note', 'Make a note of that', 'Make a note called Ideas', 'Open my notes', 'Notes', 'What is in my notes?', 'Take a note of what is on screen']) assert.equal(t(s), null, s)
})
test('said as a person would', () => {
  assert.equal(saySpan(90 * MIN), 'one hour and thirty minutes')
  assert.equal(saySpan(95_000), 'one minute and thirty five seconds')
  assert.equal(sayWhen(at(28, 18, 30), NOW), 'at six thirty in the evening')
  assert.equal(sayWhen(at(29, 9), NOW), "tomorrow at nine o'clock in the morning")
  assert.equal(toThem('call my mum before I leave'), 'call your mum before you leave')
})
