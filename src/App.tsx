import { useEffect, useState } from 'react'
import { engine } from './audio/engine'
import { loadDevicePrefs, loadProject, saveDevicePrefs, saveProject } from './persistence/db'
import { TransportBar } from './components/TransportBar'
import { ClipGrid } from './components/ClipGrid'
import { MixerPanel } from './components/MixerPanel'
import { ProjectBar } from './components/ProjectBar'
import { useEngine } from './hooks/useEngine'
import './App.css'

function UnlockGate({ onReady }: { onReady: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const start = async () => {
    setBusy(true)
    setErr(null)
    try {
      const project = await loadProject()
      const prefs = await loadDevicePrefs()
      if (prefs.inputId && !project.lastInputDeviceId) {
        project.lastInputDeviceId = prefs.inputId
      }
      if (prefs.outputId && !project.lastOutputDeviceId) {
        project.lastOutputDeviceId = prefs.outputId
      }
      await engine.init()
      await engine.loadProject(project)
      await engine.refreshDevices()
      if (project.lastOutputDeviceId) {
        await engine.setOutputDevice(project.lastOutputDeviceId)
      }
      onReady()
    } catch (e) {
      console.error(e)
      setErr(e instanceof Error ? e.message : 'Failed to start audio')
      setBusy(false)
    }
  }

  return (
    <div className="unlock">
      <div className="unlock-card">
        <h1>boomchi</h1>
        <p className="unlock-tag">Session View · loop recording</p>
        <p>
          Desktop Chrome + USB interface recommended. Use hardware direct-monitor
          for zero-latency headphones; software input monitor stays off by default.
        </p>
        <ul className="unlock-tips">
          <li>Click Play, then launch scenes or clips (quantized to the next bar).</li>
          <li>Arm a track ●, press <kbd>R</kbd> to record a loop in time.</li>
          <li>Empty slots: click to import WAV/MP3, or Alt-click to record into them.</li>
          <li>Grant mic permission when prompted so input devices appear by name.</li>
        </ul>
        {err && <p className="error">{err}</p>}
        <button type="button" className="btn btn-start" disabled={busy} onClick={() => void start()}>
          {busy ? 'Starting…' : 'Enable Audio'}
        </button>
      </div>
    </div>
  )
}

function SessionApp() {
  const eng = useEngine()

  // Debounced autosave
  useEffect(() => {
    const id = window.setTimeout(() => {
      void saveProject(eng.project)
      void saveDevicePrefs(eng.project.lastInputDeviceId, eng.project.lastOutputDeviceId)
    }, 800)
    return () => clearTimeout(id)
  }, [eng.version, eng])

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return

      if (e.code === 'Space') {
        e.preventDefault()
        if (eng.transportSnap.playing) eng.stop()
        else void eng.play()
        return
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault()
        eng.toggleRecord()
        return
      }
      if (e.key >= '1' && e.key <= '8') {
        e.preventDefault()
        eng.launchScene(Number(e.key) - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [eng])

  return (
    <div className="app">
      <TransportBar />
      <ProjectBar />
      <main className="main">
        <ClipGrid />
        <MixerPanel />
      </main>
      <footer className="footer">
        <span>
          Latency tip: prefer interface direct-monitor. Soft monitor can add round-trip delay.
        </span>
        <span className="muted">Shift+click clip to clear · Right-click to re-import</span>
      </footer>
    </div>
  )
}

export default function App() {
  const [ready, setReady] = useState(false)
  if (!ready) return <UnlockGate onReady={() => setReady(true)} />
  return <SessionApp />
}
