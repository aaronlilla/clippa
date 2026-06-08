import { Feedback, Interactions, Events, Clips, Videos, Projects } from '../db/repo'
import { bus } from '../jobs/bus'
import { logger } from '../util/log'
import type { Id, FeedbackLabel, FeedbackSource, EventFeedback, DetectedEvent, Clip } from '@shared/types'

const log = logger('svc:feedback')

function profileIdForVideo(videoId: Id): Id | null {
  const v = Videos.get(videoId); if (!v) return null
  const p = Projects.get(v.projectId); if (!p) return null
  return p.profileId ?? null
}

/** Explicit user rating from the thumbs up/down UI. */
export function rateEvent(
  eventId: Id,
  label: FeedbackLabel,
  opts: { source?: FeedbackSource; note?: string } = {}
): EventFeedback {
  const ev = Events.get(eventId)
  if (!ev) throw new Error(`event not found: ${eventId}`)
  const source = opts.source ?? (label === 1 ? 'explicit_up' : label === -1 ? 'explicit_down' : 'explicit_up')
  const fb = Feedback.upsert({
    eventId,
    videoId: ev.videoId,
    profileId: profileIdForVideo(ev.videoId),
    source,
    label,
    note: opts.note ?? null
  })
  Interactions.record(eventId, 'seen')
  bus.emitT('feedback:updated', { videoId: ev.videoId })
  return fb
}

/** Remove the user's *explicit* rating on an event. Implicit rows are untouched. */
export function clearRating(eventId: Id): void {
  const ev = Events.get(eventId); if (!ev) return
  Feedback.delete(eventId, 'explicit_up')
  Feedback.delete(eventId, 'explicit_down')
  bus.emitT('feedback:updated', { videoId: ev.videoId })
}

/**
 * Called after a clip is created or its bounds adjusted. Produces an implicit
 * positive label, and — if a peak correction can be inferred — a separate
 * "_adjusted" row capturing the delta between where the event peaked and
 * where the clip's midpoint actually sits.
 */
export function implicitFromClip(
  clip: Clip,
  kind: 'created' | 'adjusted' | 'exported' = 'created'
): void {
  if (!clip.eventId) return
  const ev = Events.get(clip.eventId); if (!ev) return
  const profileId = profileIdForVideo(ev.videoId)
  const source: FeedbackSource =
    kind === 'created' ? 'implicit_clip' :
    kind === 'adjusted' ? 'implicit_clip_adjusted' :
    'implicit_export'
  const peakCorrection = peakCorrectionFor(clip, ev)

  Feedback.upsert({
    eventId: clip.eventId,
    videoId: ev.videoId,
    profileId,
    source,
    label: 1,
    peakCorrectionSec: peakCorrection,
    note: null
  })
  Interactions.record(clip.eventId, kind === 'exported' ? 'played' : 'clipped')
  bus.emitT('feedback:updated', { videoId: ev.videoId })
}

function peakCorrectionFor(clip: Clip, ev: DetectedEvent): number | null {
  // Only meaningful if the clip centers reasonably close to the event.
  const mid = (clip.startSec + clip.endSec) / 2
  const delta = mid - ev.peakSec
  if (Math.abs(delta) > 30) return null
  return Number(delta.toFixed(2))
}

/**
 * Called by the renderer when the review session for a video idles. The
 * renderer passes the top-N events by score that the user did NOT interact
 * with (no click, no hover, no clip). We downgrade them to weak negatives.
 * Caller is responsible for the idle heuristic; this just records.
 */
export function markSessionSkips(videoId: Id, topEventIds: Id[]): { marked: number } {
  const profileId = profileIdForVideo(videoId)
  let marked = 0
  for (const eventId of topEventIds) {
    const ev = Events.get(eventId); if (!ev) continue
    if (ev.videoId !== videoId) continue
    // Don't overwrite explicit ratings with an implicit negative.
    const explicit = Feedback.explicitForEvent(eventId)
    if (explicit) continue
    // Don't mark if user already created a clip from this event.
    const clips = Clips.listByVideo(videoId).filter(c => c.eventId === eventId)
    if (clips.length) continue
    Feedback.upsert({
      eventId,
      videoId,
      profileId,
      source: 'implicit_skip',
      label: -1,
      note: 'session-end skip'
    })
    marked++
  }
  if (marked > 0) {
    bus.emitT('feedback:updated', { videoId })
    log.info('marked session skips', { videoId, marked })
  }
  return { marked }
}
