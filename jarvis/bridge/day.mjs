/** Timers, reminders, alarms and notes: at once when plainly put, and as tools for Claude. */
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { createAlarms, doDay } from './alarms.mjs'
import { addNote, addReminder, dropReminder } from './apple-notes.mjs'
import { dayIn, sayWhen } from './day-words.mjs'

export const alarms = createAlarms()

/** Its twin in Apple Reminders, which reaches their phone. He rings either way. */
function twin(item) {
  if (item?.kind !== 'reminder') return
  addReminder(item.what, item.at).then(
    (apple) => (alarms.list().some((x) => x.id === item.id) ? alarms.note(item.id, { apple }) : dropReminder(apple)),
  ).catch((err) => console.warn(`[jarvis] Reminders did not take it: ${String(err?.message).split('\n').pop().slice(0, 120)}`))
}
const untwin = (gone) => gone?.forEach((x) => x.apple && dropReminder(x.apple).catch(() => {}))

async function perform(a) {
  if (a.do === 'note') {
    const { where, name } = await addNote({ title: a.title, text: a.what })
    return where === 'Notes'
      ? { shown: `Noted: ${name}`, said: 'Noted, sir.', did: 'Made a note' }
      : { shown: `Noted in Documents, Jarvis Notes: ${name}`, said: 'Noted, sir, but in a file. Notes would not take it.', did: 'Made a note' }
  }
  const { item, gone, ...done } = doDay(a, alarms)
  twin(item)
  untwin(gone)
  return done
}

export const isDay = (text) => dayIn(text) !== null

/** Done now, or null when it is not one of these. */
export async function dayNow(text) {
  const a = dayIn(text)
  if (!a) return null
  try {
    return await perform(a)
  } catch (err) {
    console.warn(`[jarvis] ${a.do} failed: ${String(err?.message).slice(0, 160)}`)
    return { shown: `That did not work: ${String(err?.message).slice(0, 120)}.`, said: 'That did not work, sir.', did: '' }
  }
}

const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) })
const attempt = async (a) => {
  try {
    return reply((await perform(a)).shown)
  } catch (err) {
    return reply(`Failed: ${String(err?.message).slice(0, 160)}`, true)
  }
}
const row = (x) => `[${x.id}] ${x.kind}${x.what ? ` "${x.what}"` : ''} ${sayWhen(x.at)}`

export function dayServer({ confirm }) {
  return createSdkMcpServer({
    name: 'jarvis_day',
    version: '1.0.0',
    alwaysLoad: true,
    tools: [
      tool(
        'day_set',
        'Set a timer, reminder or alarm. You say it aloud when it is due; a reminder also goes to Apple Reminders, so it reaches their phone. Only when they ask.',
        {
          kind: z.enum(['timer', 'reminder', 'alarm']),
          at: z.string().max(40).optional().describe('Local date and time, "2026-12-28T17:30". For a reminder or alarm.'),
          minutes: z.number().positive().max(10_080).optional().describe('From now. For a timer, or "in twenty minutes".'),
          what: z.string().max(300).optional().describe('What for, in their words: "call Dad".'),
        },
        async ({ kind, at, minutes, what = '' }) => {
          const when = minutes ? Date.now() + minutes * 60_000 : /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(at ?? '') ? new Date(at).getTime() : NaN
          if (!Number.isFinite(when)) return reply('Give minutes, or at as a local date and time.', true)
          if (kind === 'reminder' && !what.trim()) return reply('A reminder of what?', true)
          return attempt(kind === 'timer' ? { do: 'timer', ms: when - Date.now(), what } : { do: kind, at: when, what })
        },
      ),
      tool('day_list', 'Every timer, reminder and alarm that is set, with ids.', {}, async () => reply(alarms.list().map(row).join('\n') || 'None are set.')),
      tool('day_cancel', 'Cancel timers, reminders or alarms, by id from day_list. Only those they asked to cancel. More than one is put to them here.', { ids: z.array(z.string()).min(1).max(100) }, async ({ ids }) => {
        const found = alarms.list().filter((x) => ids.includes(x.id))
        if (!found.length) return reply('No such id. Look at day_list again.', true)
        if (found.length > 1) {
          const { answer } = await confirm({ title: `Cancel ${found.length}`, site: 'Timers and reminders', rows: found.map((x, i) => [String(i + 1), row(x).replace(/^\[\w+\] /, '')]), said: `Cancel all ${found.length}. Shall I, sir?` })
          if (answer !== 'yes') return reply('They did not say yes. Nothing was cancelled.', true)
        }
        const gone = found.map((x) => alarms.remove(x.id)).filter(Boolean)
        untwin(gone)
        return reply(`Cancelled ${gone.length}.`)
      }),
      tool('note_add', 'Write a new note in Apple Notes, in the folder Jarvis. Only when they ask for a note. It never changes a note there already.', { title: z.string().max(120).optional(), text: z.string().min(1).max(20_000).describe('Plain text; new lines are kept.') }, async ({ title, text }) => attempt({ do: 'note', title, what: text })),
    ],
  })
}
