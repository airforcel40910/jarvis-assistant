/**
 * WhatsApp's and Messages' own histories on this Mac, read and never written.
 *
 * Working the windows showed one chat at a time and cut it off after 1,500
 * letters, newest first to go. The histories hold everything, and answer in a
 * fraction of a second. Run as a process of its own (see messages.mjs), so that
 * a slow disk or a question from macOS cannot hold Jarvis up.
 */
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const LIB = join(homedir(), 'Library')
export const PLACES = {
  WhatsApp: join(LIB, 'Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite'),
  Messages: join(LIB, 'Messages/chat.db'),
  contacts: join(LIB, 'Application Support/AddressBook'),
}
/** Both count from the first of January 2001. */
const EPOCH = 978_307_200
const DAY = 86_400_000
/** One chat may not crowd out the rest, nor all of them slow the answer. */
const EACH = 20
const ONE_CHAT = 60
const LETTERS = 14_000
const LONGEST = 700

const plain = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}|['’‘]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const tail = (s) => (String(s).includes('@') && !/@(?:s\.whatsapp|lid|g\.us)/.test(s) ? String(s).toLowerCase() : String(s).replace(/@.*/, '').replace(/\D/g, '').slice(-9))
const KINDS = { 1: 'photo', 2: 'video', 3: 'voice message', 4: 'contact card', 5: 'location', 7: 'link', 8: 'document', 11: 'GIF', 14: 'deleted message', 15: 'sticker', 38: 'photo to view once', 39: 'video to view once', 46: 'poll' }

/** A code sent to prove who they are is not for reading out. */
export const withoutCodes = (s) => (/\b(?:code|otp|passcode|pin|verification|verify|2fa)\b/i.test(s) ? s.replace(/\b(?:[A-Z]-)?\d(?:[ -]?\d){3,7}\b/g, '(code hidden)') : s)

/** The words of an iMessage are often only in this packed form. */
export function unpack(blob) {
  if (!blob) return ''
  const b = Buffer.from(blob), at = b.indexOf('NSString')
  if (at < 0) return ''
  let i = b.indexOf(0x2b, at + 8)
  if (i < 0) return ''
  let n = b[++i]
  if (n === 0x81) { n = b.readUInt16LE(i + 1); i += 2 } else if (n === 0x82) { n = b.readUInt32LE(i + 1); i += 4 }
  return b.toString('utf8', i + 1, i + 1 + n)
}

function people(dir) {
  const names = new Map()
  const files = [dir, ...(existsSync(join(dir, 'Sources')) ? readdirSync(join(dir, 'Sources')).map((d) => join(dir, 'Sources', d)) : [])]
  for (const f of files) {
    try {
      const db = new DatabaseSync(join(f, 'AddressBook-v22.abcddb'), { readOnly: true })
      for (const [table, column] of [['ZABCDPHONENUMBER', 'ZFULLNUMBER'], ['ZABCDEMAILADDRESS', 'ZADDRESS']])
        for (const r of db.prepare(`select n.${column} a, r.ZFIRSTNAME f, r.ZLASTNAME l, r.ZORGANIZATION o from ${table} n join ZABCDRECORD r on r.Z_PK = n.ZOWNER`).all()) {
          const name = [r.f, r.l].filter(Boolean).join(' ') || r.o
          if (r.a && name) names.set(tail(r.a), name)
        }
      db.close()
    } catch {
      /* no such address book */
    }
  }
  return names
}

/** A name, and not one of WhatsApp's own markings. */
const readable = (s) => Boolean(s) && /\p{L}/u.test(s) && !/@(?:lid|s\.whatsapp|g\.us)|^[\w+/=-]{14,}$|\p{C}/u.test(s)

function whatsapp(file, contacts) {
  const db = new DatabaseSync(file, { readOnly: true })
  const push = new Map(db.prepare('select ZJID j, ZPUSHNAME n from ZWAPROFILEPUSHNAME').all().map((r) => [r.j, r.n]))
  const has = (table, column) => db.prepare(`pragma table_info(${table})`).all().some((c) => c.name === column)
  const talks = has('ZWACHATSESSION', 'ZCONTACTJID') ? new Map(db.prepare('select ZCONTACTJID j, ZPARTNERNAME n from ZWACHATSESSION where ZSESSIONTYPE = 0').all().map((r) => [r.j, r.n])) : new Map()
  const first = has('ZWAGROUPMEMBER', 'ZFIRSTNAME') ? 'g.ZFIRSTNAME' : 'null'
  // As they know them, then as people call themselves, then the number.
  const sender = (r) => {
    const number = /^(\d+)@s\.whatsapp/.exec(r.gj ?? '')?.[1]
    return [talks.get(r.gj), number && contacts.get(tail(number)), push.get(r.gj), r.gf, r.gn].find(readable) || (number ? `+${number}` : 'someone not in their contacts')
  }
  return {
    // Not status posts, nor what they have hidden or locked away.
    chats: () => db.prepare('select Z_PK id, ZPARTNERNAME name, ZUNREADCOUNT unread, (select max(ZMESSAGEDATE) from ZWAMESSAGE where ZCHATSESSION = s.Z_PK and ZMESSAGETYPE not in (6, 10)) real, ZLASTMESSAGEDATE last, ZSESSIONTYPE type, ZARCHIVED archived from ZWACHATSESSION s where ifnull(ZREMOVED, 0) = 0 and ifnull(ZHIDDEN, 0) = 0 and ZSESSIONTYPE in (0, 1) and ZLASTMESSAGEDATE is not null').all()
      .map((c) => ({ id: c.id, name: c.name || 'unknown', group: c.type === 1, archived: Boolean(c.archived), unread: Math.max(0, c.unread ?? 0), at: ((c.real ?? c.last) + EPOCH) * 1000, bare: c.real == null })),
    messages: (id, since, most) => {
      const from = since / 1000 - EPOCH
      const n = db.prepare('select count(*) n from ZWAMESSAGE where ZCHATSESSION = ? and ZMESSAGEDATE >= ? and ZMESSAGETYPE not in (6, 10)').get(id, from).n
      const rows = db.prepare(`select m.ZISFROMME me, m.ZMESSAGEDATE d, m.ZTEXT t, m.ZMESSAGETYPE k, m.ZFROMJID j, g.ZCONTACTNAME gn, ${first} gf, g.ZMEMBERJID gj, i.ZTITLE cap
        from ZWAMESSAGE m left join ZWAGROUPMEMBER g on g.Z_PK = m.ZGROUPMEMBER left join ZWAMEDIAITEM i on i.Z_PK = m.ZMEDIAITEM
        where m.ZCHATSESSION = ? and m.ZMESSAGEDATE >= ? and m.ZMESSAGETYPE not in (6, 10) order by m.ZMESSAGEDATE desc, m.Z_PK desc limit ?`).all(id, from, most)
      return { n, rows: rows.reverse().map((r) => ({ me: Boolean(r.me), at: (r.d + EPOCH) * 1000, who: sender(r), text: [KINDS[r.k] ? `(${KINDS[r.k]})` : '', r.t || (r.k ? r.cap : '') || ''].filter(Boolean).join(' ') || '(something he cannot read)' })) }
    },
    find: (words, since) => db.prepare(`select distinct ZCHATSESSION id from ZWAMESSAGE where ZMESSAGEDATE >= ? and ZTEXT like ? escape '\\'`).all(since / 1000 - EPOCH, words).map((r) => r.id),
  }
}

function imessage(file, contacts) {
  const db = new DatabaseSync(file, { readOnly: true })
  const named = (h) => contacts.get(tail(h)) ?? h
  const NANO = 1e9
  const real = 'm.item_type = 0 and m.associated_message_type = 0'
  return {
    chats: () => {
      const unread = new Map(db.prepare(`select j.chat_id id, count(*) n from message m join chat_message_join j on j.message_id = m.ROWID where m.is_read = 0 and m.is_from_me = 0 and ${real} and m.date / ${NANO} > ? group by j.chat_id`).all(Date.now() / 1000 - EPOCH - 30 * 86_400).map((r) => [r.id, r.n]))
      return db.prepare(`select c.ROWID id, c.display_name name, c.chat_identifier who, c.style style, c.is_archived archived, max(j.message_date) / ${NANO} last from chat c join chat_message_join j on j.chat_id = c.ROWID group by c.ROWID`).all().map((c) => {
        const others = c.name ? [] : db.prepare('select h.id h from chat_handle_join j join handle h on h.ROWID = j.handle_id where j.chat_id = ?').all(c.id).map((r) => named(r.h))
        return { id: c.id, name: c.name || [...new Set(others)].join(', ') || named(c.who), group: c.style === 43, archived: Boolean(c.archived), unread: unread.get(c.id) ?? 0, at: (c.last + EPOCH) * 1000 }
      })
    },
    messages: (id, since, most) => {
      const from = since / 1000 - EPOCH, where = `j.chat_id = ? and m.date / ${NANO} >= ? and ${real}`
      const n = db.prepare(`select count(*) n from message m join chat_message_join j on j.message_id = m.ROWID where ${where}`).get(id, from).n
      const rows = db.prepare(`select m.is_from_me me, m.date / ${NANO} d, m.text t, m.attributedBody b, m.cache_has_attachments a, h.id h from message m join chat_message_join j on j.message_id = m.ROWID left join handle h on h.ROWID = m.handle_id where ${where} order by m.date desc limit ?`).all(id, from, most)
      return { n, rows: rows.reverse().map((r) => ({ me: Boolean(r.me), at: (r.d + EPOCH) * 1000, who: r.h ? named(r.h) : '', text: [r.a ? '(attachment)' : '', (r.t || unpack(r.b)).replace(/\ufffc/g, '').trim()].filter(Boolean).join(' ') || '(something he cannot read)' })) }
    },
    // Packed words cannot be searched by the database, so they are opened here.
    find: (words, since) => {
      const want = words.replace(/^%|%$/g, '').replace(/\\(.)/g, '$1').toLowerCase()
      return [...new Set(db.prepare(`select j.chat_id id, m.text t, m.attributedBody b from message m join chat_message_join j on j.message_id = m.ROWID where m.date / ${NANO} >= ? and ${real} order by m.date desc limit 50000`).all(since / 1000 - EPOCH).filter((r) => (r.t || unpack(r.b)).toLowerCase().includes(want)).map((r) => r.id))]
    },
  }
}

const midnight = (now, back = 0) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return +d }
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export function when(t, now) {
  if (t >= midnight(now)) return `today ${clock(t)}`
  if (t >= midnight(now, 1)) return `yesterday ${clock(t)}`
  return `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(now - t > 300 * DAY ? { year: 'numeric' } : {}) })} ${clock(t)}`
}

