import test from 'node:test'
import assert from 'node:assert/strict'
import { firstClause } from '../src/lib/clause.ts'

const split = (t) => { const n = firstClause(t); return n ? [t.slice(0, n), t.slice(n)] : null }

test('a long opening sentence is cut at its first useful comma', () => {
  assert.deepEqual(split('Sunlight scatters off the air, and the shorter blue wavelengths scatter far more than red.'), [
    'Sunlight scatters off the air,', ' and the shorter blue wavelengths scatter far more than red.'])
})
test('short sentences are said whole', () => {
  assert.equal(split('Canberra, sir, with about 470,000 people.'), null)
})
test('sir stays with the words before it', () => {
  assert.equal(split('Keep the hour you wake at fixed, sir, even after a poor night of sleep in the week.')?.[0], 'Keep the hour you wake at fixed, sir,')
})
test('it waits to see what follows, and never cuts inside a number', () => {
  assert.equal(split('Sunlight scatters off the air, and'), null)
  assert.equal(split('The population is roughly 470,000 people according to the most recent estimates available.'), null)
})
test('commas after the first sentence are left alone', () => {
  assert.equal(split('Good evening. It is a fine night for a walk by the river, and the rain has stopped at last.'), null)
})
