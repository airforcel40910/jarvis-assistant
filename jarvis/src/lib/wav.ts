const RATE = 16000

/** Raw microphone samples, as src/lib/vad.ts records them. */
export type Pcm = { samples: Float32Array<ArrayBuffer>; rate: number }

/** Loudness of the loudest tenth of a second, and of the quieter parts. */
function loudness({ samples, rate }: Pcm): { loud: number; quiet: number } {
  const w = Math.max(1, Math.round(rate / 10))
  const rms: number[] = []
  for (let at = 0; at + w <= samples.length; at += w) {
    let sum = 0
    for (let i = at; i < at + w; i++) sum += samples[i] * samples[i]
    rms.push(Math.sqrt(sum / w))
  }
  rms.sort((a, b) => a - b)
  return { loud: rms.at(-1) ?? 0, quiet: rms[Math.floor(rms.length * 0.1)] ?? 0 }
}

/** Speech stands well clear of the room it is in, however faint both are. */
export function hasSpeech(pcm: Pcm): boolean {
  const { loud, quiet } = loudness(pcm)
  return loud > 0.0007 && loud > quiet * 3
}

/** Where speech is brought to before it is transcribed, and the most it is raised. */
const LEVEL = 0.08
const MOST = 80

/** The 16kHz mono WAV the bridge's own ears want, at a steady loudness. */
export async function toWav({ samples, rate }: Pcm): Promise<Blob> {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil((samples.length * RATE) / rate)), RATE)
  const buffer = offline.createBuffer(1, Math.max(1, samples.length), rate)
  buffer.copyToChannel(samples, 0)
  const source = offline.createBufferSource()
  source.buffer = buffer
  // A faint recording is misheard, not just hard to hear, so bring it up.
  const { loud } = loudness({ samples, rate })
  const raise = offline.createGain()
  raise.gain.value = loud > 0 ? Math.min(MOST, Math.max(1, LEVEL / loud)) : 1
  source.connect(raise).connect(offline.destination)
  source.start()
  const pcm = (await offline.startRendering()).getChannelData(0)

  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length * 2, true)
  text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true)
  v.setUint32(28, RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) {
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true)
  }
  return new Blob([v.buffer], { type: 'audio/wav' })
}
