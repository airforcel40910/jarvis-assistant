import test from 'node:test'
import assert from 'node:assert/strict'
import { isStop } from '../src/lib/hush.ts'

test('told to stop, however it is put', () => {
  for (const s of ['Stop.', 'Stop', 'Jarvis, stop.', 'Stop, Jarvis!', 'Stop stop stop', 'Stop. Stop.', 'No, stop.', 'OK, stop talking please.', 'Stop it', 'Stop that now', 'Can you stop?', 'Cancel that', 'Stop doing that', "Stop what you're doing", 'Stop what you’re doing', 'Hold on', 'Wait', "That's enough, thank you", 'Never mind', 'Forget it', 'Shut up', 'Be quiet, Jarvis', 'Hold on a second', 'Just stop working on that']) assert.ok(isStop(s), s)
})
test('a request with stop in it is still a request', () => {
  for (const s of ['Stop the music', 'Stop, open Spotify instead', 'Wait, make it blue', 'Stop watching that session', 'Cancel my meeting tomorrow', 'Cancel the alarm', 'Stop the timer', 'Pause the music', 'No', 'No, the other one', 'Jarvis', 'OK', 'Thank you', 'When does the shop stop serving', "Don't stop", 'Stop the background work', 'Stop the task', 'Cancel that job', 'Leave', 'Shut down', 'Go on', '']) assert.ok(!isStop(s), s)
})
