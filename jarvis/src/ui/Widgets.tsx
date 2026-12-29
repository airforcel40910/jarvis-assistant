import { useEffect, useState } from 'react'
import { useStore, type Feed, type Phase } from '../store'
import { DEMO } from '../lib/wallpaper'

/**
 * The wallpaper's widgets: two quiet columns either side of the reactor.
 *
 * Plain text on the glass, with no boxes or blur: they are on all day, and
 * every effect here would be paid for with every frame the reactor draws.
 */
const time = (t: number | string) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

function until(ms: number) {
  const min = Math.max(0, Math.ceil(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${Math.round(h / 24)} day${h >= 36 ? 's' : ''}`
}

/** Redraws only when what is shown would change. */
function useNow(every: number) {
  const [now, set] = useState(() => Date.now())
  useEffect(() => {
    let id = 0
    const tick = () => {
      set(Date.now())
      id = window.setTimeout(tick, every - (Date.now() % every) + 5)
    }
    id = window.setTimeout(tick, every - (Date.now() % every) + 5)
    return () => clearTimeout(id)
  }, [every])
  return now
}

function Clock({ now }: { now: number }) {
  return (
    <section className="w w-clock">
      <div className="w-time">{time(now)}</div>
      <div className="w-sub">{new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </section>
  )
}

function Weather({ feed }: { feed: Feed }) {
  const w = feed.weather
  if (!w) {
    return feed.town ? null : (
      <section className="w">
        <div className="w-sub">Weather: say “set my weather to”, then your town</div>
      </section>
    )
  }
  return (
    <section className="w">
      <div className="w-line">
        <b>{w.now}°</b> {w.sky}
      </div>
      <div className="w-sub">
        {w.town} · {w.high}° / {w.low}°{w.rain ? ` · rain likely ${time(w.rain.at)}` : ''}
      </div>
    </section>
  )
}

function Next({ feed, now }: { feed: Feed; now: number }) {
  const c = feed.calendar
  if (!c) return null
  // He is given more days than there is any use in showing.
  const last = new Date(now + 2 * 86_400_000).setHours(24, 0, 0, 0)
  const left = c.items.filter((e) => Date.parse(e.end) > now && Date.parse(e.start) < last).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  // What is coming matters more than what is under way, once that is known.
  const e = left.find((x) => Date.parse(x.start) > now) ?? left[0]
  const on = left.find((x) => Date.parse(x.start) <= now)
  const wait = e ? Date.parse(e.start) - now : 0
  const start = e && new Date(e.start)
  return (
    <section className={`w ${e && wait > 0 && wait <= 10 * 60_000 ? 'w-hot' : ''}`}>
      <div className="w-title">Next up</div>
      {!e && <div className="w-line w-quiet">Nothing in the next two days</div>}
      {on && on !== e && <div className="w-sub">Now: {on.title}, until {time(on.end)}</div>}
      {e && start && (
        <>
          <div className="w-line">{e.title}</div>
          <div className="w-sub">
            {wait > 0
              ? `${sameDay(start, new Date(now)) ? '' : start.toLocaleDateString('en-GB', { weekday: 'long' }) + ' '}${time(e.start)} · in ${until(wait)}`
              : `Now, until ${time(e.end)}`}
          </div>
          {e.place && <div className="w-sub">{e.place}</div>}
        </>
      )}
    </section>
  )
}

const SHOWN = 5

function Tasks({ feed, now }: { feed: Feed; now: number }) {
  const t = feed.tasks
  if (!t) return null
  const d = new Date(now)
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const late = t.items.filter((x) => x.due < today).sort((a, b) => b.due.localeCompare(a.due))
  const due = t.items.filter((x) => x.due === today)
  const all = [...due, ...late]
  return (
    <section className="w">
      <div className="w-title">
        Today’s tasks
        {late.length > 0 && <span className="w-late"> · {late.length} overdue</span>}
      </div>
      {!all.length && <div className="w-line w-quiet">Nothing due</div>}
      {all.slice(0, SHOWN).map((x, i) => (
        <div key={i} className={`w-task ${x.due < today ? 'w-late' : ''}`}>
          <span className="w-mark" />
          <span className="w-name">{x.title}</span>
        </div>
      ))}
      {all.length > SHOWN && <div className="w-sub">and {all.length - SHOWN} more</div>}
    </section>
  )
}

const left = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

function Timers({ feed }: { feed: Feed }) {
  const all = feed.timers ?? []
  // Every second only while something is counting down.
  const now = useNow(all.some((x) => x.kind === 'timer') ? 1000 : 60_000)
  if (!all.length) return null
  return (
    <section className="w">
      <div className="w-title">Timers and reminders</div>
      {all.map((x) => (
        <div key={x.id} className="w-cell">
          <span className="w-name">{x.what || (x.kind === 'alarm' ? 'Alarm' : 'Timer')}</span>
          <span className="w-num">{x.kind === 'timer' ? left(x.at - now) : `${sameDay(new Date(x.at), new Date(now)) ? '' : `${new Date(x.at).toLocaleDateString('en-GB', { weekday: 'short' })} `}${time(x.at)}`}</span>
          {x.kind === 'timer' && (
            <div className="w-bar">
              <div style={{ transform: `scaleX(${Math.min(1, Math.max(0, (x.at - now) / (x.at - x.set)))})` }} />
            </div>
          )}
        </div>
      ))}
    </section>
  )
}

const STATE: Record<string, string> = { done: 'done', failed: 'not finished', stopped: 'stopped', 'cut off': 'interrupted' }

function Claude({ feed, now }: { feed: Feed; now: number }) {
  const all = feed.claude ?? []
  if (!all.length) return null
  return (
    <section className="w">
      <div className="w-title">Working on</div>
      {all.map((x) => (
        <div key={x.id} className="w-claude">
          <div className="w-name">{x.title}</div>
          <div className={`w-did ${x.status === 'failed' ? 'w-late' : ''}`}>
            {x.status === 'working' ? `${x.doing || 'thinking'} · ${until(now - x.began)}` : `${STATE[x.status] ?? x.status}${x.ended ? ` ${time(x.ended)}` : ''}`}
          </div>
        </div>
      ))}
    </section>
  )
}

const LOW = 20

function Battery({ feed }: { feed: Feed }) {
  const all = feed.battery
  if (!all?.length) return null
  return (
    <section className="w">
      <div className="w-title">Batteries</div>
      {all.map((b) => (
        <div key={b.name} className={`w-cell ${b.level <= LOW && !b.power ? 'w-late' : ''}`}>
          <span className="w-name">{b.name}</span>
          <span className="w-num">
            {b.power && <i>on power </i>}
            {b.box !== undefined && <i>case {b.box}% </i>}
            {b.level}%
          </span>
          <div className="w-bar">
            <div style={{ transform: `scaleX(${b.level / 100})` }} />
          </div>
        </div>
      ))}
    </section>
  )
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function Music({ feed }: { feed: Feed }) {
  const m = feed.music
  const now = useNow(m?.on ? 1000 : 60_000)
  if (!m) return null
  const at = Math.min(m.long, m.at + (m.on ? Math.max(0, now - m.read) / 1000 : 0))
  return (
    <section className={`w ${m.on ? '' : 'w-quiet'}`}>
      <div className="w-title">{m.on ? 'Now playing' : 'Paused'}</div>
      <div className="w-line w-one">{m.title}</div>
      <div className="w-sub w-one">{m.by}</div>
      <div className="w-bar">
        <div style={{ transform: `scaleX(${m.long ? at / m.long : 0})` }} />
      </div>
      <div className="w-sub w-num">
        {clock(at)} / {clock(m.long)}
      </div>
    </section>
  )
}

const DOING: Partial<Record<Phase, string>> = { listening: 'Listening to you', waking: 'Waking', thinking: 'Thinking', tooling: 'Working on it', speaking: 'Speaking' }

function Activity({ feed }: { feed: Feed }) {
  const phase = useStore((s) => s.phase)
  const power = useStore((s) => s.power)
  if (!feed.activity) return null
  return (
    <section className="w">
      <div className="w-title">Jarvis</div>
      <div className="w-line">{DOING[phase] ?? (power === 'on' ? 'Ready' : 'Resting')}</div>
      {feed.activity.map((a) => (
        <div key={a.at} className="w-did">
          <span className="w-num">{time(a.at)}</span> {a.text}
        </div>
      ))}
    </section>
  )
}

const T = Date.now()
/** For /?wallpaper&demo, so the look can be judged without anyone's real day. */
const SAMPLE: Feed = {
  off: [], town: true,
  calendar: { at: T, items: [{ title: 'Quarterly review with the design team', start: new Date(T + 47 * 60_000).toISOString(), end: new Date(T + 107 * 60_000).toISOString(), place: 'Meeting room 2' }] },
  tasks: { at: T, items: ['Send the revised proposal', 'Book the venue', 'Check the website copy for the spring launch campaign', 'Call the printer'].map((title) => ({ title, due: new Date(T).toLocaleDateString('en-CA') })).concat([{ title: 'Renew the insurance', due: '2020-01-01' }, { title: 'File receipts', due: '2020-01-01' }]) },
  weather: { town: 'Sampletown', now: 7, sky: 'Some cloud', high: 9, low: 3, rain: { at: T + 3 * 3_600_000, chance: 70 } },
  music: { on: true, title: 'A Song With Quite a Long Title to Fit', by: 'Example Artist', at: 73, long: 214, read: T },
  battery: [{ name: 'MacBook', level: 80, power: true }, { name: 'AirPods', level: 64, power: false, box: 90 }, { name: 'Keyboard', level: 100, power: false }, { name: 'Mouse', level: 15, power: false }],
  timers: [{ id: 'a1', kind: 'timer', at: T + 9 * 60_000, set: T - 3 * 60_000, what: 'pasta' }, { id: 'a2', kind: 'reminder', at: T + 3 * 3_600_000, set: T, what: 'call the printer' }],
  claude: [{ id: 't2', title: 'Venue options in Sampletown', status: 'working', doing: 'searching the web', began: T - 4 * 60_000, ended: null }, { id: 't1', title: 'Spring launch plan', status: 'done', doing: '', began: T - 3_600_000, ended: T - 3_000_000 }],
  activity: [{ text: 'Opened Spotify.', at: T - 60_000 }, { text: 'Checked your calendar', at: T - 400_000 }, { text: 'Worked in WhatsApp', at: T - 900_000 }],
}

export function Widgets() {
  const live = useStore((s) => s.feed)
  const now = useNow(60_000)
  const feed = DEMO ? SAMPLE : live
  if (!feed) return null
  const on = (k: string) => !feed.off.includes(k)
  return (
    <div className="widgets">
      <div className="w-col w-left">
        {on('next') && <Next feed={feed} now={now} />}
        {on('timers') && <Timers feed={feed} />}
        {on('tasks') && <Tasks feed={feed} now={now} />}
        {on('battery') && <Battery feed={feed} />}
      </div>
      <div className="w-col w-right">
        {on('clock') && <Clock now={now} />}
        {on('weather') && <Weather feed={feed} />}
        {on('claude') && <Claude feed={feed} now={now} />}
      </div>
      <div className="w-col w-right w-low">
        {on('music') && <Music feed={feed} />}
        {on('activity') && <Activity feed={feed} />}
      </div>
    </div>
  )
}
