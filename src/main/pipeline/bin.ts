import { existsSync } from 'node:fs'
import { execa } from 'execa'
import { getSettings } from '../services/settings'
import { logger } from '../util/log'

const log = logger('pipeline:bin')

function pickString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

async function which(cmd: string): Promise<string | null> {
  try {
    const { stdout } = await execa(process.platform === 'win32' ? 'where' : 'which', [cmd])
    const first = stdout.split(/\r?\n/)[0]?.trim()
    return first && existsSync(first) ? first : null
  } catch {
    return null
  }
}

export async function resolveFfmpeg(): Promise<string> {
  const override = getSettings().ffmpegPath
  if (override && existsSync(override)) return override
  try {
    const mod = (await import('ffmpeg-static')) as { default: string | null } | string | null
    const p = typeof mod === 'string' ? mod : pickString((mod as { default?: unknown })?.default)
    if (p && existsSync(p)) return p
  } catch (e) {
    log.debug('ffmpeg-static not available', e)
  }
  const found = await which('ffmpeg')
  if (found) return found
  throw new Error('ffmpeg not found. Install it or set settings.ffmpegPath.')
}

export async function resolveFfprobe(): Promise<string> {
  try {
    const mod = (await import('ffprobe-static')) as { path?: string; default?: { path?: string } }
    const p = pickString(mod.path) ?? pickString(mod.default?.path)
    if (p && existsSync(p)) return p
  } catch (e) {
    log.debug('ffprobe-static not available', e)
  }
  const found = await which('ffprobe')
  if (found) return found
  throw new Error('ffprobe not found. Install it or provide via ffprobe-static.')
}

export async function resolveYtDlp(): Promise<string> {
  const override = getSettings().ytDlpPath
  if (override && existsSync(override)) return override
  const found = (await which('yt-dlp')) ?? (await which('yt-dlp.exe'))
  if (found) return found
  throw new Error('yt-dlp not found. Install it from https://github.com/yt-dlp/yt-dlp and ensure it is on PATH, or set settings.ytDlpPath.')
}
