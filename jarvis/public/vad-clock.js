/**
 * Hands over the microphone about 60 times a second for as long as audio flows:
 * both the clock and the recording for src/lib/vad.ts.
 */
registerProcessor(
  'vad-clock',
  class extends AudioWorkletProcessor {
    size = Math.round(sampleRate / 60 / 128) * 128
    block = new Float32Array(this.size)
    at = 0
    process([input]) {
      const heard = input?.[0]
      if (heard) this.block.set(heard, this.at)
      else this.block.fill(0, this.at, this.at + 128)
      this.at += 128
      if (this.at >= this.size) {
        this.port.postMessage(this.block, [this.block.buffer])
        this.block = new Float32Array(this.size)
        this.at = 0
      }
      return true
    }
  },
)
