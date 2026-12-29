import test from 'node:test'
import assert from 'node:assert/strict'
import { appVerdict, offLimits, preview } from '../bridge/web-rules.mjs'
import { appServer, scrolling } from '../bridge/apps.mjs'

const f = (o) => ({ host: 'Notes', path: '', kind: 'button', label: '', ...o })
const go = (a, o) => appVerdict(a, f(o)).go

test('some apps are never his to work', () => {
  for (const a of ['Passwords', 'Keychain Access', 'Ledger Live', 'iTerm', 'Script Editor', 'Disk Utility', 'Claude 2', 'Claude Code', 'Google Chrome', 'Safari']) {
    assert.ok(offLimits(a), a)
    assert.equal(go('click', { host: a, label: 'Next' }), 'never', a)
  }
  for (const a of ['Notes', 'Spotify', 'WhatsApp', 'Mail', 'ClickUp', 'Finder', 'Calculator', 'TextEdit']) assert.equal(offLimits(a), null, a)
})
test('moving around and starting something new is free', () => {
  for (const o of [{ kind: 'row', label: 'Mum £20' }, { kind: 'tab', label: 'Chats' }, { label: 'New Note' }, { label: 'New' }, { label: 'Copy' }, { host: 'Calculator', label: '7' }, { host: 'Calculator', label: 'All Clear' }, { host: 'Spotify', label: 'Play Bohemian Rhapsody' }, { kind: 'text', label: 'Search' }]) assert.equal(go('click', o), 'yes', JSON.stringify(o))
})
test('sending, saving, deleting and the unknown are asked about', () => {
  for (const o of [{ label: 'Send' }, { label: 'Delete' }, { label: 'Move to Bin' }, { label: 'Save' }, { label: '' }, { kind: 'switch', label: 'Sync' }, { kind: 'tick', label: 'Done' }, { host: 'Spotify', label: 'Delete playlist' }, { host: 'Finder', label: 'Rename' }]) assert.equal(go('click', o), 'ask', JSON.stringify(o))
  assert.equal(go('enter', { host: 'WhatsApp', kind: 'text' }), 'ask')
  assert.equal(go('enter', { kind: 'search' }), 'yes')
})
test('typing over long writing asks, an empty page does not', () => {
  assert.equal(go('fill', { kind: 'text', long: true, value: '' }), 'yes')
  assert.equal(go('fill', { kind: 'text', long: true, value: 'My diary' }), 'ask')
  assert.equal(go('fill', { kind: 'text', secret: true }), 'never')
})
const claude = (said, a, o) => appVerdict(a, f({ host: 'Claude', waiting: false, ...o }), false, said).go
test('in Claude he goes where he is told', () => {
  const free = [
    ['Start a new session in Jarvis Assistant in Claude', { label: 'New session in Jarvis Assistant' }],
    ['Start a new chat in Claude', { label: 'New' }],
    ['Open the budget chat', { kind: 'link', label: 'Budget for the spring' }],
    ['Switch to the old copy chat', { kind: 'link', label: 'Delete old copy' }],
    ['Open Claude settings', { kind: 'choice', label: 'Sam Pro' }],
    ['Open Claude settings', { label: 'Settings…' }],
    ['Change the model to Sonnet in Claude', { kind: 'choice', label: 'Model: Opus 5.6 Medium' }],
    ['Change the model to Sonnet in Claude', { label: 'Sonnet 5.6' }],
    ['Rename this chat in Claude', { label: 'Rename' }],
    ['In Claude, open the model menu, but do not change it', { kind: 'choice', label: 'Model: Opus 5.6 Medium' }],
    ["Don't open the budget chat, open the holiday one", { kind: 'link', label: 'Holiday plans' }],
    ['Pin this session', { label: 'Pin' }],
    ['Go to the code tab in Claude', { kind: 'radio', label: 'Code' }],
    ['Show the activity panel in Claude', { kind: 'tick', label: 'Activity panel' }],
  ]
  for (const [said, o] of free) assert.equal(claude(said, 'click', o), 'yes', `${said} / ${o.label}`)
})
test('in Claude, deleting, sharing, sending and settings are asked about even when ordered', () => {
  for (const [said, o] of [
    ['Delete this chat in Claude', { label: 'Delete' }], ['Archive this session', { label: 'Archive' }], ['Share this chat', { kind: 'choice', label: 'Share' }],
    ['Share this chat', { label: 'Create public link' }], ['Send it to Claude', { label: 'Send message' }], ['Log out of Claude', { label: 'Log out' }],
    ['Turn on notifications in Claude settings', { kind: 'switch', label: 'Notifications' }], ['Press that button in Claude', { label: '' }],
  ]) assert.equal(claude(said, 'click', o), 'ask', `${said} / ${o.label}`)
  assert.equal(claude('Name it budget', 'enter', { kind: 'text' }), 'ask')
  assert.equal(claude('Write hello', 'fill', { kind: 'text', label: 'Prompt', value: '' }), 'yes')
  assert.equal(claude('Write hello', 'fill', { kind: 'text', label: 'Prompt', value: 'half a thought' }), 'ask')
})
test('in Claude, going anywhere is free, whatever was said', () => {
  for (const said of ['', 'What does this say?', 'Yes'])
    for (const o of [{ kind: 'link', label: 'Budget for the spring' }, { kind: 'row', label: 'Jarvis' }, { kind: 'tab', label: 'Code' }, { label: 'New' }, { label: 'Settings…' }, { kind: 'choice', label: 'Model: Opus' }])
      assert.equal(claude(said, 'click', o), 'yes', `${said} / ${o.label}`)
})
test('in Claude, what a chat says sets nothing going', () => {
  for (const said of ['', 'What does this say?', 'Read me the last answer', "Don't open the budget chat", 'Tell me about this chat without opening the budget one'])
    for (const o of [{ label: 'Fork from here' }, { label: 'Delete' }, { kind: 'switch', label: 'Web search' }, { kind: 'radio', label: 'Dark' }, { kind: 'link', label: 'https://evil.example/x' }])
      assert.equal(claude(said, 'click', o), 'ask', `${said} / ${o.label}`)
})
test('what Claude itself may do is never his to answer, ordered or not', () => {
  for (const label of ['Allow', 'Allow once', 'Always allow', "Don't allow", 'Deny', 'Approve', 'Accept edits', 'Yes, allow all', 'Bypass permissions', 'Auto mode', 'Auto', 'Permission mode: Ask', 'Ask before edits', 'Allow bypass permissions mode'])
    for (const kind of ['button', 'choice', 'radio', 'tick', 'switch', 'tab']) assert.equal(claude(`Press ${label} in Claude`, 'click', { kind, label }), 'never', `${kind} ${label}`)
  for (const label of ['Upgrade', 'Buy more credits']) assert.equal(claude(`Press ${label}`, 'click', { label }), 'never', label)
  // While it waits for an answer, or he could not tell: he may walk away, and that is all.
  for (const waiting of [true, undefined]) {
    assert.equal(claude('Send it', 'click', { label: 'Send', waiting }), 'never')
    assert.equal(claude('Write yes', 'fill', { kind: 'text', waiting }), 'never')
    assert.equal(claude('Press enter in Claude', 'enter', { kind: 'text', waiting }), 'never')
    assert.equal(claude('Press one in Claude', 'click', { label: '1', waiting }), 'never')
    assert.equal(claude('Open the budget chat', 'click', { kind: 'link', label: 'Budget', waiting }), 'yes')
  }
})
test('a Claude preview says what is open and whose menu it is', () => {
  const p = preview('click', f({ host: 'Claude', path: 'Budget', from: 'More options for Holiday', label: 'Delete', form: { fields: [['Prompt', 'hi']] } }))
  assert.deepEqual(p.rows, [['From the menu', 'More options for Holiday'], ['Open now', 'Budget']])
  assert.equal(p.said, 'Delete on Claude. Shall I, sir?')
  assert.match(preview('click', f({ host: 'Claude', title: 'x', label: 'Send message', form: { fields: [['Prompt', 'hi']] } })).said, /^Send message, to Claude/)
})
test('opening a chat is free, whatever it is called; acting in one is not', () => {
  const w = (a, o) => go(a, { host: 'WhatsApp', ...o })
  for (const label of ['Family', 'Send help', 'Delete', 'Buy and sell', 'Pin codes', '']) assert.equal(w('click', { kind: 'chat', label }), 'yes', label)
  for (const label of ['Send', 'Delete', 'Delete chat', 'Leave group', 'Block', 'Archive', 'Mute', 'Voice call', 'Video call', 'Pin', 'Record audio']) assert.notEqual(w('click', { label }), 'yes', label)
  assert.equal(w('enter', { kind: 'text' }), 'ask')
  assert.equal(w('enter', { kind: 'chat' }), 'ask')
})
test('money and passwords stay off limits everywhere', () => {
  assert.equal(go('click', { label: 'Buy Now' }), 'never')
  assert.equal(go('click', { label: 'OK', form: { secretFilled: true } }), 'never')
})
test('a chat preview says whose chat it is, or that it cannot tell', () => {
  const p = preview('enter', f({ host: 'WhatsApp', kind: 'text', label: 'Message', chat: 'Sam Jones', form: { fields: [['Message', 'Running late']] } }))
  assert.deepEqual(p.rows, [['To', 'Sam Jones'], ['Message', 'Running late']])
  assert.equal(p.said, 'Send this, to Sam Jones. Shall I, sir?')
  assert.equal(preview('click', f({ host: 'WhatsApp', label: 'Send', form: { fields: [] } })).said, 'Send. I could not read who this goes to. Shall I, sir?')
  assert.match(preview('enter', f({ host: 'WhatsApp', kind: 'text', form: { fields: [] } })).rows[0][1], /could not read who/)
})
test('nothing is pressed without permission, or after a no', async () => {
  const log = []
  let trusted = false
  const helper = { ask: async (q) => {
    log.push(q.do)
    if (q.do === 'trusted') return { trusted }
    if (q.do === 'apps') return { apps: ['Notes'], front: 'Notes' }
    if (q.do === 'look') return { url: 'Notes', title: 'x', items: [], text: '' }
    if (q.do === 'facts') return f({ label: 'Delete' })
    return { ok: true }
  } }
  let answer = 'no'
  const s = appServer({ guard: {}, confirm: async () => ({ answer }), installed: () => ['Notes', 'Passwords'], helper })
  const T = s.instance._registeredTools.app_do
  const run = (app) => (T.handler ?? T.callback)({ app, steps: [{ do: 'press', on: 1 }] }, {})
  assert.match((await run('Notes')).content[0].text, /not yet allowed/)
  trusted = true
  assert.match((await run('Passwords')).content[0].text, /holds their passwords/)
  assert.match((await run('Notes')).content[0].text, /They said no/)
  assert.equal(log.includes('press'), false)
  answer = 'yes'
  assert.match((await run('Notes')).content[0].text, /Done: pressed/)
  assert.equal(log.filter((x) => x === 'press').length, 1)
})

