import { execa } from 'execa'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { registerJobHandler } from '../jobs/queue'
import { Videos, Assets } from '../db/repo'
import { videoDir } from '../util/paths'
import { getSettings } from '../services/settings'
import { maybeEnqueueSignalScore } from './gate'

/**
 * Transcription stage.
 *
 * If `settings.whisperCliPath` + `settings.whisperModelPath` are configured, we
 * shell out to whisper.cpp's `whisper-cli` binary against the extracted audio
 * WAV and parse its JSON output. Otherwise we write an empty transcript asset
 * so downstream stages can proceed.
 */
export interface TranscriptSegment {
  startSec: number
  endSec: number
  text: string
}

interface WhisperJson {
  transcription?: Array<{
    offsets?: { from: number; to: number } // milliseconds
    timestamps?: { from: string; to: string }
    text: string
  }>
}

registerJobHandler('transcribe', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video) throw new Error('video not found')

  const settings = getSettings()
  const audio = Assets.getByKind(videoId, 'audio')
  if (!audio) throw new Error('audio asset not ready')

  const outPath = join(videoDir(videoId), 'transcript.json')

  if (!settings.whisperCliPath || !settings.whisperModelPath) {
    ctx.log('info', 'transcribe: no whisperCliPath configured — skipping (install whisper.cpp and set Settings > Whisper)')
    writeFileSync(outPath, JSON.stringify({ segments: [], provider: 'stub' }))
    Assets.upsert({ videoId, kind: 'transcript', path: outPath, meta: { provider: 'stub', count: 0 } })
    maybeEnqueueSignalScore(videoId, ctx.job.id)
    return { segments: 0 }
  }

  if (!existsSync(settings.whisperCliPath)) throw new Error(`whisper CLI not found: ${settings.whisperCliPath}`)
  if (!existsSync(settings.whisperModelPath)) throw new Error(`whisper model not found: ${settings.whisperModelPath}`)

  const outBase = join(videoDir(videoId), 'whisper_out')
  ctx.log('info', `whisper-cli: transcribing ${audio.path}`)
  ctx.progress(0.02)

  // whisper.cpp conventional flags: -m model, -f input, -oj output json, -of base name
  const args = [
    '-m', settings.whisperModelPath,
    '-f', audio.path,
    '-oj',
    '-of', outBase,
    '-l', 'auto',
    '--print-progress'
  ]

  const proc = execa(settings.whisperCliPath, args, { cancelSignal: ctx.signal })
  proc.stderr?.on('data', (buf: Buffer) => {
    const text = buf.toString()
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      const p = line.match(/progress\s*=\s*(\d+)%/i)
      if (p) ctx.progress(Math.min(0.98, Number(p[1]) / 100))
      ctx.log('debug', line)
    }
  })
  await proc

  const jsonPath = `${outBase}.json`
  if (!existsSync(jsonPath)) throw new Error(`whisper produced no output at ${jsonPath}`)

  const data = JSON.parse(readFileSync(jsonPath, 'utf8')) as WhisperJson
  const segments: TranscriptSegment[] = (data.transcription ?? []).map(seg => ({
    startSec: (seg.offsets?.from ?? 0) / 1000,
    endSec: (seg.offsets?.to ?? 0) / 1000,
    text: seg.text.trim()
  })).filter(s => s.text.length > 0)

  writeFileSync(outPath, JSON.stringify({ segments, provider: 'whisper.cpp' }))
  Assets.upsert({ videoId, kind: 'transcript', path: outPath, meta: { provider: 'whisper.cpp', count: segments.length } })
  ctx.log('info', `transcribed ${segments.length} segments`)
  maybeEnqueueSignalScore(videoId, ctx.job.id)
  return { segments: segments.length }
})
