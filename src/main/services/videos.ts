import { execa } from 'execa'
import { Videos, AnalysisRuns } from '../db/repo'
import { enqueue } from '../jobs/queue'
import { resolveYtDlp } from '../pipeline/bin'
import { logger } from '../util/log'
import type { Id, Video, Job } from '@shared/types'

const log = logger('svc:videos')

const TWITCH_VOD = /^https?:\/\/(?:www\.)?twitch\.tv\/videos\/\d+/i

export function classifySource(url: string): Video['sourceKind'] {
  if (TWITCH_VOD.test(url)) return 'twitch_vod'
  if (/^[a-zA-Z]:[\\/]|^\//.test(url)) return 'local_file'
  return 'other'
}

export async function importUrl(input: { projectId: Id; url: string }): Promise<{ video: Video; jobId: Id }> {
  const kind = classifySource(input.url)
  const video = Videos.create({ projectId: input.projectId, sourceUrl: input.url, sourceKind: kind })

  // Best-effort cheap metadata probe (non-blocking for the enqueue)
  void fetchRemoteMetadata(input.url).then(meta => {
    if (meta) Videos.update(video.id, meta)
  }).catch(e => log.warn('meta probe failed', { err: (e as Error).message }))

  const job = enqueue({ type: 'ingest', params: { videoId: video.id }, videoId: video.id, projectId: input.projectId })
  return { video, jobId: job.id }
}

export async function startAnalysis(videoId: Id, opts?: { profileId?: Id }): Promise<{ runId: Id; jobs: Job[] }> {
  const video = Videos.get(videoId)
  if (!video) throw new Error('video not found')
  const run = AnalysisRuns.start({ videoId, profileId: opts?.profileId ?? null })
  const jobs: Job[] = []

  if (!video.localPath) {
    jobs.push(enqueue({ type: 'ingest', params: { videoId }, videoId, projectId: video.projectId }))
  } else {
    // Skip to probe onwards
    jobs.push(enqueue({ type: 'probe', params: { videoId }, videoId, projectId: video.projectId }))
  }
  return { runId: run.id, jobs }
}

export function rerunStage(videoId: Id, stage: string): { jobId: Id } {
  const v = Videos.get(videoId); if (!v) throw new Error('video not found')
  const valid = new Set([
    'ingest', 'download', 'probe', 'audio_extract', 'frame_sample',
    'transcribe', 'ocr', 'scene_detect', 'signal_score', 'event_build'
  ])
  if (!valid.has(stage)) throw new Error(`invalid stage: ${stage}`)
  const job = enqueue({ type: stage as never, params: { videoId }, videoId, projectId: v.projectId })
  return { jobId: job.id }
}

async function fetchRemoteMetadata(url: string): Promise<Partial<Video> | null> {
  try {
    const yt = await resolveYtDlp()
    const { stdout } = await execa(yt, ['-J', '--no-warnings', '--skip-download', url], { timeout: 20_000 })
    const data = JSON.parse(stdout) as { title?: string; uploader?: string; duration?: number; width?: number; height?: number; fps?: number }
    return {
      title: data.title ?? null,
      channel: data.uploader ?? null,
      durationSec: data.duration ?? null,
      width: data.width ?? null,
      height: data.height ?? null,
      fps: data.fps ?? null
    }
  } catch {
    return null
  }
}
