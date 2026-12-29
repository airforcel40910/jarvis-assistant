import type { UiState } from '../store'

/** A colour that would not show against the near-black page. */
const unseen = (c: string | null) => {
  if (!c) return false
  const s = c.trim().toLowerCase()
  if (s === 'black' || s === 'transparent') return true
  const hex = /^#(?:([0-9a-f]{3})|([0-9a-f]{6}))$/.exec(s)
  if (!hex) return false
  const six = hex[2] ?? [...hex[1]].map((d) => d + d).join('')
  return Math.max(...[0, 2, 4].map((i) => parseInt(six.slice(i, i + 2), 16))) < 64
}

/**
 * The look he takes into any change of power.
 *
 * Resting has its own dimming, in Scene.tsx. Whatever else was done to the
 * reactor's size, light or motion was for a moment that has passed, and left in
 * place it could wake up invisible. Colours and style are kept, if they show.
 */
export function restored(ui: UiState): UiState {
  return {
    ...ui,
    accent: unseen(ui.accent) ? null : ui.accent,
    palette: Object.fromEntries(Object.entries(ui.palette).filter(([, c]) => !unseen(c ?? null))),
    reactor: { ...ui.reactor, color: unseen(ui.reactor.color) ? null : ui.reactor.color, scale: 1, intensity: 1, spin: 1, visible: true },
  }
}
