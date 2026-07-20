import { useRef, type ChangeEvent } from 'react'
import { useEngine } from '../hooks/useEngine'
import { saveDevicePrefs, saveProject } from '../persistence/db'
import {
  downloadBlob,
  exportProjectZip,
  importProjectZip,
} from '../persistence/zip'

export function ProjectBar() {
  const eng = useEngine()
  const importRef = useRef<HTMLInputElement>(null)

  const onExport = async () => {
    await saveProject(eng.project)
    const blob = await exportProjectZip(eng.project)
    downloadBlob(blob, `${eng.project.name.replace(/\s+/g, '_') || 'session'}.zip`)
  }

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const project = await importProjectZip(file)
      await eng.loadProject(project)
    } catch (err) {
      console.error(err)
      alert('Import failed — expected a boomchi ZIP with project.json + clips/')
    }
  }

  const onSave = async () => {
    await saveProject(eng.project)
    await saveDevicePrefs(eng.project.lastInputDeviceId, eng.project.lastOutputDeviceId)
  }

  return (
    <div className="project-bar">
      <input
        className="project-name"
        value={eng.project.name}
        onChange={(e) => eng.setProjectName(e.target.value)}
      />
      <button type="button" className="btn" onClick={() => void onSave()}>
        Save
      </button>
      <button type="button" className="btn" onClick={() => void onExport()}>
        Export ZIP
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => importRef.current?.click()}
      >
        Import ZIP
      </button>
      <input
        ref={importRef}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => void onImport(e)}
      />
    </div>
  )
}
