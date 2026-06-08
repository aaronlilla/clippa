#!/usr/bin/env node
/**
 * Deeper diagnostic: reads asset JSON (signals, scenes, transcript, ocr)
 * directly for each video to understand why event_build produces 0 events.
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const DB_PATH = join(homedir(), 'AppData', 'Roaming', 'clippa', 'clippa.db')

const db = new DatabaseSync(DB_PATH, { readOnly: true })

function query(sql, ...args) {
  return db.prepare(sql).all(...args)
}

function getAssetPath(videoId, kind) {
  const r = db.prepare('SELECT path, meta_json FROM assets WHERE video_id = ? AND kind = ?').get(videoId, kind)
  if (!r) return null
  return { path: r.path, meta: r.meta_json ? JSON.parse(r.meta_json) : null }
}

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch (e) { return { _error: e.message } }
}

function summarize(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return { count: 0 }
  const nums = arr.filter(n => typeof n === 'number')
  if (!nums.length) return { count: arr.length }
  const sorted = [...nums].sort((a, b) => a - b)
  return {
    count: nums.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: nums.reduce((s, x) => s + x, 0) / nums.length,
    p50: sorted[Math.floor(nums.length * 0.5)],
    p90: sorted[Math.floor(nums.length * 0.9)],
    p99: sorted[Math.floor(nums.length * 0.99)]
  }
}

const videos = query(`SELECT id, title, duration_sec, local_path FROM videos WHERE local_path IS NOT NULL`)
console.log(`=== ${videos.length} downloaded video(s) ===\n`)

for (const v of videos) {
  console.log(`--- ${v.id} (${v.duration_sec?.toFixed(1)}s) ${v.title ?? ''}`)

  const assets = query(`SELECT kind, path, size_bytes, meta_json FROM assets WHERE video_id = ?`, v.id)
  console.log(`  assets: ${assets.map(a => `${a.kind}${a.meta_json ? ` ${a.meta_json}` : ''}`).join(' | ')}`)

  // scene cuts
  const sc = getAssetPath(v.id, 'scene_cuts')
  if (sc && existsSync(sc.path)) {
    const cuts = readJson(sc.path)
    console.log(`  scene_cuts.json: ${Array.isArray(cuts) ? cuts.length : '???'} cuts`)
  }

  // signals
  const sig = getAssetPath(v.id, 'signals')
  if (sig && existsSync(sig.path)) {
    const points = readJson(sig.path)
    if (Array.isArray(points)) {
      const rmsStats = summarize(points.map(p => p.audioRms))
      const signalCounts = points.reduce((m, p) => { m[p.signals?.length ?? 0] = (m[p.signals?.length ?? 0] ?? 0) + 1; return m }, {})
      const pointScores = points.map(p => (p.signals ?? []).reduce((s, sig) => s + sig.weight, 0))
      const scoreStats = summarize(pointScores)
      const nonZeroSecs = pointScores.filter(s => s > 0).length
      console.log(`  signals.json: ${points.length} points`)
      console.log(`    audioRms stats: ${JSON.stringify(rmsStats)}`)
      console.log(`    per-second signal weight: ${JSON.stringify(scoreStats)}`)
      console.log(`    seconds with any signal: ${nonZeroSecs}`)
      console.log(`    #signals histogram: ${JSON.stringify(signalCounts)}`)

      // Dump top scored seconds
      const top = points
        .map((p, i) => ({ i, score: (p.signals ?? []).reduce((s, sig) => s + sig.weight, 0), rms: p.audioRms, sigs: (p.signals ?? []).map(s => `${s.kind}:${s.weight.toFixed(2)}`) }))
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
      if (top.length) {
        console.log(`    top-scored seconds:`)
        for (const t of top) console.log(`      t=${t.i}s  score=${t.score.toFixed(2)}  rms=${t.rms.toFixed(4)}  ${t.sigs.join(', ')}`)
      }
    }
  } else {
    console.log(`  signals.json: MISSING`)
  }

  // transcript
  const tr = getAssetPath(v.id, 'transcript')
  if (tr && existsSync(tr.path)) {
    const t = readJson(tr.path)
    console.log(`  transcript: provider=${t.provider} segments=${t.segments?.length ?? 0}`)
    for (const s of (t.segments ?? []).slice(0, 3)) console.log(`    ${s.startSec?.toFixed(1)}-${s.endSec?.toFixed(1)}: ${s.text.slice(0, 80)}`)
  }

  // ocr
  const oc = getAssetPath(v.id, 'ocr')
  if (oc && existsSync(oc.path)) {
    const o = readJson(oc.path)
    console.log(`  ocr: provider=${o.provider} hits=${o.hits?.length ?? 0}`)
    for (const h of (o.hits ?? []).slice(0, 3)) console.log(`    t=${h.atSec?.toFixed(1)}s conf=${h.confidence?.toFixed(1)}: ${h.text.slice(0, 80)}`)
  }

  // event_build threshold check
  const profiles = query(`SELECT id, name, config_json FROM profiles`)
  const activeRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'app'`).get()
  const active = activeRow ? JSON.parse(activeRow.value_json).activeProfileId : null
  const profile = profiles.find(p => p.id === (active ?? 'prf_wow_generic')) ?? profiles[0]
  if (profile) {
    const cfg = JSON.parse(profile.config_json)
    console.log(`  active profile: ${profile.name}  minScore=${cfg.scoring.minScore}  mergeWindow=${cfg.scoring.mergeWindowSec}s`)
  }

  console.log()
}

console.log('\n=== last 5 errored/completed jobs ===')
const jobs = query(`SELECT id, type, status, created_at, completed_at, error FROM jobs ORDER BY created_at DESC LIMIT 20`)
for (const j of jobs) {
  const dur = j.completed_at && j.created_at ? `${((j.completed_at - j.created_at) / 1000).toFixed(1)}s` : '-'
  console.log(`  ${new Date(j.created_at).toISOString().slice(11, 19)}  ${j.type.padEnd(14)}  ${j.status.padEnd(9)}  ${dur}  ${j.error ?? ''}`)
}

db.close()
