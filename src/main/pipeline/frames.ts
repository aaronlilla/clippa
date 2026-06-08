import { execa } from 'execa'
import { join } from 'node:path'
import { mkdirSync, readdirSync } from 'node:fs'
import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos, Assets } from '../db/repo'
import { resolveFfmpeg } from './bin'
import { videoDir } from '../util/paths'
import { parseFfmpegProgress } from './ffmpeg-progress'

/**
 * Frame sampling: extract thumbnails for scene/visual analysis + UI scrubbing.
 *
 * Sample rate scales down for long VODs so we don't produce millions of files.
 * Target ~3600 frames regardless of length (roughly 1 frame/sec for a 1hr
 * video, 1 frame/4s for a 4hr video). Floor at 0.2fps so very long content
 * still samples densely enough to catch events.
 */
registerJobHandler('frame_sample', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video || !video.localPath) throw new Error('video not downloaded')
  const duration = video.durationSec ?? 0

  const override = ctx.params.fps as number | undefined
  const TARGET_FRAMES = 3600
  const autoFps = duration > 0 ? Math.min(1, Math.max(0.2, TARGET_FRAMES / duration)) : 1
  const fps = override ?? autoFps

  const ffmpeg = await resolveFfmpeg()
  const dir = join(videoDir(videoId), 'frames')
  mkdirSync(dir, { recursive: true })

  const estFrames = Math.round(duration * fps)
  if (duration > 600) {
    ctx.log('info', `long video (${(duration / 60).toFixed(1)} min) — sampling @ ${fps.toFixed(2)}fps ≈ ${estFrames} frames`)
  } else {
    ctx.log('info', `sampling @ ${fps.toFixed(2)}fps ≈ ${estFrames} frames`)
  }

  const pattern = join(dir, 'f_%06d.jpg')
  const proc = execa(ffmpeg, [
    '-y', '-i', video.localPath,
    '-vf', `fps=${fps},scale=320:-1`,
    '-qscale:v', '5',
    pattern
  ], { cancelSignal: ctx.signal })

  const progress = parseFfmpegProgress(duration, (pct) => ctx.progress(pct))
  proc.stderr?.on('data', (buf: Buffer) => progress.consume(buf))

  await proc

  const count = readdirSync(dir).length
  Assets.upsert({ videoId, kind: 'frames_dir', path: dir, meta: { fps, count } })
  ctx.log('info', `extracted ${count} frames -> ${dir}`)

  enqueue({ type: 'scene_detect', params: { videoId }, videoId })
  enqueue({ type: 'ocr', params: { videoId }, videoId })

  return { dir, count, fps }
})
