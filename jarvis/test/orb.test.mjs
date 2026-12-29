import test from 'node:test'
import assert from 'node:assert/strict'
import { restored } from '../src/lib/orb.ts'

const ui = (reactor = {}, rest = {}) => ({ accent: null, background: null, palette: {}, orbits: [], chrome: {}, effect: null, ...rest, reactor: { color: null, scale: 1, intensity: 1, spin: 1, style: 'ring', visible: true, ...reactor } })

test('an orb that was put out comes back', () => {
  const r = restored(ui({ intensity: 0, spin: 0, scale: 0.2, visible: false })).reactor
  assert.deepEqual([r.intensity, r.spin, r.scale, r.visible], [1, 1, 1, true])
})
test('colours and style are kept, unless they cannot be seen', () => {
  const kept = restored(ui({ color: '#00ff88', style: 'wire' }, { accent: '#f80', palette: { speaking: '#fff', dormant: '#000' } }))
  assert.deepEqual([kept.reactor.color, kept.reactor.style, kept.accent, kept.palette], ['#00ff88', 'wire', '#f80', { speaking: '#fff' }])
  for (const c of ['black', '#000', '#010203']) assert.equal(restored(ui({ color: c }, { accent: c })).reactor.color, null, c)
})
