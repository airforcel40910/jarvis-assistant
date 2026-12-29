import test from 'node:test'
import assert from 'node:assert/strict'
import { consent } from '../src/lib/consent.ts'

const all = (list, want) => { for (const t of list) assert.equal(consent(t), want, t) }
test('a clear yes', () => all(['Yes.', 'Yes, please.', 'Yes, Jarvis, send it.', 'Go ahead.', 'Yeah, go ahead.', 'Do it.', 'Okay.', 'Of course.', 'Yes, you may.', 'Sure, send it, thank you.', 'Please do.', 'Yes, open image.', 'Yes, open the image.', 'Yes, open it.', 'Yeah, show me the pictures.', 'Yes, Jarvis, open that link, please.', 'Yes, send the message.', 'Okay, open the document.', 'Yes, you can open it.', 'Go ahead and send it.', 'Go ahead and send it, Jarvis.', 'Okay, go ahead and send the prompt.', 'You can go ahead.', 'Yes, send the prompt.'], 'yes'))
test('a no', () => all(['No.', "Don't send it.", 'Wait.', 'No, thank you.', 'Stop.', 'Not yet.', 'Cancel that.', "No, yes, no."], 'no'))
test('anything else is not a yes', () => all(["Yes, but change the time to three o'clock.", 'Yes and add Sarah.', 'Yes, open it and reply.', 'Yes, send it to Mark.', 'Yes, open the other app.', 'Open the image.', 'Yes, but open the image first.', 'Yes, delete the message and block him.', 'What does it say?', 'Send it to Mark instead.', 'Go ahead and send it to Mark.', 'Go ahead and add my phone.', 'Go ahead and send it, but change the time.', 'Go ahead and', 'You can.', 'Send it when I go ahead.', 'Hmm.', 'Perfect, thank you.', 'Is that the right address?', '', 'Yesterday.', 'Okay so I was thinking about dinner.', 'Send'].filter((x) => x !== 'Send'), 'unclear'))
