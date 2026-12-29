import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFeed, deed, findTown, forecast, JOBS, truly, askAccount, batteriesIn } from '../bridge/feed.mjs'
import { actionsIn } from '../bridge/mac-words.mjs'

test('widgets by voice', () => {
  const is = (said, want) => assert.deepEqual(actionsIn(said, ['Spotify', 'WhatsApp', 'Calendar']), want && [{ do: 'widgets', ...want }], said)
  is('Hide my widgets.', { act: 'hide', which: 'all' })
  is('Jarvis, show my widgets', { act: 'show', which: 'all' })
  is('Hide the tasks widget', { act: 'hide', which: 'tasks' })
  is('Show the calendar widget', { act: 'show', which: 'next' })
  is('Turn off the weather widget', { act: 'hide', which: 'weather' })
  is('Turn the music widget on', { act: 'show', which: 'music' })
  is('Hide the battery widget', { act: 'hide', which: 'battery' })
  is('Show my device batteries widget', { act: 'show', which: 'battery' })
  is('Refresh my widgets', { act: 'refresh' })
  is('Set my weather to Milton Keynes', { act: 'town', town: 'milton keynes' })
  is('My town is Leeds', { act: 'town', town: 'leeds' })
  is('Hide the banana widget', null)
  is("What's the weather?", null)
})

const world = (over = {}) => {
  let now = new Date(2026, 5, 10, 9, 0).getTime()
  const calls = [], sent = []
  const file = join(mkdtempSync(join(tmpdir(), 'jarvis-feed-')), 'widgets.json')
  const make = () => createFeed({ file, clock: () => now, accounts: async (k) => (calls.push(k), [{ title: `private ${k}` }]), music: async () => null, weather: async (t) => (calls.push('weather'), { town: t.name }), find: async (n) => (n === 'leeds' ? { name: 'Leeds', area: 'England', lat: 1, lon: 2 } : null), ...over })
  return { make, calls, sent, file, on: (ms) => (now += ms), at: (h) => (now = new Date(2026, 5, 10, h).getTime()) }
}
const MIN = 60_000

