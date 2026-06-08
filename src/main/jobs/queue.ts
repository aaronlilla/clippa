import { Jobs } from '../db/repo'
import { bus } from './bus'
import { logger } from '../util/log'
import type { Job, JobType, Id, JobLogLine } from '@shared/types'

const log = logger('jobs')

export interface JobContext {
  job: Job
  params: Record<string, unknown>
  /** Report progress 0..1. */
  progress(p: number): void
  /** Write a log line. Also persisted and pushed over the bus. */
  log(level: JobLogLine['level'], message: string): void
  /** Throws AbortError if the job has been cancelled. Call in long loops. */
  checkAbort(): void
  /** AbortSignal for passing to async APIs. */
  signal: AbortSignal
}

export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | void>

const handlers = new Map<JobType, JobHandler>()
const abortControllers = new Map<Id, AbortController>()

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  handlers.set(type, handler)
}

const DEFAULT_CONCURRENCY: Partial<Record<JobType, number>> = {
  download: 1,
  transcribe: 1,
  ocr: 1,
  scene_detect: 1,
  frame_sample: 1,
  audio_extract: 1,
  probe: 2,
  ingest: 4,
  signal_score: 2,
  event_build: 2,
  rank: 2,
  export_clip: 2
}

const running = new Map<JobType, number>()

export interface EnqueueInput {
  type: JobType
  params: Record<string, unknown>
  projectId?: Id | null
  videoId?: Id | null
}

export function enqueue(input: EnqueueInput): Job {
  const job = Jobs.create(input)
  log.info('enqueued', { id: job.id, type: job.type })
  queueMicrotask(drain)
  return job
}

export function cancel(id: Id): void {
  const ac = abortControllers.get(id)
  if (ac) ac.abort()
  const cur = Jobs.get(id)
  if (cur && cur.status === 'pending') {
    Jobs.setStatus(id, 'cancelled')
    bus.emitT('job:done', { jobId: id })
  }
}

function drain(): void {
  const pending = Jobs.list({ status: 'pending', limit: 100 })
  for (const job of pending.reverse()) {
    const limit = DEFAULT_CONCURRENCY[job.type] ?? 1
    if ((running.get(job.type) ?? 0) >= limit) continue
    void startJob(job)
  }
}

async function startJob(job: Job): Promise<void> {
  const handler = handlers.get(job.type)
  if (!handler) {
    Jobs.setStatus(job.id, 'error', { error: `no handler for ${job.type}` })
    bus.emitT('job:error', { jobId: job.id, error: `no handler for ${job.type}` })
    return
  }

  const ac = new AbortController()
  abortControllers.set(job.id, ac)
  running.set(job.type, (running.get(job.type) ?? 0) + 1)
  Jobs.setStatus(job.id, 'running')
  bus.emitT('job:progress', { jobId: job.id, status: 'running', progress: 0 })

  const ctx: JobContext = {
    job,
    params: job.params,
    progress(p) {
      const bounded = Math.max(0, Math.min(1, p))
      Jobs.setProgress(job.id, bounded)
      bus.emitT('job:progress', { jobId: job.id, status: 'running', progress: bounded })
    },
    log(level, message) {
      const line: JobLogLine = { jobId: job.id, at: Date.now(), level, message }
      Jobs.appendLog(line)
      bus.emitT('job:log', line)
    },
    checkAbort() {
      if (ac.signal.aborted) throw new AbortError('job cancelled')
    },
    signal: ac.signal
  }

  try {
    ctx.log('info', `start ${job.type}`)
    const result = await handler(ctx)
    Jobs.setStatus(job.id, 'done', { result: (result ?? undefined) as Record<string, unknown> | undefined })
    Jobs.setProgress(job.id, 1)
    bus.emitT('job:progress', { jobId: job.id, status: 'done', progress: 1 })
    bus.emitT('job:done', { jobId: job.id })
    ctx.log('info', 'done')
  } catch (err) {
    const isAbort = err instanceof AbortError || (err as { name?: string }).name === 'AbortError'
    if (isAbort) {
      Jobs.setStatus(job.id, 'cancelled')
      bus.emitT('job:done', { jobId: job.id })
      ctx.log('warn', 'cancelled')
    } else {
      const msg = err instanceof Error ? err.message : String(err)
      Jobs.setStatus(job.id, 'error', { error: msg })
      bus.emitT('job:error', { jobId: job.id, error: msg })
      ctx.log('error', msg)
      log.error('job failed', { id: job.id, type: job.type, err: msg })
    }
  } finally {
    abortControllers.delete(job.id)
    running.set(job.type, (running.get(job.type) ?? 1) - 1)
    queueMicrotask(drain)
  }
}

export class AbortError extends Error {
  constructor(message = 'aborted') { super(message); this.name = 'AbortError' }
}

/** Resume jobs left in 'running' state after a crash (mark as error). */
export function resetRunningOnBoot(): void {
  const stuck = Jobs.list({ status: 'running', limit: 500 })
  for (const j of stuck) {
    Jobs.setStatus(j.id, 'error', { error: 'interrupted by app restart' })
  }
}

export function startQueue(): void {
  resetRunningOnBoot()
  queueMicrotask(drain)
}
