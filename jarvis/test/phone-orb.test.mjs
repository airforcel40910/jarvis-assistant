/** The phone's reactor is the wallpaper's. This fails when only one of them is changed. */
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const phone = read('phone-app/orb.js')
const has = (text) => assert.ok(phone.includes(text), `phone-app/orb.js no longer has: ${text.slice(0, 80)}`)

test('the shaders are the wallpaper\'s, word for word', () => {
  for (const file of ['src/scene/Core.tsx', 'src/scene/Particles.tsx']) {
    const shaders = [...read(file).matchAll(/\/\* glsl \*\/ `([^`]*)`/g)]
    assert.equal(shaders.length, 2)
    for (const [, body] of shaders) has(body)
  }
})
test('so are the colours and speeds of each state', () => {
  const colours = /phaseColor: Record[^{]*\{([^}]*)\}/.exec(read('src/store.ts'))[1]
  const speeds = /SPIN: Record[^{]*\{([^}]*)\}/.exec(read('src/lib/wallpaper.ts'))[1]
  for (const state of ['dormant', 'waking', 'listening', 'thinking', 'speaking']) {
    has(`${state}: ${new RegExp(`${state}: ('#\\w+')`).exec(colours)[1]},`)
    const speed = new RegExp(`${state}: ([\\d.]+)`).exec(speeds)[1]
    assert.match(/const SPIN = \{(.*)\}/.exec(phone)[1], new RegExp(`${state}: ${speed}(,| )`))
  }
  has(/const OFF_COLOR = '#\w+'/.exec(read('src/store.ts'))[0])
})
test('the glow is set as the wallpaper sets it', () => {
  const scene = read('src/scene/Scene.tsx')
  for (const s of ['intensity={1.15}', 'luminanceThreshold={0.22}', 'luminanceSmoothing={0.85}', 'radius={0.72}', 'Vector2(0.0009, 0.0012)', 'opacity={0.035}', 'offset={0.22} darkness={0.95}', 'position: [0, 0, 6.2], fov: 45'])
    assert.ok(scene.includes(s), `Scene.tsx has changed ${s}: change phone-app/orb.js to suit`)
})
test('every state of the call screen has a look, and the call screen serves it', () => {
  const states = [.../const STATUS = \{([\s\S]*?)\n\}/.exec(read('phone-app/app.js'))[1].matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])
  const looks = /const AS = \{([\s\S]*?)\n\}/.exec(phone)[1]
  for (const s of states.filter((s) => s !== 'lesson')) assert.match(looks, new RegExp(`\\b${s}: `))
  assert.match(read('bridge/phone-screen.mjs'), /'orb\.js'/)
})
