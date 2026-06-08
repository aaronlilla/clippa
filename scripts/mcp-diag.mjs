#!/usr/bin/env node
/**
 * External-agent-style diagnostic: reads the MCP bearer token from the app's
 * SQLite DB, then drives the MCP server to dump full pipeline state.
 * Run:  node scripts/mcp-diag.mjs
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
    if (!row) throw new Error('no token row in settings (app has not generated one yet)')
    return JSON.parse(row.value_json)
  } finally {
    db.close()
  }
}

function truncate(obj, limit = 1200) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)
  return s.length > limit ? s.slice(0, limit) + `\n…[truncated ${s.length - limit} chars]` : s
}

async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args })
  if (res.isError) {
    return { error: res.content?.[0]?.text ?? 'unknown error' }
  }
  const text = res.content?.[0]?.text
  try { return JSON.parse(text) } catch { return text }
}

async function main() {
  const token = readToken()
  console.log(`[diag] token preview: ${token.slice(0, 6)}…${token.slice(-4)}`)
  console.log(`[diag] connecting to ${MCP_URL}`)

  const client = new Client({ name: 'clippa-diag', version: '0.1.0' }, {})
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_URL), {
      requestInit: { headers: { authorization: `Bearer ${token}` } }
    })
  )
  console.log('[diag] connected\n')

  const tools = await client.listTools()
  console.log(`=== tools exposed (${tools.tools.length}) ===`)
  console.log(tools.tools.map(t => `  - ${t.name}`).join('\n'))
  console.log()

  const projects = await call(client, 'list_projects')
  console.log(`=== projects (${projects.length ?? 0}) ===`)
  console.log(truncate(projects))
  console.log()

  for (const p of projects ?? []) {
    const videos = await call(client, 'list_videos', { projectId: p.id })
    console.log(`=== videos in project ${p.name} (${videos.length ?? 0}) ===`)
    for (const v of videos ?? []) {
      console.log(`\n--- video ${v.id} ---`)
      console.log(truncate({
        title: v.title, sourceUrl: v.sourceUrl, localPath: v.localPath,
        durationSec: v.durationSec, width: v.width, height: v.height, fps: v.fps
      }))

      const events = await call(client, 'list_events', { videoId: v.id })
      console.log(`  events: ${events.length ?? 0}`)

      const clips = await call(client, 'list_clips', { videoId: v.id })
      console.log(`  clips:  ${clips.length ?? 0}`)
    }
  }

  const jobs = await call(client, 'list_jobs', { limit: 200 })
  const byStatus = (jobs ?? []).reduce((m, j) => { m[j.status] = (m[j.status] ?? 0) + 1; return m }, {})
  console.log(`\n=== jobs (${jobs.length ?? 0}) by status ===`)
  console.log(byStatus)

  const running = (jobs ?? []).filter(j => j.status === 'running')
  const errored = (jobs ?? []).filter(j => j.status === 'error')
  const pending = (jobs ?? []).filter(j => j.status === 'pending')

  console.log(`\n=== running (${running.length}) ===`)
  for (const j of running) {
    console.log(`  ${j.id}  ${j.type}  progress=${(j.progress * 100).toFixed(1)}%  video=${j.videoId ?? '-'}`)
  }

  console.log(`\n=== pending (${pending.length}) ===`)
  for (const j of pending) {
    console.log(`  ${j.id}  ${j.type}  video=${j.videoId ?? '-'}`)
  }

  console.log(`\n=== errored (${errored.length}) ===`)
  for (const j of errored) {
    console.log(`  ${j.id}  ${j.type}  video=${j.videoId ?? '-'}\n    err: ${j.error}`)
    const logs = await call(client, 'get_job_logs', { id: j.id })
    const tail = (logs ?? []).slice(-8)
    for (const l of tail) {
      console.log(`    [${l.level}] ${l.message}`)
    }
  }

  // Pull last logs from the most recent running job (if any)
  for (const j of running.slice(0, 2)) {
    console.log(`\n=== logs tail for running ${j.type} (${j.id}) ===`)
    const logs = await call(client, 'get_job_logs', { id: j.id })
    const tail = (logs ?? []).slice(-20)
    for (const l of tail) {
      console.log(`  [${l.level}] ${new Date(l.at).toISOString().slice(11, 19)} ${l.message}`)
    }
  }

  await client.close()
  console.log('\n[diag] done')
}

main().catch(err => { console.error('[diag] FAIL:', err); process.exit(1) })
