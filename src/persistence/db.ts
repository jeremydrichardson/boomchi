import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { ProjectState } from '../types'
import { createDefaultProject } from '../types'

interface BoomchiDB extends DBSchema {
  meta: {
    key: string
    value: ProjectState
  }
  clips: {
    key: string
    value: {
      clipId: string
      blob: Blob
      updatedAt: number
    }
  }
  devices: {
    key: string
    value: { inputId: string | null; outputId: string | null }
  }
}

const DB_NAME = 'boomchi-session'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<BoomchiDB>> | null = null

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<BoomchiDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
        if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips')
        if (!db.objectStoreNames.contains('devices')) db.createObjectStore('devices')
      },
    })
  }
  return dbPromise
}

export async function loadProject(): Promise<ProjectState> {
  const db = await getDb()
  const existing = await db.get('meta', 'project')
  return existing ?? createDefaultProject()
}

export async function saveProject(project: ProjectState): Promise<void> {
  const db = await getDb()
  await db.put('meta', project, 'project')
}

export async function saveClipBlob(clipId: string, blob: Blob): Promise<void> {
  const db = await getDb()
  await db.put('clips', { clipId, blob, updatedAt: Date.now() }, clipId)
}

export async function loadClipBlob(clipId: string): Promise<Blob | undefined> {
  const db = await getDb()
  const row = await db.get('clips', clipId)
  return row?.blob
}

export async function deleteClipBlob(clipId: string): Promise<void> {
  const db = await getDb()
  await db.delete('clips', clipId)
}

export async function listClipIds(): Promise<string[]> {
  const db = await getDb()
  return db.getAllKeys('clips')
}

export async function saveDevicePrefs(inputId: string | null, outputId: string | null) {
  const db = await getDb()
  await db.put('devices', { inputId, outputId }, 'prefs')
}

export async function loadDevicePrefs(): Promise<{
  inputId: string | null
  outputId: string | null
}> {
  const db = await getDb()
  const row = await db.get('devices', 'prefs')
  return row ?? { inputId: null, outputId: null }
}

export async function clearAllClips(): Promise<void> {
  const db = await getDb()
  const keys = await db.getAllKeys('clips')
  await Promise.all(keys.map((k) => db.delete('clips', k)))
}
