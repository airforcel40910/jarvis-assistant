import test from 'node:test'
import assert from 'node:assert/strict'
import { actionsIn } from '../bridge/mac-words.mjs'
import { best, playNamed } from '../bridge/songs.mjs'

const id = (c) => c.repeat(22)
const found = [
  { id: id('a'), title: 'Bohemian Rhapsody - Live Aid', by: 'Queen' },
  { id: id('b'), title: 'Bohemian Rhapsody', by: 'Queen' },
  { id: id('c'), title: 'Bohemian Rhapsody', by: 'Panic! At The Disco' },
]
test('songs asked for by name', () => {
  const is = (s, what, kind = 'track') => assert.deepEqual(actionsIn(s, ['Spotify']), what && [{ do: 'song', what, kind }], s)
  is('Jarvis, play Bohemian Rhapsody by Queen on Spotify.', 'bohemian rhapsody by queen')
  is('Play Highway Star by Deep Purple', 'highway star by deep purple')
  is('Open Spotify and play Billie Jean', 'billie jean')
  is('Search Spotify for Billie Jean and click play', 'billie jean')
  is('Play the song Hello', 'hello')
  is('Play some Queen on Spotify', 'queen', 'artist')
  for (const s of ['Play my gym playlist on Spotify', 'Play some jazz on Spotify', 'play a video by MrBeast', 'play it on Spotify']) is(s, null)
  assert.deepEqual(actionsIn('play some music', ['Spotify']), [{ do: 'music', what: 'play' }])
})
test('the version meant is the plain one, unless they say', () => {
  assert.equal(best('bohemian rhapsody by queen', found).id, id('b'))
  assert.equal(best('bohemian rhapsody live aid', found).id, id('a'))
  assert.equal(best('bohemian rhapsody panic at the disco', found).id, id('c'))
  assert.equal(best('zebra crossing blues', found), null)
})
test('waits for its own results, and claims only what is playing', async () => {
  let look = 0, playing = ''
  const helper = { ask: async (q) => (q.do === 'trusted' ? { trusted: true } : ++look < 3 ? { asked: 'abba', found: [{ id: id('z'), title: 'Bohemian Rhapsody', by: 'Queen' }] } : { asked: 'bohemian+rhapsody', found }) }
  const spotify = { open: async () => {}, play: async (u) => { playing = u }, now: async () => (playing ? `playing|${playing}|Bohemian Rhapsody by Queen` : 'paused|spotify:track:old|Old') }
  const wait = async () => {}
  assert.deepEqual(await playNamed({ what: 'bohemian rhapsody' }, { helper, spotify, wait }), { playing: 'Bohemian Rhapsody by Queen' })
  assert.equal(playing, `spotify:track:${id('b')}`)
  assert.ok((await playNamed({ what: 'bohemian rhapsody' }, { helper, spotify: { ...spotify, now: async () => 'paused|x|Old' }, wait })).silent)
})
