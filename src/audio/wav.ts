/** Encode a mono AudioBuffer (or Float32Array) to a WAV ArrayBuffer / Blob */

export function encodeWav(
  samples: Float32Array,
  sampleRate: number,
): ArrayBuffer {
  const numChannels = 1
  const bitsPerSample = 16
  const blockAlign = (numChannels * bitsPerSample) / 8
  const byteRate = sampleRate * blockAlign
  const dataSize = samples.length * blockAlign
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeString(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(view, 8, 'WAVE')
  writeString(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  writeString(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }
  return buffer
}

export function encodeWavBlob(samples: Float32Array, sampleRate: number): Blob {
  return new Blob([encodeWav(samples, sampleRate)], { type: 'audio/wav' })
}

export function audioBufferToMonoSamples(buffer: AudioBuffer): Float32Array {
  const len = buffer.length
  const out = new Float32Array(len)
  const ch = buffer.numberOfChannels
  if (ch === 1) {
    out.set(buffer.getChannelData(0))
    return out
  }
  for (let c = 0; c < ch; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < len; i++) {
      out[i]! += data[i]! / ch
    }
  }
  return out
}

export function computePeaks(samples: Float32Array, buckets = 64): number[] {
  if (samples.length === 0) return Array(buckets).fill(0)
  const peaks: number[] = []
  const block = Math.max(1, Math.floor(samples.length / buckets))
  for (let i = 0; i < buckets; i++) {
    const start = i * block
    const end = Math.min(samples.length, start + block)
    let max = 0
    for (let j = start; j < end; j++) {
      const v = Math.abs(samples[j]!)
      if (v > max) max = v
    }
    peaks.push(max)
  }
  return peaks
}

/** Trim or pad mono samples to exact frame count */
export function fitToLength(samples: Float32Array, targetFrames: number): Float32Array {
  if (samples.length === targetFrames) return samples
  const out = new Float32Array(targetFrames)
  const copy = Math.min(samples.length, targetFrames)
  out.set(samples.subarray(0, copy))
  return out
}

export function writeMonoBuffer(
  ctx: AudioContext,
  samples: Float32Array,
  sampleRate: number,
): AudioBuffer {
  const audioBuf = ctx.createBuffer(1, samples.length, sampleRate)
  const channel = audioBuf.getChannelData(0)
  channel.set(samples)
  return audioBuf
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i))
  }
}
