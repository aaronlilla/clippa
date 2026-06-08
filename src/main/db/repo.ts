import { db } from './index'
import { ids } from '../util/ids'
import type {
  Project, Video, Asset, AnalysisRun, DetectedEvent, Clip, ExportedClip,
  Job, JobLogLine, Profile, Id, AssetKind, JobType, JobStatus, EventSignal,
  PipelineStage, EventFeedback, FeedbackSource, FeedbackLabel,
  EventInteraction, GoldenEvent, EventCategory
} from '@shared/types'

// ---------- helpers ----------
const now = (): number => Date.now()
const parseJson = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

// ---------- projects ----------
interface ProjectRow {
  id: string; name: string; game: string; profile_id: string | null; notes: string | null
  created_at: number; updated_at: number
}
const mapProject = (r: ProjectRow): Project => ({
  id: r.id, name: r.name, game: r.game, profileId: r.profile_id,
  notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at
})

export const Projects = {
  list(): Project[] {
    return (db().prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as ProjectRow[]).map(mapProject)
  },
  get(id: Id): Project | null {
    const r = db().prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined
    return r ? mapProject(r) : null
  },
  create(input: { name: string; game: string; profileId?: Id | null; notes?: string }): Project {
    const row: ProjectRow = {
      id: ids.project(), name: input.name, game: input.game,
      profile_id: input.profileId ?? null, notes: input.notes ?? null,
      created_at: now(), updated_at: now()
    }
    db().prepare(
      `INSERT INTO projects (id,name,game,profile_id,notes,created_at,updated_at)
       VALUES (@id,@name,@game,@profile_id,@notes,@created_at,@updated_at)`
    ).run(row)
    return mapProject(row)
  },
  update(id: Id, patch: Partial<Pick<Project, 'name' | 'notes' | 'profileId'>>): Project {
    const cur = Projects.get(id)
    if (!cur) throw new Error(`project not found: ${id}`)
    const next = { ...cur, ...patch, updatedAt: now() }
    db().prepare(
      `UPDATE projects SET name=?, notes=?, profile_id=?, updated_at=? WHERE id=?`
    ).run(next.name, next.notes, next.profileId, next.updatedAt, id)
    return next
  },
  delete(id: Id): void {
    db().prepare('DELETE FROM projects WHERE id = ?').run(id)
  }
}

// ---------- videos ----------
interface VideoRow {
  id: string; project_id: string; source_url: string; source_kind: string
  title: string | null; channel: string | null
  duration_sec: number | null; width: number | null; height: number | null; fps: number | null
  local_path: string | null; created_at: number
}
const mapVideo = (r: VideoRow): Video => ({
  id: r.id, projectId: r.project_id, sourceUrl: r.source_url,
  sourceKind: r.source_kind as Video['sourceKind'],
  title: r.title, channel: r.channel,
  durationSec: r.duration_sec, width: r.width, height: r.height, fps: r.fps,
  localPath: r.local_path, createdAt: r.created_at
})