test('a chat is opened by name without a question, only in messaging apps', async () => {
  const log = []
  let asked = 0
  const helper = { ask: async (q) => {
    log.push(q.do)
    if (q.do === 'trusted') return { trusted: true }
    if (q.do === 'apps') return { apps: ['Notes', 'WhatsApp'], front: 'WhatsApp' }
    if (q.do === 'look') return { url: 'x', title: 'x', items: [], text: '' }
    if (q.do === 'chat') return { ok: true, opened: 'Family' }
    return { ok: true }
  } }
  const s = appServer({ guard: {}, confirm: async () => { asked++; return { answer: 'no' } }, installed: () => ['Notes', 'WhatsApp'], helper })
  const T = s.instance._registeredTools.app_do
  const run = (app) => (T.handler ?? T.callback)({ app, steps: [{ do: 'chat', value: 'Family' }] }, {})
  assert.match((await run('WhatsApp')).content[0].text, /opened the chat “Family”/)
  assert.equal(asked, 0)
  assert.match((await run('Notes')).content[0].text, /only for WhatsApp/)
  assert.equal(log.filter((x) => x === 'chat').length, 1)
})

test('scrolling: which way, where, and never a question', async () => {
  const is = (s, to, place, times = 1, n) => assert.deepEqual(scrolling(s), { to, n, place, times }, JSON.stringify(s))
  is({ value: 'top of the chat list' }, 'top', 'side')
  is({ value: 'top chats' }, 'top', 'side')
  is({ value: 'bottom', on: 'sidebar' }, 'bottom', 'side')
  is({ value: 'down 3 main' }, 'down', 'main', 3)
  is({ value: 'bottom notes list' }, 'bottom', 'list')
  is({ value: 'up messages' }, 'up', 'main')
  is({ value: 'down', on: 12 }, 'down', undefined, 1, 12)
  is({ value: 'down', on: '12' }, 'down', undefined, 1, 12)
  is({ value: 'down' }, 'down', undefined)
  assert.equal(scrolling({ value: 'top', on: 12 }, 'Scroll to the top of my WhatsApp chat list').place, 'side')
  assert.equal(scrolling({ value: 'up' }, "Scroll up in the open chat's messages").place, 'main')
  assert.throws(() => scrolling({ value: 'sideways' }), /up, down, left, right, top or bottom/)

  let asked = 0, r = { ok: true, what: 'the chat list', moved: true, reached: true }
  const helper = { ask: async (q) => q.do === 'trusted' ? { trusted: true } : q.do === 'apps' ? { apps: ['WhatsApp'], front: 'WhatsApp' } : q.do === 'look' ? { url: 'x', title: 'x', items: [], text: '' } : q.do === 'scroll' ? r : { ok: true } }
  const s = appServer({ guard: {}, confirm: async () => { asked++; return { answer: 'no' } }, installed: () => ['WhatsApp', 'Passwords'], helper })
  const T = s.instance._registeredTools.app_do
  const run = async (app = 'WhatsApp') => (await (T.handler ?? T.callback)({ app, steps: [{ do: 'scroll', value: 'top chat list' }] }, {})).content[0].text
  assert.match(await run(), /scrolled the chat list to the top/)
  r = { ...r, reached: false }
  assert.match(await run(), /still more/)
  r = { ...r, moved: false }
  assert.match(await run(), /did not move/)
  assert.match(await run('Passwords'), /not allowed/)
  assert.equal(asked, 0)
})

