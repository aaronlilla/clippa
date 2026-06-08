import { execa } from 'execa'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { registerJobHandler } from '../jobs/queue'
import { Videos, Assets, Profiles } from '../db/repo'
import { resolveFfmpeg } from './bin'
import { videoDir } from '../util/paths'
import { maybeEnqueueSignalScore } from './gate'
import { getSettings } from '../services/settings'
import { parseFfmpegProgress } from './ffmpeg-progress'

interface SceneCut { atSec: number; score: number }

registerJobHandler('scene_detect', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video || !video.localPath) throw new Error('video not downloaded')

  const ffmpeg = await resolveFfmpeg()
  const override = ctx.params.threshold as number | undefined
  const active = getSettings().activeProfileId
  const profile = (active && Profiles.get(active)) || Profiles.list().find(p => p.id === 'prf_wow_generic') || Profiles.list()[0]
  const threshold = override ?? profile?.config.scene.visualChangeThreshold ?? 0.22
  const duration = video.durationSec ?? 0

  if (duration > 600) {
    ctx.log('info', `scene_detect on ${(duration / 60).toFixed(1)} min @ threshold ${threshold} — this is a full decode pass and can take a while`)
  } else {
    ctx.log('info', `scene_detect @ threshold ${threshold}`)
  }

  // ffmpeg prints scene changes on stderr via showinfo.
  const proc = execa(ffmpeg, [
    '-hide_banner',
    '-i', video.localPath,
    '-filter:v', `select='gt(scene,${threshold})',showinfo`,
    '-f', 'null', '-'
  ], { cancelSignal: ctx.signal })

  const cuts: SceneCut[] = []
  const progress = parseFfmpegProgress(duration, (pct) => ctx.progress(pct))
  proc.stderr?.on('data', (buf: Buffer) => {
    progress.consume(buf)
    const text = buf.toString()
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/pts_time:(\d+\.?\d*).*?(?:scene|t):/i) ?? line.match(/pts_time:(\d+\.?\d*)/i)
      if (m && line.includes('showinfo')) {
        const at = Number(m[1])
        if (Number.isFinite(at)) cuts.push({ atSec: at, score: 1 })
      }
    }
  })

  await proc.catch((e: Error) => { ctx.log('warn', `ffmpeg scene: ${e.message}`) })

  const outPath = join(videoDir(videoId), 'scene_cuts.json')
  writeFileSync(outPath, JSON.stringify(cuts))
  Assets.upsert({ videoId, kind: 'scene_cuts', path: outPath, meta: { count: cuts.length, threshold } })
  ctx.log('info', `${cuts.length} scene cuts @ threshold ${threshold}`)
  maybeEnqueueSignalScore(videoId, ctx.job.id)
  return { count: cuts.length }
})
