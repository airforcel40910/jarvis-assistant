/**
 * A single shared microphone stream plus an analyser, so the reactor can pulse
 * with the user's voice. Opening the mic more than once causes Chrome to drop
 * the earlier stream, so everything that needs audio goes through here.
 */

import { bestMic } from './mics'

let stream: MediaStream | null = null
let opening: Promise<MediaStream> | null = null
let ctx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let source: MediaStreamAudioSourceNode | null = null
let buf: Uint8Array | null = null
let muted = false

const open = (id?: string) =>
  navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id ? { deviceId: { exact: id } } : {}) },
  })
const wanted = async () =>
  bestMic((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label })))
const track = () => stream?.getAudioTracks()[0]

/** The microphone in use, by name. */
export const micName = () => track()?.label ?? ''

/** Told when he has moved to another microphone. */
const movers = new Set<(s: MediaStream) => void>()
export const onMic = (f: (s: MediaStream) => void) => {
  movers.add(f)
  return () => void movers.delete(f)
}

/** Move to the best microphone there is, if he is not on it. See mics.ts. */
let choosing = false
async function choose(): Promise<void> {
  if (!stream || choosing) return
  choosing = true
  try {
    const best = await wanted()
    if (!best || (track()?.readyState === 'live' && micName() === best.label)) return
    // One at a time: a second one opened beside it can silence the first.
    for (const t of stream.getTracks()) t.stop()
    stream = await open(best.id).catch(() => open())
    muteMic(muted)
    for (const f of movers) f(stream)
  } catch (err) {
    console.warn('[jarvis] could not change microphone', err)
  } finally {
    choosing = false
  }
}

export async function getMic(): Promise<MediaStream> {
  if (stream) return stream
  opening ??= (async () => {
    // Their names are only given once one has been opened.
    const best = await wanted().catch(() => null)
    stream = await (best ? open(best.id).catch(() => open()) : open())
    await choose()
    // Headphones connecting is announced, though not always.
    let soon: ReturnType<typeof setTimeout> | undefined
    navigator.mediaDevices.addEventListener?.('devicechange', () => {
      clearTimeout(soon)
      soon = setTimeout(() => void choose(), 700)
    })
    setInterval(() => void choose(), 10_000)
    return stream
  })().finally(() => (opening = null))
  return opening
}

/** Stop or resume hearing anything at all. The stream itself stays open. */
export function muteMic(on: boolean): void {
  muted = on
  for (const t of stream?.getAudioTracks() ?? []) t.enabled = !on
}

/** The microphone was unplugged or taken away, and will not come back by itself. */
export const micLost = () => Boolean(stream) && stream!.getAudioTracks().every((t) => t.readyState === 'ended')

export async function startAnalyser(): Promise<void> {
  if (analyser) return
  const s = await getMic()
  ctx = new AudioContext()
  analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  analyser.smoothingTimeConstant = 0.75
  const listen = (from: MediaStream) => {
    source?.disconnect()
    source = ctx!.createMediaStreamSource(from)
    source.connect(analyser!)
  }
  listen(s)
  onMic(listen)
  buf = new Uint8Array(analyser.frequencyBinCount)
}

/** 0..1 loudness. Returns 0 before the analyser is up. */
export function micLevel(): number {
  if (!analyser || !buf) return 0
  analyser.getByteFrequencyData(buf as Uint8Array<ArrayBuffer>)
  let sum = 0
  // Skip the lowest bins — they're mostly rumble and mains hum.
  for (let i = 4; i < buf.length; i++) sum += buf[i]
  const avg = sum / (buf.length - 4) / 255
  // Voice sits low in this range; stretch it so the visuals actually move.
  return Math.min(1, avg * 3.2)
}

/** Analyser fed from an <audio> element, so the orb reacts while JARVIS talks. */
export function attachOutputAnalyser(el: HTMLAudioElement): () => number {
  const c = new AudioContext()
  const src = c.createMediaElementSource(el)
  const a = c.createAnalyser()
  a.fftSize = 512
  a.smoothingTimeConstant = 0.7
  src.connect(a)
  a.connect(c.destination)
  const b = new Uint8Array(a.frequencyBinCount)
  return () => {
    a.getByteFrequencyData(b as Uint8Array<ArrayBuffer>)
    let sum = 0
    for (let i = 2; i < b.length; i++) sum += b[i]
    return Math.min(1, sum / (b.length - 2) / 255 * 3)
  }
}
