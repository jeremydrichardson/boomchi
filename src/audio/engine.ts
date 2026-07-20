import * as Tone from 'tone'
import type {
  ClipMeta,
  ClipSlotState,
  FxState,
  ProjectState,
  RecordMode,
  TrackState,
  TransportSnapshot,
} from '../types'
import { SCENE_COUNT, TRACK_COUNT, createDefaultProject } from '../types'
import {
  audioBufferToMonoSamples,
  computePeaks,
  encodeWavBlob,
  fitToLength,
  writeMonoBuffer,
} from './wav'
import { loadClipBlob, saveClipBlob } from '../persistence/db'

export type EngineListener = () => void

export interface AudioDeviceInfo {
  deviceId: string
  label: string
  kind: MediaDeviceKind
}

type PlayingClip = {
  player: Tone.Player
  track: number
  scene: number
}

type PendingLaunch = {
  track: number
  scene: number
  kind: 'play' | 'stop' | 'record-start' | 'record-stop'
}

/**
 * Session View audio engine: Tone.Transport + Web Audio mixer graph,
 * bar-quantized clip/scene launch, and AudioWorklet recording.
 */
export class AudioEngine {
  private listeners = new Set<EngineListener>()
  private ready = false
  private workletReady = false
  /** Bumped on every notify so React can detect changes */
  version = 0

  project: ProjectState = createDefaultProject()
  slotStates: ClipSlotState[][] = emptySlotStates()
  transportSnap: TransportSnapshot = {
    playing: false,
    bpm: 120,
    bar: 1,
    beat: 1,
    position: '1:1:0',
  }

  devices: AudioDeviceInfo[] = []
  inputStream: MediaStream | null = null
  sinkIdSupported = typeof (AudioContext.prototype as unknown as { setSinkId?: unknown }).setSinkId === 'function'

  private buffers = new Map<string, AudioBuffer>()
  private playing = new Map<string, PlayingClip>()
  private pending: PendingLaunch[] = []
  private scheduleId: number | null = null
  private positionRaf = 0

  // Mixer nodes (Tone)
  private trackGains: Tone.Gain[] = []
  private trackMutes: Tone.Gain[] = []
  private sendAGains: Tone.Gain[] = []
  private sendBGains: Tone.Gain[] = []
  private master!: Tone.Gain
  private returnAGain!: Tone.Gain
  private returnBGain!: Tone.Gain
  private reverb!: Tone.Reverb
  private delay!: Tone.FeedbackDelay
  private metronomeGain!: Tone.Gain
  private clickSynth!: Tone.MembraneSynth
  private clickEventId: number | null = null

  // Input / record
  private mediaSource: MediaStreamAudioSourceNode | null = null
  private monitorGain: GainNode | null = null
  private workletNode: AudioWorkletNode | null = null
  private recordingTrack: number | null = null
  private recordingScene: number | null = null
  private recordTargetBars = 0
  private recordMode: RecordMode = 'fixed'
  private waitingForBuffer: ((samples: Float32Array, sr: number) => void) | null = null
  /** Slots that still need a 1-bar count-in before record-start fires */
  private countInSlots = new Set<string>()

  async init(): Promise<void> {
    if (this.ready) return
    await Tone.start()
    const ctx = Tone.getContext().rawContext as AudioContext

    try {
      await ctx.audioWorklet.addModule('/worklets/recorder-processor.js')
      this.workletReady = true
    } catch (err) {
      console.warn('AudioWorklet load failed', err)
    }

    this.buildMixer()
    this.applyFx(this.project.fx)
    this.applyAllTrackMix()
    this.setupMetronome()
    Tone.getTransport().bpm.value = this.project.bpm
    Tone.getTransport().timeSignature = 4

    this.ready = true
    this.notify()
  }

  isReady() {
    return this.ready
  }

  get recordingActive() {
    return this.recordingTrack != null
  }

  subscribe(fn: EngineListener) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private notify() {
    this.version += 1
    for (const fn of this.listeners) fn()
  }

