import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerJobHandler } from '../jobs/queue'
import { Videos, Assets } from '../db/repo'
import { videoDir, getPaths } from '../util/paths'
import { getSettings } from '../services/settings'
import { AbortError } from '../jobs/queue'
import { maybeEnqueueSignalScore } from './gate'

export interface OcrHit {
  atSec: number
  text: string
  confidence: number
}

interface FramesMeta { fps?: number; count?: number }

registerJobHandler('ocr', async (ctx) => {
  const videoId = ctx.params.videoId as string
  const video = Videos.get(videoId)
  if (!video) throw new Error('video not found')

  const outPath = join(videoDir(videoId), 'ocr.json')
  const settings = getSettings()

  if (!settings.ocrEnabled) {
    ctx.log('info', 'ocr: disabled in settings')
    writeFileSync(outPath, JSON.stringify({ hits: [], provider: 'disabled' }))
    Assets.upsert({ videoId, kind: 'ocr', path: outPath, meta: { provider: 'disabled', count: 0 } })
    maybeEnqueueSignalScore(videoId, ctx.job.id)
    return { hits: 0 }
  }

  const framesAsset = Assets.getByKind(videoId, 'frames_dir')
  if (!framesAsset) throw new Error('frames_dir asset not ready')
  const meta = (framesAsset.meta ?? {}) as FramesMeta
  const fps = meta.fps ?? 1
  const everyNSec = Math.max(1, Math.floor(settings.ocrEveryNSec))
  const stride = Math.max(1, Math.round(everyNSec * fps))

  // Frames are named f_000001.jpg, f_000002.jpg, ... starting at frame #1 == t=0.
  const files = readdirSync(framesAsset.path)
    .filter(f => f.startsWith('f_') && f.endsWith('.jpg'))
    .sort()

  const sampled: Array<{ path: string; atSec: number }> = []
  for (let i = 0; i < files.length; i += stride) {
    sampled.push({
      path: join(framesAsset.path, files[i]!),
      atSec: (i) / fps
    })
  }
  ctx.log('info', `ocr: scanning ${sampled.length} frames (every ${everyNSec}s of ${files.length} total)`)

  // Lazy import so tesseract.js init cost isn't paid if OCR is disabled.
  const { createWorker } = await import('tesseract.js')
  const cacheDir = join(getPaths().userData, 'tesseract')
  const worker = await createWorker('eng', 1, {
    cachePath: cacheDir,
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status && typeof m.progress === 'number') ctx.log('debug', `tesseract ${m.status}: ${(m.progress * 100).toFixed(0)}%`)
    }
  })

  const hits: OcrHit[] = []
  try {
    for (let i = 0; i < sampled.length; i++) {
      if (ctx.signal.aborted) throw new AbortError()
      const s = sampled[i]!
      const { data } = await worker.recognize(s.path)
      const text = (data.text ?? '').trim()
      const conf = Number(data.confidence ?? 0)
      if (text.length >= 3 && conf >= 40) {
        hits.push({ atSec: s.atSec, text, confidence: conf })
      }
      ctx.progress((i + 1) / sampled.length)
    }
  } finally {
    await worker.terminate()
  }

  writeFileSync(outPath, JSON.stringify({ hits, provider: 'tesseract.js' }))
  Assets.upsert({ videoId, kind: 'ocr', path: outPath, meta: { provider: 'tesseract.js', count: hits.length } })
  ctx.log('info', `ocr: ${hits.length} frames with text`)
  maybeEnqueueSignalScore(videoId, ctx.job.id)
  return { hits: hits.length }
})
