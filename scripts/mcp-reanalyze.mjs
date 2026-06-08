#!/usr/bin/env node
/**
 * Drives re-analysis on the most recent downloaded video via MCP, then polls
 * jobs until the pipeline is quiet, printing stage-by-stage progress and the
 * final event count. Use this to verify a pipeline change end-to-end as an
 * external agent would.
 *
 * Run with: node --experimental-sqlite scripts/mcp-reanalyze.mjs
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { homedir } from 'node:os'

const DB_PATH = join(homedir(), 'AppData', 'Roaming', 'clippa', 'clippa.db')
const MCP_URL = 'http://127.0.0.1:39127/mcp'

function readToken() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('mcp.currentToken')
    return JSON.parse(row.value_json)
  } finally { db.close() }
}

async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args })
  if (res.isError) throw new Error(res.content?.[0]?.text ?? 'unknown MCP error')
  try { return JSON.parse(res.content?.[0]?.text ?? 'null') } catch { return res.content?.[0]?.text }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function main() {
  const token = readToken()
  const client = new Client({ name: 'clippa-reanalyze', version: '0.1.0' }, {})
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { authorization: `Bearer ${token}` } }
  }))

  const projects = await call(client, 'list_projects')
  if (!projects.length) throw new Error('no projects')
  // pick most recently updated project with a downloaded video
  let target = null
  for (const p of projects) {
    const videos = await call(client, 'list_videos', { projectId: p.id })
    const ready = videos.find(v => v.localPath)
    if (ready) { target = { project: p, video: ready }; break }
  }
  if (!target) throw new Error('no project has a downloaded video yet')
  console.log(`re-analyzing: ${target.project.name} / ${target.video.title ?? target.video.id}`)

  await call(client, 'start_analysis', { videoId: target.video.id })

  const STAGES = ['ingest','download','probe','audio_extract','frame_sample','scene_detect','transcribe','ocr','signal_score','event_build']
  let lastPrinted = ''
  const started = Date.now()
  while (Date.now() - started < 10 * 60 * 1000) {
    const jobs = (await call(client, 'list_jobs', { limit: 200 }))
      .filter(j => j.videoId === target.video.id && j.createdAt >= started - 5000)
    const active = jobs.filter(j => j.status === 'pending' || j.status === 'running')
    const byStage = STAGES.map(s => {
      const rel = jobs.filter(j => j.type === s).sort((a, b) => b.createdAt - a.createdAt)[0]
      if (!rel) return `${s}:-`
      const tag = rel.status === 'running' ? `${(rel.progress * 100).toFixed(0)}%` : rel.status.slice(0, 3)
      return `${s}:${tag}`
    }).join(' ')
    if (byStage !== lastPrinted) {
      console.log(`[${new Date().toLocaleTimeString()}] ${byStage}`)
      lastPrinted = byStage
    }
    if (!active.length) break
    await sleep(2000)
  }

  const events = await call(client, 'list_events', { videoId: target.video.id })
  console.log(`\n=== ${events.length} events ===`)
  for (const e of events.slice(0, 15)) {
    console.log(`  ${e.score.toFixed(3)}  ${e.category.padEnd(14)}  ${e.title}  signals=${e.signals.map(s => s.kind).join(',')}`)
  }

  // tail logs for any errored job
  const jobs = await call(client, 'list_jobs', { limit: 50 })
  const errored = jobs.filter(j => j.status === 'error' && j.videoId === target.video.id)
  for (const j of errored) {
    console.log(`\n!! errored ${j.type}: ${j.error}`)
    const logs = await call(client, 'get_job_logs', { id: j.id })
    for (const l of logs.slice(-6)) console.log(`   [${l.level}] ${l.message}`)
  }
  // tail logs for the last signal_score + event_build regardless
  for (const type of ['signal_score', 'event_build']) {
    const j = jobs.filter(x => x.type === type && x.videoId === target.video.id).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (!j) continue
    console.log(`\n--- ${type} (${j.status}) logs tail ---`)
    const logs = await call(client, 'get_job_logs', { id: j.id })
    for (const l of logs.slice(-10)) console.log(`  [${l.level}] ${l.message}`)
  }

  await client.close()
}

main().catch(err => { console.error('FAIL:', err.message); process.exit(1) })
