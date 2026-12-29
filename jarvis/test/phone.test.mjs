import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { serveScreen } from '../bridge/phone-screen.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { createListener, down, WIDE, forEars, fromMulaw, readWav, rms, toMulaw, toWav, up, FRAME } from '../bridge/phone-audio.mjs'
import { createDevices, createDoor, hashPin, pinIs, sign } from '../bridge/phone-door.mjs'
import { holdFor, isEcho, isGoodbye, readOut, sentences, withoutName } from '../bridge/phone-words.mjs'
import { createLesson, ENOUGH, LINES } from '../bridge/phone-lesson.mjs'
import { createCall } from '../bridge/phone-call.mjs'
import { fromTailscale, obvious, ukNumber } from '../scripts/phone-setup.mjs'
import { pathProblem } from '../bridge/policy.mjs'

const tone = (hz, rate, seconds, level = 0.3) => Float32Array.from({ length: rate * seconds }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / rate))
const near = (a, b, by) => assert.ok(Math.abs(a - b) < by, `${a} is not near ${b}`)

test('mu-law goes there and back, and silence is the byte the line expects', () => {
  const t = tone(440, 8000, 0.1)
  const back = fromMulaw(toMulaw(t))
  t.forEach((s, i) => near(back[i], s, 0.02))
  assert.equal(toMulaw(new Float32Array(1))[0], 0xff)
  for (let b = 0; b < 256; b++) if (b !== 0x7f) assert.equal(toMulaw(fromMulaw([b]))[0], b)
})
test('changing the rate keeps speech and drops what the line cannot carry', () => {
  near(rms(up(tone(1000, 8000, 0.2)).subarray(400, 2800)), 0.212, 0.01)
  near(rms(down(tone(1000, 24000, 0.2)).subarray(100, 1500)), 0.212, 0.01)
  assert.ok(rms(down(tone(6000, 24000, 0.2)).subarray(100, 1500)) < 0.005)
  assert.equal(readWav(forEars(tone(300, 8000, 0.5, 0.01))).rate, 16000)
})
test('speech is noticed, hiss is not, and a click does not interrupt him', () => {
  const run = (busy, pieces) => {
    const got = []
    const l = createListener({ busy: () => busy, onStart: () => got.push('start'), onEnd: (s, ok) => got.push(ok ? 'speech' : 'noise') })
    for (const [level, n] of pieces) for (let i = 0; i < n; i++) l.frame(Float32Array.from({ length: FRAME }, () => (Math.random() - 0.5) * 2 * level))
    return got
  }
  assert.deepEqual(run(false, [[0.002, 100]]), [])
  assert.deepEqual(run(false, [[0.002, 50], [0.2, 40], [0.002, 40]]), ['start', 'speech'])
  assert.deepEqual(run(true, [[0.002, 50], [0.2, 5], [0.002, 40]]), [])
})

// Twilio's own published example, from its client libraries' tests.
test('the signature is the one Twilio makes', () => {
  const fields = { CallSid: 'CA1234567890ABCDE', Digits: '1234', From: '+14158675309', To: '+18005551212', Caller: '+14158675309' }
  assert.equal(sign('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', fields), 'RSOYDt4T1cUTdK1PDd93/VVr8B8=')
})

