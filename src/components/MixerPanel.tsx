import { useEngine } from '../hooks/useEngine'
import { TRACK_COUNT } from '../types'

function Knob({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (v: number) => void
}) {
  return (
    <label className="knob">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <em>{typeof value === 'number' ? value.toFixed(2) : value}</em>
    </label>
  )
}

export function MixerPanel() {
  const eng = useEngine()
  const { tracks, fx } = eng.project

  return (
    <aside className="mixer">
      <div className="mixer-tracks">
        {Array.from({ length: TRACK_COUNT }, (_, t) => {
          const tr = tracks[t]!
          return (
            <div key={t} className="mix-strip">
              <div className="mix-title">T{t + 1}</div>
              <Knob
                label="Vol"
                value={tr.volume}
                onChange={(v) => eng.setTrack(t, { volume: v })}
              />
              <div className="mix-btns">
                <button
                  type="button"
                  className={tr.mute ? 'active' : ''}
                  onClick={() => eng.setTrack(t, { mute: !tr.mute })}
                >
                  M
                </button>
                <button
                  type="button"
                  className={tr.solo ? 'active solo' : ''}
                  onClick={() => eng.setTrack(t, { solo: !tr.solo })}
                >
                  S
                </button>
              </div>
              <Knob
                label="Rev"
                value={tr.sendA}
                onChange={(v) => eng.setTrack(t, { sendA: v })}
              />
              <Knob
                label="Dly"
                value={tr.sendB}
                onChange={(v) => eng.setTrack(t, { sendB: v })}
              />
            </div>
          )
        })}
      </div>

      <div className="mixer-fx">
        <div className="fx-block">
          <h3>Reverb (A)</h3>
          <Knob
            label="Decay"
            value={fx.reverbDecay}
            min={0.2}
            max={8}
            step={0.1}
            onChange={(v) => eng.applyFx({ reverbDecay: v })}
          />
          <Knob
            label="Mix"
            value={fx.reverbWet}
            onChange={(v) => eng.applyFx({ reverbWet: v })}
          />
          <Knob
            label="Return"
            value={fx.returnA}
            onChange={(v) => eng.applyFx({ returnA: v })}
          />
        </div>
        <div className="fx-block">
          <h3>Delay (B)</h3>
          <Knob
            label="Time"
            value={fx.delayTime}
            min={0.05}
            max={1}
            step={0.01}
            onChange={(v) => eng.applyFx({ delayTime: v })}
          />
          <Knob
            label="Fdbk"
            value={fx.delayFeedback}
            onChange={(v) => eng.applyFx({ delayFeedback: v })}
          />
          <Knob
            label="Mix"
            value={fx.delayWet}
            onChange={(v) => eng.applyFx({ delayWet: v })}
          />
          <Knob
            label="Return"
            value={fx.returnB}
            onChange={(v) => eng.applyFx({ returnB: v })}
          />
        </div>
      </div>
    </aside>
  )
}