export const Videos = {
  create(input: { projectId: Id; sourceUrl: string; sourceKind: Video['sourceKind'] }): Video {
    const row: VideoRow = {
      id: ids.video(), project_id: input.projectId, source_url: input.sourceUrl,
      source_kind: input.sourceKind, title: null, channel: null,
      duration_sec: null, width: null, height: null, fps: null,
      local_path: null, created_at: now()
    }
    db().prepare(
      `INSERT INTO videos (id,project_id,source_url,source_kind,title,channel,duration_sec,width,height,fps,local_path,created_at)
       VALUES (@id,@project_id,@source_url,@source_kind,@title,@channel,@duration_sec,@width,@height,@fps,@local_path,@created_at)`
    ).run(row)
    return mapVideo(row)
  },
  get(id: Id): Video | null {
    const r = db().prepare('SELECT * FROM videos WHERE id = ?').get(id) as VideoRow | undefined
    return r ? mapVideo(r) : null
  },
  listByProject(projectId: Id): Video[] {
    return (db().prepare('SELECT * FROM videos WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as VideoRow[]).map(mapVideo)
  },
  update(id: Id, patch: Partial<Video>): Video {
    const cur = Videos.get(id)
    if (!cur) throw new Error(`video not found: ${id}`)
    const next = { ...cur, ...patch }
    db().prepare(
      `UPDATE videos SET title=?, channel=?, duration_sec=?, width=?, height=?, fps=?, local_path=? WHERE id=?`
    ).run(next.title, next.channel, next.durationSec, next.width, next.height, next.fps, next.localPath, id)
    return next
  }
}

// ---------- assets ----------
interface AssetRow {
  id: string; video_id: string; kind: string; path: string
  size_bytes: number | null; meta_json: string | null; created_at: number
}
const mapAsset = (r: AssetRow): Asset => ({
  id: r.id, videoId: r.video_id, kind: r.kind as AssetKind,
  path: r.path, sizeBytes: r.size_bytes,
  meta: parseJson<Record<string, unknown> | null>(r.meta_json, null),
  createdAt: r.created_at
})

export const Assets = {
  upsert(input: { videoId: Id; kind: AssetKind; path: string; sizeBytes?: number | null; meta?: Record<string, unknown> | null }): Asset {
    // Single asset of each kind per video: delete existing, insert new.
    db().prepare('DELETE FROM assets WHERE video_id = ? AND kind = ?').run(input.videoId, input.kind)
    const row: AssetRow = {
      id: ids.asset(), video_id: input.videoId, kind: input.kind, path: input.path,
      size_bytes: input.sizeBytes ?? null,
      meta_json: input.meta ? JSON.stringify(input.meta) : null,
      created_at: now()
    }
    db().prepare(
      `INSERT INTO assets (id,video_id,kind,path,size_bytes,meta_json,created_at)
       VALUES (@id,@video_id,@kind,@path,@size_bytes,@meta_json,@created_at)`
    ).run(row)
    return mapAsset(row)
  },
  listByVideo(videoId: Id): Asset[] {
    return (db().prepare('SELECT * FROM assets WHERE video_id = ?').all(videoId) as AssetRow[]).map(mapAsset)
  },
  getByKind(videoId: Id, kind: AssetKind): Asset | null {
    const r = db().prepare('SELECT * FROM assets WHERE video_id = ? AND kind = ?').get(videoId, kind) as AssetRow | undefined
    return r ? mapAsset(r) : null
  }
}

// ---------- analysis runs ----------
interface RunRow {
  id: string; video_id: string; profile_id: string | null
  started_at: number; completed_at: number | null
  status: string; stage_status_json: string; error: string | null
}
const mapRun = (r: RunRow): AnalysisRun => ({
  id: r.id, videoId: r.video_id, profileId: r.profile_id,
  startedAt: r.started_at, completedAt: r.completed_at,
  status: r.status as AnalysisRun['status'],
  stageStatus: parseJson<AnalysisRun['stageStatus']>(r.stage_status_json, {}),
  error: r.error
})

export const AnalysisRuns = {
  start(input: { videoId: Id; profileId: Id | null }): AnalysisRun {
    const row: RunRow = {
      id: ids.run(), video_id: input.videoId, profile_id: input.profileId,
      started_at: now(), completed_at: null,
      status: 'running', stage_status_json: '{}', error: null
    }
    db().prepare(
      `INSERT INTO analysis_runs (id,video_id,profile_id,started_at,completed_at,status,stage_status_json,error)
       VALUES (@id,@video_id,@profile_id,@started_at,@completed_at,@status,@stage_status_json,@error)`
    ).run(row)
    return mapRun(row)
  },
  get(id: Id): AnalysisRun | null {
    const r = db().prepare('SELECT * FROM analysis_runs WHERE id = ?').get(id) as RunRow | undefined
    return r ? mapRun(r) : null
  },
  latestForVideo(videoId: Id): AnalysisRun | null {
    const r = db().prepare('SELECT * FROM analysis_runs WHERE video_id = ? ORDER BY started_at DESC LIMIT 1').get(videoId) as RunRow | undefined
    return r ? mapRun(r) : null
  },
  updateStage(id: Id, stage: PipelineStage, status: JobStatus): void {
    const run = AnalysisRuns.get(id); if (!run) return
    run.stageStatus[stage] = status
    db().prepare('UPDATE analysis_runs SET stage_status_json = ? WHERE id = ?').run(JSON.stringify(run.stageStatus), id)
  },
  finish(id: Id, status: 'done' | 'error', error?: string): void {
    db().prepare('UPDATE analysis_runs SET status = ?, completed_at = ?, error = ? WHERE id = ?')
      .run(status, now(), error ?? null, id)
  }
}

// ---------- events ----------
interface EventRow {
  id: string; video_id: string; run_id: string
  category: string; title: string; summary: string | null
  start_sec: number; peak_sec: number; end_sec: number
  score: number; signals_json: string; created_at: number
}
const mapEvent = (r: EventRow): DetectedEvent => ({
  id: r.id, videoId: r.video_id, runId: r.run_id,
  category: r.category as DetectedEvent['category'],
  title: r.title, summary: r.summary,
  startSec: r.start_sec, peakSec: r.peak_sec, endSec: r.end_sec,
  score: r.score,
  signals: parseJson<EventSignal[]>(r.signals_json, []),
  createdAt: r.created_at
})

export const Events = {
  insertMany(events: Array<Omit<DetectedEvent, 'id' | 'createdAt'>>): DetectedEvent[] {
    const stmt = db().prepare(
      `INSERT INTO events (id,video_id,run_id,category,title,summary,start_sec,peak_sec,end_sec,score,signals_json,created_at)
       VALUES (@id,@video_id,@run_id,@category,@title,@summary,@start_sec,@peak_sec,@end_sec,@score,@signals_json,@created_at)`
    )
    const out: DetectedEvent[] = []
    const tx = db().transaction(() => {
      for (const e of events) {
        const row: EventRow = {
          id: ids.event(), video_id: e.videoId, run_id: e.runId,
          category: e.category, title: e.title, summary: e.summary,
          start_sec: e.startSec, peak_sec: e.peakSec, end_sec: e.endSec,
          score: e.score, signals_json: JSON.stringify(e.signals),
          created_at: now()
        }
        stmt.run(row)
        out.push(mapEvent(row))
      }
    })
    tx()
    return out
  },
  list(videoId: Id, opts: { category?: string; minScore?: number; q?: string } = {}): DetectedEvent[] {
    let sql = 'SELECT * FROM events WHERE video_id = ?'
    const args: unknown[] = [videoId]
    if (opts.category) { sql += ' AND category = ?'; args.push(opts.category) }
    if (typeof opts.minScore === 'number') { sql += ' AND score >= ?'; args.push(opts.minScore) }
    if (opts.q) { sql += ' AND (title LIKE ? OR summary LIKE ?)'; args.push(`%${opts.q}%`, `%${opts.q}%`) }
    sql += ' ORDER BY score DESC'
    return (db().prepare(sql).all(...args) as EventRow[]).map(mapEvent)
  },
  get(id: Id): DetectedEvent | null {
    const r = db().prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined
    return r ? mapEvent(r) : null
  },
  clearForRun(runId: Id): void {
    db().prepare('DELETE FROM events WHERE run_id = ?').run(runId)
  }
}

// ---------- clips ----------
interface ClipRow {
  id: string; video_id: string; event_id: string | null
  title: string; start_sec: number; end_sec: number
  notes: string | null; created_at: number; updated_at: number
}
const mapClip = (r: ClipRow): Clip => ({
  id: r.id, videoId: r.video_id, eventId: r.event_id,
  title: r.title, startSec: r.start_sec, endSec: r.end_sec,
  notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at
})

export const Clips = {
  create(input: { videoId: Id; eventId?: Id | null; title: string; startSec: number; endSec: number; notes?: string }): Clip {
    const row: ClipRow = {
      id: ids.clip(), video_id: input.videoId, event_id: input.eventId ?? null,
      title: input.title, start_sec: input.startSec, end_sec: input.endSec,
      notes: input.notes ?? null, created_at: now(), updated_at: now()
    }
    db().prepare(
      `INSERT INTO clips (id,video_id,event_id,title,start_sec,end_sec,notes,created_at,updated_at)
       VALUES (@id,@video_id,@event_id,@title,@start_sec,@end_sec,@notes,@created_at,@updated_at)`
    ).run(row)
    return mapClip(row)
  },
  update(id: Id, patch: Partial<Pick<Clip, 'startSec' | 'endSec' | 'title' | 'notes'>>): Clip {
    const cur = Clips.get(id); if (!cur) throw new Error(`clip not found: ${id}`)
    const next = { ...cur, ...patch, updatedAt: now() }
    db().prepare('UPDATE clips SET title=?, start_sec=?, end_sec=?, notes=?, updated_at=? WHERE id=?')
      .run(next.title, next.startSec, next.endSec, next.notes, next.updatedAt, id)
    return next
  },
  get(id: Id): Clip | null {
    const r = db().prepare('SELECT * FROM clips WHERE id = ?').get(id) as ClipRow | undefined
    return r ? mapClip(r) : null
  },
  listByVideo(videoId: Id): Clip[] {
    return (db().prepare('SELECT * FROM clips WHERE video_id = ? ORDER BY start_sec ASC').all(videoId) as ClipRow[]).map(mapClip)
  },
  delete(id: Id): void {
    db().prepare('DELETE FROM clips WHERE id = ?').run(id)
  }
}

// ---------- exports ----------
interface ExportRow {
  id: string; clip_id: string; path: string; format: string
  width: number | null; height: number | null; size_bytes: number | null
  preset: string | null; created_at: number
}
const mapExport = (r: ExportRow): ExportedClip => ({
  id: r.id, clipId: r.clip_id, path: r.path, format: r.format,
  width: r.width, height: r.height, sizeBytes: r.size_bytes,
  preset: r.preset, createdAt: r.created_at
})

export const Exports = {
  create(input: Omit<ExportedClip, 'id' | 'createdAt'>): ExportedClip {
    const row: ExportRow = {
      id: ids.export(), clip_id: input.clipId, path: input.path, format: input.format,
      width: input.width, height: input.height, size_bytes: input.sizeBytes,
      preset: input.preset, created_at: now()
    }
    db().prepare(
      `INSERT INTO exports (id,clip_id,path,format,width,height,size_bytes,preset,created_at)
       VALUES (@id,@clip_id,@path,@format,@width,@height,@size_bytes,@preset,@created_at)`
    ).run(row)
    return mapExport(row)
  },
  list(projectId?: Id): ExportedClip[] {
    if (!projectId) {
      return (db().prepare('SELECT * FROM exports ORDER BY created_at DESC').all() as ExportRow[]).map(mapExport)
    }
    return (db().prepare(
      `SELECT e.* FROM exports e
       JOIN clips c ON c.id = e.clip_id
       JOIN videos v ON v.id = c.video_id
       WHERE v.project_id = ?
       ORDER BY e.created_at DESC`
    ).all(projectId) as ExportRow[]).map(mapExport)
  },
  get(id: Id): ExportedClip | null {
    const r = db().prepare('SELECT * FROM exports WHERE id = ?').get(id) as ExportRow | undefined
    return r ? mapExport(r) : null
  }
}

// ---------- jobs ----------
interface JobRow {
  id: string; type: string; status: string; progress: number
  params_json: string; result_json: string | null; error: string | null
  project_id: string | null; video_id: string | null
  created_at: number; started_at: number | null; completed_at: number | null
}
const mapJob = (r: JobRow): Job => ({
  id: r.id, type: r.type as JobType, status: r.status as JobStatus,
  progress: r.progress,
  params: parseJson<Record<string, unknown>>(r.params_json, {}),
  result: parseJson<Record<string, unknown> | null>(r.result_json, null),
  error: r.error, projectId: r.project_id, videoId: r.video_id,
  createdAt: r.created_at, startedAt: r.started_at, completedAt: r.completed_at
})

export const Jobs = {
  create(input: { type: JobType; params: Record<string, unknown>; projectId?: Id | null; videoId?: Id | null }): Job {
    const row: JobRow = {
      id: ids.job(), type: input.type, status: 'pending', progress: 0,
      params_json: JSON.stringify(input.params),
      result_json: null, error: null,
      project_id: input.projectId ?? null, video_id: input.videoId ?? null,
      created_at: now(), started_at: null, completed_at: null
    }
    db().prepare(
      `INSERT INTO jobs (id,type,status,progress,params_json,result_json,error,project_id,video_id,created_at,started_at,completed_at)
       VALUES (@id,@type,@status,@progress,@params_json,@result_json,@error,@project_id,@video_id,@created_at,@started_at,@completed_at)`
    ).run(row)
    return mapJob(row)
  },
  get(id: Id): Job | null {
    const r = db().prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined
    return r ? mapJob(r) : null
  },
  list(opts: { status?: string; limit?: number } = {}): Job[] {
    let sql = 'SELECT * FROM jobs'
    const args: unknown[] = []
    if (opts.status) { sql += ' WHERE status = ?'; args.push(opts.status) }
    sql += ' ORDER BY created_at DESC LIMIT ?'
    args.push(opts.limit ?? 200)
    return (db().prepare(sql).all(...args) as JobRow[]).map(mapJob)
  },
  setStatus(id: Id, status: JobStatus, extra?: { error?: string; result?: Record<string, unknown> }): void {
    const startedPatch = status === 'running' ? ', started_at = COALESCE(started_at, ?)' : ''
    const completedPatch = (status === 'done' || status === 'error' || status === 'cancelled') ? ', completed_at = ?' : ''
    const args: unknown[] = [
      status,
      extra?.error ?? null,
      extra?.result ? JSON.stringify(extra.result) : null
    ]
    if (startedPatch) args.push(now())
    if (completedPatch) args.push(now())
    args.push(id)
    db().prepare(
      `UPDATE jobs SET status = ?, error = ?, result_json = ?${startedPatch}${completedPatch} WHERE id = ?`
    ).run(...args)
  },
  setProgress(id: Id, progress: number): void {
    db().prepare('UPDATE jobs SET progress = ? WHERE id = ?').run(progress, id)
  },
  appendLog(line: JobLogLine): void {
    db().prepare('INSERT INTO job_logs (job_id, at, level, message) VALUES (?, ?, ?, ?)')
      .run(line.jobId, line.at, line.level, line.message)
  },
  logs(id: Id, sinceAt?: number): JobLogLine[] {
    const rows = db().prepare(
      'SELECT job_id, at, level, message FROM job_logs WHERE job_id = ? AND at >= ? ORDER BY at ASC'
    ).all(id, sinceAt ?? 0) as Array<{ job_id: string; at: number; level: string; message: string }>
    return rows.map(r => ({ jobId: r.job_id, at: r.at, level: r.level as JobLogLine['level'], message: r.message }))
  }
}

// ---------- profiles ----------
interface ProfileRow {
  id: string; name: string; game: string; description: string | null
  config_json: string; builtin: number
}
const mapProfile = (r: ProfileRow): Profile => ({
  id: r.id, name: r.name, game: r.game, description: r.description,
  config: JSON.parse(r.config_json), builtin: r.builtin === 1
})

export const Profiles = {
  list(): Profile[] {
    return (db().prepare('SELECT * FROM profiles ORDER BY name').all() as ProfileRow[]).map(mapProfile)
  },
  get(id: Id): Profile | null {
    const r = db().prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined
    return r ? mapProfile(r) : null
  },
  create(input: Omit<Profile, 'id'>): Profile {
    const row: ProfileRow = {
      id: ids.profile(), name: input.name, game: input.game,
      description: input.description, config_json: JSON.stringify(input.config),
      builtin: input.builtin ? 1 : 0
    }
    db().prepare(
      `INSERT INTO profiles (id,name,game,description,config_json,builtin)
       VALUES (@id,@name,@game,@description,@config_json,@builtin)`
    ).run(row)
    return mapProfile(row)
  },
  upsertBuiltin(input: Omit<Profile, 'id'> & { id: Id }): Profile {
    db().prepare(
      `INSERT INTO profiles (id,name,game,description,config_json,builtin) VALUES (?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, game=excluded.game, description=excluded.description, config_json=excluded.config_json, builtin=1`
    ).run(input.id, input.name, input.game, input.description, JSON.stringify(input.config))
    return Profiles.get(input.id)!
  },
  update(id: Id, patch: Partial<Profile>): Profile {
    const cur = Profiles.get(id); if (!cur) throw new Error(`profile not found: ${id}`)
    if (cur.builtin) throw new Error('built-in profiles cannot be edited; duplicate first')
    const next = { ...cur, ...patch }
    db().prepare('UPDATE profiles SET name=?, game=?, description=?, config_json=? WHERE id=?')
      .run(next.name, next.game, next.description, JSON.stringify(next.config), id)
    return next
  },
  delete(id: Id): void {
    const cur = Profiles.get(id); if (!cur) return
    if (cur.builtin) throw new Error('built-in profiles cannot be deleted')
    db().prepare('DELETE FROM profiles WHERE id = ?').run(id)
  }
}

// ---------- settings ----------
export const SettingsRepo = {
  getRaw(key: string): unknown {
    const r = db().prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as { value_json: string } | undefined
    return r ? JSON.parse(r.value_json) : undefined
  },
  setRaw(key: string, value: unknown): void {
    db().prepare(
      `INSERT INTO settings (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
    ).run(key, JSON.stringify(value))
  }
}

// ---------- mcp tokens ----------
export const McpTokens = {
  insert(hash: string, label: string | null): void {
    db().prepare('INSERT INTO mcp_tokens (token_hash, label, created_at) VALUES (?, ?, ?)')
      .run(hash, label, now())
  },
  isValid(hash: string): boolean {
    const r = db().prepare('SELECT id FROM mcp_tokens WHERE token_hash = ? AND revoked_at IS NULL').get(hash)
    return !!r
  },
  revokeAll(): void {
    db().prepare('UPDATE mcp_tokens SET revoked_at = ? WHERE revoked_at IS NULL').run(now())
  }
}

// ---------- feedback ----------
interface FeedbackRow {
  id: string; event_id: string; video_id: string; profile_id: string | null
  source: string; label: number; peak_correction_sec: number | null
  note: string | null; created_at: number
}
const mapFeedback = (r: FeedbackRow): EventFeedback => ({
  id: r.id, eventId: r.event_id, videoId: r.video_id, profileId: r.profile_id,
  source: r.source as FeedbackSource,
  label: r.label as FeedbackLabel,
  peakCorrectionSec: r.peak_correction_sec,
  note: r.note, createdAt: r.created_at
})

export const Feedback = {
  upsert(input: {
    eventId: Id; videoId: Id; profileId?: Id | null
    source: FeedbackSource; label: FeedbackLabel
    peakCorrectionSec?: number | null; note?: string | null
  }): EventFeedback {
    const row: FeedbackRow = {
      id: ids.feedback(),
      event_id: input.eventId,
      video_id: input.videoId,
      profile_id: input.profileId ?? null,
      source: input.source,
      label: input.label,
      peak_correction_sec: input.peakCorrectionSec ?? null,
      note: input.note ?? null,
      created_at: now()
    }
    db().prepare(
      `INSERT INTO event_feedback (id,event_id,video_id,profile_id,source,label,peak_correction_sec,note,created_at)
       VALUES (@id,@event_id,@video_id,@profile_id,@source,@label,@peak_correction_sec,@note,@created_at)
       ON CONFLICT(event_id, source) DO UPDATE SET
         label = excluded.label,
         peak_correction_sec = excluded.peak_correction_sec,
         note = excluded.note,
         created_at = excluded.created_at,
         profile_id = excluded.profile_id`
    ).run(row)
    // Return the current stored row (may differ from `row` on conflict)
    const stored = db().prepare('SELECT * FROM event_feedback WHERE event_id = ? AND source = ?')
      .get(input.eventId, input.source) as FeedbackRow
    return mapFeedback(stored)
  },
  delete(eventId: Id, source: FeedbackSource): void {
    db().prepare('DELETE FROM event_feedback WHERE event_id = ? AND source = ?').run(eventId, source)
  },
  byEvent(eventId: Id): EventFeedback[] {
    return (db().prepare('SELECT * FROM event_feedback WHERE event_id = ? ORDER BY created_at DESC').all(eventId) as FeedbackRow[]).map(mapFeedback)
  },
  list(opts: { videoId?: Id; profileId?: Id; since?: number; label?: FeedbackLabel } = {}): EventFeedback[] {
    let sql = 'SELECT * FROM event_feedback WHERE 1=1'
    const args: unknown[] = []
    if (opts.videoId) { sql += ' AND video_id = ?'; args.push(opts.videoId) }
    if (opts.profileId) { sql += ' AND profile_id = ?'; args.push(opts.profileId) }
    if (typeof opts.since === 'number') { sql += ' AND created_at >= ?'; args.push(opts.since) }
    if (typeof opts.label === 'number') { sql += ' AND label = ?'; args.push(opts.label) }
    sql += ' ORDER BY created_at DESC'
    return (db().prepare(sql).all(...args) as FeedbackRow[]).map(mapFeedback)
  },
  /** Latest explicit rating for an event (if any). Explicit sources only — ignores implicit. */
  explicitForEvent(eventId: Id): EventFeedback | null {
    const r = db().prepare(
      `SELECT * FROM event_feedback WHERE event_id = ? AND source IN ('explicit_up','explicit_down')
       ORDER BY created_at DESC LIMIT 1`
    ).get(eventId) as FeedbackRow | undefined
    return r ? mapFeedback(r) : null
  }
}

// ---------- event_interactions ----------
interface InteractionRow {
  event_id: string
  last_seen_at: number | null
  last_played_at: number | null
  last_clipped_at: number | null
}
const mapInteraction = (r: InteractionRow): EventInteraction => ({
  eventId: r.event_id,
  lastSeenAt: r.last_seen_at,
  lastPlayedAt: r.last_played_at,
  lastClippedAt: r.last_clipped_at
})

type InteractionField = 'last_seen_at' | 'last_played_at' | 'last_clipped_at'

export const Interactions = {
  record(eventId: Id, kind: 'seen' | 'played' | 'clipped'): void {
    const col: InteractionField =
      kind === 'seen' ? 'last_seen_at' :
      kind === 'played' ? 'last_played_at' :
      'last_clipped_at'
    const ts = now()
    // Column name from a fixed set, safe to interpolate.
    db().prepare(
      `INSERT INTO event_interactions (event_id, ${col}) VALUES (?, ?)
       ON CONFLICT(event_id) DO UPDATE SET ${col} = excluded.${col}`
    ).run(eventId, ts)
  },
  get(eventId: Id): EventInteraction | null {
    const r = db().prepare('SELECT * FROM event_interactions WHERE event_id = ?').get(eventId) as InteractionRow | undefined
    return r ? mapInteraction(r) : null
  },
  forVideo(videoId: Id): EventInteraction[] {
    const rows = db().prepare(
      `SELECT i.* FROM event_interactions i JOIN events e ON e.id = i.event_id WHERE e.video_id = ?`
    ).all(videoId) as InteractionRow[]
    return rows.map(mapInteraction)
  }
}

// ---------- golden events ----------
interface GoldenRow {
  id: string; video_id: string
  start_sec: number; end_sec: number
  label: string; category: string | null
  note: string | null; created_at: number
}
const mapGolden = (r: GoldenRow): GoldenEvent => ({
  id: r.id, videoId: r.video_id,
  startSec: r.start_sec, endSec: r.end_sec,
  label: r.label as GoldenEvent['label'],
  category: r.category as EventCategory | null,
  note: r.note, createdAt: r.created_at
})

export const Goldens = {
  create(input: Omit<GoldenEvent, 'id' | 'createdAt'>): GoldenEvent {
    const row: GoldenRow = {
      id: ids.golden(),
      video_id: input.videoId,
      start_sec: input.startSec,
      end_sec: input.endSec,
      label: input.label,
      category: input.category,
      note: input.note,
      created_at: now()
    }
    db().prepare(
      `INSERT INTO golden_events (id,video_id,start_sec,end_sec,label,category,note,created_at)
       VALUES (@id,@video_id,@start_sec,@end_sec,@label,@category,@note,@created_at)`
    ).run(row)
    return mapGolden(row)
  },
  delete(id: Id): void {
    db().prepare('DELETE FROM golden_events WHERE id = ?').run(id)
  },
  listByVideo(videoId: Id): GoldenEvent[] {
    return (db().prepare('SELECT * FROM golden_events WHERE video_id = ? ORDER BY start_sec ASC').all(videoId) as GoldenRow[]).map(mapGolden)
  }
}
