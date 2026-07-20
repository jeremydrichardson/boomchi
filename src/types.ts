export const TRACK_COUNT = 8
export const SCENE_COUNT = 8

export type ClipSlotState =
  | 'empty'
  | 'stopped'
  | 'queued'
  | 'playing'
  | 'recording'
  | 'queued-record'

export type RecordMode = 'fixed' | 'toggle'

export interface ClipMeta {
  clipId: string | null
  lengthBars: number
  name?: string
  /** Peak waveform samples for UI (0..1), optional */
  peaks?: number[]
}

export interface TrackState {
  volume: number
  mute: boolean
  solo: boolean
  sendA: number
  sendB: number
  armed: boolean
}

export interface FxState {
  delayTime: number
  delayFeedback: number
  delayWet: number
  reverbDecay: number
  reverbWet: number
  returnA: number
  returnB: number
}

export interface ProjectState {
  version: 1
  name: string
  bpm: number
  metronome: boolean
  recordMode: RecordMode
  fixedRecordBars: number
  countIn: boolean
  inputMonitor: boolean
  tracks: TrackState[]
  clips: ClipMeta[][] // [track][scene]
  fx: FxState
  lastInputDeviceId: string | null
  lastOutputDeviceId: string | null
}

export interface TransportSnapshot {
  playing: boolean
  bpm: number
  bar: number
  beat: number
  position: string
}

export function createDefaultProject(): ProjectState {
  const tracks: TrackState[] = Array.from({ length: TRACK_COUNT }, () => ({
    volume: 0.85,
    mute: false,
    solo: false,
    sendA: 0,
    sendB: 0,
    armed: false,
  }))

  const clips: ClipMeta[][] = Array.from({ length: TRACK_COUNT }, () =>
    Array.from({ length: SCENE_COUNT }, () => ({
      clipId: null,
      lengthBars: 1,
    })),
  )

  return {
    version: 1,
    name: 'Untitled Session',
    bpm: 120,
    metronome: true,
    recordMode: 'fixed',
    fixedRecordBars: 4,
    countIn: true,
    inputMonitor: false,
    tracks,
    clips,
    fx: {
      delayTime: 0.25,
      delayFeedback: 0.35,
      delayWet: 0.4,
      reverbDecay: 2.5,
      reverbWet: 0.35,
      returnA: 0.7,
      returnB: 0.7,
    },
    lastInputDeviceId: null,
    lastOutputDeviceId: null,
  }
}

export function clipKey(track: number, scene: number): string {
  return `${track}:${scene}`
}
