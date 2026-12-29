/** The microphone, as 16kHz 16-bit samples in 20ms pieces. */
class Mic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / 16000
    this.at = 0
    this.last = 0
    this.out = new Int16Array(320)
    this.n = 0
  }
  process([input]) {
    const x = input[0]
    if (!x) return true
    // Between the two samples either side; what is too high was filtered before.
    for (; this.at < x.length; this.at += this.step) {
      const i = Math.floor(this.at)
      const before = i ? x[i - 1] : this.last
      const v = before + (x[i] - before) * (this.at - i)
      this.out[this.n++] = Math.max(-1, Math.min(1, v)) * 32767
      if (this.n === 320) {
        const full = this.out.buffer
        this.port.postMessage(full, [full])
        this.out = new Int16Array(320)
        this.n = 0
      }
    }
    this.at -= x.length
    this.last = x[x.length - 1]
    return true
  }
}
registerProcessor('mic', Mic)
