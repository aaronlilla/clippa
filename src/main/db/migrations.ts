import type { Database as Db } from 'better-sqlite3'
import { logger } from '../util/log'

const log = logger('db:migrate')

interface Migration {
  id: number
  name: string
  up: string
}

const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'initial',
    up: `
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        game TEXT NOT NULL DEFAULT 'wow',
        profile_id TEXT,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE videos (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_url TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        title TEXT,
        channel TEXT,
        duration_sec REAL,
        width INTEGER,
        height INTEGER,
        fps REAL,
        local_path TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_videos_project ON videos(project_id);

      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        path TEXT NOT NULL,
        size_bytes INTEGER,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_assets_video ON assets(video_id);
      CREATE INDEX idx_assets_kind ON assets(video_id, kind);

      CREATE TABLE analysis_runs (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        profile_id TEXT,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        status TEXT NOT NULL,
        stage_status_json TEXT NOT NULL DEFAULT '{}',
        error TEXT
      );
      CREATE INDEX idx_runs_video ON analysis_runs(video_id);

      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        start_sec REAL NOT NULL,
        peak_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        score REAL NOT NULL,
        signals_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_events_video ON events(video_id);
      CREATE INDEX idx_events_score ON events(video_id, score DESC);

      CREATE TABLE clips (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        start_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_clips_video ON clips(video_id);

      CREATE TABLE exports (
        id TEXT PRIMARY KEY,
        clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        format TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        size_bytes INTEGER,
        preset TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_exports_clip ON exports(clip_id);

      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        params_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        error TEXT,
        project_id TEXT,
        video_id TEXT,
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        completed_at INTEGER
      );
      CREATE INDEX idx_jobs_status ON jobs(status);
      CREATE INDEX idx_jobs_video ON jobs(video_id);

      CREATE TABLE job_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        at INTEGER NOT NULL,
        level TEXT NOT NULL,
        message TEXT NOT NULL
      );
      CREATE INDEX idx_joblogs_job ON job_logs(job_id, at);

      CREATE TABLE profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        game TEXT NOT NULL,
        description TEXT,
        config_json TEXT NOT NULL,
        builtin INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE mcp_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
    `
  },
  {
    id: 2,
    name: 'feedback_and_goldens',
    up: `
      CREATE TABLE event_feedback (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        video_id TEXT NOT NULL,
        profile_id TEXT,
        source TEXT NOT NULL,
        label INTEGER NOT NULL,
        peak_correction_sec REAL,
        note TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE(event_id, source)
      );
      CREATE INDEX idx_feedback_video ON event_feedback(video_id);
      CREATE INDEX idx_feedback_label ON event_feedback(label, created_at);

      CREATE TABLE event_interactions (
        event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
        last_seen_at INTEGER,
        last_played_at INTEGER,
        last_clipped_at INTEGER
      );

      CREATE TABLE golden_events (
        id TEXT PRIMARY KEY,
        video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        start_sec REAL NOT NULL,
        end_sec REAL NOT NULL,
        label TEXT NOT NULL,
        category TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_golden_video ON golden_events(video_id);
    `
  }
]

export function runMigrations(d: Db): void {
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`)
  const applied = new Set(
    d.prepare('SELECT id FROM schema_migrations').all().map((r: unknown) => (r as { id: number }).id)
  )
  const insert = d.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)')
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue
    log.info('applying migration', { id: m.id, name: m.name })
    const tx = d.transaction(() => {
      d.exec(m.up)
      insert.run(m.id, m.name, Date.now())
    })
    tx()
  }
}
