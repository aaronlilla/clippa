import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Events, Goldens, Videos } from '../db/repo'
import { getPaths } from '../util/paths'
import { logger } from '../util/log'
import type { DetectedEvent, GoldenEvent, Id } from '@shared/types'

const log = logger('eval')

export interface EvalReport {
  videoId: Id
  videoTitle: string | null
  numProposed: number
  numGoldenPositive: number
  numGoldenNegative: number
  truePositives: number
  falsePositives: number
  falseNegatives: number
  precisionAt: { k5: number; k10: number; k20: number }
  recall: number
  nDCG20: number
  matchedByCategory: Record<string, { tp: number; fp: number; fn: number }>
  hitsByRank: Array<{ rank: number; score: number; eventId: Id; matchedGoldenId: Id | null; correct: boolean }>
}

export interface SuiteReport {
  ranAt: number
  videos: EvalReport[]
  aggregate: {
    meanPrecisionAt10: number
    meanRecall: number
    meanNDCG20: number
  }
  reportPath: string
}

/**
 * Temporal IoU — intersection-over-union of two time ranges. Lenient match
 * criterion since heuristic event bounds are fuzzy: IoU >= 0.3 counts as a
 * match. Anything below still gets considered if peak falls within the
 * golden range (`peakSec ∈ [startSec, endSec]`) because we care more about
 * "hit the moment" than "nailed the bounds."
 */
function iou(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const interStart = Math.max(aStart, bStart)
  const interEnd = Math.min(aEnd, bEnd)
  const inter = Math.max(0, interEnd - interStart)
  const union = Math.max(aEnd, bEnd) - Math.min(aStart, bStart)
  return union <= 0 ? 0 : inter / union
}

function matchesGolden(ev: DetectedEvent, g: GoldenEvent): boolean {
  if (iou(ev.startSec, ev.endSec, g.startSec, g.endSec) >= 0.3) return true
  if (ev.peakSec >= g.startSec && ev.peakSec <= g.endSec) return true
  return false
}

function precisionAtK(hits: Array<{ correct: boolean }>, k: number): number {
  const slice = hits.slice(0, k)
  if (!slice.length) return 0
  return slice.filter(h => h.correct).length / slice.length
}

/** Discounted cumulative gain using binary relevance. */
function nDCG(hits: Array<{ correct: boolean }>, k: number, numRelevant: number): number {
  if (numRelevant === 0) return 0
  const dcg = hits.slice(0, k).reduce((sum, h, i) => sum + (h.correct ? 1 / Math.log2(i + 2) : 0), 0)
  const idealHits = Math.min(numRelevant, k)
  let ideal = 0
  for (let i = 0; i < idealHits; i++) ideal += 1 / Math.log2(i + 2)
  return ideal === 0 ? 0 : dcg / ideal
}

export function evalVideo(videoId: Id): EvalReport {
  const video = Videos.get(videoId)
  if (!video) throw new Error(`video not found: ${videoId}`)
  const goldens = Goldens.listByVideo(videoId)
  const positives = goldens.filter(g => g.label === 'positive')
  const negatives = goldens.filter(g => g.label === 'negative')
  const proposed = [...Events.list(videoId)].sort((a, b) => b.score - a.score)

  const claimed = new Set<Id>()
  const hitsByRank: EvalReport['hitsByRank'] = proposed.map((ev, idx) => {
    // First try to match against an unclaimed positive golden.
    const candidate = positives.find(g => !claimed.has(g.id) && matchesGolden(ev, g))
    if (candidate) claimed.add(candidate.id)
    const matchesNegative = negatives.some(g => matchesGolden(ev, g))
    // Correct = matched a positive AND did not overlap a negative region.
    const correct = !!candidate && !matchesNegative
    return { rank: idx + 1, score: ev.score, eventId: ev.id, matchedGoldenId: candidate?.id ?? null, correct }
  })

  const truePositives = hitsByRank.filter(h => h.correct).length
  const falsePositives = hitsByRank.length - truePositives
  const falseNegatives = positives.length - claimed.size

  // Per-category breakdown (by the proposed event's category; FN attributed to golden.category if present).
  const matchedByCategory: Record<string, { tp: number; fp: number; fn: number }> = {}
  const bucket = (k: string): { tp: number; fp: number; fn: number } => {
    if (!matchedByCategory[k]) matchedByCategory[k] = { tp: 0, fp: 0, fn: 0 }
    return matchedByCategory[k]
  }
  for (let i = 0; i < hitsByRank.length; i++) {
    const ev = proposed[i]!
    const h = hitsByRank[i]!
    if (h.correct) bucket(ev.category).tp++
    else bucket(ev.category).fp++
  }
  for (const g of positives) {
    if (!claimed.has(g.id)) bucket(g.category ?? 'unknown').fn++
  }

  return {
    videoId,
    videoTitle: video.title,
    numProposed: proposed.length,
    numGoldenPositive: positives.length,
    numGoldenNegative: negatives.length,
    truePositives,
    falsePositives,
    falseNegatives,
    precisionAt: {
      k5:  precisionAtK(hitsByRank, 5),
      k10: precisionAtK(hitsByRank, 10),
      k20: precisionAtK(hitsByRank, 20)
    },
    recall: positives.length === 0 ? 0 : claimed.size / positives.length,
    nDCG20: nDCG(hitsByRank, 20, positives.length),
    matchedByCategory,
    hitsByRank
  }
}

export function evalSuite(videoIds: Id[]): SuiteReport {
  const reports = videoIds.map(id => evalVideo(id))
  const mean = (xs: number[]): number => xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length
  const aggregate = {
    meanPrecisionAt10: mean(reports.map(r => r.precisionAt.k10)),
    meanRecall: mean(reports.map(r => r.recall)),
    meanNDCG20: mean(reports.map(r => r.nDCG20))
  }

  const dir = join(getPaths().userData, 'eval')
  mkdirSync(dir, { recursive: true })
  const reportPath = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(reportPath, JSON.stringify({ ranAt: Date.now(), aggregate, videos: reports }, null, 2))
  log.info('eval suite complete', { videos: videoIds.length, meanP10: aggregate.meanPrecisionAt10.toFixed(3), path: reportPath })

  return { ranAt: Date.now(), videos: reports, aggregate, reportPath }
}
