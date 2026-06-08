import { Jobs } from '../db/repo'
import { enqueue } from '../jobs/queue'
import type { Id, JobType } from '@shared/types'

const SIGNAL_PREREQ_STAGES: JobType[] = ['transcribe', 'ocr', 'scene_detect', 'audio_extract']

/**
 * Enqueue a single `signal_score` for this video once all prerequisite stages
 * (transcribe, ocr, scene_detect, audio_extract) have left the queue.
 *
 * `excludeJobId` must be the calling job's own id — we call this from inside
 * a stage handler BEFORE the job flips to 'done', so the current job is still
 * 'running' in the DB and would otherwise keep the gate closed forever.
 */
export function maybeEnqueueSignalScore(videoId: Id, excludeJobId?: Id): void {
  const recent = Jobs.list({ limit: 500 }).filter(j => j.videoId === videoId)

  const stillWorking = recent.some(j =>
    j.id !== excludeJobId &&
    SIGNAL_PREREQ_STAGES.includes(j.type) &&
    (j.status === 'pending' || j.status === 'running')
  )
  if (stillWorking) return

  const already = recent.some(j => j.type === 'signal_score' && (j.status === 'pending' || j.status === 'running'))
  if (already) return

  enqueue({ type: 'signal_score', params: { videoId }, videoId })
}
