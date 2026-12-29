/**
 * Putting a note in Apple Notes and a reminder in Apple Reminders, so that both
 * reach the user's phone. Only ever adds, and only takes back a reminder that
 * was put there from here.
 *
 * Their words are handed over as arguments, never made part of a script.
 */
import { execFile } from 'node:child_process'
import { appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const FOLDER = 'Jarvis'
const osa = async (lines, args, timeout = 12_000) => (await run('/usr/bin/osascript', [...lines.flatMap((l) => ['-e', l]), ...args], { timeout })).stdout.trim()

export const NOTE = [
  'on run argv',
  'tell application "Notes"',
  `if not (exists folder "${FOLDER}") then make new folder with properties {name:"${FOLDER}"}`,
  `make new note at folder "${FOLDER}" with properties {body:(item 1 of argv)}`,
  'end tell',
  'return "ok"',
  'end run',
]
/** The moment as seconds from now: a written date would depend on the Mac's language. */
export const REMIND = [
  'on run argv',
  'set due to (current date) + ((item 2 of argv) as integer)',
  'tell application "Reminders"',
  `if not (exists list "${FOLDER}") then make new list with properties {name:"${FOLDER}"}`,
  `set r to make new reminder at end of list "${FOLDER}" with properties {name:(item 1 of argv), due date:due, remind me date:due}`,
  'return id of r',
  'end tell',
  'end run',
]
export const UNREMIND = ['on run argv', 'tell application "Reminders"', `delete (first reminder of list "${FOLDER}" whose id is (item 1 of argv))`, 'end tell', 'end run']

const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** The first line is what Notes calls it. */
export function noteBody(title, text) {
  const rest = text.split('\n').map((l) => `<div>${html(l) || '<br>'}</div>`).join('')
  return `<div><h1>${html(title)}</h1></div>${rest}`
}
export const titleOf = (text) => {
  const first = text.split('\n')[0].trim().replace(/^./, (c) => c.toUpperCase())
  return first.length <= 60 ? first : `${first.slice(0, 57).replace(/\s+\S*$/, '')}…`
}

/** Where it went: 'Notes', or the file it was put in when Notes would not take it. */
export async function addNote({ title, text }, { script = osa, folder = join(homedir(), 'Documents', 'Jarvis Notes'), now = new Date() } = {}) {
  const words = text.trim()
  if (!words) throw new Error('there is nothing to write')
  const name = (title ?? '').trim() || titleOf(words)
  try {
    await script(NOTE, [noteBody(name, name === words.replace(/^./, (c) => c.toUpperCase()) ? '' : words)])
    return { where: 'Notes', name }
  } catch (err) {
    console.warn(`[jarvis] Notes did not take it: ${String(err?.message).split('\n').pop().slice(0, 120)}`)
    await mkdir(folder, { recursive: true })
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    await appendFile(join(folder, `${day}.md`), `## ${name}\n\n${words}\n\n`, { mode: 0o600 })
    return { where: 'file', name }
  }
}

export const addReminder = (what, at, { script = osa, now = Date.now() } = {}) => script(REMIND, [what.replace(/^./, (c) => c.toUpperCase()), String(Math.max(1, Math.round((at - now) / 1000)))], 20_000)
export const dropReminder = (id, { script = osa } = {}) => script(UNREMIND, [id])

/** A notice from the Mac itself, for when he cannot say it. */
export const notify = (text, { script = osa } = {}) => script(['on run argv', 'display notification (item 1 of argv) with title "Jarvis" sound name "Glass"', 'end run'], [text])
