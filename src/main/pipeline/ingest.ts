import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos } from '../db/repo'
import { bus } from '../jobs/bus'

/**
 * Lightweight pre-download stage. Today it validates the URL, classifies the
 * source kind, and enqueues the download. In the future it could fetch VOD
 * metadata (title, channel) via yt-dlp --print, but we keep that cheap path
 * inline in videos.importUrl so the job list doesn't double up on work.
 */
registerJobHandler('ingest', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const v = Videos.get(videoId)
  if (!v) throw new Error(`video not found: ${videoId}`)
  ctx.log('info', `ingest ${v.sourceUrl} (${v.sourceKind})`)
  bus.emitT('video:updated', { videoId })
  enqueue({ type: 'download', params: { videoId }, videoId })
  return { ok: true }
})
