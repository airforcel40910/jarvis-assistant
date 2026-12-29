/**
 * Chrome's profiles: which there are, opening one, and seeing which it was.
 *
 * Names come from the list Chrome keeps for its own profile picker ("Local
 * State"). Only that list is taken from it, and no profile's own folder, where
 * the passwords, cookies and history are, is ever opened. Which profile a window
 * belongs to is read back from its title and Chrome's Profiles menu.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createHelper } from './hands.mjs'
import { screens } from './screens.mjs'

const LIST = join(homedir(), 'Library/Application Support/Google/Chrome/Local State')
const run = promisify(execFile)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const squash = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
const bare = (s) => s.replace(/\.(?:co|org|ac|gov)\.\w{2}$|\.[a-z]{2,}$/i, '')

/** What Chrome's own list says, as { dir, name, label, spoken, also }. */
export function profilesIn(state) {
  const all = Object.entries(state?.profile?.info_cache ?? {})
    // A folder name goes on Chrome's command line, so it has to look like one.
    .filter(([dir, p]) => /^(?:Default|Profile \d+)$/.test(dir) && p?.name)
    .map(([dir, p]) => ({ dir, name: String(p.name), given: String(p.gaia_given_name ?? ''), email: String(p.user_name ?? '') }))
  return all.map(({ dir, name, given, email }) => {
    const own = given && all.filter((x) => squash(x.given) === squash(given)).length === 1 ? given : ''
    return {
      dir,
      name,
      // How Chrome writes it on windows and in its menu.
      label: given && given !== name ? `${given} (${name})` : name,
      spoken: own && bare(name) !== name ? own : bare(name),
      also: [own, bare(name)].filter(Boolean),
      email,
    }
  })
}
export async function readProfiles(read = readFile) {
  try {
    return profilesIn(JSON.parse(await read(LIST, 'utf8')))
  } catch {
    return []
  }
}

/** How many letters apart. */
function apart(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** The profiles meant by "personal", "harbour" or "morning light". Best guesses only when nothing fits. */
export function matchProfile(said, all) {
  const want = squash(String(said).toLowerCase().replace(/\b(?:my|the|google|chrome|profile|account|user|window)\b/g, ' '))
  if (!want) return []
  const names = (p) => [p.name, ...p.also].map(squash)
  const tiers = [
    (p) => names(p).includes(want),
    (p) => want.length > 2 && names(p).some((n) => n.startsWith(want)),
    (p) => want.length > 3 && names(p).some((n) => n.includes(want)),
    (p) => want.length > 3 && squash(p.email).startsWith(want),
  ]
  for (const t of tiers) {
    const found = all.filter(t)
    if (found.length) return found
  }
  // Misheard: "harbor", "morning lite".
  if (want.length < 5) return []
  const near = all.map((p) => ({ p, d: Math.min(...names(p).flatMap((n) => [n, n.slice(0, want.length)]).map((n) => apart(want, n))) })).sort((a, b) => a.d - b.d)
  return near[0] && near[0].d <= Math.floor(want.length / 3) && near[0].d < (near[1]?.d ?? 99) ? [near[0].p] : []
}

/** The profile a window's title ends with. Longest first: one may end like another. */
export const profileOf = (title, all) =>
  [...all].sort((a, b) => b.label.length - a.label.length).find((p) => String(title).endsWith(` – ${p.label}`)) ?? null

const said = (list) => list.map((p) => p.spoken).join(', ').replace(/, ([^,]*)$/, ' and $1')

export function createProfiles({ read = readProfiles, make = createHelper, place = screens, sh = run, tries = 24 } = {}) {
  const withHands = async (f) => {
    const hands = make()
    try {
      return await f(hands)
    } finally {
      hands.stop()
    }
  }
  /** Both have to agree: the front window's title, and the tick in the menu. */
  const inFront = (now, all) => {
    const p = profileOf(now.windows[0] ?? '', all)
    const ticked = now.menu.find((m) => m.on)?.title
    return p && ticked === p.label ? p : null
  }
  return {
    list: read,
    async which() {
      const all = await read()
      const now = await withHands((h) => h.ask({ do: 'profiles' }))
      const p = inFront(now, all)
      const have = `You have ${said(all)}.`
      return { shown: `${p ? `Chrome is in ${p.name}. ` : ''}Profiles: ${all.map((x) => x.name).join(', ')}.`, said: `${p ? `Chrome is in your ${p.spoken} profile, sir. ` : ''}${have}` }
    },
    /** Bring that profile's window forward, or open one. `fresh`: always a new one. */
    async open({ profile, to, fresh = false }) {
      const all = await read()
      if (!all.length) return { shown: 'I could not read the list of Chrome profiles.', said: 'I cannot see your Chrome profiles, sir.', failed: true }
      const found = matchProfile(profile, all)
      if (!found.length) return { shown: `No Chrome profile called “${profile}”. There are: ${all.map((p) => p.name).join(', ')}.`, said: `I see no profile called ${profile}, sir. You have ${said(all)}.`, failed: true }
      if (found.length > 1) return { shown: `Which one? ${found.map((p) => p.name).join(' · ')}`, said: `Which one, sir? ${said(found)}.`, failed: true }
      const want = found[0]
      return withHands(async (h) => {
        const before = await h.ask({ do: 'profiles' })
        const n = fresh ? -1 : before.windows.findIndex((t) => profileOf(t, all)?.dir === want.dir)
        const count = (w) => w.windows.filter((t) => profileOf(t, all)?.dir === want.dir).length
        if (n >= 0) await h.ask({ do: 'profiles', raise: n })
        else await sh('/usr/bin/open', ['-na', 'Google Chrome', '--args', `--profile-directory=${want.dir}`, '--new-window'], { timeout: 10_000 })
        let now = null
        for (let i = 0; i < tries; i++) {
          now = await h.ask({ do: 'profiles' })
          if (inFront(now, all)?.dir === want.dir && (n >= 0 || count(now) > count(before))) break
          now = null
          await pause(350)
        }
        if (!now) return { shown: `I asked Chrome for ${want.name}, but could not confirm that it opened.`, said: `I asked for your ${want.spoken} profile, sir, but cannot confirm that it opened.`, failed: true }
        const did = n >= 0 ? 'Switched to' : 'Opened'
        if (!to) return { shown: `${did} Chrome in the ${want.name} profile.`, said: `Your ${want.spoken} profile is open, sir.` }
        const r = await place.window({ app: 'Google Chrome', to, wait: 2, standard: true })
        // Moving must not have brought a different window forward.
        const still = inFront(await h.ask({ do: 'profiles' }), all)?.dir === want.dir
        if (r.failed || !still) return { shown: `${did} Chrome in the ${want.name} profile. ${r.failed ? r.shown : 'I could not confirm which screen it is on.'}`, said: `Your ${want.spoken} profile is open, sir. ${r.failed ? r.said : 'I am not certain it moved.'}`, failed: true }
        const where = /(?:on|to) (the .+?)\.$/.exec(r.shown)?.[1] ?? 'that screen'
        return { shown: `${did} Chrome in the ${want.name} profile, on ${where}.`, said: `Your ${want.spoken} profile is open on ${where}, sir.` }
      })
    },
  }
}
export const profiles = createProfiles()
