import { app, BrowserWindow, protocol } from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { join, extname } from 'node:path'
import { existsSync, statSync, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { getPaths } from './util/paths'
import { logger } from './util/log'
import { db, closeDb } from './db/index'
import { seedBuiltinProfiles } from './profiles/defaults'
import { installIpcRouter } from './ipc/router'
import { startQueue } from './jobs/queue'
import { startMcp, stopMcp, ensureTokenExists } from './mcp/controller'
import { Videos, Exports } from './db/repo'
import './pipeline'

// MUST happen before app.whenReady(). Gives <video>/<audio> the ability to
// issue HTTP range requests against our custom scheme — without `stream: true`
// Chromium treats the URL as opaque and refuses to load media from it.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'clippa-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
])

const log = logger('app')

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0b0d10',
    title: 'Clippa',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Custom media protocol. Renderer uses URLs of the shape:
 *   clippa-media://local/video/<videoId>
 *   clippa-media://local/export/<exportId>
 *
 * Serves the file with explicit HTTP semantics so <video> seeking works:
 *   - Accept-Ranges: bytes advertised on every response
 *   - Range requests → 206 Partial Content with Content-Range/Content-Length
 *   - HEAD requests → headers only
 * We intentionally do NOT trust Electron's net.fetch(file://) passthrough
 * for Range because it doesn't reliably emit 206.
 */
const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogg': 'video/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac'
}

function registerMediaProtocol(): void {
  const log = logger('media')
  protocol.handle('clippa-media', async (req) => {
    try {
      const url = new URL(req.url)
      const parts = url.pathname.split('/').filter(Boolean)
      const [kind, id] = parts

      let localPath: string | null = null
      if (kind === 'video' && id) localPath = Videos.get(id)?.localPath ?? null
      else if (kind === 'export' && id) localPath = Exports.get(id)?.path ?? null

      if (!localPath) return new Response('not found', { status: 404 })
      if (!existsSync(localPath)) {
        log.warn('file missing on disk', { localPath })
        return new Response('file missing', { status: 404 })
      }

      const stat = statSync(localPath)
      const fileSize = stat.size
      const mime = MIME_BY_EXT[extname(localPath).toLowerCase()] ?? 'application/octet-stream'

      const baseHeaders: Record<string, string> = {
        'content-type': mime,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store'
      }

      if (req.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { ...baseHeaders, 'content-length': String(fileSize) }
        })
      }

      const rangeHeader = req.headers.get('range')
      if (rangeHeader) {
        const m = rangeHeader.match(/bytes=(\d*)-(\d*)/)
        if (!m) return new Response('bad range', { status: 416, headers: { 'content-range': `bytes */${fileSize}` } })
        const startRaw = m[1]
        const endRaw = m[2]
        let start: number
        let end: number
        if (startRaw === '') {
          // suffix range: bytes=-N (last N bytes)
          const suffix = endRaw ? Number(endRaw) : 0
          start = Math.max(0, fileSize - suffix)
          end = fileSize - 1
        } else {
          start = Number(startRaw)
          end = endRaw ? Math.min(Number(endRaw), fileSize - 1) : fileSize - 1
        }
        if (start > end || start >= fileSize || !Number.isFinite(start) || !Number.isFinite(end)) {
          return new Response('range not satisfiable', {
            status: 416,
            headers: { ...baseHeaders, 'content-range': `bytes */${fileSize}` }
          })
        }
        const chunk = end - start + 1
        const node = createReadStream(localPath, { start, end })
        return new Response(Readable.toWeb(node) as unknown as ReadableStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            'content-range': `bytes ${start}-${end}/${fileSize}`,
            'content-length': String(chunk)
          }
        })
      }

      const node = createReadStream(localPath)
      return new Response(Readable.toWeb(node) as unknown as ReadableStream, {
        status: 200,
        headers: { ...baseHeaders, 'content-length': String(fileSize) }
      })
    } catch (err) {
      log.error('handler error', { err: (err as Error).message })
      return new Response(`bad media request: ${(err as Error).message}`, { status: 400 })
    }
  })
}

app.whenReady().then(async () => {
  getPaths()
  electronApp.setAppUserModelId('com.clippa.app')
  db()
  seedBuiltinProfiles()
  ensureTokenExists()

  app.on('browser-window-created', (_e, w) => optimizer.watchWindowShortcuts(w))

  registerMediaProtocol()
  installIpcRouter()
  startQueue()

  startMcp().catch(err => log.warn('mcp start failed', { err: (err as Error).message }))

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', async (e) => {
  e.preventDefault()
  try { await stopMcp() } catch { /* ignore */ }
  try { closeDb() } catch { /* ignore */ }
  app.exit(0)
})
