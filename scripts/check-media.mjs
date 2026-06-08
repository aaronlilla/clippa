#!/usr/bin/env node
/**
 * Inspect every downloaded video + every exported clip with ffprobe so we can
 * tell whether a "video won't play" issue is on the decode side (codec/file)
 * or on the protocol side (our clippa-media:// handler).
 */
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const DB_PATH = join(homedir(), 'AppData', 'Roaming', 'clippa', 'clippa.db')
const FFPROBE = join(process.cwd(), 'node_modules', 'ffprobe-static', 'bin', 'win32', 'x64', 'ffprobe.exe')

function ffprobe(path) {
  try {
    const out = execFileSync(FFPROBE, [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format', '-show_streams',
      path
    ], { encoding: 'utf8' })
    return JSON.parse(out)
  } catch (e) {
    return { _error: e.message }
  }
}

function summarize(info, path) {
  if (info._error) return `ERROR: ${info._error}`
  const v = info.streams?.find(s => s.codec_type === 'video')
  const a = info.streams?.find(s => s.codec_type === 'audio')
  const size = existsSync(path) ? statSync(path).size : null
  return {
    sizeBytes: size,
    sizeMB: size ? (size / 1024 / 1024).toFixed(2) : null,
    container: info.format?.format_name,
    durationSec: info.format?.duration ? Number(info.format.duration).toFixed(2) : null,
    video: v ? `${v.codec_name} ${v.width}x${v.height} profile=${v.profile} pix_fmt=${v.pix_fmt}` : null,
    audio: a ? `${a.codec_name} ${a.channels}ch ${a.sample_rate}Hz` : null,
    chromiumOk: checkChromiumPlayable(v, a, info.format)
  }
}

function checkChromiumPlayable(v, a, fmt) {
  const issues = []
  if (!fmt?.format_name?.includes('mp4')) issues.push(`container=${fmt?.format_name} (expected mp4)`)
  if (v && !['h264', 'vp8', 'vp9', 'av1'].includes(v.codec_name)) issues.push(`video codec=${v.codec_name}`)
  if (v && v.pix_fmt && !['yuv420p', 'yuvj420p'].includes(v.pix_fmt)) issues.push(`pix_fmt=${v.pix_fmt}`)
  if (a && !['aac', 'mp3', 'opus'].includes(a.codec_name)) issues.push(`audio codec=${a.codec_name}`)
  return issues.length ? `NO — ${issues.join('; ')}` : 'yes'
}

const db = new DatabaseSync(DB_PATH, { readOnly: true })
const videos = db.prepare('SELECT id, title, local_path FROM videos WHERE local_path IS NOT NULL').all()
const exports = db.prepare('SELECT id, clip_id, path FROM exports').all()

console.log(`=== downloaded videos (${videos.length}) ===`)
for (const v of videos) {
  console.log(`\n-- ${v.id}`)
  console.log(`   path: ${v.local_path}`)
  console.log(`   exists: ${existsSync(v.local_path)}`)
  if (existsSync(v.local_path)) {
    console.log('  ', summarize(ffprobe(v.local_path), v.local_path))
  }
}

console.log(`\n=== exports (${exports.length}) ===`)
for (const e of exports) {
  console.log(`\n-- export ${e.id} (clip ${e.clip_id})`)
  console.log(`   path: ${e.path}`)
  console.log(`   exists: ${existsSync(e.path)}`)
  if (existsSync(e.path)) {
    console.log('  ', summarize(ffprobe(e.path), e.path))
  }
}

db.close()
