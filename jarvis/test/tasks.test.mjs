import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTasks, folderProblem, taskProblem } from '../bridge/tasks.mjs'
import { leakGuard } from '../bridge/leak.mjs'

const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-task-')))
const until = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f()) }

test('where Claude may not be pointed', () => {
  const jarvis = fileURLToPath(new URL('..', import.meta.url))
  for (const p of [homedir(), '/', join(homedir(), '.jarvis'), jarvis, join(jarvis, 'bridge'), '/nowhere/at/all']) assert.ok(folderProblem(p, false), p)
})
test('what one piece of work may touch', async () => {
  const own = dir(), folder = dir(), other = dir()
  writeFileSync(join(folder, 'a.txt'), 'x')
  symlinkSync(other, join(own, 'out'))
  const at = { own, folder, change: false, guard: leakGuard() }
  const no = async (n, i, w = at) => assert.ok(await taskProblem(n, i, w), `${n} ${JSON.stringify(i)}`)
  const ok = async (n, i, w = at) => assert.equal(await taskProblem(n, i, w), null, `${n} ${JSON.stringify(i)}`)
  await no('Bash', { command: 'ls' }); await no('Agent', {}); await no('mcp__x__y', {})
  await ok('Read', { file_path: join(folder, 'a.txt') }); await ok('Write', { file_path: join(own, 'b.md') }); await ok('Grep', { pattern: 'x' })
  await no('Read', { file_path: join(other, 'c') }); await no('Read', { file_path: '/etc/hosts' })
  await no('Write', { file_path: join(folder, 'a.txt') })
  await ok('Write', { file_path: join(folder, 'a.txt') }, { ...at, change: true, never: () => null })
  // Whatever they said, not what the Mac itself runs on.
  await no('Write', { file_path: join(folder, 'a.txt') }, { ...at, change: true })
  await no('Write', { file_path: join(own, '.zshrc') })
  await no('Write', { file_path: join(own, 'out', 'c.txt') })
  await no('Glob', { pattern: '/Users/**' }); await no('Glob', { pattern: '../**' }); await ok('Glob', { pattern: '**/*.md' })
  await no('WebFetch', { url: 'http://127.0.0.1:8787/health' }); await no('WebFetch', { url: 'file:///etc/hosts' })
})

/** Stands in for Claude. */
const fake = (script) => {
  const calls = []
  const start = ({ prompt, options }) => {
    calls.push({ prompt, options })
    return (async function* () {
      yield { type: 'system', session_id: 's1' }
      yield* script(options, calls.length)
    })()
  }
  return { start, calls }
}
const answer = (result) => ({ type: 'result', subtype: 'success', result, session_id: 's1' })
const make = (script, more = {}) => {
  const root = dir(), f = fake(script), done = []
  const make = () => createTasks({ file: join(root, 'tasks.json'), work: join(root, 'work'), start: f.start, ...more })
  const tasks = make()
  tasks.onFinish((t) => done.push(t.status))
  return { root, tasks, done, make, calls: f.calls }
}

test('work is done, kept, and carried on from', async () => {
  const w = make(async function* (_, n) { yield answer(`Result ${n}.`) })
  const t = w.tasks.begin({ title: 'Venues / in Leeds', ask: 'Find venues in Leeds' })
  await until(() => t.status === 'done')
  assert.match(readFileSync(join(t.own, 'Answer.md'), 'utf8'), /# Venues in Leeds\n\nResult 1\./)
  assert.equal(w.tasks.reply(t.id, 'Make it shorter'), 'started')
  await until(() => t.answer === 'Result 2.')
  assert.equal(w.calls[1].options.resume, 's1')
  const o = w.calls[0].options
  assert.deepEqual([o.strictMcpConfig, o.settingSources, o.tools.includes('Bash')], [true, [], false])
  assert.deepEqual(w.done, ['done', 'done'])
  assert.equal(w.make().get(t.id).answer, 'Result 2.')
})
test('a file is kept as it was before it is first changed', async () => {
  const folder = dir()
  mkdirSync(join(folder, 'sub')); writeFileSync(join(folder, 'sub', 'a.txt'), 'before')
  const file_path = join(folder, 'sub', 'a.txt')
  const w = make(async function* (o) {
    const hook = o.hooks.PreToolUse[0].hooks[0]
    assert.deepEqual(await hook({ tool_name: 'Write', tool_input: { file_path } }), {})
    writeFileSync(file_path, 'after')
    await hook({ tool_name: 'Write', tool_input: { file_path } })
    assert.equal((await hook({ tool_name: 'Bash', tool_input: {} })).hookSpecificOutput.permissionDecision, 'deny')
    yield answer('Changed.')
  }, { never: () => null })
  const t = w.tasks.begin({ title: 'Tidy', ask: 'Tidy the files', folder, change: true })
  await until(() => t.status !== 'working')
  assert.equal(t.why, '')
  assert.equal(readFileSync(join(t.own, 'Before', 'sub', 'a.txt'), 'utf8'), 'before')
})
test('stopped, failed, too many, and cut off by a restart', async () => {
  const w = make(async function* (o) {
    await new Promise((_, no) => o.abortController.signal.aborted ? no(new Error('aborted')) : o.abortController.signal.addEventListener('abort', () => no(new Error('aborted'))))
  })
  const [a] = [1, 2, 3].map((n) => w.tasks.begin({ title: `Job ${n}`, ask: 'Something long' }))
  assert.throws(() => w.tasks.begin({ title: 'Job 4', ask: 'x' }), /already under way/)
  assert.equal(w.make().get(a.id).status, 'cut off')
  assert.equal(w.tasks.reply(a.id, 'Also this'), 'waiting')
  assert.ok(w.tasks.stop(a.id)); assert.ok(!w.tasks.stop('t99'))
  await until(() => a.status === 'stopped')
  assert.equal(w.calls.length, 3, 'nothing more is started for one that was stopped')
  assert.deepEqual(w.done, [], 'they stopped it, so there is no news')
  w.tasks.stopAll()
  const f = make(async function* () { yield { type: 'result', subtype: 'error_max_turns' } })
  const t = f.tasks.begin({ title: 'Long', ask: 'Something long' })
  await until(() => t.status === 'failed')
  assert.equal(t.why, 'it went on too long')
  assert.ok(!existsSync(join(t.own, 'Answer.md')))
})