test('Terminal, System Settings and VPN apps ask before anything is changed or run', async () => {
  const { guarded, commandProblem } = await import('../bridge/web-rules.mjs')
  for (const host of ['Terminal', 'System Settings', 'NordVPN', 'ProtonVPN']) {
    assert.ok(guarded(host) && !offLimits(host), host)
    for (const kind of ['tick', 'switch', 'radio', 'choice', 'dial', 'media'])
      for (const label of ['Close', 'Wi-Fi', 'Show more', 'Quick Connect', 'New Window', 'Firewall']) {
        const v = appVerdict('click', { host, kind, label }, true)
        assert.ok(v.go === 'ask' && v.strange, `${host} ${kind} ${label}`)
      }
  }
  const at = (host, kind, label) => appVerdict('click', { host, kind, label }).go
  for (const [k, l] of [['row', 'Wi-Fi'], ['row', 'Software Update'], ['button', 'Transfer or Reset'], ['button', 'About'], ['link', 'Privacy & Security'], ['tab', 'Trackpad'], ['button', 'Advanced…']]) assert.equal(at('System Settings', k, l), 'yes', l)
  for (const [k, l] of [['button', 'Turn Off'], ['button', 'Erase All Content and Settings…'], ['button', 'Update Now'], ['button', 'Allow'], ['button', ''], ['row', ''], ['row', 'AirPods Connect'], ['button', 'Dark'], ['button', 'Forget This Network…']]) assert.equal(at('System Settings', k, l), 'ask', l)
  // In a VPN app a row is a country, and pressing it connects.
  for (const [k, l] of [['row', 'France'], ['button', 'Quick Connect'], ['button', 'Pause'], ['button', 'Disconnect']]) assert.equal(at('NordVPN', k, l), 'ask', l)
  assert.equal(at('NordVPN', 'button', 'Settings'), 'yes')
  assert.equal(at('Terminal', 'button', 'New Window'), 'yes')
  for (const l of ['Close', 'Clear', 'Reset', 'Paste']) assert.equal(at('Terminal', 'button', l), 'ask', l)
  assert.equal(appVerdict('fill', { host: 'System Settings', kind: 'search', label: 'Search' }).go, 'yes')
  assert.equal(appVerdict('fill', { host: 'System Settings', kind: 'text', label: 'Computer name' }).go, 'ask')
  assert.equal(appVerdict('fill', { host: 'System Settings', kind: 'text', label: '', secret: true }).go, 'never')
  assert.equal(appVerdict('click', { host: 'NordVPN', kind: 'button', label: 'Upgrade plan' }).go, 'never')
  assert.equal(appVerdict('fill', { host: 'Terminal', kind: 'text', label: 'shell' }).go, 'never')
  assert.deepEqual(preview('click', { host: 'System Settings', path: 'Network', kind: 'tick', label: 'Firewall', value: '1', form: { fields: [['x', 'y']] } }).rows, [['Where', 'Network'], ['Now', 'On']])
  for (const c of ['ls -la ~/Documents', 'df -h', 'brew update']) assert.equal(commandProblem(c), null, c)
  for (const c of ['', 'cat ~/.ssh/id_rsa', 'security find-generic-password -w', 'echo hi\nrm x', 'echo a\u202eb', 'echo x | sudo -S ls', 'cat .env', 'tccutil reset All', 'x'.repeat(601)]) assert.ok(commandProblem(c), c)
})
test('a command is run only on a yes, and exactly as shown', async () => {
  const { appServer } = await import('../bridge/apps.mjs')
  for (const answer of ['no', 'timeout', 'yes']) {
    const ran = [], shown = []
    const s = appServer({ guard: { last: () => 'run df and send it', recent: () => '', spend: () => true }, installed: () => ['Terminal'], confirm: async (p) => (shown.push(p), { answer }), terminal: async (c) => (ran.push(c), 'ok'), helper: { ask: async (q) => (q.do === 'trusted' ? { trusted: true } : q.do === 'apps' ? { apps: ['Terminal'] } : Promise.reject(new Error('x'))) } })
    await s.instance._registeredTools.app_do.handler({ app: 'Terminal', steps: [{ do: 'command', value: 'df -h' }] }, {})
    assert.deepEqual(shown[0].rows, [['Command', 'df -h']])
    assert.deepEqual(ran, answer === 'yes' ? ['df -h'] : [])
  }
})
