import { Clips, Events, Videos, Profiles } from '../db/repo'
import { getSettings } from './settings'
import { enqueue } from '../jobs/queue'
import { bus } from '../jobs/bus'
import { implicitFromClip } from './feedback'
import type { Clip, Id } from '@shared/types'

export function createClip(input: { videoId: Id; eventId?: Id | null; startSec: number; endSec: number; title: string }): Clip {
  const clip = Clips.create(input)
  bus.emitT('clips:updated', { videoId: input.videoId })
  if (clip.eventId) implicitFromClip(clip, 'created')
  return clip
}

export function createClipFromEvent(eventId: Id): Clip {
  const ev = Events.get(eventId)
  if (!ev) throw new Error('event not found')
  const profile = resolveProfile()
  const leadSec = profile.config.clip.defaultLeadSec
  const tailSec = profile.config.clip.defaultTailSec
  const start = Math.max(0, ev.peakSec - leadSec)
  const end = ev.peakSec + tailSec
  return createClip({ videoId: ev.videoId, eventId, startSec: start, endSec: end, title: ev.title })
}

export function updateClipBounds(id: Id, patch: Partial<Pick<Clip, 'startSec' | 'endSec' | 'title' | 'notes'>>): Clip {
  const clip = Clips.update(id, patch)
  bus.emitT('clips:updated', { videoId: clip.videoId })
  // Bound adjustments after the fact are a signal about where the peak really is.
  if (clip.eventId && (patch.startSec !== undefined || patch.endSec !== undefined)) {
    implicitFromClip(clip, 'adjusted')
  }
  return clip
}

export function deleteClip(id: Id): void {
  const clip = Clips.get(id); if (!clip) return
  Clips.delete(id)
  bus.emitT('clips:updated', { videoId: clip.videoId })
}

export function listClips(videoId: Id): Clip[] {
  return Clips.listByVideo(videoId)
}

export function exportClips(ids: Id[], opts?: { preset?: string; dir?: string }): { jobIds: Id[] } {
  const jobIds: Id[] = []
  for (const clipId of ids) {
    const clip = Clips.get(clipId); if (!clip) continue
    const video = Videos.get(clip.videoId)
    const job = enqueue({
      type: 'export_clip',
      params: { clipId, preset: opts?.preset ?? 'source', dir: opts?.dir },
      videoId: clip.videoId,
      projectId: video?.projectId ?? null
    })
    jobIds.push(job.id)
  }
  return { jobIds }
}

function resolveProfile() {
  const settings = getSettings()
  if (settings.activeProfileId) {
    const p = Profiles.get(settings.activeProfileId); if (p) return p
  }
  const all = Profiles.list()
  return all.find(p => p.id === 'prf_wow_generic') ?? all[0]!
}
