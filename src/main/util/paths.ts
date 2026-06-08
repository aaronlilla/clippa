import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export interface AppPaths {
  userData: string
  mediaDir: string
  exportDir: string
  logDir: string
  dbPath: string
}

let cached: AppPaths | null = null

export function getPaths(): AppPaths {
  if (cached) return cached
  const userData = app.getPath('userData')
  const mediaDir = join(userData, 'media')
  const exportDir = join(app.getPath('videos'), 'Clippa')
  const logDir = join(userData, 'logs')
  const dbPath = join(userData, 'clippa.db')
  for (const p of [mediaDir, exportDir, logDir]) mkdirSync(p, { recursive: true })
  cached = { userData, mediaDir, exportDir, logDir, dbPath }
  return cached
}

export function videoDir(videoId: string): string {
  const { mediaDir } = getPaths()
  const d = join(mediaDir, videoId)
  mkdirSync(d, { recursive: true })
  return d
}
