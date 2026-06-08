import type {
  Project,
  Video,
  DetectedEvent,
  Clip,
  ExportedClip,
  Job,
  JobLogLine,
  Profile,
  Settings,
  McpStatus,
  Id,
  EventFeedback,
  FeedbackLabel,
  GoldenEvent
} from './types'

/**
 * IPC contract between renderer and main. Every channel is request/response
 * via ipcRenderer.invoke except the "event:" channels which are push-only
 * from main to renderer via webContents.send.
 */
export interface ClippaApi {
  projects: {
    list(): Promise<Project[]>
    create(input: { name: string; game: string; profileId?: Id | null; notes?: string }): Promise<Project>
    get(id: Id): Promise<Project | null>
    update(id: Id, patch: Partial<Pick<Project, 'name' | 'notes' | 'profileId'>>): Promise<Project>
    delete(id: Id): Promise<void>
  }
  videos: {
    importUrl(input: { projectId: Id; url: string }): Promise<{ video: Video; jobId: Id }>
    list(projectId: Id): Promise<Video[]>
    get(id: Id): Promise<Video | null>
    startAnalysis(id: Id, opts?: { profileId?: Id }): Promise<{ runId: Id; jobs: Job[] }>
    rerunStage(id: Id, stage: string): Promise<{ jobId: Id }>
    streamPath(id: Id): Promise<string | null>
  }
  events: {
    list(videoId: Id, opts?: { category?: string; minScore?: number; q?: string }): Promise<DetectedEvent[]>
    get(id: Id): Promise<DetectedEvent | null>
  }
  clips: {
    create(input: { videoId: Id; eventId?: Id | null; startSec: number; endSec: number; title: string }): Promise<Clip>
    update(id: Id, patch: Partial<Pick<Clip, 'startSec' | 'endSec' | 'title' | 'notes'>>): Promise<Clip>
    delete(id: Id): Promise<void>
    list(videoId: Id): Promise<Clip[]>
    export(ids: Id[], opts?: { preset?: string; dir?: string }): Promise<{ jobIds: Id[] }>
  }
  exports: {
    list(projectId?: Id): Promise<ExportedClip[]>
    listByClip(clipId: Id): Promise<ExportedClip[]>
    streamPath(id: Id): Promise<string | null>
    revealInFolder(id: Id): Promise<void>
  }
  jobs: {
    list(opts?: { status?: string; limit?: number }): Promise<Job[]>
    get(id: Id): Promise<Job | null>
    cancel(id: Id): Promise<void>
    logs(id: Id, sinceAt?: number): Promise<JobLogLine[]>
  }
  profiles: {
    list(): Promise<Profile[]>
    get(id: Id): Promise<Profile | null>
    create(input: Omit<Profile, 'id' | 'builtin'>): Promise<Profile>
    update(id: Id, patch: Partial<Profile>): Promise<Profile>
    delete(id: Id): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
  }
  mcp: {
    status(): Promise<McpStatus>
    start(): Promise<McpStatus>
    stop(): Promise<McpStatus>
    rotateToken(): Promise<{ token: string }>
  }
  feedback: {
    rate(eventId: Id, label: FeedbackLabel, note?: string): Promise<EventFeedback>
    clear(eventId: Id): Promise<void>
    listByEvent(eventId: Id): Promise<EventFeedback[]>
    listByVideo(videoId: Id): Promise<EventFeedback[]>
    markSessionSkips(videoId: Id, topEventIds: Id[]): Promise<{ marked: number }>
  }
  eval: {
    goldensForVideo(videoId: Id): Promise<GoldenEvent[]>
    addGolden(input: Omit<GoldenEvent, 'id' | 'createdAt'>): Promise<GoldenEvent>
    deleteGolden(id: Id): Promise<void>
    runForVideo(videoId: Id): Promise<unknown>
  }
  system: {
    chooseDirectory(): Promise<string | null>
    openPath(path: string): Promise<void>
    revealInFolder(path: string): Promise<void>
  }
  /** Subscribe to push events from main. Returns an unsubscribe function. */
  on<K extends keyof ClippaEvents>(channel: K, handler: (payload: ClippaEvents[K]) => void): () => void
}

export interface ClippaEvents {
  'job:progress': { jobId: Id; status: string; progress: number }
  'job:log': JobLogLine
  'job:done': { jobId: Id }
  'job:error': { jobId: Id; error: string }
  'video:updated': { videoId: Id }
  'events:updated': { videoId: Id }
  'clips:updated': { videoId: Id }
  'exports:updated': { projectId: Id | null }
  'feedback:updated': { videoId: Id }
  'mcp:status': McpStatus
}

export const IPC_CHANNELS = {
  invoke: 'clippa:invoke',
  event: 'clippa:event'
} as const

/** Method paths shaped as "namespace.method" used by the single invoke channel. */
export type InvokeMethod =
  | `projects.${keyof ClippaApi['projects'] & string}`
  | `videos.${keyof ClippaApi['videos'] & string}`
  | `events.${keyof ClippaApi['events'] & string}`
  | `clips.${keyof ClippaApi['clips'] & string}`
  | `exports.${keyof ClippaApi['exports'] & string}`
  | `jobs.${keyof ClippaApi['jobs'] & string}`
  | `profiles.${keyof ClippaApi['profiles'] & string}`
  | `settings.${keyof ClippaApi['settings'] & string}`
  | `mcp.${keyof ClippaApi['mcp'] & string}`
  | `feedback.${keyof ClippaApi['feedback'] & string}`
  | `eval.${keyof ClippaApi['eval'] & string}`
  | `system.${keyof ClippaApi['system'] & string}`