const CONFIG = { owner: '+447700900123', token: 'secret', url: 'https://phone.example', pin: hashPin('482913') }
const ring = (door, change = {}, token = 'secret') => {
  const f = { CallSid: 'CA1', From: CONFIG.owner, ...change }
  return door.ring(f, sign(token, 'https://phone.example/call', f))
}
test('only a signed call from the owner gets a ticket, good once and for that call', () => {
  const door = createDoor(CONFIG)
  assert.match(ring(door, {}, 'wrong').refused, /signed/)
  assert.match(door.ring({ CallSid: 'CA1', From: CONFIG.owner }, undefined).refused, /signed/)
  assert.match(ring(door, { From: '+447700900999' }).refused, /number/)
  const { ticket } = ring(door)
  assert.equal(door.admit(ticket, 'CA2'), false)
  assert.equal(door.admit(ticket, 'CA1'), false, 'a wrong guess spends it')
  const second = ring(door).ticket
  assert.equal(door.admit(second, 'CA1'), true)
  assert.equal(door.admit(second, 'CA1'), false)
  assert.equal(door.admit(undefined, undefined), false)
})
test('tickets run out', () => {
  let t = 0
  const door = createDoor(CONFIG, { now: () => t })
  const { ticket } = ring(door)
  t = 31_000
  assert.equal(door.admit(ticket, 'CA1'), false)
})
test('the sound connection must be signed for its own address', () => {
  const door = createDoor(CONFIG)
  assert.equal(door.soundSigned(sign('secret', 'wss://phone.example/audio')), true)
  assert.equal(door.soundSigned(sign('secret', 'https://phone.example/call')), false)
  assert.equal(door.soundSigned(undefined), false)
})
test('three wrong codes end a call, six shut the door for an hour', () => {
  let t = 1
  const door = createDoor(CONFIG, { now: () => t })
  const first = door.keypad()
  assert.deepEqual([first('000000'), first('111111'), first('222222'), first('482913')], ['no', 'no', 'out', 'out'])
  const second = door.keypad()
  second('000000')
  second('000000')
  assert.equal(second('000000'), 'out')
  assert.match(ring(door).refused, /shut/)
  t += 60 * 60_000
  assert.ok(ring(door).ticket)
  assert.equal(door.keypad()('482913'), 'yes')
})
test('the code is kept only as a hash, and short ones are refused', () => {
  assert.ok(!JSON.stringify(CONFIG.pin).includes('482913'))
  assert.equal(pinIs(CONFIG.pin, '482914'), false)
  assert.throws(() => hashPin('1234'))
})
test('Claude cannot read the phone settings', () => {
  assert.match(pathProblem(`${process.env.HOME}/.jarvis/phone.key`, { cwd: '/', roots: ['/'] }) ?? '', /credentials/)
})

test('goodbyes, names and unfinished sentences', () => {
  for (const s of ['Goodbye.', "That's all, thank you.", 'Okay, bye Jarvis', 'Hang up please']) assert.equal(isGoodbye(s), true, s)
  for (const s of ['Say goodbye to Mark', 'Write bye at the end', 'No thanks', "That's all wrong"]) assert.equal(isGoodbye(s), false, s)
  assert.equal(withoutName('Hey Jarvis, what time is it?'), 'what time is it?')
  assert.ok(holdFor('Find the file and') > 1000)
  assert.ok(holdFor('What time is it?') < 300)
  assert.ok(holdFor('yes', true) < 300)
})
test('answers are cut into sentences, but not inside a name or a number', () => {
  const got = []
  const s = sentences((x) => got.push(x.trim()))
  for (const c of 'Dr. Hale rang at 3.15 today. Shall I ring back? Very') s.add(c)
  s.end()
  assert.deepEqual(got, ['Dr. Hale rang at 3.15 today.', 'Shall I ring back?', 'Very'])
})
test('a preview is read in full, or he says that it was not', () => {
  assert.deepEqual(readOut({ title: 'Send a message', site: 'WhatsApp', rows: [['To', 'Mark'], ['Message', 'Running late']], said: 'Shall I, sir?' }), [
    'Send a message.', 'WhatsApp.', 'To: Mark.', 'Message: Running late.', 'Shall I, sir?'])
  assert.deepEqual(readOut({ title: 'Put a.txt in the Trash', site: 'Files on this Mac', rows: [['From', '~/Documents/a.txt']], said: 'Put a.txt in the Trash. Shall I, sir?' }), [
    'From: Documents, a.txt.', 'Put a.txt in the Trash. Shall I, sir?'])
  assert.ok(readOut({ title: 'x', rows: [['Message', 'a'.repeat(900)]], said: 'Shall I, sir?' }).some((l) => /not the whole/.test(l)))
})

