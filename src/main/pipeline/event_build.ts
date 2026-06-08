import { readFileSync, existsSync } from 'node:fs'
import { registerJobHandler } from '../jobs/queue'
import { Videos, Assets, AnalysisRuns, Events, Profiles } from '../db/repo'
import { getSettings } from '../services/settings'
import { bus } from '../jobs/bus'
import type { DetectedEvent, EventSignal, EventCategory, ProfileConfig, Id } from '@shared/types'
import type { SignalPoint } from './signal'

/**
 * Event building stage.
 *
 * Groups high-signal seconds into windows, merges overlapping windows,
 * classifies into EventCategory, scores with the active profile's weights,
 * and writes events to the DB.
 */
registerJobHandler('event_build', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video) throw new Error('video not found')

  const signalsAsset = Assets.getByKind(videoId, 'signals')
  if (!signalsAsset || !existsSync(signalsAsset.path)) throw new Error('signals not ready')
  const points: SignalPoint[] = JSON.parse(readFileSync(signalsAsset.path, 'utf8'))

  const profile = resolveProfile()
  const cfg = profile.config

  let run = AnalysisRuns.latestForVideo(videoId)
  if (!run || run.status !== 'running') run = AnalysisRuns.start({ videoId, profileId: profile.id })

  // Clear events from this run if retried
  Events.clearForRun(run.id)

  const raw = collectWindows(points, cfg)
  const merged = mergeWindows(raw, cfg.scoring.mergeWindowSec)
  const scored = merged.map(w => buildEvent(w, cfg, video.id, run!.id))

  // Adaptive per-video threshold. Profile's minScore is a hard floor; above
  // it we further relax to p75(scored) - 0.1 when that's stricter, so VODs
  // with rich signal don't dump every candidate while a quiet VOD still
  // produces something.
  const floor = cfg.scoring.minScore
  const sortedDesc = [...scored].map(e => e.score).sort((a, b) => b - a)
  const p75 = sortedDesc[Math.floor(sortedDesc.length * 0.25)] ?? floor
  const adaptive = Math.max(floor, p75 - 0.1)
  const events = scored.filter(e => e.score >= adaptive)

  Events.insertMany(events)
  bus.emitT('events:updated', { videoId })
  ctx.log('info', `built ${events.length} events (from ${raw.length} windows, ${scored.length} scored, floor=${floor.toFixed(3)}, p75=${p75.toFixed(3)}, applied=${adaptive.toFixed(3)})`)

  if (events.length === 0 && scored.length > 0) {
    const topScored = [...scored].sort((a, b) => b.score - a.score).slice(0, 5)
    ctx.log('warn', `no events cleared threshold=${adaptive.toFixed(3)}; top candidates:`)
    for (const e of topScored) ctx.log('warn', `  ${e.title}  score=${e.score.toFixed(3)}  signals=${e.signals.map(s => s.kind).join(',')}`)
  } else if (scored.length === 0) {
    ctx.log('warn', 'no scored windows — check signal_score logs; transcript/OCR/scene/audio all produced no signals')
  }
  return { events: events.length }
})

interface Window {
  startSec: number
  endSec: number
  peakSec: number
  score: number
  contributing: EventSignal[]
}

function collectWindows(points: SignalPoint[], cfg: ProfileConfig): Window[] {
  const windows: Window[] = []
  let cur: Window | null = null

  for (const p of points) {
    // Sum signal weights at this second
    const pointScore = p.signals.reduce((s, sig) => s + sig.weight, 0)
    if (pointScore <= 0) {
      if (cur) { windows.push(cur); cur = null }
      continue
    }
    if (!cur) {
      cur = { startSec: p.atSec, endSec: p.atSec + 1, peakSec: p.atSec, score: pointScore, contributing: [...p.signals] }
    } else {
      cur.endSec = p.atSec + 1
      cur.contributing.push(...p.signals)
      if (pointScore > cur.score) { cur.score = pointScore; cur.peakSec = p.atSec }
      else cur.score = Math.max(cur.score, pointScore)
    }
  }
  if (cur) windows.push(cur)

  // Apply per-window length caps by expanding around the peak to meet clip.minLen
  const min = cfg.clip.minLenSec
  for (const w of windows) {
    if (w.endSec - w.startSec < min) {
      const pad = (min - (w.endSec - w.startSec)) / 2
      w.startSec = Math.max(0, w.startSec - pad)
      w.endSec = w.endSec + pad
    }
  }
  return windows
}

function mergeWindows(ws: Window[], mergeWindowSec: number): Window[] {
  if (!ws.length) return ws
  const sorted = [...ws].sort((a, b) => a.startSec - b.startSec)
  const out: Window[] = [sorted[0]!]
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1]!
    const w = sorted[i]!
    if (w.startSec - prev.endSec <= mergeWindowSec) {
      prev.endSec = Math.max(prev.endSec, w.endSec)
      prev.contributing.push(...w.contributing)
      if (w.score > prev.score) { prev.score = w.score; prev.peakSec = w.peakSec }
    } else {
      out.push(w)
    }
  }
  return out
}

function buildEvent(
  w: Window,
  cfg: ProfileConfig,
  videoId: Id,
  runId: Id
): Omit<DetectedEvent, 'id' | 'createdAt'> {
  const category = classify(w)
  const catWeight = cfg.scoring.categoryWeights[category] ?? 1
  const normalized = Math.tanh(w.score) // squash 0..~1
  const score = normalized * catWeight
  const title = suggestTitle(category, w)
  return {
    videoId, runId,
    category, title,
    summary: summarize(w, category),
    startSec: w.startSec,
    peakSec: w.peakSec,
    endSec: w.endSec,
    score: Number(score.toFixed(4)),
    signals: w.contributing
  }
}

function classify(w: Window): EventCategory {
  const kinds = new Set(w.contributing.map(s => s.kind))
  const detectors = new Set(w.contributing.map(s => s.detector))

  // Silence-spike strongly suggests a pressure-release moment (panic → release)
  if (detectors.has('silence-spike')) {
    if (kinds.has('scene_cut') || kinds.has('audio_shout')) return 'combat_spike'
    return 'panic'
  }
  if (kinds.has('ocr_keyword')) return 'achievement'
  if (kinds.has('transcript_keyword')) return 'reaction'
  if (kinds.has('audio_shout') && kinds.has('scene_cut')) return 'combat_spike'
  if (kinds.has('audio_shout')) return 'reaction'
  if (kinds.has('scene_cut')) return 'generic'
  return 'generic'
}

function suggestTitle(cat: EventCategory, w: Window): string {
  const mm = Math.floor(w.peakSec / 60).toString().padStart(2, '0')
  const ss = Math.floor(w.peakSec % 60).toString().padStart(2, '0')
  return `${prettyCategory(cat)} @ ${mm}:${ss}`
}
function prettyCategory(c: EventCategory): string {
  return c.replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase())
}

function summarize(w: Window, cat: EventCategory): string {
  const contribs = Array.from(new Set(w.contributing.map(s => s.kind))).join(', ')
  const len = (w.endSec - w.startSec).toFixed(1)
  return `Category: ${cat}. Window ${len}s. Signals: ${contribs || 'n/a'}.`
}

function resolveProfile() {
  const settings = getSettings()
  const active = settings.activeProfileId
  if (active) {
    const p = Profiles.get(active)
    if (p) return p
  }
  const all = Profiles.list()
  const builtin = all.find(p => p.id === 'prf_wow_generic') ?? all[0]
  if (!builtin) throw new Error('no profiles available')
  return builtin
}
