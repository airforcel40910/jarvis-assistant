import type { Pcm } from './wav'

/**
 * Cutting in on him.
 *
 * With his own voice in the room, how loud a sound is proves nothing: only whose
 * it is. So while he talks the voice is checked again and again, on the last
 * moment of sound, until it turns out to be theirs. One check was not enough: it
 * could fall on his own words and there was never another.
 */
export const FIRST_MS = 450
export const EVERY_MS = 300
/** As much as each check hears. Longer, and his voice drowns theirs. */
export const WINDOW_MS = 1600
/** Somebody may begin at the very end of a stretch that was otherwise him. */
const LEAD_MS = 600

export type Whose = { same: boolean; maybe?: boolean; other?: boolean }

/**
 * Whatever he was saying when they began, taken off the front of what was made
 * out. Five words or more, in the order he said them: fewer could be theirs.
 */
export function withoutHis(text: string, his: string): string {
  const bare = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '')
  const said = text.split(/\s+/).filter(Boolean)
  const spoken = ` ${his.split(/\s+/).map(bare).filter(Boolean).join(' ')} `
  for (let n = said.length - 1; n >= 5; n--) {
    if (spoken.includes(` ${said.slice(0, n).map(bare).join(' ')} `)) return said.slice(n).join(' ')
  }
  return text
}

export function createCutIn(h: {
  who: (clip: Pcm) => Promise<Whose>
  /** It is them. `from`: what came before this sample was only him, if known. */
  theirs: (from: number) => void
  /** It may be them, with his voice over theirs. */
  perhaps?: () => void
  /** So far it is plainly somebody else, or him. */
  notTheirs?: () => void
}) {
  let segment = 0
  let asking = false
  let settled = false
  let him = 0
  return {
    begin() {
      segment++
      settled = false
      him = 0
    },
    end() {
      segment++
      settled = true
    },
    /** `take` gives the last moment of sound, which ends at sample `at`. */
    async hear(take: () => Pcm, at: number): Promise<void> {
      if (asking || settled) return
      asking = true
      const mine = segment
      try {
        const clip = take()
        const whose = await h.who(clip)
        if (mine !== segment) return
        if (whose.same) {
          settled = true
          h.theirs(him ? Math.max(0, him - Math.round((LEAD_MS / 1000) * clip.rate)) : 0)
        } else if (whose.other) {
          him = at
          h.notTheirs?.()
        } else if (whose.maybe) h.perhaps?.()
      } finally {
        asking = false
      }
    },
  }
}