/** A call with a pretend line, voice, ears and brain. Words "spoken" are queued in `hears`. */
function pretend(over = {}) {
  const did = []
  const hears = []
  const marks = []
  let on
  const call = createCall({
    line: { audio: () => {}, mark: (n) => marks.push(n), clear: () => did.push('clear'), hangUp: () => did.push('hang up') },
    voice: async (t) => (did.push(`say ${t}`), toWav(new Float32Array(240), 24000)),
    ears: async () => hears.shift() ?? { text: '' },
    now: async (t) => (/volume/.test(t) ? { shown: 'Volume 40', said: '' } : null),
    brain: (events) => ((on = events), {
      ask: (id, t) => did.push(`ask ${id} ${t}`),
      interrupt: () => did.push('interrupt'),
      reply: (id, a) => did.push(`reply ${id} ${a.answer}`),
      close: () => did.push('close'),
    }),
    tryPin: createDoor(CONFIG).keypad(),
    digits: 6,
    ...over,
  })
  const line = (level, n) => {
    for (let i = 0; i < n; i++) call.audio(toMulaw(Float32Array.from({ length: FRAME }, () => (Math.random() - 0.5) * 2 * level)))
  }
  return {
    call, did, get on() { return on },
    /** Sentences sent to the line since he was last stopped. */
    waiting: () => marks.filter((m) => m.split(':')[0] === marks.at(-1).split(':')[0]).length,
    key: (s) => [...s].forEach(call.digit),
    /** Everything he has said so far has been heard. */
    async quiet() { await sleep(20); marks.splice(0).forEach(call.heard) },
    async speak(...texts) {
      for (const text of texts) {
        hears.push(typeof text === 'string' ? { text } : text)
        line(0.001, 20)
        line(0.3, 30)
        line(0.001, 40)
        await sleep(20)
      }
      await sleep(260)
    },
    start: () => (line(0.001, 20), line(0.3, 30)),
  }
}
const opened = async (over) => {
  const p = pretend(over)
  p.key('482913')
  await p.quiet()
  p.did.length = 0
  return p
}

