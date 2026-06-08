import { execa } from 'execa'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos, Assets } from '../db/repo'
import { resolveFfmpeg } from './bin'
import { videoDir } from '../util/paths'
import { parseFfmpegProgress } from './ffmpeg-progress'

registerJobHandler('audio_extract', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video || !video.localPath) throw new Error('video not downloaded')

  const ffmpeg = await resolveFfmpeg()
  const outPath = join(videoDir(videoId), 'audio.wav')
  const duration = video.durationSec ?? 0

  const proc = execa(ffmpeg, [
    '-y', '-i', video.localPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-acodec', 'pcm_s16le',
    outPath
  ], { cancelSignal: ctx.signal })

  const progress = parseFfmpegProgress(duration, (pct) => ctx.progress(pct))
  proc.stderr?.on('data', (buf: Buffer) => progress.consume(buf))
  await proc

  const size = statSync(outPath).size
  Assets.upsert({ videoId, kind: 'audio', path: outPath, sizeBytes: size, meta: { sampleRate: 16000, channels: 1 } })
  ctx.log('info', `audio extracted -> ${outPath} (${(size / 1024 / 1024).toFixed(1)} MB)`)

  // Follow-ons
  enqueue({ type: 'transcribe', params: { videoId }, videoId })
  // signal_score is gated on transcribe/ocr/scene_detect completion
  // — enqueued from the last of those to finish via maybeEnqueueSignalScore.
  return { path: outPath }
})
