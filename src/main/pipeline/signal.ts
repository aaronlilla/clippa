import { execa } from 'execa'
import { join } from 'node:path'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { registerJobHandler, enqueue } from '../jobs/queue'
import { Videos, Assets, Profiles } from '../db/repo'
import { resolveFfmpeg } from './bin'
import { videoDir } from '../util/paths'
import { getSettings } from '../services/settings'
import type { EventSignal, ProfileConfig } from '@shared/types'

/**
 * Signal scoring stage.
 *
 * Fuses contributing signals into a per-second timeline stored as an asset
 * for the event-build stage to consume. Phase 1 signals:
 *   - audio RMS (ffmpeg astats per-second)
 *   - scene cuts (already produced)
 *   - transcript keyword hits (if any)
 *   - OCR keyword hits (if any)
 *
 * Later stages can append more without changing the consumer shape.
 */
export interface SignalPoint {
  atSec: number
  audioRms: number
  signals: EventSignal[]
}

registerJobHandler('signal_score', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video || !video.localPath) throw new Error('video not ready')

  const audio = Assets.getByKind(videoId, 'audio')
  if (!audio) throw new Error('audio asset not ready')

  const duration = video.durationSec ?? 0
  if (!duration) throw new Error('video duration unknown')

  ctx.log('info', `computing per-second audio RMS (${(duration / 60).toFixed(1)} min)`)
  const rmsByBucket = await computeRmsPerSecond(audio.path, duration, ctx.signal, (pct) => ctx.progress(pct))

  const points: SignalPoint[] = []
  for (let t = 0; t < Math.ceil(duration); t++) {
    points.push({ atSec: t, audioRms: rmsByBucket[t] ?? 0, signals: [] })
  }

  const profile = resolveProfile()
  const cfg = profile.config
  const signalEnabled = (kind: EventSignal['kind']): boolean =>
    cfg.signals?.enabled?.[kind] !== false

  // Scene cuts -> signals
  if (signalEnabled('scene_cut')) {
    const scene = Assets.getByKind(videoId, 'scene_cuts')
    if (scene && existsSync(scene.path)) {
      const cuts = JSON.parse(readFileSync(scene.path, 'utf8')) as Array<{ atSec: number }>
      for (const c of cuts) {
        const bucket = Math.floor(c.atSec)
        const p = points[bucket]
        if (p) p.signals.push({ kind: 'scene_cut', detector: 'ffmpeg-scene', weight: 0.5, atSec: c.atSec, detail: {} })
      }
      ctx.log('info', `merged ${cuts.length} scene cuts`)
    }
  } else {
    ctx.log('info', 'scene_cut disabled in profile')
  }

  // Transcript keyword matching
  if (signalEnabled('transcript_keyword')) {
    const transcript = Assets.getByKind(videoId, 'transcript')
    if (transcript && existsSync(transcript.path)) {
      try {
        const data = JSON.parse(readFileSync(transcript.path, 'utf8')) as { segments: Array<{ startSec: number; endSec: number; text: string }> }
        const kwHits = matchTranscriptKeywords(data.segments, cfg)
        for (const hit of kwHits) {
          const bucket = Math.floor(hit.atSec)
          const p = points[bucket]
          if (p) p.signals.push(hit)
        }
        ctx.log('info', `transcript: ${data.segments.length} segments, ${kwHits.length} keyword hits`)
      } catch (e) { ctx.log('warn', `transcript parse failed: ${(e as Error).message}`) }
    }
  } else {
    ctx.log('info', 'transcript_keyword disabled in profile')
  }

  // OCR keyword matching
  if (signalEnabled('ocr_keyword')) {
    const ocr = Assets.getByKind(videoId, 'ocr')
    if (ocr && existsSync(ocr.path)) {
      try {
        const data = JSON.parse(readFileSync(ocr.path, 'utf8')) as { hits: Array<{ atSec: number; text: string; confidence: number }> }
        const kwHits = matchOcrKeywords(data.hits, cfg)
        for (const hit of kwHits) {
          const bucket = Math.floor(hit.atSec)
          const p = points[bucket]
          if (p) p.signals.push(hit)
        }
        ctx.log('info', `ocr: ${data.hits.length} frames with text, ${kwHits.length} keyword hits`)
      } catch (e) { ctx.log('warn', `ocr parse failed: ${(e as Error).message}`) }
    }
  } else {
    ctx.log('info', 'ocr_keyword disabled in profile')
  }

  // Audio RMS -> compute z-score and emit audio_shout signals.
  const mean = avg(rmsByBucket)
  const std = stddev(rmsByBucket, mean)
  const zThreshold = cfg.audio.rmsSpikeZ
  if (signalEnabled('audio_shout') && std > 0) {
    for (const p of points) {
      const z = (p.audioRms - mean) / std
      if (z >= zThreshold) {
        const weight = Math.min(1, 0.3 + (z - zThreshold) / (zThreshold * 3) * 0.7)
        p.signals.push({
          kind: 'audio_shout',
          detector: 'rms-zscore',
          weight,
          atSec: p.atSec,
          detail: { z: Number(z.toFixed(2)), rms: p.audioRms }
        })
      }
    }
  }

  // Top-N loudest fallback: only runs when audio_rms kind is enabled.
  if (signalEnabled('audio_rms')) {
    const topN = Math.max(3, Math.ceil(points.length * 0.05))
    const loudest = [...points].sort((a, b) => b.audioRms - a.audioRms).slice(0, topN)
    for (const p of loudest) {
      if (p.audioRms <= 0) continue
      if (p.signals.some(s => s.kind === 'audio_shout')) continue
      p.signals.push({
        kind: 'audio_rms',
        detector: 'top-rms',
        weight: 0.35,
        atSec: p.atSec,
        detail: { rms: p.audioRms }
      })
    }
  }

  // Silence-before-loud: the "wipe / clutch / reveal" signature. A quiet
  // 3-second pre-roll followed by a sudden spike. High signal-to-noise
  // for gamer content where streamers go silent under pressure and then
  // react loudly. Requires >0 mean to avoid div-by-zero on empty audio.
  if (signalEnabled('custom') && mean > 0) {
    for (let t = 4; t < points.length; t++) {
      const post = points[t]!.audioRms
      if (post <= mean * 2) continue
      const pre = [points[t - 4]!, points[t - 3]!, points[t - 2]!].map(p => p.audioRms)
      const preMean = avg(pre)
      if (preMean < mean * 0.3) {
        points[t]!.signals.push({
          kind: 'custom',
          detector: 'silence-spike',
          weight: 0.55,
          atSec: points[t]!.atSec,
          detail: {
            preMean: Number(preMean.toFixed(5)),
            post: Number(post.toFixed(5)),
            ratio: Number((post / Math.max(preMean, 1e-6)).toFixed(2))
          }
        })
      }
    }
  }

  const signalSummary = points.reduce((m, p) => {
    for (const s of p.signals) m[s.kind] = (m[s.kind] ?? 0) + 1
    return m
  }, {} as Record<string, number>)
  const secondsWithSignal = points.filter(p => p.signals.length > 0).length
  ctx.log('info', `signals: ${secondsWithSignal}/${points.length} seconds active · ${JSON.stringify(signalSummary)}`)

  const outPath = join(videoDir(videoId), 'signals.json')
  writeFileSync(outPath, JSON.stringify(points))
  Assets.upsert({ videoId, kind: 'signals', path: outPath, meta: { count: points.length } })
  ctx.log('info', `signals saved: ${points.length} points`)

  enqueue({ type: 'event_build', params: { videoId }, videoId })
  return { points: points.length }
})

