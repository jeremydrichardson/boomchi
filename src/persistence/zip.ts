import JSZip from 'jszip'
import type { ProjectState } from '../types'
import {
  clearAllClips,
  loadClipBlob,
  saveClipBlob,
  saveProject,
} from './db'

export async function exportProjectZip(project: ProjectState): Promise<Blob> {
  const zip = new JSZip()
  zip.file('project.json', JSON.stringify(project, null, 2))

  const clipsFolder = zip.folder('clips')!
  const clipIds = new Set<string>()
  for (const track of project.clips) {
    for (const clip of track) {
      if (clip.clipId) clipIds.add(clip.clipId)
    }
  }

  for (const clipId of clipIds) {
    const blob = await loadClipBlob(clipId)
    if (blob) {
      clipsFolder.file(`${clipId}.wav`, blob)
    }
  }

  return zip.generateAsync({ type: 'blob' })
}

export async function importProjectZip(file: Blob): Promise<ProjectState> {
  const zip = await JSZip.loadAsync(file)
  const projectFile = zip.file('project.json')
  if (!projectFile) throw new Error('ZIP missing project.json')

  const project = JSON.parse(await projectFile.async('string')) as ProjectState
  if (project.version !== 1) throw new Error('Unsupported project version')

  await clearAllClips()

  const clipFiles = Object.keys(zip.files).filter(
    (p) => p.startsWith('clips/') && p.endsWith('.wav') && !zip.files[p]!.dir,
  )

  for (const path of clipFiles) {
    const name = path.slice('clips/'.length).replace(/\.wav$/i, '')
    const blob = await zip.files[path]!.async('blob')
    await saveClipBlob(name, new Blob([blob], { type: 'audio/wav' }))
  }

  await saveProject(project)
  return project
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
