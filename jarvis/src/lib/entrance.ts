/**
 * Waking after a shutdown: the opening riff, with "Welcome back, sir" over it.
 *
 * Music and voice are played on one audio clock, because he comes in at an
 * exact moment and the music fades around his words rather than after a guess
 * at how long they take.
 */
import { BRIDGE_HTTP_URL } from '../config'
import { DIP, raised, rms, sounding, SPEAKS_AT, timeline, under } from './cue'
import { outputContext } from './tts'

export type Entrance = { level: () => number; over: Promise<void> }

/** Null when there is no clip or no sound to be had: he then just says it. */
export async function enter(line: string, stop: AbortSignal, onSpeaks: () => void): Promise<Entrance | null> {
  const ctx = outputContext()
  if (!ctx) return null
  const get = async (path: string, init: RequestInit) => {
    const res = await fetch(`${BRIDGE_HTTP_URL}${path}`, { ...init, signal: stop })
    if (!res.ok || res.status === 204) return null
    return ctx.decodeAudioData(await res.arrayBuffer())
  }
  const voice = get('/tts', { method: 'POST', body: JSON.stringify({ text: line }) }).catch(() => null)
  const music = await get('/entrance', {}).catch(() => null)
  if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 800))])
  if (!music || ctx.state !== 'running' || stop.aborted) return null

  const meter = ctx.createAnalyser()
  meter.fftSize = 512
  meter.connect(ctx.destination)
  const loud = ctx.createGain()
  loud.connect(meter)
  const song = ctx.createBufferSource()
  song.buffer = music
  song.connect(loud)
  const t0 = ctx.currentTime + 0.05
  song.start(t0)

  let words: AudioBufferSourceNode | null = null
  let cue = 0
  const over = new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(cue)
      for (const s of [song, words]) {
        try {
          s?.stop()
        } catch {
          /* not started */
        }
      }
      meter.disconnect()
      resolve()
    }
    stop.addEventListener('abort', finish, { once: true })
    song.onended = finish
    void voice.then((said) => {
      if (stop.aborted || !said) return
      const samples = said.getChannelData(0)
      const at = sounding(samples, said.sampleRate)
      const t = timeline(at, music.duration, ctx.currentTime + 0.05 - t0)
      const tune = music.getChannelData(0)
      const lift = ctx.createGain()
      lift.gain.value = raised(samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0))
      lift.connect(meter)
      const quiet = under(lift.gain.value * rms(samples, at.from * said.sampleRate | 0, at.to * said.sampleRate | 0), rms(tune, (SPEAKS_AT - 1) * music.sampleRate, SPEAKS_AT * music.sampleRate))
      words = ctx.createBufferSource()
      words.buffer = said
      words.connect(lift)
      words.start(t0 + t.speaks, at.from)
      loud.gain.setValueAtTime(1, Math.max(ctx.currentTime, t0 + t.speaks - DIP))
      loud.gain.linearRampToValueAtTime(quiet, t0 + t.speaks)
      loud.gain.setValueAtTime(quiet, t0 + t.fades)
      loud.gain.linearRampToValueAtTime(0, t0 + t.ends)
      song.stop(t0 + t.ends)
      cue = window.setTimeout(onSpeaks, (t0 + t.speaks - ctx.currentTime) * 1000)
    })
  })
  const wave = new Uint8Array(meter.fftSize)
  return {
    over,
    level: () => {
      meter.getByteTimeDomainData(wave)
      let e = 0
      for (const v of wave) e += ((v - 128) / 128) ** 2
      return Math.min(1, Math.sqrt(e / wave.length) * 2.2)
    },
  }
}
