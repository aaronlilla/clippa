import { execa } from 'execa'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos, Assets } from '../db/repo'
import { resolveYtDlp } from './bin'
import { videoDir } from '../util/paths'
import { bus } from '../jobs/bus'

/**
 * Download job. params: { videoId }
 * Uses yt-dlp to pull the VOD to the per-video media folder.
 */
registerJobHandler('download', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video) throw new Error(`video not found: ${videoId}`)

  const ytDlp = await resolveYtDlp()
  const outDir = videoDir(videoId)
  const outTpl = join(outDir, 'source.%(ext)s')

  ctx.log('info', `yt-dlp: ${video.sourceUrl}`)
  const args = [
    '--no-playlist',
    '--no-part',
    '--newline',
    '--progress',
    '-f', 'bv*+ba/best',
    '--merge-output-format', 'mp4',
    '-o', outTpl,
    '--print', 'after_move:filepath',
    video.sourceUrl
  ]

  const proc = execa(ytDlp, args, { cancelSignal: ctx.signal })
  let finalPath: string | null = null

  proc.stdout?.on('data', (buf: Buffer) => {
    for (const line of buf.toString().split(/\r?\n/)) {
      if (!line.trim()) continue
      const pct = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/)
      if (pct) {
        ctx.progress(Number(pct[1]) / 100)
        continue
      }
      if (line.includes('.mp4') || line.includes('.mkv') || line.includes('.webm')) {
        if (!line.startsWith('[')) finalPath = line.trim()
      }
      ctx.log('debug', line)
    }
  })
  proc.stderr?.on('data', (buf: Buffer) => {
    const s = buf.toString().trim()
    if (s) ctx.log('warn', s)
  })

  await proc

  if (!finalPath) {
    // Fall back to scanning output dir
    const stat = tryStat(join(outDir, 'source.mp4')) ?? tryStat(join(outDir, 'source.mkv'))
    finalPath = stat?.path ?? join(outDir, 'source.mp4')
  }

  const size = tryStat(finalPath)?.size ?? null
  Videos.update(videoId, { localPath: finalPath })
  Assets.upsert({ videoId, kind: 'video', path: finalPath, sizeBytes: size })
  bus.emitT('video:updated', { videoId })

  // Enqueue follow-on probe automatically
  enqueue({ type: 'probe', params: { videoId }, videoId })

  return { path: finalPath }
})

function tryStat(p: string): { path: string; size: number } | null {
  try { const s = statSync(p); return { path: p, size: s.size } } catch { return null }
}
