import test from 'node:test'
import assert from 'node:assert/strict'
import { appServer } from '../bridge/apps.mjs'
import { chosen, passages } from '../bridge/passages.mjs'

const NOTE = 'Shopping\nMilk and eggs\nDon’t forget the cake. Ring Sam at 5pm!\nmilk for Mum\nPassport: renew by 3 March'
const at = (said, on) => chosen(NOTE, said, on).map(([a, b]) => NOTE.slice(a, b))

test('words are found as said, not only as typed', () => {
  assert.deepEqual(at('milk and eggs'), ['Milk and eggs'])
  assert.deepEqual(at("don't forget"), ['Don’t forget'])
  assert.deepEqual(at('dont forget the cake'), []. concat('Don’t forget the cake'))
  assert.deepEqual(at('passport renew by 3 march'), ['Passport: renew by 3 March'])
  assert.deepEqual(at('Shopping Milk'), ['Shopping\nMilk'])
  assert.deepEqual(at('milk and ... the cake'), ['Milk and eggs\nDon’t forget the cake'])
  assert.deepEqual(passages('scatter cat', 'cat'), [[8, 11]])
  assert.deepEqual(passages('😀 cat', 'cat'), [[3, 6]])
  assert.deepEqual(passages('cost (a+b)? yes', '(a+b)?'), [[5, 11]])
})
test('the whole line or sentence, and which of several', () => {
  assert.deepEqual(at('cake', 'line'), ['Don’t forget the cake. Ring Sam at 5pm!'])
  assert.deepEqual(at('sam', 'sentence'), ['Ring Sam at 5pm!'])
  assert.deepEqual(at('cake', 'sentence'), ['Don’t forget the cake.'])
  assert.deepEqual(at('passport', 'line'), ['Passport: renew by 3 March'])
  assert.throws(() => at('milk'), /is there 2 times \(1: .*2: /)
  assert.deepEqual(at('milk', 'all'), ['Milk', 'milk'])
  assert.deepEqual(at('milk', '2 line'), ['milk for Mum'])
  assert.deepEqual(at('milk', 'last'), ['milk'])
  assert.throws(() => at('milk', 3), /only 2 times/)
  assert.throws(() => at('bread'), /not written there/)
})

function made({ said = '', answer = 'no', under = { kind: 'text', label: '' }, app = 'Notes', dull = false, stuck = false } = {}) {
  const log = [], asked = [], lit = new Set()
  let sel = null
  const helper = { ask: async (q) => {
    log.push(q)
    switch (q.do) {
      case 'trusted': return { trusted: true }
      case 'apps': return { apps: ['Notes', 'TextEdit', 'Claude', 'Terminal', 'System Settings'], front: app }
      case 'look': return { url: app, title: 'x', items: [], text: '' }
      case 'writing': return { n: 1, text: NOTE }
      case 'mark': assert.equal(NOTE.slice(q.at, q.at + q.long), q.expect); sel = q.expect + q.at; return { ok: true }
      case 'menu': return { n: 9 }
      case 'shade': return { known: !dull, of: q.long, lit: lit.has(sel) ? q.long : 0 }
      case 'press': if (q.n === 9 && !stuck) lit.has(sel) ? lit.delete(sel) : lit.add(sel); return { ok: true }
      case 'spot': return { n: q.n ?? 5, x: 10, y: 20 }
      case 'mouse': return q.act === 'right' ? { ok: true, choices: [{ n: 7, l: 'Delete' }] } : { ok: true }
      case 'facts': return { host: app, path: '', waiting: false, form: {}, ...(typeof under === 'function' ? under(q.n) : under) }
      default: return { ok: true }
    }
  } }
  const s = appServer({ guard: { last: () => said }, confirm: async (p) => { asked.push(p); return { answer } }, installed: () => [], helper })
  const T = s.instance._registeredTools.app_do
  return { log, asked, lit, run: async (...steps) => { if (!asked.read) { asked.read = true; await s.instance._registeredTools.app_look.handler({ app }, {}) } return (await (T.handler ?? T.callback)({ app, steps }, {})).content[0].text }, did: (k) => log.filter((q) => q.do === k) }
}

test('told to highlight, he does, once, and leaves what is already marked', async () => {
  const m = made({ said: 'Highlight the milk in my note' })
  assert.match(await m.run({ do: 'highlight', value: 'milk', on: 'all' }), /highlighted “Milk”, “milk”/)
  assert.equal(m.lit.size, 2); assert.equal(m.asked.length, 0)
  await m.run({ do: 'highlight', value: 'milk', on: 'all' })
  assert.equal(m.lit.size, 2)
  assert.match(await m.run({ do: 'highlight', value: 'milk', on: 'all off' }), /removed the highlight/)
  assert.equal(m.lit.size, 0)
})
test('he says it is done only when it is', async () => {
  const said = 'Highlight the cake'
  assert.match(await made({ said, stuck: true }).run({ do: 'highlight', value: 'cake' }), /did not highlight it/)
  const m = made({ said, dull: true })
  assert.match(await m.run({ do: 'highlight', value: 'cake' }), /does not say whether it took/)
  assert.equal(m.lit.size, 1)
})
test('not told to, he asks first; selecting is free', async () => {
  const m = made({ said: 'Read me my note' })
  assert.match(await m.run({ do: 'highlight', value: 'cake' }), /did not say yes/)
  assert.equal(m.did('mark').length, 0); assert.deepEqual(m.asked[0].rows, [['1', 'cake']])
  assert.match(await m.run({ do: 'select', value: 'cake' }), /selected “cake”/)
  assert.equal(m.asked.length, 1)
  assert.match(await made({ app: 'TextEdit', said: 'highlight cake' }).run({ do: 'highlight', value: 'cake' }), /not coloured/)
})
test('the pointer: what lies under it decides', async () => {
  const m = made()
  assert.match(await m.run({ do: 'click', value: 'cake' }), /clicked there/)
  assert.equal(m.asked.length, 0)
  for (const under of [{ kind: 'button', label: 'Delete' }, { kind: 'spot', label: '' }]) {
    const d = made({ under })
    assert.match(await d.run({ do: 'click', value: '50%, 30%' }), /NOT been done/)
    assert.equal(d.did('mouse').length, 0)
    assert.match(await d.run({ do: 'point', on: 3 }), /moved the pointer/)
    assert.match(await d.run({ do: 'right', on: 3 }), /\[7\] Delete/)
  }
  assert.match(await made({ under: { kind: 'button', label: 'Buy now' }, answer: 'yes' }).run({ do: 'click', on: 3 }), /not allowed/)
  assert.match(await made().run({ do: 'click', on: 'cake' }), /clicked there/)
  assert.match(await made().run({ do: 'click' }), /somewhere to point/)
})
test('a drag is always asked about, and never in Claude or Terminal', async () => {
  const no = made()
  assert.match(await no.run({ do: 'drag', on: 3, to: '80%, 80%' }), /did not say yes/)
  assert.equal(no.did('mouse').length, 0)
  await no.run({ do: 'drag', value: 'cake', to: 'eggs' })
  assert.deepEqual(no.asked[1].rows, [['From', '“cake”'], ['To', '“eggs”']])
  const yes = made({ answer: 'yes' })
  assert.match(await yes.run({ do: 'drag', on: 3, to: 4 }), /dragged/)
  assert.equal(yes.did('mouse')[0].n2, 4)
  for (const app of ['Claude', 'Terminal']) { const m = made({ app, answer: 'yes' }); await m.run({ do: 'drag', on: 3, to: 4 }); assert.equal(m.did('mouse').length, 0) }
})
test('the pointer is no way round what is theirs alone', async () => {
  const c = made({ app: 'Claude', answer: 'yes', said: 'Click allow in Claude', under: { kind: 'button', label: 'Allow once', waiting: true } })
  assert.match(await c.run({ do: 'click', on: 3 }), /only theirs to give/)
  const s = made({ app: 'Claude', answer: 'yes', said: 'Click there in Claude', under: { kind: 'spot', label: '', waiting: true } })
  assert.match(await s.run({ do: 'click', value: '50%,50%' }), /not allowed/)
  const g = made({ app: 'System Settings', under: { kind: 'switch', label: 'Wi-Fi' } })
  await g.run({ do: 'right', on: 3 }); assert.equal(g.asked.length, 1); assert.equal(g.did('mouse').length, 0)
})
