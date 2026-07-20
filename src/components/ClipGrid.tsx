import { useRef, type MouseEvent, type ChangeEvent } from 'react'
import { useEngine } from '../hooks/useEngine'
import { SCENE_COUNT, TRACK_COUNT } from '../types'
import type { ClipSlotState } from '../types'

function Waveform({ peaks }: { peaks?: number[] }) {
  if (!peaks || peaks.length === 0) return null
  return (
    <svg className="wave" viewBox={`0 0 ${peaks.length} 20`} preserveAspectRatio="none">
      {peaks.map((p, i) => {
        const h = Math.max(1, p * 18)
        return (
          <rect
            key={i}
            x={i}
            y={(20 - h) / 2}
            width={0.8}
            height={h}
            rx={0.2}
          />
        )
      })}
    </svg>
  )
}

function stateClass(st: ClipSlotState): string {
  return `slot state-${st}`
}

export function ClipGrid() {
  const eng = useEngine()
  const fileRef = useRef<HTMLInputElement>(null)
  const target = useRef<{ track: number; scene: number } | null>(null)

  const onSlotClick = (track: number, scene: number, e: MouseEvent) => {
    const meta = eng.project.clips[track]![scene]!
    const st = eng.slotStates[track]![scene]!

    if (e.shiftKey) {
      eng.clearSlot(track, scene)
      return
    }

    if (e.altKey || (!meta.clipId && eng.project.tracks[track]!.armed)) {
      // Arm-record into this slot
      void eng.queueRecord(track, scene)
      return
    }

    if (!meta.clipId) {
      target.current = { track, scene }
      fileRef.current?.click()
      return
    }

    if (st === 'playing' || st === 'queued') {
      eng.stopClip(track, scene)
    } else {
      eng.launchClip(track, scene)
    }
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const t = target.current
    e.target.value = ''
    if (!file || !t) return
    try {
      await eng.importFileToSlot(t.track, t.scene, file)
    } catch (err) {
      console.error(err)
      alert('Could not import audio file')
    }
  }

  return (
    <div className="session">
      <input
        ref={fileRef}
        type="file"
        accept="audio/wav,audio/mpeg,audio/mp3,audio/*,.wav,.mp3"
        hidden
        onChange={(e) => void onFile(e)}
      />

      <div className="grid-wrap">
        <div
          className="clip-grid"
          style={{
            gridTemplateColumns: `56px repeat(${TRACK_COUNT}, minmax(88px, 1fr)) 64px`,
          }}
        >
          <div className="corner" />
          {Array.from({ length: TRACK_COUNT }, (_, t) => (
            <div key={`h${t}`} className="track-head">
              <span>T{t + 1}</span>
              <button
                type="button"
                className={`arm ${eng.project.tracks[t]!.armed ? 'on' : ''}`}
                onClick={() =>
                  eng.armTrack(t, !eng.project.tracks[t]!.armed)
                }
                title="Arm for record"
              >
                ●
              </button>
            </div>
          ))}
          <div className="scene-head">Scene</div>

          {Array.from({ length: SCENE_COUNT }, (_, s) => (
            <div key={`row${s}`} className="contents-row">
              <div className="scene-label">S{s + 1}</div>
              {Array.from({ length: TRACK_COUNT }, (_, t) => {
                const meta = eng.project.clips[t]![s]!
                const st = eng.slotStates[t]![s]!
                return (
                  <button
                    key={`${t}-${s}`}
                    type="button"
                    className={stateClass(st)}
                    onClick={(e) => onSlotClick(t, s, e)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      target.current = { track: t, scene: s }
                      fileRef.current?.click()
                    }}
                    title={
                      meta.clipId
                        ? `${meta.name ?? 'Clip'} · ${meta.lengthBars} bars · click launch · shift clear · right-click import`
                        : 'Click to import WAV/MP3 · Alt-click or arm+click to record'
                    }
                  >
                    {meta.clipId ? (
                      <>
                        <Waveform peaks={meta.peaks} />
                        <span className="slot-meta">
                          {meta.lengthBars} bar{meta.lengthBars === 1 ? '' : 's'}
                        </span>
                      </>
                    ) : (
                      <span className="slot-empty">+</span>
                    )}
                  </button>
                )
              })}
              <button
                type="button"
                className="scene-launch"
                onClick={() => eng.launchScene(s)}
                title={`Launch scene ${s + 1}`}
              >
                ▶
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
