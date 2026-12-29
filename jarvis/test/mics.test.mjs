import test from 'node:test'
import assert from 'node:assert/strict'
import { bestMic } from '../src/lib/mics.ts'

const list = (...labels) => labels.map((label, i) => ({ id: `d${i}`, label }))
const best = (...labels) => bestMic(list(...labels))?.label
test('the desk microphone, whatever else is connected', () => {
  assert.equal(best('WH-1000XM4', '13 Tribute Microphone', 'MacBook Pro Microphone', 'BoomAudio', 'Microsoft Teams Audio', 'MOTIV Mix Virtual', 'Shure MV7'), 'Shure MV7')
  assert.equal(best('Shure MV7 (14ed:1012)', 'WH-1000XM4'), 'Shure MV7 (14ed:1012)')
})
test('without it, the Mac before a headset or an iPhone, and never a pipe', () => {
  assert.equal(best('WH-1000XM4', 'MOTIV Mix Virtual', 'MacBook Pro Microphone', '13 Tribute Microphone'), 'MacBook Pro Microphone')
  assert.equal(best('Microsoft Teams Audio', 'WH-1000XM4'), 'WH-1000XM4')
  assert.equal(best('WH-1000XM4', 'Yeti Stereo Microphone'), 'Yeti Stereo Microphone')
})
test('nothing is chosen before their names are known', () => {
  assert.equal(best('', ''), undefined)
  assert.equal(bestMic([]), null)
  assert.equal(bestMic([{ id: 'default', label: 'Default - Shure MV7' }]), null)
})
