import test from 'node:test'
import assert from 'node:assert/strict'
import { named, projects } from '../bridge/projects.mjs'
import { preview, verdict } from '../bridge/web-rules.mjs'

const L = (n, l) => ({ n, k: 'link', l })
const items = [L(1, 'Client Outreach Updated 2 days ago'), L(2, 'Client Outreach Archive'), L(3, 'Study plan'), L(4, 'Revision guides'), { n: 5, k: 'button', l: 'Study plan' }]

test('the project meant is found', () => {
  assert.equal(named('study plan', items)[0].n, 3)
  assert.equal(named('my Studyplan project', items)[0].n, 3)
  assert.equal(named('revision', items)[0].n, 4)
  assert.equal(named('client outreach', items).length, 2)
  assert.deepEqual(named('zebra', items), [])
  assert.deepEqual(named('my project', items), [])
})
test('on claude.ai nothing is allowed on their behalf', () => {
  const f = (o) => ({ host: 'claude.ai', path: '/project/x', kind: 'button', label: '', ...o })
  for (const label of ['Allow once', 'Always allow', 'Approve', 'Authorize']) assert.equal(verdict('click', f({ label })).go, 'never', label)
  assert.equal(verdict('click', f({ path: '/settings/privacy', label: 'Next' })).go, 'never')
  assert.equal(verdict('click', f({ label: 'Send message' })).go, 'ask')
  assert.equal(verdict('click', f({ label: 'Delete project' })).go, 'ask')
  assert.equal(verdict('enter', f({ kind: 'text' })).go, 'never')
  assert.equal(verdict('fill', f({ kind: 'text' })).go, 'yes')
  assert.equal(verdict('fill', f({ kind: 'text' }), true).go, 'ask')
  assert.equal(preview('click', f({ label: 'Send message', title: 'Study plan - Claude', form: { fields: [['Prompt', 'hi']] } })).said, 'Send message, to Claude (Study plan). Shall I, sir?')
  assert.equal(preview('click', f({ label: 'Delete project', title: 'x' })).said, 'Delete project on claude.ai. Shall I, sir?')
})
test('writes without sending, and a no means not sent', async () => {
  const steps = []
  let at = 'https://claude.ai/projects'
  const hands = {
    open: async () => ({ page: {} }),
    look: async () => ({ url: at, title: '', text: 'Projects', items: at.includes('/project/') ? [{ n: 8, k: 'text', l: 'Write a message' }, { n: 9, k: 'button', l: 'Send message' }] : [...items, L(6, 'a')] }),
    facts: async (n) => ({ href: n === 3 ? 'https://claude.ai/project/abc' : 'https://claude.ai/chat/abc' }),
    step: async (s) => { steps.push(`${s.do} ${s.on}`); if (s.on === 9) throw new Error('They said no') },
  }
  hands.open = async (go) => (await go(), { page: await hands.look() })
  const p = projects(hands, async (url) => { at = url }, async () => {})
  const page = await p.open('study plan')
  assert.match((await p.write(page, 'hello', false)).state, /NOT been sent/)
  assert.deepEqual(steps, ['fill 8'])
  await assert.rejects(p.write(page, 'hello', true), /They said no/)
  at = 'https://claude.ai/projects'
  await assert.rejects(p.open('client outreach'), /no project by the name/)
})