async function computeRmsPerSecond(
  audioPath: string,
  duration: number,
  signal: AbortSignal,
  onProgress?: (pct: number) => void
): Promise<number[]> {
  const ffmpeg = await resolveFfmpeg()
  const proc = execa(ffmpeg, [
    '-hide_banner', '-nostats',
    '-i', audioPath,
    '-af', 'astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level',
    '-f', 'null', '-'
  ], { cancelSignal: signal })

  const buckets: number[] = new Array(Math.ceil(duration)).fill(0)
  const counts: number[] = new Array(Math.ceil(duration)).fill(0)

  let curT = 0
  let lastReported = 0
  proc.stderr?.on('data', (buf: Buffer) => {
    const text = buf.toString()
    for (const line of text.split(/\r?\n/)) {
      const tMatch = line.match(/frame:.*pts_time:(\d+\.?\d*)/)
      if (tMatch) {
        curT = Number(tMatch[1])
        if (onProgress && duration > 0) {
          const pct = Math.max(0, Math.min(1, curT / duration))
          if (pct >= lastReported + 0.005 || pct >= 1) {
            lastReported = pct
            onProgress(pct)
          }
        }
      }
      const rmsMatch = line.match(/lavfi\.astats\.Overall\.RMS_level=(-?\d+\.?\d*)/)
      if (rmsMatch) {
        const dB = Number(rmsMatch[1])
        const rms = Number.isFinite(dB) ? Math.pow(10, dB / 20) : 0
        const bucket = Math.floor(curT)
        if (bucket >= 0 && bucket < buckets.length) {
          buckets[bucket]! += rms
          counts[bucket]! += 1
        }
      }
    }
  })
  await proc.catch(() => { /* tolerate non-zero */ })

  return buckets.map((sum, i) => counts[i]! > 0 ? sum / counts[i]! : 0)
}