test('nothing is heard and no brain is opened before the code', async () => {
  const p = pretend()
  await p.speak('Open the front door.')
  assert.equal(p.on, undefined)
  assert.deepEqual(p.did, ['say Your code, please.'])
  p.call.end('test')
})
test('wrong codes end the call', async () => {
  const p = pretend()
  p.key('000000111111222222')
  await p.quiet()
  assert.equal(p.on, undefined)
  assert.ok(p.did.includes('hang up'))
})
test('no code at all ends the call', async () => {
  const p = pretend({ times: { code: 30 } })
  await sleep(60)
  await p.quiet()
  assert.ok(p.did.includes('hang up'))
})
test('a question goes to Claude and the answer is spoken', async () => {
  const p = await opened()
  await p.speak('Jarvis, what is the capital of Peru?')
  p.on.text('p1', 'It is Lima, ')
  p.on.text('p1', 'sir. Shall I')
  p.on.text('old', 'NOT THIS. ')
  p.on.done('p1', '')
  assert.deepEqual(p.did, ['ask p1 what is the capital of Peru?', 'say It is Lima, sir.', 'say Shall I'])
  p.call.end('test')
})
test('hung up on part way, what they had said is kept', async () => {
  const kept = []
  const left = (w) => kept.push(w)
  // Words made out, and still waiting to hear if there are more.
  let p = await opened({ left })
  p.speak('Book the hall and')
  await sleep(60)
  p.call.end('test')
  await sleep(20)
  assert.deepEqual(kept.splice(0), [{ text: 'Book the hall and' }])
  // In the middle of a sentence.
  p = await opened({ left, ears: async () => ({ text: 'Send Sam the' }) })
  p.start()
  p.call.end('test')
  await sleep(20)
  assert.deepEqual(kept.splice(0), [{ text: 'Send Sam the' }])
  // Already with Claude, which keeps it itself, and he was still speaking.
  p = await opened({ left })
  await p.speak('What is on today?')
  p.on.text('p1', 'Three things today. ')
  p.on.done('p1', 'Three things today.')
  p.call.end('test')
  await sleep(20)
  assert.deepEqual(kept.splice(0), [{ unheard: true }])
  // A goodbye leaves nothing over.
  p = await opened({ left })
  await p.speak('Goodbye.')
  p.call.end('test')
  await sleep(20)
  assert.deepEqual(kept, [])
})
test('a plain command never reaches Claude', async () => {
  const p = await opened()
  await p.speak('Volume forty, volume.')
  assert.deepEqual(p.did, ['say Volume 40'])
  p.call.end('test')
})
test('talking over him stops him; a noise only pauses him', async () => {
  const p = await opened()
  await p.speak('Tell me a story.')
  p.on.text('p1', 'Once upon a time. ')
  await sleep(10)
  await p.speak('')
  assert.deepEqual(p.did.slice(1), ['say Once upon a time.', 'clear'])
  assert.equal(p.waiting(), 1, 'and he says it again')
  p.did.length = 0
  await p.speak('Something else please, a poem.')
  assert.deepEqual(p.did, ['clear', 'interrupt', 'clear', 'ask p2 Something else please, a poem.'])
  p.call.end('test')
})
test('told to stop, he stops and says nothing', async () => {
  const p = await opened()
  await p.speak('Tell me a story.')
  p.on.text('p1', 'Once upon a time. ')
  await sleep(10)
  p.did.length = 0
  await p.speak('Stop.')
  assert.ok(p.did.includes('interrupt'))
  assert.ok(!p.did.some((d) => /^(?:ask|say)/.test(d)), p.did.join())
  p.call.end('test')
})
test('somebody else on the line is not obeyed', async () => {
  const p = await opened()
  await p.speak({ text: '', stranger: true, unsure: false })
  assert.deepEqual(p.did, [])
  p.call.end('test')
})

test('refused for his voice, he says so every time, and never just goes quiet', async () => {
  const near = { text: '', stranger: true, unsure: true, near: true }
  const p = await opened({ show: () => {} })
  const says = () => p.did.splice(0).filter((d) => d.startsWith('say'))
  // A cough must not use up the one remark.
  await p.speak({ text: '', stranger: true, unsure: true, near: false })
  assert.equal(says().length, 1)
  await p.quiet()
  for (let i = 0; i < 4; i++) {
    await p.speak(near)
    assert.equal(says().length, 1, `refusal ${i + 1}`)
    await p.quiet()
    await sleep(950)
  }
  await p.speak({ text: '', stranger: true, unsure: true, near: false })
  assert.deepEqual(says(), [], 'other sounds are remarked on once')
  await p.speak('What time is it in Paris?')
  assert.ok(p.did.some((d) => d.startsWith('ask')), 'and he is listening all along')
  p.call.end('test')
})
test('an answer refused for his voice is not a yes, and is asked for again', async () => {
  const p = await opened({ show: () => {} })
  await p.speak('Send it to Ann now please.')
  p.on.confirm('q1', PREVIEW)
  await p.quiet()
  await sleep(950)
  for (let i = 0; i < 2; i++) {
    p.did.length = 0
    await p.speak({ text: '', stranger: true, unsure: true, near: false })
    assert.match(p.did.join(), /yes or no on the screen/)
    assert.ok(!p.did.some((d) => d.startsWith('reply')))
    await p.quiet()
    await sleep(950)
  }
  await p.speak('Go ahead and send it.')
  assert.ok(p.did.includes('reply q1 yes'), String(p.did))
  p.call.end('test')
})