/** Which chats were meant. A whole name beats part of one. */
export function meant(chats, name) {
  const want = plain(name), words = want.split(' ').filter(Boolean)
  const whole = chats.filter((c) => plain(c.name) === want)
  if (whole.length) return whole
  const some = chats.filter((c) => { const has = plain(c.name).split(' '); return words.every((w) => has.some((h) => h.startsWith(w))) })
  // "Sam" is the person before the group that Sam is in.
  const alone = some.filter((c) => !c.group)
  return alone.length ? alone : some
}

/**
 * @param q { app, chat, since: 'unread' | 'today' | 'yesterday' | 'week' | 'month', search }
 */
export function read(q, { places = PLACES, now = Date.now() } = {}) {
  const contacts = people(places.contacts)
  const troubles = [], all = []
  for (const app of ['WhatsApp', 'Messages']) {
    if (q.app && q.app !== app) continue
    if (!existsSync(places[app])) { if (q.app) troubles.push(`${app} keeps no history on this Mac`); continue }
    try {
      const from = app === 'WhatsApp' ? whatsapp(places[app], contacts) : imessage(places[app], contacts)
      all.push(...from.chats().map((c) => ({ ...c, app, from })))
    } catch (err) {
      troubles.push(`${app} could not be read (${/authori[sz]|permi|unable to open/i.test(err.message) ? 'macOS did not allow it' : err.message})`)
    }
  }
  all.sort((a, b) => b.at - a.at)
  const start = { today: midnight(now), yesterday: midnight(now, 1), week: midnight(now, 7), month: midnight(now, 31) }[q.since]
  const trouble = troubles.length ? `NOT COMPLETE: ${troubles.join('; ')}. Tell them so.` : ''
  let picked = all, note = '', older = []

  if (q.chat) {
    picked = meant(all, q.chat)
    if (!picked.length) return [trouble, `No chat called “${q.chat}”. The latest are: ${all.slice(0, 15).map((c) => c.name).join('; ')}.`].filter(Boolean).join('\n')
    const names = [...new Set(picked.map((c) => plain(c.name)))]
    if (names.length > 1) {
      note = `More than one matches “${q.chat}”: ${picked.slice(0, 6).map((c) => `${c.name} (${c.app}, ${when(c.at, now)})`).join('; ')}. Shown is the latest; say which it is.`
      picked = picked.filter((c) => plain(c.name) === plain(picked[0].name))
    }
  }
  if (q.search) {
    const like = `%${q.search.trim().replace(/[\\%_]/g, '\\$&')}%`, hits = new Map()
    picked = picked.filter((c) => { if (!hits.has(c.from)) hits.set(c.from, new Set(c.from.find(like, start ?? 0))); return hits.get(c.from).has(c.id) })
    if (!picked.length) return [trouble, `No message says “${q.search}”${start ? ` since ${when(start, now)}` : ''}.`].filter(Boolean).join('\n')
  } else if (!q.chat) {
    // Asked for no more than "my messages": what is unread, and all of today.
    const from = start ?? midnight(now), stale = Math.min(from, midnight(now, 7))
    picked = picked.filter((c) => c.unread || (q.since !== 'unread' && c.at >= from))
    // Left unread for over a week: worth a mention, not a reading.
    older = picked.filter((c) => c.at < stale || c.bare)
    picked = picked.filter((c) => !older.includes(c))
    if (older.length) note = `Also ${older.length} ${older.length === 1 ? 'chat' : 'chats'} left unread for over a week, not shown: ${older.slice(0, 8).map((c) => c.name).join('; ')}${older.length > 8 ? '; and more' : ''}.`
    if (!picked.length) return [trouble, note, `Nothing ${q.since === 'unread' ? 'unread' : `unread, and nothing since ${when(start ?? midnight(now), now)}`}. The latest was in ${all[0] ? `${all[0].name}, ${when(all[0].at, now)}` : 'no chat at all'}.`].filter(Boolean).join('\n')
  }

  // Newest chats first, quiet ones that were archived last.
  picked = [...picked].sort((a, b) => a.archived - b.archived || b.at - a.at)
  const blocks = [], left = []
  let used = 0, count = 0, cut = 0
  for (const c of picked) {
    const most = q.chat ? ONE_CHAT : EACH
    const since = q.search ? start ?? 0 : q.chat ? start ?? 0 : q.since === 'unread' ? 0 : Math.min(start ?? midnight(now), Infinity)
    let { n, rows } = c.from.messages(c.id, since, q.search ? 5000 : q.since === 'unread' && !q.chat ? Math.min(most, Math.max(c.unread + 3, 6)) : most)
    // Unread from before today still counts.
    if (!q.chat && !q.search && rows.filter((r) => !r.me).length < Math.min(c.unread, most)) ({ rows } = c.from.messages(c.id, 0, Math.min(most, c.unread + 3)))
    if (q.search) { const want = q.search.trim().toLowerCase(); rows = rows.filter((r) => r.text.toLowerCase().includes(want)); n = rows.length; rows = rows.slice(-most) }
    const lines = rows.map((r) => `${when(r.at, now)} ${r.me ? 'You' : c.group ? r.who || 'someone' : c.name}: ${withoutCodes(r.text.replace(/\s+/g, ' ').trim()).slice(0, LONGEST)}`)
    // The newest are what matters, so it is the oldest that go.
    let gone = 0
    const room = Math.max(1_500, q.chat ? LETTERS : Math.min(3_500, LETTERS - used))
    while (lines.length > 1 && lines.join('\n').length > room) { lines.shift(); gone++ }
    if (used > LETTERS) { left.push(`${c.name} (${c.unread ? `${c.unread} unread` : when(c.at, now)})`); continue }
    const before = q.chat || q.search || q.since !== 'unread' ? Math.max(0, n - lines.length) : gone
    if (before && (!q.chat || start)) cut += before
    const last = rows.at(-1)
    const block = [`## ${c.name} (${c.app}${c.group ? ', group' : ''}${c.archived ? ', archived' : ''})${c.unread ? `, ${c.unread} unread` : ''}${last && !q.search ? (last.me ? ', you spoke last' : ', they spoke last') : ''}`, before ? `(${before} earlier not shown)` : null, ...lines].filter(Boolean).join('\n')
    blocks.push(block); used += block.length; count += lines.length
  }
  const whole = !left.length && !cut
  return [
    trouble,
    note,
    `${count} messages in ${blocks.length} ${blocks.length === 1 ? 'chat' : 'chats'}, each oldest first. ${whole ? 'That is everything asked for.' : `NOT everything: ${[cut ? `${cut} earlier messages` : '', left.length ? `${left.length} more chats (${left.slice(0, 12).join('; ')})` : ''].filter(Boolean).join(' and ')} not shown; read those by chat if they matter.`}`,
    `Newest message on this Mac: ${all[0] ? when(Math.max(...all.filter((c) => !c.bare).map((c) => c.at)), now) : 'none'}.`,
    ...blocks,
  ].filter(Boolean).join('\n\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(read(JSON.parse(process.argv[2] ?? '{}')))
}
