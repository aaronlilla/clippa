export type Id = string

export type JobStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled'

export type JobType =
  | 'ingest'
  | 'download'
  | 'probe'
  | 'audio_extract'
  | 'frame_sample'
  | 'transcribe'
  | 'ocr'
  | 'scene_detect'
  | 'signal_score'
  | 'event_build'
  | 'rank'
  | 'export_clip'

export type PipelineStage = Exclude<JobType, 'export_clip'>

export interface Project {
  id: Id
  name: string
  game: string
  profileId: Id | null
  createdAt: number
  updatedAt: number
  notes: string | null
}

export interface Video {
  id: Id
  projectId: Id
  sourceUrl: string
  sourceKind: 'twitch_vod' | 'local_file' | 'other'
  title: string | null
  channel: string | null
  durationSec: number | null
  width: number | null
  height: number | null
  fps: number | null
  localPath: string | null
  createdAt: number
}

export type AssetKind =
  | 'video'
  | 'audio'
  | 'frames_dir'
  | 'transcript'
  | 'ocr'
  | 'scene_cuts'
  | 'signals'
  | 'thumbnail'

export interface Asset {
  id: Id
  videoId: Id
  kind: AssetKind
  path: string
  sizeBytes: number | null
  meta: Record<string, unknown> | null
  createdAt: number
}

export interface AnalysisRun {
  id: Id
  videoId: Id
  profileId: Id | null
  startedAt: number
  completedAt: number | null
  status: 'running' | 'done' | 'error'
  stageStatus: Partial<Record<PipelineStage, JobStatus>>
  error: string | null
}

export type EventCategory =
  | 'boss_kill'
  | 'wipe'
  | 'near_wipe'
  | 'big_pull'
  | 'combat_spike'
  | 'loot'
  | 'achievement'
  | 'reaction'
  | 'laughter'
  | 'panic'
  | 'bug_or_strange'
  | 'pvp_play'
  | 'progression'
  | 'generic'

export interface EventSignal {
  kind: 'audio_rms' | 'audio_shout' | 'transcript_keyword' | 'ocr_keyword' | 'scene_cut' | 'visual_change' | 'custom'
  detector: string
  weight: number
  atSec: number
  detail: Record<string, unknown>
}

export interface DetectedEvent {
  id: Id
  videoId: Id
  runId: Id
  category: EventCategory
  title: string
  summary: string | null
  startSec: number
  peakSec: number
  endSec: number
  score: number
  signals: EventSignal[]
  createdAt: number
}

export interface Clip {
  id: Id
  videoId: Id
  eventId: Id | null
  title: string
  startSec: number
  endSec: number
  notes: string | null
  createdAt: number
  updatedAt: number
}

export interface ExportedClip {
  id: Id
  clipId: Id
  path: string
  format: string
  width: number | null
  height: number | null
  sizeBytes: number | null
  preset: string | null
  createdAt: number
}

export interface Job {
  id: Id
  type: JobType
  status: JobStatus
  progress: number
  params: Record<string, unknown>
  result: Record<string, unknown> | null
  error: string | null
  projectId: Id | null
  videoId: Id | null
  createdAt: number
  startedAt: number | null
  completedAt: number | null
}

export interface JobLogLine {
  jobId: Id
  at: number
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
}

export interface Profile {
  id: Id
  name: string
  game: string
  description: string | null
  config: ProfileConfig
  builtin: boolean
}

export interface ProfileConfig {
  audio: {
    rmsWindowSec: number
    rmsSpikeZ: number
    shoutFreqHzMin: number
    shoutFreqHzMax: number
  }
  transcript: {
    keywords: string[]
    keywordWeight: number
  }
  ocr: {
    keywords: string[]
    keywordWeight: number
  }
  scene: {
    minCutSpacingSec: number
    visualChangeThreshold: number
  }
  scoring: {
    categoryWeights: Partial<Record<EventCategory, number>>
    minScore: number
    mergeWindowSec: number
  }
  clip: {
    defaultLeadSec: number
    defaultTailSec: number
    minLenSec: number
    maxLenSec: number
  }
  /**
   * Per-signal kill-switches. When a kind is explicitly false, that signal
   * kind is skipped entirely during scoring (useful for noisy providers or
   * content types where a signal produces mostly false positives).
   * Absent / undefined / true = enabled.
   */
  signals?: {
    enabled?: Partial<Record<EventSignal['kind'], boolean>>
  }
}

export type FeedbackSource =
  | 'implicit_clip'
  | 'implicit_clip_adjusted'
  | 'implicit_export'
  | 'implicit_skip'
  | 'explicit_up'
  | 'explicit_down'
  | 'mcp'
  | 'llm'

export type FeedbackLabel = -1 | 0 | 1

export interface EventFeedback {
  id: Id
  eventId: Id
  videoId: Id
  profileId: Id | null
  source: FeedbackSource
  label: FeedbackLabel
  peakCorrectionSec: number | null
  note: string | null
  createdAt: number
}

export interface EventInteraction {
  eventId: Id
  lastSeenAt: number | null
  lastPlayedAt: number | null
  lastClippedAt: number | null
}

export interface GoldenEvent {
  id: Id
  videoId: Id
  startSec: number
  endSec: number
  label: 'positive' | 'negative'
  category: EventCategory | null
  note: string | null
  createdAt: number
}

export interface Settings {
  mediaDir: string
  exportDir: string
  ytDlpPath: string | null
  ffmpegPath: string | null
  /** Optional path to a whisper.cpp binary (e.g. whisper-cli.exe). When set, transcribe stage runs it against the extracted audio. */
  whisperCliPath: string | null
  /** Path to a whisper ggml model file (e.g. ggml-base.en.bin). Required when whisperCliPath is set. */
  whisperModelPath: string | null
  /** Run OCR via tesseract.js over sampled frames. Default true. */
  ocrEnabled: boolean
  /** Run OCR every N seconds of video (at the frames_dir fps). Default 5. */
  ocrEveryNSec: number
  mcp: {
    enabled: boolean
    host: '127.0.0.1' | '0.0.0.0'
    port: number
  }
  feedback: {
    implicitNegativesEnabled: boolean
    sessionIdleMinutes: number
  }
  activeProfileId: Id | null
}

export interface McpStatus {
  running: boolean
  host: string
  port: number
  tokenPreview: string | null
}