const PREVIEW = { title: 'Send', site: 'Mail', rows: [['To', 'Ann']], said: 'Shall I, sir?' }
test('only a clear yes is a yes', async () => {
  for (const [said, answer] of [['Yes.', 'yes'], ['Yes, but change the time.', 'unclear'], ['No.', 'no']]) {
    const p = await opened()
    await p.speak('Send it to Ann now please.')
    p.on.confirm('q1', PREVIEW)
    await p.quiet()
    await p.speak(said)
    assert.ok(p.did.includes(`reply q1 ${answer}`), `${said}: ${p.did}`)
    p.call.end('test')
  }
})
test('a yes begun before the question was put is not an answer to it', async () => {
  const p = await opened()
  await p.speak('Send it to Ann now please.')
  p.start()
  await sleep(5)
  p.on.confirm('q1', PREVIEW)
  await p.speak('Yes.')
  assert.ok(!p.did.includes('reply q1 yes'), String(p.did))
  p.call.end('test')
})
test('silence, or hanging up, is a no', async () => {
  const p = await opened({ times: { answer: 40 } })
  await p.speak('Send it to Ann now please.')
  p.on.confirm('q1', PREVIEW)
  await p.quiet()
  await sleep(80)
  assert.ok(p.did.includes('reply q1 timeout'))
  p.on.confirm('q2', PREVIEW)
  p.call.end('hung up')
  assert.ok(p.did.includes('reply q2 no'))
  assert.equal(p.did.at(-1), 'close')
})
test('goodbye ends the call', async () => {
  const p = await opened()
  await p.speak('Goodbye Jarvis.')
  await p.quiet()
  assert.deepEqual(p.did.slice(-2), ['hang up', 'close'])
})

test('setup takes a number however it is written, and no obvious codes', () => {
  for (const n of ['07700 900123', '+44 7700 900123', '+44 (0)7700 900123', '0044 7700 900123']) assert.equal(ukNumber(n), '+447700900123', n)
  assert.equal(ukNumber('020 7946 0000'), null)
  const status = { BackendState: 'Running', Self: { DNSName: 'mac.tail1.ts.net.', UserID: 7 }, User: { 7: { LoginName: 'a@b.c' } } }
  assert.deepEqual(fromTailscale(status), { url: 'https://mac.tail1.ts.net:8443', login: 'a@b.c' })
  assert.throws(() => fromTailscale({ ...status, BackendState: 'Stopped' }), /not connected/)
  assert.deepEqual(['111111', '123456', '654321', '482913'].map(obvious), [true, true, true, false])
})

test('the call screen hears and speaks at full quality', () => {
  const t = tone(3000, 16000, 0.2)
  const b = toWav(t, 16000).subarray(44)
  assert.equal(WIDE.decode(b).length, t.length)
  assert.equal(readWav(WIDE.forEars(t)).samples.length, t.length)
  const his = toWav(tone(5000, 24000, 0.1), 24000)
  assert.deepEqual(WIDE.forLine(his), his.subarray(44))
})
test('with a screen he is let straight in, shows the question, and takes a button', async () => {
  const seen = []
  const p = pretend({ tryPin: undefined, show: (m) => seen.push(m) })
  await p.quiet()
  assert.match(p.did[0], /^say Good/)
  await p.speak('Send it to Ann now please.')
  p.on.confirm('q1', PREVIEW)
  await sleep(10)
  assert.deepEqual(seen.find((m) => m.ask), { ask: PREVIEW, id: 'q1' })
  assert.ok(!p.did.includes('say To: Ann.'), 'it is on the screen, so not read out')
  p.call.press('old', true)
  assert.ok(!p.did.some((d) => d.startsWith('reply')))
  p.call.press('q1', true)
  p.call.press('q1', true)
  assert.deepEqual(p.did.filter((d) => d.startsWith('reply')), ['reply q1 yes'])
  assert.ok(seen.some((m) => m.asked === 'q1'))
  p.on.confirm('q2', PREVIEW)
  p.call.press('q2', 'true')
  assert.ok(p.did.includes('reply q2 no'), 'only a real yes')
  p.call.end('test')
})

