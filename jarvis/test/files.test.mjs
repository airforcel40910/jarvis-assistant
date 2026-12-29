import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileServer, spotlight, unchangeable, unreadable, walk, wordsIn } from '../bridge/files.mjs'

const h = (p) => join(homedir(), p)
/** A made-up folder in the home folder, since only things there may be changed. */
const box = (t) => { const d = mkdtempSync(h('jarvis-test-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d }
function hands({ yes = true, last = '' } = {}) {
  const asked = [], ran = []
  const s = fileServer({ guard: { last: () => last }, confirm: async (p) => (asked.push(p), { answer: yes ? 'yes' : 'no' }), sh: async (...a) => (ran.push(a.slice(0, 2)), { stdout: '' }) })
  const call = async (name, args) => s.instance._registeredTools[name].handler(args, {})
  return { asked, ran, call }
}

test('what may never be changed, and what may', () => {
  for (const p of ['/System/x', '/etc/hosts', '/Users/somebody/x', h(''), h('Documents'), h('Library/x'), h('.zshrc'), h('.ssh/config'), h('a/.git/config'), new URL('../bridge/policy.mjs', import.meta.url).pathname.replaceAll('%20', ' ')]) assert.ok(unchangeable(p), p)
  for (const p of [h('Documents/a.txt'), h('Desktop/x/y.pdf'), '/Volumes/Stick/a.txt']) assert.equal(unchangeable(p), null, p)
  assert.equal(unreadable(h('Library/Messages/x')), null)
  assert.ok(unreadable(h('.ssh/id_rsa')))
})
test('Spotlight questions cannot be broken out of', () => {
  assert.equal(spotlight({ name: 'tax 2026' }), "kMDItemFSName == '*tax*'cd && kMDItemFSName == '*2026*'cd")
  assert.match(spotlight({ name: "a'b" }), /\*a\\'b\*/)
  assert.equal(spotlight({}), '')
})
test('changes are asked about, and a no changes nothing', async (t) => {
  const d = box(t), a = join(d, 'a.txt')
  writeFileSync(a, 'one'); mkdirSync(join(d, 'in'))
  const no = hands({ yes: false })
  for (const x of [{ act: 'move', paths: [a], to: join(d, 'in') }, { act: 'bin', paths: [a] }, { act: 'rename', paths: [a], to: 'b' }, { act: 'write', paths: [a], text: 'two' }]) assert.ok((await no.call('file_change', x)).isError)
  assert.equal(no.asked.length, 4); assert.equal(no.ran.length, 0); assert.equal(readFileSync(a, 'utf8'), 'one')
  const yes = hands()
  await yes.call('file_change', { act: 'rename', paths: [a], to: 'b' })
  assert.ok(existsSync(join(d, 'b.txt')))
  await yes.call('file_change', { act: 'copy', paths: [join(d, 'b.txt')], to: join(d, 'in') })
  assert.match((await yes.call('file_change', { act: 'move', paths: [join(d, 'b.txt')], to: join(d, 'in') })).content[0].text, /already/)
  await yes.call('file_change', { act: 'bin', paths: [join(d, 'b.txt')] })
  assert.deepEqual(yes.ran, [['/usr/bin/trash', [join(d, 'b.txt')]]])
  const n = yes.asked.length
  assert.ok((await yes.call('file_change', { act: 'bin', paths: [h('Documents')] })).isError)
  assert.equal(yes.asked.length, n)
})
test('opening is never asked about, and a program only when they did not name it', async (t) => {
  const d = box(t)
  for (const n of ['holiday.txt', 'setup.command']) writeFileSync(join(d, n), 'x')
  const told = hands({ last: 'Open the holiday file' })
  await told.call('file_open', { path: join(d, 'holiday.txt') }); assert.equal(told.asked.length, 0); assert.equal(told.ran.length, 1)
  await told.call('file_open', { path: join(d, 'setup.command') }); assert.equal(told.asked.length, 1)
  const not = hands({ yes: false, last: 'What does the holiday file say?' })
  await not.call('file_open', { path: join(d, 'setup.command') }); assert.equal(not.asked.length, 1); assert.equal(not.ran.length, 0)
  await not.call('file_open', { path: join(d, 'holiday.txt') }); assert.equal(not.asked.length, 1); assert.equal(not.ran.length, 1)
})
test('words are read, pictures are passed on', async (t) => {
  const d = box(t)
  writeFileSync(join(d, 'a.rtf'), '{\\rtf1 hello there}'); writeFileSync(join(d, 'a.bin'), Buffer.from([1, 0, 2]))
  assert.match(await wordsIn(join(d, 'a.rtf')), /hello there/)
  assert.equal(await wordsIn(join(d, 'a.bin')), null)
})

test('without Spotlight, names are looked for folder by folder', async (t) => {
  const d = box(t)
  mkdirSync(join(d, 'deep', 'er'), { recursive: true }); writeFileSync(join(d, 'deep', 'er', 'Zebra Note.txt'), 'x')
  assert.deepEqual(await walk([d], 'note zebra'), [join(d, 'deep', 'er', 'Zebra Note.txt')])
  assert.deepEqual(await walk([d], 'note zebra', 'folder'), [])
})
