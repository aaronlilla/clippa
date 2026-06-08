import { execa } from 'execa'
import { join } from 'node:path'
import { statSync, mkdirSync } from 'node:fs'
import { registerJobHandler } from '../jobs/queue'
import { Videos, Clips, Exports } from '../db/repo'
import { resolveFfmpeg } from './bin'
import { getSettings } from '../services/settings'
import { implicitFromClip } from '../services/feedback'
import { bus } from '../jobs/bus'
import type { Id } from '@shared/types'

registerJobHandler('export_clip', async (ctx) => {
  const clipId = ctx.params.clipId as string
  const preset = (ctx.params.preset as string | undefined) ?? 'source'
  const dirOverride = ctx.params.dir as string | undefined

  const clip = Clips.get(clipId)
  if (!clip) throw new Error(`clip not found: ${clipId}`)
  const video = Videos.get(clip.videoId)
  if (!video || !video.localPath) throw new Error('source video not downloaded')

  const exportDir = dirOverride ?? getSettings().exportDir
  mkdirSync(exportDir, { recursive: true })

  const ffmpeg = await resolveFfmpeg()
  const safeTitle = clip.title.replace(/[^\w\-]+/g, '_').slice(0, 60) || clipId
  const outPath = join(exportDir, `${safeTitle}-${clipId}.mp4`)
  const durationSec = Math.max(0.1, clip.endSec - clip.startSec)

  const args = [
    '-y',
    '-ss', String(clip.startSec),
    '-i', video.localPath,
    '-t', String(durationSec),
    ...presetArgs(preset),
    '-movflags', '+faststart',
    outPath
  ]

  ctx.log('info', `ffmpeg export -> ${outPath}`)
  const proc = execa(ffmpeg, args, { cancelSignal: ctx.signal })

  proc.stderr?.on('data', (buf: Buffer) => {
    const text = buf.toString()
    const t = text.match(/time=(\d+):(\d+):(\d+\.\d+)/)
    if (t) {
      const cur = Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3])
      ctx.progress(Math.min(1, cur / durationSec))
    }
  })
  await proc

  const size = statSync(outPath).size
  const record = Exports.create({
    clipId,
    path: outPath,
    format: 'mp4',
    width: null,
    height: null,
    sizeBytes: size,
    preset
  })
  bus.emitT('exports:updated', { projectId: projectIdForVideo(video.id) })
  if (clip.eventId) implicitFromClip(clip, 'exported')
  ctx.log('info', `exported ${(size / 1024 / 1024).toFixed(1)} MB`)
  return { exportId: record.id, path: outPath }
})

function projectIdForVideo(videoId: Id): Id | null {
  const v = Videos.get(videoId)
  return v?.projectId ?? null
}

function presetArgs(preset: string): string[] {
  switch (preset) {
    case 'web_1080p': return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-vf', 'scale=-2:1080', '-c:a', 'aac', '-b:a', '160k']
    case 'web_720p':  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-vf', 'scale=-2:720',  '-c:a', 'aac', '-b:a', '128k']
    case 'shorts':    return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-vf', 'scale=-2:1920,crop=1080:1920', '-c:a', 'aac', '-b:a', '160k']
    case 'source':
    default:          return ['-c', 'copy']
  }
}