test('his own voice coming back through the speaker does not stop him, and theirs does', async () => {
  let them = false
  const seen = []
  const p = await opened({ whose: async () => ({ same: them }), show: (m) => seen.push(m) })
  await p.speak('Tell me a story.')
  p.on.text('p1', 'Once upon a time. ')
  await sleep(10)
  p.did.length = 0
  const talk = async () => { for (let i = 0; i < 8; i++) (p.start(), await sleep(2)) }
  await talk()
  assert.deepEqual(p.did, [], 'he carries on')
  await p.quiet()
  await p.speak({ text: '', stranger: true, unsure: true })
  assert.deepEqual(p.did, [], 'and does not ask himself who he is')
  p.on.text('p1', 'There was a king. ')
  await sleep(10)
  p.did.length = 0
  them = true
  await talk()
  assert.deepEqual(p.did, ['clear'])
  p.call.end('test')
})
/** A call where he is part way through a story, and a voice that comes to `whose` talks over him. */
async function midStory(whose) {
  const asked = []
  const heard = []
  const p = await opened({ whose: async () => whose, show: () => {}, ears: async (wav, how) => (asked.push({ long: wav.length, ...how }), heard.shift() ?? { text: '' }) })
  heard.push({ text: 'Tell me a story.' })
  await p.speak('')
  p.on.text('p1', 'Once upon a time. There was a king. ')
  await sleep(10)
  p.did.length = asked.length = 0
  /** Half a second at a time, so that he can listen as they go. */
  const talk = async () => {
    for (let i = 0; i < 3; i++) (p.start(), await sleep(8))
    await p.speak('')
  }
  return { ...p, talk, asked, heard, said: () => p.did.filter((d) => /^(?:ask|say)/.test(d)) }
}
const perhaps = { same: false, maybe: true, other: false }

