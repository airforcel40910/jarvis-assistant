/**
 * Which microphone he listens with.
 *
 * Left to the browser it is whichever one the Mac favours at that moment, and
 * macOS favours headphones each time they connect. A Bluetooth headset's
 * microphone is no better than a phone call, and he then fails to recognise the
 * voice he has been taught. So he chooses.
 */
export type Mic = { id: string; label: string }

/** A proper microphone on the desk. Add yours if it is not here. */
const BEST = /\b(?:shure|yeti|r[oø]de|elgato|audio-?technica|hyperx|samson)\b/i
/** Not a microphone at all, only a pipe between programs. */
const PIPE = /\b(?:teams|boom ?audio|motiv mix|virtual|aggregate|multi-output|blackhole|loopback|soundflower|zoom ?audio)\b/i
const BUILT_IN = /\bmacbook\b|\bbuilt-?in\b|\bimac\b/i
/** Worn, or a telephone. A last resort. */
const WORN = /\b(?:w[hf]-\d|airpods|headphones?|headset|hands-?free|ear(?:buds|pods)|buds|beats|bose|jabra|sony|bluetooth|iphone|tribute)/i

const rank = ({ label }: Mic) => (BEST.test(label) ? 0 : PIPE.test(label) ? 5 : WORN.test(label) ? 4 : BUILT_IN.test(label) ? 2 : 3)

/** The best of these, or null when their names are not known yet. */
export function bestMic(all: Mic[]): Mic | null {
  const real = all.filter((m) => m.label && m.id && m.id !== 'default' && m.id !== 'communications')
  return real.reduce<Mic | null>((best, m) => (!best || rank(m) < rank(best) ? m : best), null)
}
