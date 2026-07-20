/**
 * AudioWorklet processor that accumulates Float32 samples from a mono/stereo input.
 * Posts buffers back on stop/flush.
 */
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunks = []
    this.recording = false
    this.samplesCollected = 0

    this.port.onmessage = (ev) => {
      const msg = ev.data
      if (msg && msg.type === 'start') {
        this.chunks = []
        this.samplesCollected = 0
        this.recording = true
      } else if (msg && msg.type === 'stop') {
        this.recording = false
        this.flush()
      } else if (msg && msg.type === 'flush') {
        this.flush()
      }
    }
  }

  flush() {
    if (this.chunks.length === 0) {
      this.port.postMessage({ type: 'buffer', samples: new Float32Array(0), sampleRate })
      return
    }
    const total = this.samplesCollected
    const out = new Float32Array(total)
    let offset = 0
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i]
      out.set(c, offset)
      offset += c.length
    }
    this.chunks = []
    this.samplesCollected = 0
    this.port.postMessage({ type: 'buffer', samples: out, sampleRate }, [out.buffer])
  }

  process(inputs) {
    if (!this.recording) return true
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const ch0 = input[0]
    const ch1 = input[1]
    if (!ch0) return true

    const mono = new Float32Array(ch0.length)
    if (ch1) {
      for (let i = 0; i < ch0.length; i++) {
        mono[i] = (ch0[i] + ch1[i]) * 0.5
      }
    } else {
      mono.set(ch0)
    }
    this.chunks.push(mono)
    this.samplesCollected += mono.length
    return true
  }
}

registerProcessor('recorder-processor', RecorderProcessor)