test('a voice that may be theirs silences him, and what follows is the new task', async () => {
  const p = await midStory(perhaps)
  p.heard.push({ text: 'Open my calendar instead.' })
  await p.talk()
  assert.ok(p.did.includes('clear'))
  assert.ok(p.asked[0].over && p.asked[0].clear > 0, 'judged on what was said once he was quiet')
  assert.ok(p.did.includes('interrupt'))
  assert.deepEqual(p.said(), ['ask p2 Open my calendar instead.'])
  p.call.end('test')
})
test('what he goes on to think of is kept back while they are talking', async () => {
  const p = await midStory({ same: true })
  for (let i = 0; i < 3; i++) (p.start(), await sleep(5))
  const lines = p.waiting()
  p.on.text('p1', 'The king had a dog. ')
  await sleep(20)
  assert.equal(p.waiting(), lines, 'nothing more is sent to the phone')
  p.call.end('test')
})
test('cut short and not known, it is put in front of what they say next', async () => {
  const p = await midStory(perhaps)
  p.heard.push({ text: '', stranger: true, maybe: true }, { text: 'Jarvis, open my calendar.' })
  await p.talk()
  assert.deepEqual(p.said(), [], 'he waits for them')
  await p.talk()
  assert.ok(p.asked[1].long > p.asked[0].long * 1.5, 'both are listened to together')
  assert.deepEqual(p.said(), ['ask p2 open my calendar.'])
  p.call.end('test')
})
test('if nothing comes of it he goes on from where he was', async () => {
  const p = await midStory(perhaps)
  p.heard.push({ text: '', stranger: true, maybe: true })
  await p.talk()
  assert.ok(!p.did.includes('interrupt'))
  const before = p.waiting()
  await sleep(2100)
  assert.ok(p.waiting() !== before || p.waiting() > 0)
  p.did.length = 0
  await p.quiet()
  p.on.text('p1', 'The king had a dog. ')
  await sleep(10)
  assert.deepEqual(p.did, ['say The king had a dog.'])
  p.call.end('test')
})
test('his own words, made out from under theirs, are never a request', async () => {
  const p = await midStory(perhaps)
  p.heard.push({ text: 'Once upon a time there was a king.' }, { text: 'Open my calendar.' })
  await p.talk()
  assert.deepEqual(p.said(), ['ask p2 Open my calendar.'], 'only the part after he was quiet')
  p.call.end('test')
})
test('his own words are known when they come back', () => {
  assert.ok(isEcho('the capital of Peru is Lima', 'Good evening, sir. The capital of Peru is Lima, sir.'))
  assert.ok(!isEcho('And what about Chile?', 'The capital of Peru is Lima, sir.'))
  assert.ok(!isEcho('', 'Good evening, sir.'))
})
test('a voice lesson learns what was read, and nothing else', async () => {
  const seen = [], saved = []
  let said = null
  const l = createLesson({ show: (m) => seen.push(m), pause: 0, learn: async () => said, save: async (p, k) => (saved.push([p, k]), { knew: p.length, of: p.length }) })
  const card = () => seen.findLast((m) => m.card)?.card
  const talk = async (what) => {
    said = what
    for (const [level, n] of [[0.001, 20], [0.3, 30], [0.001, 30]]) for (let i = 0; i < n; i++) l.audio(WIDE_BYTES(level))
    await sleep(8)
  }
  await talk({ text: 'did you put the bins out this morning', print: 'other', seconds: 2 })
  assert.deepEqual([card().n, card().note], [1, 'Once more, please'])
  await talk({ text: LINES[0].text.slice(0, 20), print: 'a', seconds: 1 })
  assert.deepEqual([card().n, card().note], [1, 'Go on'])
  await talk({ text: LINES[0].text.slice(20), print: 'a', seconds: 1 })
  assert.equal(card().n, 2)
  l.skip()
  assert.equal(card().n, 3)
  for (let i = 2; i < LINES.length; i++) await talk({ text: LINES[i].text, print: 'a', seconds: 1 })
  assert.equal(saved.length, 1)
  assert.equal(saved[0][0].length, LINES.length)
  assert.ok(saved[0][0].every((p) => p === 'a') && LINES.length > ENOUGH)
  assert.deepEqual(seen.at(-1).finished, { error: undefined, knew: LINES.length, of: LINES.length })
})
const WIDE_BYTES = (level) => toWav(Float32Array.from({ length: 320 }, () => (Math.random() - 0.5) * 2 * level), 16000).subarray(44)