test('accounts are asked seldom, ClickUp least of all, and not at night', async () => {
  const w = world(), f = w.make()
  await f.tick(); await f.tick()
  assert.deepEqual(w.calls, ['calendar', 'tasks'])
  w.on(21 * MIN); await f.tick()
  assert.deepEqual(w.calls, ['calendar', 'tasks', 'calendar'])
  const again = w.make() // a restart does not ask afresh
  await again.tick()
  assert.equal(w.calls.length, 3)
  w.at(23.5); await f.tick()
  assert.equal(w.calls.length, 3)
  assert.equal(statSync(w.file).mode & 0o777, 0o600)
})
test('a failure waits before it tries again and keeps what it had', async () => {
  let fail = false
  const w = world(), f = createFeed({ file: w.file, clock: () => 0 + t, accounts: async (k) => { n++; if (fail) throw new Error('no'); return [{ title: k }] }, music: async () => null })
  let t = new Date(2026, 5, 10, 9).getTime(), n = 0
  await f.tick(); fail = true; t += 21 * MIN; await f.tick(); await f.tick()
  assert.equal(n, 3)
  assert.equal(f.view().calendar.items[0].title, 'calendar')
})
test('hidden means not sent, and not looked up', async () => {
  const w = world(), f = w.make()
  await f.tick()
  f.did('Opened Spotify.')
  f.show('all', false)
  assert.equal(JSON.stringify(f.view()).includes('private'), false)
  assert.equal(JSON.stringify(f.view()).includes('Spotify'), false)
  w.on(300 * MIN); await f.tick()
  assert.equal(w.calls.length, 2)
  f.show('tasks', true)
  assert.ok(f.view().tasks && !f.view().calendar)
})
test('the town', async () => {
  const w = world(), f = w.make()
  assert.equal(await f.town('atlantis'), null)
  assert.equal((await f.town('leeds')).name, 'Leeds')
  assert.equal(f.view().weather.town, 'Leeds')
  assert.equal(JSON.parse(readFileSync(w.file, 'utf8')).town.name, 'Leeds')
  const t = await findTown('x', async () => ({ results: [{ name: 'A', country_code: 'US', latitude: 1, longitude: 1 }, { name: 'B', country_code: 'GB', admin1: 'England', latitude: 53.79648, longitude: -1.54785 }] }))
  assert.deepEqual(t, { name: 'B', area: 'England', lat: 53.8, lon: -1.55 })
})
test('the forecast', async () => {
  const w = await forecast({ name: 'Leeds', lat: 1, lon: 1 }, async () => ({ current: { time: 7200, temperature_2m: 6.6, weather_code: 61 }, hourly: { time: [0, 3600, 7200, 10800], precipitation_probability: [90, 90, 10, 60] }, daily: { temperature_2m_max: [9.4], temperature_2m_min: [2.5] } }))
  assert.deepEqual([w.now, w.sky, w.high, w.rain.at], [7, 'Rain', 9, 10800000])
})
test('only what the account really said', () => {
  const at = String(new Date(2026, 5, 10).getTime())
  const raw = JSON.stringify([{ text: JSON.stringify({ tasks: [{ name: 'Send “the” plan\n& more', due_date: at }] }) }])
  const got = truly([{ title: 'Send “the” plan & more', due: at }, { title: 'Buy a boat', due: at }, { title: 'Send “the” plan & more', due: '1781000000000' }], raw, JOBS.tasks.keep)
  assert.deepEqual(got, [{ title: 'Send “the” plan & more', due: '2026-06-10' }])
  const twice = JSON.stringify(JSON.stringify({ name: 'Café "one"', due_date: at })).replace('é', '\\\\u00e9')
  assert.equal(truly([{ title: 'Café "one"', due: at }], twice, JOBS.tasks.keep).length, 1)
})
test('late tasks are looked for however late they are', () => {
  assert.doesNotMatch(JOBS.tasks.ask(new Date()), /due_date_from/)
  assert.match(JOBS.calendar.ask(new Date(2026, 5, 10, 9, 5)), /2026-06-10T09:05:00, endTime 2026-06-18T23:59:00/)
})
test('activity names the app and never the contents', () => {
  assert.equal(deed('mcp__jarvis_apps__app_do', { app: 'WhatsApp', steps: [{ do: 'fill', value: 'secret' }] }), 'Worked in WhatsApp')
  assert.equal(deed('mcp__claude_ai_Gmail__get_thread', { id: 'secret' }), 'Checked your email')
  assert.equal(deed('mcp__jarvis__display', {}), null)
})
test('the lookup may call one reading tool and nothing else', async () => {
  let o
  await askAccount('tasks', { start: (q) => ((o = q.options), q.prompt.next(), { mcpServerStatus: async () => [], close() {}, async *[Symbol.asyncIterator]() { yield { type: 'result', subtype: 'error' } } }) }).catch(() => {})
  if (!o) return // nothing learned about the accounts on this machine yet
  assert.deepEqual(o.allowedTools, ['mcp__claude_ai_ClickUp__clickup_filter_tasks'])
  assert.deepEqual([o.tools, o.permissionMode, o.settingSources], [[], 'dontAsk', []])
  assert.ok(o.disallowedTools.includes('mcp__claude_ai_Gmail__get_thread'))
})

test('batteries', () => {
  const power = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=23789667)\t80%; AC attached; not charging present: true\n\nNow drawing from 'AC Power'\n -InternalBattery-0 (id=23789667)\t80%; AC attached; not charging present: true\n -BT5.0 KB  (id=1)\t100%; \n -MX Master 2S (id=2)\t50%; \n"
  const blue = { SPBluetoothDataType: [{ device_connected: [{ 'BT5.0 KB ': { device_batteryLevelMain: '100%' } }, { 'MX Master 2S': {} }, { AirPods: { device_batteryLevelLeft: '70%', device_batteryLevelRight: '64%', device_batteryLevelCase: '90%' } }, { Lamp: {} }], device_not_connected: [{ Old: { device_batteryLevelMain: '10%' } }] }] }
  assert.deepEqual(batteriesIn(power, blue), [
    { name: 'MacBook', level: 80, power: true },
    { name: 'AirPods', level: 64, power: false, box: 90 },
    { name: 'BT5.0 KB', level: 100, power: false },
    { name: 'MX Master 2S', level: 50, power: false },
  ])
  assert.equal(batteriesIn(' -InternalBattery-0 (id=1)\t19%; discharging; 1:02 remaining present: true', null)[0].power, false)
  assert.deepEqual(batteriesIn('', null), [])
})