  private buildMixer() {
    this.master = new Tone.Gain(1).toDestination()
    this.returnAGain = new Tone.Gain(0.7)
    this.returnBGain = new Tone.Gain(0.7)
    this.reverb = new Tone.Reverb({ decay: 2.5, wet: 1, preDelay: 0.01 })
    this.delay = new Tone.FeedbackDelay({
      delayTime: '8n',
      feedback: 0.35,
      wet: 1,
    })

    // Dry path already via track → master; FX returns:
    this.reverb.connect(this.returnAGain)
    this.returnAGain.connect(this.master)
    this.delay.connect(this.returnBGain)
    this.returnBGain.connect(this.master)

    this.metronomeGain = new Tone.Gain(0.5).connect(this.master)
    this.clickSynth = new Tone.MembraneSynth({
      pitchDecay: 0.008,
      octaves: 2,
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.05 },
    }).connect(this.metronomeGain)

    this.trackGains = []
    this.trackMutes = []
    this.sendAGains = []
    this.sendBGains = []

    for (let t = 0; t < TRACK_COUNT; t++) {
      const g = new Tone.Gain(0.85)
      const mute = new Tone.Gain(1)
      const sa = new Tone.Gain(0)
      const sb = new Tone.Gain(0)
      g.connect(mute)
      mute.connect(this.master)
      mute.connect(sa)
      mute.connect(sb)
      sa.connect(this.reverb)
      sb.connect(this.delay)
      this.trackGains.push(g)
      this.trackMutes.push(mute)
      this.sendAGains.push(sa)
      this.sendBGains.push(sb)
    }
  }

  private setupMetronome() {
    if (this.clickEventId != null) {
      Tone.getTransport().clear(this.clickEventId)
    }
    this.clickEventId = Tone.getTransport().scheduleRepeat((time) => {
      if (!this.project.metronome) return
      const pos = Tone.getTransport().position
      const parts = String(pos).split(':')
      const beat = parseInt(parts[1] ?? '0', 10)
      const note = beat === 0 ? 'C3' : 'G2'
      const vel = beat === 0 ? 0.9 : 0.45
      this.clickSynth.triggerAttackRelease(note, '32n', time, vel)
    }, '4n')
  }

  // ——— Project load ———

  async loadProject(project: ProjectState) {
    this.stopAllClipsImmediate()
    this.project = structuredClone(project)
    this.slotStates = emptySlotStates()
    this.buffers.clear()

    Tone.getTransport().bpm.value = project.bpm
    this.applyFx(project.fx)
    this.applyAllTrackMix()
    this.setMetronome(project.metronome)

    for (let t = 0; t < TRACK_COUNT; t++) {
      for (let s = 0; s < SCENE_COUNT; s++) {
        const meta = project.clips[t]?.[s]
        if (meta?.clipId) {
          const blob = await loadClipBlob(meta.clipId)
          if (blob) {
            await this.decodeClipIntoSlot(t, s, blob, meta.clipId, false)
          } else {
            this.project.clips[t]![s] = { clipId: null, lengthBars: 1 }
          }
        }
      }
    }
    this.updateTransportSnap()
    this.notify()
  }

  async decodeClipIntoSlot(
    track: number,
    scene: number,
    blob: Blob,
    clipId: string,
    persistMeta: boolean,
  ) {
    const ctx = Tone.getContext().rawContext as AudioContext
    const arr = await blob.arrayBuffer()
    const audio = await ctx.decodeAudioData(arr.slice(0))
    this.buffers.set(clipId, audio)
    const samples = audioBufferToMonoSamples(audio)
    const peaks = computePeaks(samples)
    const lengthBars = this.project.clips[track]![scene]!.lengthBars || 1
    this.project.clips[track]![scene] = {
      clipId,
      lengthBars,
      peaks,
      name: this.project.clips[track]![scene]!.name,
    }
    this.slotStates[track]![scene] = 'stopped'
    if (persistMeta) this.notify()
  }

  // ——— Transport ———

  async play() {
    await this.init()
    if (Tone.getTransport().state === 'started') return
    Tone.getTransport().start()
    this.armBarScheduler()
    this.startPositionLoop()
    this.updateTransportSnap()
    this.notify()
  }

  stop() {
    Tone.getTransport().stop()
    Tone.getTransport().position = 0
    this.stopAllClipsImmediate()
    this.cancelPending()
    this.clearBarScheduler()
    this.stopPositionLoop()
    if (this.recordingTrack != null) {
      void this.finishRecording(false)
    }
    this.updateTransportSnap()
    this.notify()
  }

  setBpm(bpm: number) {
    const v = Math.max(40, Math.min(240, bpm))
    this.project.bpm = v
    Tone.getTransport().bpm.value = v
    this.updateTransportSnap()
    this.notify()
  }

  setMetronome(on: boolean) {
    this.project.metronome = on
    this.notify()
  }

  setRecordMode(mode: RecordMode) {
    this.project.recordMode = mode
    this.recordMode = mode
    this.notify()
  }

  setFixedRecordBars(bars: number) {
    this.project.fixedRecordBars = Math.max(1, Math.min(32, Math.round(bars)))
    this.notify()
  }

  setCountIn(on: boolean) {
    this.project.countIn = on
    this.notify()
  }

  setInputMonitor(on: boolean) {
    this.project.inputMonitor = on
    if (this.monitorGain) this.monitorGain.gain.value = on ? 0.8 : 0
    this.notify()
  }

  setProjectName(name: string) {
    this.project.name = name
    this.notify()
  }

  private startPositionLoop() {
    let lastNotify = 0
    const tick = () => {
      this.updateTransportSnap()
      const now = performance.now()
      if (now - lastNotify > 80) {
        lastNotify = now
        this.notify()
      }
      this.positionRaf = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(this.positionRaf)
    this.positionRaf = requestAnimationFrame(tick)
  }

  private stopPositionLoop() {
    cancelAnimationFrame(this.positionRaf)
  }

  private updateTransportSnap() {
    const pos = String(Tone.getTransport().position)
    const [bars, beats] = pos.split(':')
    this.transportSnap = {
      playing: Tone.getTransport().state === 'started',
      bpm: this.project.bpm,
      bar: parseInt(bars ?? '0', 10) + 1,
      beat: parseInt(beats ?? '0', 10) + 1,
      position: pos,
    }
  }

  /** Seconds until the next bar boundary (or 0 if exactly on a bar). */
  nextBarOffset(): number {
    const transport = Tone.getTransport()
    const secondsPerBar = (60 / transport.bpm.value) * 4
    const t = transport.seconds
    const into = t % secondsPerBar
    if (into < 0.001) return 0
    return secondsPerBar - into
  }

  nextBarTime(): number {
    return Tone.now() + this.nextBarOffset()
  }

  private armBarScheduler() {
    this.clearBarScheduler()
    // Check pending launches slightly before each bar
    this.scheduleId = Tone.getTransport().scheduleRepeat((time) => {
      this.flushPendingAt(time)
    }, '1m')
  }

  private clearBarScheduler() {
    if (this.scheduleId != null) {
      Tone.getTransport().clear(this.scheduleId)
      this.scheduleId = null
    }
  }

  private flushPendingAt(time: number) {
    if (this.pending.length === 0) return
    const batch = this.pending.splice(0, this.pending.length)
    for (const p of batch) {
      if (p.kind === 'play') this.startClipAt(p.track, p.scene, time)
      else if (p.kind === 'stop') this.stopClipAt(p.track, p.scene, time)
      else if (p.kind === 'record-start') {
        const k = key(p.track, p.scene)
        if (this.countInSlots.has(k)) {
          this.countInSlots.delete(k)
          // Re-queue so recording begins on the following bar
          this.pending.push({ track: p.track, scene: p.scene, kind: 'record-start' })
        } else {
          void this.beginRecordingAt(p.track, p.scene, time)
        }
      } else if (p.kind === 'record-stop') void this.stopRecordingAt(time)
    }
    this.notify()
  }

  private cancelPending() {
    for (const p of this.pending) {
      if (p.kind === 'play' || p.kind === 'stop') {
        const st = this.slotStates[p.track]![p.scene]
        if (st === 'queued') {
          this.slotStates[p.track]![p.scene] = this.buffers.has(
            this.project.clips[p.track]![p.scene]!.clipId ?? '',
          )
            ? this.playing.has(key(p.track, p.scene))
              ? 'playing'
              : 'stopped'
            : this.project.clips[p.track]![p.scene]!.clipId
              ? 'stopped'
              : 'empty'
        }
      }
      if (p.kind === 'record-start') {
        this.slotStates[p.track]![p.scene] = this.project.clips[p.track]![p.scene]!.clipId
          ? 'stopped'
          : 'empty'
      }
    }
    this.pending = []
    this.countInSlots.clear()
  }

  // ——— Clips ———

  launchClip(track: number, scene: number) {
    const meta = this.project.clips[track]![scene]!
    if (!meta.clipId || !this.buffers.has(meta.clipId)) return
    if (Tone.getTransport().state !== 'started') {
      void this.play().then(() => this.queuePlay(track, scene))
      return
    }
    this.queuePlay(track, scene)
  }

  private queuePlay(track: number, scene: number) {
    // Stop other clips on same track at next bar
    for (let s = 0; s < SCENE_COUNT; s++) {
      if (s === scene) continue
      const k = key(track, s)
      if (this.playing.has(k) || this.slotStates[track]![s] === 'playing') {
        this.pending = this.pending.filter(
          (p) => !(p.track === track && p.scene === s && (p.kind === 'play' || p.kind === 'stop')),
        )
        this.pending.push({ track, scene: s, kind: 'stop' })
        this.slotStates[track]![s] = 'queued'
      }
    }
    this.pending = this.pending.filter(
      (p) => !(p.track === track && p.scene === scene),
    )
    this.pending.push({ track, scene, kind: 'play' })
    this.slotStates[track]![scene] = 'queued'
    // If we're very close to next bar and transport just started, also handle immediate
    if (this.nextBarOffset() < 0.02 && Tone.getTransport().state === 'started') {
      // let scheduler handle it
    }
    this.notify()
  }

  stopClip(track: number, scene: number) {
    const st = this.slotStates[track]![scene]
    if (st !== 'playing' && st !== 'queued') return
    if (Tone.getTransport().state !== 'started') {
      this.stopClipAt(track, scene, Tone.now())
      this.notify()
      return
    }
    this.pending = this.pending.filter(
      (p) => !(p.track === track && p.scene === scene && p.kind === 'play'),
    )
    this.pending.push({ track, scene, kind: 'stop' })
    this.slotStates[track]![scene] = 'queued'
    this.notify()
  }

  launchScene(scene: number) {
    if (Tone.getTransport().state !== 'started') {
      void this.play().then(() => {
        for (let t = 0; t < TRACK_COUNT; t++) {
          const meta = this.project.clips[t]![scene]!
          if (meta.clipId && this.buffers.has(meta.clipId)) this.queuePlay(t, scene)
        }
      })
      return
    }
    for (let t = 0; t < TRACK_COUNT; t++) {
      const meta = this.project.clips[t]![scene]!
      if (meta.clipId && this.buffers.has(meta.clipId)) this.queuePlay(t, scene)
      else {
        // stop currently playing on that track
        for (let s = 0; s < SCENE_COUNT; s++) {
          if (this.playing.has(key(t, s))) {
            this.pending.push({ track: t, scene: s, kind: 'stop' })
            this.slotStates[t]![s] = 'queued'
          }
        }
      }
    }
    this.notify()
  }

  private startClipAt(track: number, scene: number, time: number) {
    const meta = this.project.clips[track]![scene]!
    if (!meta.clipId) return
    const buffer = this.buffers.get(meta.clipId)
    if (!buffer) return

    // Stop any playing on this track
    for (let s = 0; s < SCENE_COUNT; s++) {
      this.disposePlaying(track, s, time)
    }

    const player = new Tone.Player({
      url: buffer,
      loop: true,
      fadeIn: 0.005,
      fadeOut: 0.005,
    }).connect(this.trackGains[track]!)

    player.start(time)
    this.playing.set(key(track, scene), { player, track, scene })
    this.slotStates[track]![scene] = 'playing'
  }

  private stopClipAt(track: number, scene: number, time: number) {
    this.disposePlaying(track, scene, time)
    const meta = this.project.clips[track]![scene]!
    this.slotStates[track]![scene] = meta.clipId ? 'stopped' : 'empty'
  }

  private disposePlaying(track: number, scene: number, time: number) {
    const k = key(track, scene)
    const p = this.playing.get(k)
    if (!p) return
    try {
      p.player.stop(time)
      p.player.dispose()
    } catch {
      /* already stopped */
    }
    this.playing.delete(k)
  }

  private stopAllClipsImmediate() {
    for (const [, p] of this.playing) {
      try {
        p.player.stop()
        p.player.dispose()
      } catch {
        /* */
      }
    }
    this.playing.clear()
    for (let t = 0; t < TRACK_COUNT; t++) {
      for (let s = 0; s < SCENE_COUNT; s++) {
        const meta = this.project.clips[t]![s]!
        if (this.slotStates[t]![s] === 'playing' || this.slotStates[t]![s] === 'queued') {
          this.slotStates[t]![s] = meta.clipId ? 'stopped' : 'empty'
        }
        if (this.slotStates[t]![s] === 'recording' || this.slotStates[t]![s] === 'queued-record') {
          this.slotStates[t]![s] = meta.clipId ? 'stopped' : 'empty'
        }
      }
    }
  }

  // ——— Track / mixer ———

  setTrack(track: number, patch: Partial<TrackState>) {
    Object.assign(this.project.tracks[track]!, patch)
    this.applyTrackMix(track)
    this.notify()
  }

  armTrack(track: number, armed: boolean) {
    // Only one track armed at a time for v1 clarity
    for (let t = 0; t < TRACK_COUNT; t++) {
      this.project.tracks[t]!.armed = armed && t === track
    }
    this.notify()
  }

  private applyAllTrackMix() {
    for (let t = 0; t < TRACK_COUNT; t++) this.applyTrackMix(t)
  }

  private applyTrackMix(track: number) {
    const st = this.project.tracks[track]!
    const anySolo = this.project.tracks.some((t) => t.solo)
    const audible = anySolo ? st.solo : !st.mute
    this.trackGains[track]!.gain.rampTo(st.volume, 0.02)
    this.trackMutes[track]!.gain.rampTo(audible ? 1 : 0, 0.02)
    this.sendAGains[track]!.gain.rampTo(st.sendA, 0.02)
    this.sendBGains[track]!.gain.rampTo(st.sendB, 0.02)
  }

  applyFx(fx: Partial<FxState>) {
    Object.assign(this.project.fx, fx)
    const f = this.project.fx
    this.returnAGain.gain.rampTo(f.returnA, 0.02)
    this.returnBGain.gain.rampTo(f.returnB, 0.02)
    void this.reverb.generate()
    this.reverb.decay = f.reverbDecay
    // wet is baked into return; keep reverb fully wet
    this.delay.delayTime.value = f.delayTime
    this.delay.feedback.rampTo(f.delayFeedback, 0.02)
    // Use returnB as overall delay return; delayWet scales send path via return
    this.returnBGain.gain.rampTo(f.returnB * f.delayWet, 0.02)
    this.returnAGain.gain.rampTo(f.returnA * f.reverbWet, 0.02)
    this.notify()
  }

  // ——— Devices ———

  async refreshDevices(): Promise<AudioDeviceInfo[]> {
    try {
      // Prompt once so labels populate
      if (!this.inputStream) {
        const tmp = await navigator.mediaDevices.getUserMedia({ audio: true })
        tmp.getTracks().forEach((t) => t.stop())
      }
    } catch {
      /* permission denied — still list what we can */
    }
    const list = await navigator.mediaDevices.enumerateDevices()
    this.devices = list
      .filter((d) => d.kind === 'audioinput' || d.kind === 'audiooutput')
      .map((d) => ({
        deviceId: d.deviceId,
        label: d.label || `${d.kind} (${d.deviceId.slice(0, 6)})`,
        kind: d.kind,
      }))
    this.notify()
    return this.devices
  }

  async setInputDevice(deviceId: string | null) {
    this.project.lastInputDeviceId = deviceId
    await this.openInput(deviceId)
    this.notify()
  }

  async setOutputDevice(deviceId: string | null) {
    this.project.lastOutputDeviceId = deviceId
    const ctx = Tone.getContext().rawContext as AudioContext & {
      setSinkId?: (id: string) => Promise<void>
    }
    if (deviceId && ctx.setSinkId) {
      try {
        await ctx.setSinkId(deviceId)
      } catch (err) {
        console.warn('setSinkId failed', err)
      }
    }
    this.notify()
  }

  async openInput(deviceId: string | null) {
    await this.init()
    if (this.inputStream) {
      this.inputStream.getTracks().forEach((t) => t.stop())
      this.inputStream = null
    }
    if (this.mediaSource) {
      try {
        this.mediaSource.disconnect()
      } catch {
        /* */
      }
      this.mediaSource = null
    }
    if (this.workletNode) {
      try {
        this.workletNode.disconnect()
      } catch {
        /* */
      }
      this.workletNode = null
    }
    if (this.monitorGain) {
      try {
        this.monitorGain.disconnect()
      } catch {
        /* */
      }
      this.monitorGain = null
    }

    const constraints: MediaStreamConstraints = {
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    }
    this.inputStream = await navigator.mediaDevices.getUserMedia(constraints)
    const ctx = Tone.getContext().rawContext as AudioContext
    this.mediaSource = ctx.createMediaStreamSource(this.inputStream)
    this.monitorGain = ctx.createGain()
    this.monitorGain.gain.value = this.project.inputMonitor ? 0.8 : 0
    this.mediaSource.connect(this.monitorGain)
    this.monitorGain.connect(ctx.destination)

    if (this.workletReady) {
      this.workletNode = new AudioWorkletNode(ctx, 'recorder-processor')
      this.mediaSource.connect(this.workletNode)
      // Keep worklet alive without audible output
      const silent = ctx.createGain()
      silent.gain.value = 0
      this.workletNode.connect(silent)
      silent.connect(ctx.destination)
      this.workletNode.port.onmessage = (ev: MessageEvent) => {
        if (ev.data?.type === 'buffer' && this.waitingForBuffer) {
          const cb = this.waitingForBuffer
          this.waitingForBuffer = null
          cb(ev.data.samples as Float32Array, ev.data.sampleRate as number)
        }
      }
    }
  }

  // ——— Recording ———

  /** Find first empty (or any) scene on armed track for record target */
  findRecordSlot(track: number): number {
    for (let s = 0; s < SCENE_COUNT; s++) {
      if (!this.project.clips[track]![s]!.clipId) return s
    }
    return 0
  }

  toggleRecord() {
    const armed = this.project.tracks.findIndex((t) => t.armed)
    if (armed < 0) return

    if (this.recordingTrack != null) {
      // Stop at next bar (toggle mode or early stop)
      this.pending.push({
        track: this.recordingTrack,
        scene: this.recordingScene ?? 0,
        kind: 'record-stop',
      })
      this.notify()
      return
    }

    const scene = this.findRecordSlot(armed)
    void this.queueRecord(armed, scene)
  }

  async queueRecord(track: number, scene: number) {
    await this.init()
    if (!this.inputStream) {
      await this.openInput(this.project.lastInputDeviceId)
    }
    if (Tone.getTransport().state !== 'started') {
      await this.play()
    }

    this.pending = this.pending.filter((p) => p.kind !== 'record-start')
    const k = key(track, scene)
    this.countInSlots.delete(k)
    if (this.project.countIn) this.countInSlots.add(k)
    this.pending.push({ track, scene, kind: 'record-start' })
    this.slotStates[track]![scene] = 'queued-record'
    this.notify()
  }

  private async beginRecordingAt(track: number, scene: number, time: number) {
    if (!this.workletNode) {
      console.warn('Recorder worklet not ready')
      this.slotStates[track]![scene] = this.project.clips[track]![scene]!.clipId
        ? 'stopped'
        : 'empty'
      this.notify()
      return
    }

    // Optional 1-bar count-in: if countIn and not already delayed, reschedule
    // For simplicity, count-in is handled by delaying start one bar via pending
    // when first queued — implemented in queueRecord by pushing after an extra bar.
    // Here we just start.

    this.recordingTrack = track
    this.recordingScene = scene
    this.recordMode = this.project.recordMode
    this.recordTargetBars =
      this.project.recordMode === 'fixed' ? this.project.fixedRecordBars : 0

    this.workletNode.port.postMessage({ type: 'start' })
    void time // scheduled AudioContext time for future latency compensation
    this.slotStates[track]![scene] = 'recording'
    this.notify()

    if (this.project.recordMode === 'fixed') {
      const secondsPerBar = (60 / Tone.getTransport().bpm.value) * 4
      const dur = this.recordTargetBars * secondsPerBar
      // Stop exactly after N bars, quantized to the bar boundary
      window.setTimeout(() => {
        if (this.recordingTrack !== track) return
        this.pending.push({ track, scene, kind: 'record-stop' })
        // If the bar scheduler is far away, stop on the upcoming boundary
        const offsetMs = this.nextBarOffset() * 1000
        window.setTimeout(() => {
          if (this.recordingTrack === track) void this.stopRecordingAt(Tone.now())
        }, Math.min(offsetMs + 20, 50))
      }, Math.max(0, dur * 1000 - 40))
    }
  }

  private async stopRecordingAt(_time: number) {
    if (this.recordingTrack == null) return
    await this.finishRecording(true)
  }

  private async finishRecording(keep: boolean) {
    const track = this.recordingTrack
    const scene = this.recordingScene
    this.recordingTrack = null
    this.recordingScene = null

    if (track == null || scene == null || !this.workletNode) return

    const samples = await new Promise<Float32Array>((resolve) => {
      this.waitingForBuffer = (s) => resolve(s)
      this.workletNode!.port.postMessage({ type: 'stop' })
      // Timeout fallback
      window.setTimeout(() => {
        if (this.waitingForBuffer) {
          this.waitingForBuffer = null
          resolve(new Float32Array(0))
        }
      }, 2000)
    })

    if (!keep || samples.length === 0) {
      this.slotStates[track]![scene] = this.project.clips[track]![scene]!.clipId
        ? 'stopped'
        : 'empty'
      this.notify()
      return
    }

    const ctx = Tone.getContext().rawContext as AudioContext
    const sr = ctx.sampleRate
    const bpm = this.project.bpm
    const secondsPerBar = (60 / bpm) * 4

    let bars: number
    if (this.recordMode === 'fixed') {
      bars = this.recordTargetBars || this.project.fixedRecordBars
    } else {
      // Snap length to nearest whole bars (min 1)
      const approxBars = samples.length / sr / secondsPerBar
      bars = Math.max(1, Math.round(approxBars))
    }

    const targetFrames = Math.round(bars * secondsPerBar * sr)
    const fitted = fitToLength(samples, targetFrames)
    const blob = encodeWavBlob(fitted, sr)
    const clipId = `clip_${Date.now()}_${track}_${scene}`
    await saveClipBlob(clipId, blob)

    const audioBuf = writeMonoBuffer(ctx, fitted, sr)
    this.buffers.set(clipId, audioBuf)

    const peaks = computePeaks(fitted)
    this.project.clips[track]![scene] = {
      clipId,
      lengthBars: bars,
      peaks,
      name: `T${track + 1}S${scene + 1}`,
    }
    this.slotStates[track]![scene] = 'stopped'

    // Auto-launch the new clip at next bar
    this.queuePlay(track, scene)
    this.notify()
  }

  // ——— File import ———

  async importFileToSlot(track: number, scene: number, file: File) {
    await this.init()
    const arr = await file.arrayBuffer()
    const ctx = Tone.getContext().rawContext as AudioContext
    const audio = await ctx.decodeAudioData(arr.slice(0))
    const samples = audioBufferToMonoSamples(audio)
    const sr = audio.sampleRate
    const bpm = this.project.bpm
    const secondsPerBar = (60 / bpm) * 4
    const approxBars = samples.length / sr / secondsPerBar
    const bars = Math.max(1, Math.round(approxBars * 4) / 4) // quarter-bar snap, min 1
    const wholeBars = Math.max(1, Math.round(bars))
    const targetFrames = Math.round(wholeBars * secondsPerBar * sr)
    const fitted = fitToLength(samples, targetFrames)
    const blob = encodeWavBlob(fitted, sr)
    const clipId = `clip_${Date.now()}_${track}_${scene}`
    await saveClipBlob(clipId, blob)

    const audioBuf = writeMonoBuffer(ctx, fitted, sr)
    this.buffers.set(clipId, audioBuf)
    this.project.clips[track]![scene] = {
      clipId,
      lengthBars: wholeBars,
      peaks: computePeaks(fitted),
      name: file.name.replace(/\.(wav|mp3|ogg|m4a)$/i, ''),
    }
    this.slotStates[track]![scene] = 'stopped'
    this.notify()
  }

  clearSlot(track: number, scene: number) {
    this.disposePlaying(track, scene, Tone.now())
    this.project.clips[track]![scene] = { clipId: null, lengthBars: 1 }
    this.slotStates[track]![scene] = 'empty'
    this.notify()
  }

  getClipMeta(track: number, scene: number): ClipMeta {
    return this.project.clips[track]![scene]!
  }
}

function key(track: number, scene: number) {
  return `${track}:${scene}`
}

function emptySlotStates(): ClipSlotState[][] {
  return Array.from({ length: TRACK_COUNT }, () =>
    Array.from({ length: SCENE_COUNT }, () => 'empty' as ClipSlotState),
  )
}

export const engine = new AudioEngine()
