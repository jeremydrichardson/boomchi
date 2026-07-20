import { useEngine } from '../hooks/useEngine'
import { SCENE_COUNT } from '../types'

export function TransportBar() {
  const eng = useEngine()
  const { transportSnap: t, project: p } = eng
  const inputs = eng.devices.filter((d) => d.kind === 'audioinput')
  const outputs = eng.devices.filter((d) => d.kind === 'audiooutput')

  return (
    <header className="transport">
      <div className="brand">
        <span className="brand-mark">boomchi</span>
        <span className="brand-sub">Session View</span>
      </div>

      <div className="transport-controls">
        <button
          type="button"
          className={`btn btn-play ${t.playing ? 'active' : ''}`}
          onClick={() => (t.playing ? eng.stop() : void eng.play())}
          title={t.playing ? 'Stop' : 'Play'}
        >
          {t.playing ? '■' : '▶'}
        </button>
        <div className="pos">
          <span className="pos-bar">{t.bar}</span>
          <span className="pos-sep">.</span>
          <span className="pos-beat">{t.beat}</span>
        </div>
        <label className="field">
          <span>BPM</span>
          <input
            type="number"
            min={40}
            max={240}
            value={p.bpm}
            onChange={(e) => eng.setBpm(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className={`btn btn-toggle ${p.metronome ? 'active' : ''}`}
          onClick={() => eng.setMetronome(!p.metronome)}
          title="Metronome"
        >
          Click
        </button>
      </div>

      <div className="record-controls">
        <div className="seg">
          <button
            type="button"
            className={p.recordMode === 'fixed' ? 'active' : ''}
            onClick={() => eng.setRecordMode('fixed')}
          >
            Fixed
          </button>
          <button
            type="button"
            className={p.recordMode === 'toggle' ? 'active' : ''}
            onClick={() => eng.setRecordMode('toggle')}
          >
            Toggle
          </button>
        </div>
        {p.recordMode === 'fixed' && (
          <label className="field">
            <span>Bars</span>
            <input
              type="number"
              min={1}
              max={32}
              value={p.fixedRecordBars}
              onChange={(e) => eng.setFixedRecordBars(Number(e.target.value))}
            />
          </label>
        )}
        <button
          type="button"
          className={`btn btn-rec ${eng.recordingActive ? 'recording' : ''}`}
          onClick={() => eng.toggleRecord()}
          title="Record (R) — arm a track first"
        >
          ● Rec
        </button>
        <label className="check">
          <input
            type="checkbox"
            checked={p.countIn}
            onChange={(e) => eng.setCountIn(e.target.checked)}
          />
          Count-in
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={p.inputMonitor}
            onChange={(e) => eng.setInputMonitor(e.target.checked)}
          />
          Soft monitor
        </label>
      </div>

      <div className="device-controls">
        <label className="field grow">
          <span>Input</span>
          <select
            value={p.lastInputDeviceId ?? ''}
            onChange={(e) => void eng.setInputDevice(e.target.value || null)}
          >
            <option value="">Default input</option>
            {inputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Output</span>
          <select
            value={p.lastOutputDeviceId ?? ''}
            onChange={(e) => void eng.setOutputDevice(e.target.value || null)}
            disabled={!eng.sinkIdSupported}
            title={
              eng.sinkIdSupported
                ? 'Output device'
                : 'setSinkId not supported — use OS output / interface direct monitor'
            }
          >
            <option value="">Default output</option>
            {outputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          onClick={() => void eng.refreshDevices()}
          title="Refresh devices"
        >
          ↻
        </button>
      </div>

      <div className="scene-hint">
        Scenes 1–{Math.min(8, SCENE_COUNT)}: keys <kbd>1</kbd>–<kbd>8</kbd> · Rec{' '}
        <kbd>R</kbd>
      </div>
    </header>
  )
}
