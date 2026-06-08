import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type InvokeMethod, type ClippaEvents } from '@shared/ipc'

const invoke = <T>(method: InvokeMethod, args: unknown = {}): Promise<T> =>
  ipcRenderer.invoke(IPC_CHANNELS.invoke, method, args) as Promise<T>

const on = <K extends keyof ClippaEvents>(
  channel: K,
  handler: (payload: ClippaEvents[K]) => void
): (() => void) => {
  const listener = (_e: unknown, ch: K, payload: ClippaEvents[K]): void => {
    if (ch === channel) handler(payload)
  }
  ipcRenderer.on(IPC_CHANNELS.event, listener as never)
  return () => ipcRenderer.removeListener(IPC_CHANNELS.event, listener as never)
}

const api = {
  projects: {
    list: () => invoke('projects.list'),
    create: (input: unknown) => invoke('projects.create', input),
    get: (id: string) => invoke('projects.get', { id }),
    update: (id: string, patch: unknown) => invoke('projects.update', { id, patch }),
    delete: (id: string) => invoke('projects.delete', { id })
  },
  videos: {
    importUrl: (input: unknown) => invoke('videos.importUrl', input),
    list: (projectId: string) => invoke('videos.list', { projectId }),
    get: (id: string) => invoke('videos.get', { id }),
    startAnalysis: (id: string, opts?: unknown) => invoke('videos.startAnalysis', { id, opts }),
    rerunStage: (id: string, stage: string) => invoke('videos.rerunStage', { id, stage }),
    streamPath: (id: string) => invoke('videos.streamPath', { id })
  },
  events: {
    list: (videoId: string, opts?: unknown) => invoke('events.list', { videoId, opts }),
    get: (id: string) => invoke('events.get', { id })
  },
  clips: {
    create: (input: unknown) => invoke('clips.create', input),
    update: (id: string, patch: unknown) => invoke('clips.update', { id, patch }),
    delete: (id: string) => invoke('clips.delete', { id }),
    list: (videoId: string) => invoke('clips.list', { videoId }),
    export: (ids: string[], opts?: unknown) => invoke('clips.export', { ids, opts })
  },
  exports: {
    list: (projectId?: string) => invoke('exports.list', { projectId }),
    listByClip: (clipId: string) => invoke('exports.listByClip', { clipId }),
    streamPath: (id: string) => invoke('exports.streamPath', { id }),
    revealInFolder: (id: string) => invoke('exports.revealInFolder', { id })
  },
  jobs: {
    list: (opts?: unknown) => invoke('jobs.list', opts),
    get: (id: string) => invoke('jobs.get', { id }),
    cancel: (id: string) => invoke('jobs.cancel', { id }),
    logs: (id: string, sinceAt?: number) => invoke('jobs.logs', { id, sinceAt })
  },
  profiles: {
    list: () => invoke('profiles.list'),
    get: (id: string) => invoke('profiles.get', { id }),
    create: (input: unknown) => invoke('profiles.create', input),
    update: (id: string, patch: unknown) => invoke('profiles.update', { id, patch }),
    delete: (id: string) => invoke('profiles.delete', { id })
  },
  settings: {
    get: () => invoke('settings.get'),
    update: (patch: unknown) => invoke('settings.update', { patch })
  },
  mcp: {
    status: () => invoke('mcp.status'),
    start: () => invoke('mcp.start'),
    stop: () => invoke('mcp.stop'),
    rotateToken: () => invoke('mcp.rotateToken')
  },
  feedback: {
    rate: (eventId: string, label: -1 | 0 | 1, note?: string) => invoke('feedback.rate', { eventId, label, note }),
    clear: (eventId: string) => invoke('feedback.clear', { eventId }),
    listByEvent: (eventId: string) => invoke('feedback.listByEvent', { eventId }),
    listByVideo: (videoId: string) => invoke('feedback.listByVideo', { videoId }),
    markSessionSkips: (videoId: string, topEventIds: string[]) =>
      invoke('feedback.markSessionSkips', { videoId, topEventIds })
  },
  eval: {
    goldensForVideo: (videoId: string) => invoke('eval.goldensForVideo', { videoId }),
    addGolden: (input: unknown) => invoke('eval.addGolden', input),
    deleteGolden: (id: string) => invoke('eval.deleteGolden', { id }),
    runForVideo: (videoId: string) => invoke('eval.runForVideo', { videoId })
  },
  system: {
    chooseDirectory: () => invoke('system.chooseDirectory'),
    openPath: (path: string) => invoke('system.openPath', { path }),
    revealInFolder: (path: string) => invoke('system.revealInFolder', { path })
  },
  on
}

contextBridge.exposeInMainWorld('clippa', api)

export type ClippaApiShape = typeof api