const APP = { url: 'https://mac.tail1.ts.net:8443', login: 'owner@example.com' }
const OURS = { host: 'mac.tail1.ts.net:8443', 'tailscale-user-login': APP.login }
async function screen(t) {
  const dir = mkdtempSync(join(tmpdir(), 'phone-test-'))
  const file = join(dir, 'devices.key')
  const calls = []
  const server = serveScreen({
    app: APP, door: createDoor(CONFIG), devices: createDevices(file), bridgeUp: async () => true, over: () => {},
    teaching: { learn: async () => ({ text: '' }), save: async () => ({}) },
    start: () => (calls.push(1), { audio() {}, heard() {}, press() {} }),
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  t.after(() => (server.closeAllConnections(), server.close(), rmSync(dir, { recursive: true })))
  const get = (path, headers = OURS, body) =>
    new Promise((ok, no) => {
      const req = http.request({ port, host: '127.0.0.1', path, method: body ? 'POST' : 'GET', headers }, async (res) => {
        let text = ''
        for await (const c of res) text += c
        ok({ status: res.statusCode, headers: res.headers, text })
      })
      req.on('error', no).end(body)
    })
  const line = (headers) =>
    new Promise((r) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/line`, { headers })
      ws.on('open', () => (ws.terminate(), r('open'))).on('error', () => r('refused'))
    })
  const lesson = (headers, code) =>
    new Promise((r) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/lesson`, { headers })
      ws.on('open', () => ws.send(JSON.stringify({ code }))).on('error', () => r('refused'))
      ws.on('message', (m) => (ws.terminate(), r(Object.keys(JSON.parse(m.toString()))[0])))
    })
  return { get, line, lesson, file, calls }
}
test('the call screen is only for the owner, at its own address', async (t) => {
  const { get } = await screen(t)
  assert.equal((await get('/')).status, 200)
  assert.equal((await get('/', { host: OURS.host })).status, 403)
  assert.equal((await get('/', { ...OURS, 'tailscale-user-login': 'other@example.com' })).status, 403)
  assert.equal((await get('/', { ...OURS, host: 'evil.example' })).status, 403)
  assert.equal((await get('/../package.json')).status, 404)
})
test('a line needs the code first, from this page', async (t) => {
  const { get, line, file, calls } = await screen(t)
  const page = { ...OURS, origin: 'https://mac.tail1.ts.net:8443' }
  assert.equal(await line(page), 'refused')
  assert.equal((await get('/code', page, JSON.stringify({ code: '000000' }))).status, 403)
  assert.equal((await get('/code', OURS, JSON.stringify({ code: '482913' }))).status, 404, 'not from our page')
  const right = await get('/code', page, JSON.stringify({ code: '482913' }))
  assert.equal(right.status, 200)
  const [set] = right.headers['set-cookie']
  assert.match(set, /HttpOnly; Secure; SameSite=Strict/)
  const cookie = set.split(';')[0]
  assert.ok(!readFileSync(file, 'utf8').includes(cookie.split('=')[1]), 'only its hash is kept')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(JSON.parse((await get('/ready', { ...OURS, cookie })).text).known, true)
  assert.equal(await line({ ...page, cookie: `jarvis=${'0'.repeat(64)}` }), 'refused')
  assert.equal(await line({ ...page, cookie, origin: 'https://evil.example' }), 'refused')
  assert.equal(await line({ page, host: OURS.host, origin: page.origin, cookie }), 'refused', 'no login')
  assert.equal(await line({ ...page, cookie }), 'open')
  assert.equal(calls.length, 1)
})
test('a voice lesson wants the code again, even from a known device', async (t) => {
  const { get, lesson } = await screen(t)
  const page = { ...OURS, origin: 'https://mac.tail1.ts.net:8443' }
  assert.equal(await lesson(page, '482913'), 'refused')
  const cookie = (await get('/code', page, JSON.stringify({ code: '482913' }))).headers['set-cookie'][0].split(';')[0]
  for (const bad of ['000000', undefined, { a: 1 }]) assert.equal(await lesson({ ...page, cookie }, bad), 'refused')
  assert.equal(await lesson({ ...page, cookie }, '482913'), 'card')
})
test('guessing the code shuts the call screen too', async (t) => {
  const { get } = await screen(t)
  const page = { ...OURS, origin: 'https://mac.tail1.ts.net:8443' }
  for (let i = 0; i < 6; i++) await get('/code', page, JSON.stringify({ code: '000000' }))
  assert.deepEqual(JSON.parse((await get('/code', page, JSON.stringify({ code: '482913' }))).text), { shut: true })
})
test('devices are forgotten after 30 days', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-test-'))
  let t = 0
  const d = createDevices(join(dir, 'x.key'), { now: () => t })
  const token = d.add()
  assert.equal(d.knows(token), true)
  t = 31 * 24 * 60 * 60_000
  assert.equal(d.knows(token), false)
  rmSync(dir, { recursive: true })
})
test('Claude cannot read the known devices', () => {
  assert.match(pathProblem(`${process.env.HOME}/.jarvis/phone-devices.key`, { cwd: '/', roots: ['/'] }) ?? '', /credentials/)
})