function avg(xs: number[]): number {
  if (!xs.length) return 0
  let s = 0; for (const x of xs) s += x
  return s / xs.length
}
function stddev(xs: number[], m: number): number {
  if (!xs.length) return 0
  let s = 0; for (const x of xs) s += (x - m) * (x - m)
  return Math.sqrt(s / xs.length)
}

function matchTranscriptKeywords(
  segments: Array<{ startSec: number; endSec: number; text: string }>,
  cfg: ProfileConfig
): EventSignal[] {
  const hits: EventSignal[] = []
  const kws = cfg.transcript.keywords.map(k => k.toLowerCase())
  const weight = cfg.transcript.keywordWeight
  for (const seg of segments) {
    const lower = seg.text.toLowerCase()
    const matched = kws.filter(k => lower.includes(k))
    if (!matched.length) continue
    const midSec = (seg.startSec + seg.endSec) / 2
    hits.push({
      kind: 'transcript_keyword',
      detector: 'keyword-match',
      weight: weight * Math.min(1, matched.length / 3),
      atSec: midSec,
      detail: { matched, text: seg.text }
    })
  }
  return hits
}

function matchOcrKeywords(
  ocrHits: Array<{ atSec: number; text: string; confidence: number }>,
  cfg: ProfileConfig
): EventSignal[] {
  const out: EventSignal[] = []
  const kws = cfg.ocr.keywords.map(k => k.toLowerCase())
  const weight = cfg.ocr.keywordWeight
  for (const hit of ocrHits) {
    const lower = hit.text.toLowerCase()
    const matched = kws.filter(k => lower.includes(k))
    if (!matched.length) continue
    out.push({
      kind: 'ocr_keyword',
      detector: 'keyword-match',
      weight: weight * Math.min(1, matched.length / 2) * (hit.confidence / 100),
      atSec: hit.atSec,
      detail: { matched, text: hit.text.slice(0, 200), confidence: hit.confidence }
    })
  }
  return out
}

function resolveProfile(): ReturnType<typeof Profiles.get> & {} {
  const settings = getSettings()
  if (settings.activeProfileId) {
    const p = Profiles.get(settings.activeProfileId); if (p) return p
  }
  const all = Profiles.list()
  const fallback = all.find(p => p.id === 'prf_wow_generic') ?? all[0]
  if (!fallback) throw new Error('no profiles available')
  return fallback
}
