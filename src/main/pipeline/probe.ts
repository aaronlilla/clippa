import { execa } from 'execa'
import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos } from '../db/repo'
import { resolveFfprobe } from './bin'
import { bus } from '../jobs/bus'

interface FfprobeStream {
  codec_type?: string
  width?: number
  height?: number
  r_frame_rate?: string
  duration?: string
}
interface FfprobeFormat {
  duration?: string
  tags?: Record<string, string>
}
interface FfprobeOut {
  streams?: FfprobeStream[]
  format?: FfprobeFormat
}

registerJobHandler('probe', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video || !video.localPath) throw new Error(`video missing or not downloaded: ${videoId}`)

  const ffprobe = await resolveFfprobe()
  const { stdout } = await execa(ffprobe, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    video.localPath
  ], { cancelSignal: ctx.signal })

  const json: FfprobeOut = JSON.parse(stdout)
  const vstream = json.streams?.find(s => s.codec_type === 'video')
  const durationSec = parseFloat(json.format?.duration ?? vstream?.duration ?? '0') || null

  let fps: number | null = null
  if (vstream?.r_frame_rate) {
    const [n, d] = vstream.r_frame_rate.split('/').map(Number)
    if (n && d) fps = n / d
  }

  Videos.update(videoId, {
    durationSec,
    width: vstream?.width ?? null,
    height: vstream?.height ?? null,
    fps,
    title: video.title ?? json.format?.tags?.title ?? null
  })
  bus.emitT('video:updated', { videoId })
  ctx.log('info', `probed: ${durationSec?.toFixed(1)}s ${vstream?.width}x${vstream?.height} @ ${fps?.toFixed(2)}fps`)

  // Fan out the rest of the pipeline
  enqueue({ type: 'audio_extract', params: { videoId }, videoId })
  enqueue({ type: 'frame_sample', params: { videoId, fps: 1 }, videoId })

  return { durationSec, fps, width: vstream?.width, height: vstream?.height }
})
