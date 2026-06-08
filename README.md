# Clippa

Local-first desktop app for analyzing Twitch VODs, detecting interesting events, reviewing them on a timeline, and exporting clips. Exposes a **local MCP server** so external agents on the user's machine can drive the whole workflow programmatically.

No master server, no required cloud backend, no mandatory account system.

---

## Architecture at a glance

```
┌─────────────── Electron Main (trusted) ────────────────┐
│  IPC router ◄────────── preload (contextBridge) ◄──── Renderer (React)
│  Job queue (SQLite-backed)                              │
│  Pipeline handlers (yt-dlp, ffmpeg, ffprobe)            │
│  SQLite (better-sqlite3) + migrations                   │
│  MCP server ── Streamable HTTP (127.0.0.1) + stdio bridge
└────────────────────────────────────────────────────────┘
```

**Processes**
- **Main** — filesystem, DB, child-process spawning, job scheduler, MCP server. All privileged work lives here.
- **Preload** — narrow `window.clippa` typed bridge over a single `ipcRenderer.invoke` channel. No `nodeIntegration` in renderer.
- **Renderer** — React + Tailwind UI. Pure presentation; every action goes through the bridge.

**Directories**
```
src/
├── main/          # Electron main
│   ├── db/        # better-sqlite3 + migrations + repos
│   ├── jobs/      # queue, event bus
│   ├── pipeline/  # per-stage handlers (download, probe, audio, ...)
│   ├── mcp/       # local MCP server, HTTP transport, stdio bridge
│   ├── services/  # domain services (settings, videos, clips)
│   ├── ipc/       # router
│   ├── profiles/  # seeded built-in analysis profiles
│   └── util/      # paths, logger, ids
├── preload/       # contextBridge, window.clippa
├── renderer/      # React app
│   ├── views/     # Projects, Project, Video, Jobs, Settings
│   └── components/ Timeline, VideoPlayer, Shell
└── shared/        # types + IPC contract (imported by all three processes)
```

---

## Pipeline stages

Each stage is a registered job handler. Each reads/writes only via the DB + asset store so any single stage can be re-run.

```
ingest → download → probe → audio_extract → frame_sample → scene_detect
                                          └→ transcribe (stub) ─┐
                                                                ├→ signal_score → event_build
                                          └→ ocr (stub) ────────┘
                                                                             └→ export_clip (on demand)
```

- `download` — `yt-dlp` into `<userData>/media/<videoId>/source.{mp4,mkv,…}`, writes a `video` asset.
- `probe` — `ffprobe` to populate duration / resolution / fps.
- `audio_extract` — mono 16 kHz WAV for downstream signal work.
- `frame_sample` — 1 fps thumbnails for visual/OCR/scrubbing.
- `scene_detect` — `ffmpeg` scene filter → per-second cut list.
- `transcribe` / `ocr` — Phase 1 stubs. Pluggable provider slots so whisper.cpp / Tesseract / cloud providers can be wired in.
- `signal_score` — fuses audio RMS z-scores + scene cuts + transcript/OCR keywords into a per-second signal timeline.
- `event_build` — groups high-signal seconds into windows, classifies, scores with the active profile, writes `events`.
- `export_clip` — `ffmpeg` cut with preset (`source | web_720p | web_1080p | shorts`).

---

## Data model (SQLite)

`projects → videos → assets | analysis_runs → events | clips → exports`

Plus `jobs`, `job_logs`, `profiles`, `settings`, `mcp_tokens`.

See `src/main/db/migrations.ts` for the full schema and `src/shared/types.ts` for the TypeScript shapes.

---

## MCP server

Clippa exposes a full agent control surface. Default:
- **Transport:** Streamable HTTP, bound to `127.0.0.1:39127`
- **Endpoint:** `http://127.0.0.1:39127/mcp`
- **Auth:** `Authorization: Bearer <token>` — token generated at first run, rotate from Settings.
- **Stdio bridge:** `npm run mcp:stdio` launches a stdio MCP server that relays to the HTTP endpoint using `CLIPPA_MCP_TOKEN`. This lets editors/agents that only speak stdio still drive Clippa.

### Tools

Project & video ops: `list_projects`, `create_project`, `get_project`, `delete_project`, `import_vod_url`, `list_videos`, `get_video`, `start_analysis`, `rerun_analysis_stage`.

Events: `list_events`, `get_event`, `search_events`.

Clips & exports: `create_clip`, `update_clip_bounds`, `delete_clip`, `list_clips`, `export_clip`, `export_clips`, `list_exports`.

Jobs: `list_jobs`, `get_job`, `get_job_logs`.

Profiles & settings: `list_profiles`, `set_active_profile`, `get_settings`, `update_settings`.

### Resources

```
clippa://projects
clippa://project/{id}
clippa://video/{id}
clippa://video/{id}/events
clippa://video/{id}/clips
clippa://video/{id}/transcript
clippa://job/{id}/log
clippa://exports
```

---

## Running

Prereqs:
- Node 20+
- `yt-dlp` on PATH (or set in Settings). `ffmpeg` is bundled via `ffmpeg-static`.

```bash
npm install
npm run dev        # launches the Electron app with HMR
npm run build      # production build
npm run dist       # build a platform installer via electron-builder
```

On first launch the app:
1. Creates the SQLite DB in `app.getPath('userData')`.
2. Seeds two built-in profiles (`WoW — Generic Highlights`, `WoW — Mythic+`).
3. Generates an MCP bearer token and starts the local MCP server.

---

## Security posture

- Renderer runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` (required for preload require), and has **no direct FS, spawn, or network capabilities** — everything crosses the typed IPC boundary.
- External processes (`yt-dlp`, `ffmpeg`, `ffprobe`) are invoked via `execa` with **explicit argument arrays**; never a shell-interpolated string.
- CSP on the renderer permits only `self` + the `clippa-media://` custom protocol for local video playback. `file://` is never exposed.
- MCP server binds `127.0.0.1` by default; requires a bearer token. Tokens stored hashed in `mcp_tokens`; rotation revokes all prior tokens atomically.
- Jobs can be cancelled; long-running work is persisted so the UI survives crashes.

---

## Extensibility

- **New game support:** add a profile with tuned keywords/weights. `event_build.classify()` can be replaced per-game without touching the orchestration.
- **New detectors:** append to `signal_score` (or a new stage) — just push `EventSignal` values into the per-second timeline asset. The event-build merge logic is detector-agnostic.
- **Transcription / OCR providers:** replace the stubs in `src/main/pipeline/transcribe.ts` / `ocr.ts`. The asset format is stable so consumers don't change.
- **New export presets:** add a case to `presetArgs()` in `src/main/pipeline/export.ts`.

---

## Roadmap past Phase 1

- Real transcription (whisper.cpp / whisper-node) + per-segment keyword scoring
- Real OCR (Tesseract) against the `frames_dir` asset
- Waveform overlay on the timeline (sourced from `audio` asset)
- Combat-log / WarcraftLogs addon ingestion as an alternative signal source
- Subtitle burn-in for shorts preset
- Per-project override profiles + custom keywords
- Signed update channel via `electron-updater`
