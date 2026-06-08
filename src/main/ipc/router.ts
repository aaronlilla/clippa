import { BrowserWindow, ipcMain, dialog, shell } from 'electron'
import { IPC_CHANNELS, type InvokeMethod } from '@shared/ipc'
import { Projects, Videos, Events, Exports, Jobs, Profiles, Feedback, Goldens } from '../db/repo'
import { importUrl, startAnalysis, rerunStage } from '../services/videos'
import { createClip, updateClipBounds, deleteClip, listClips, exportClips } from '../services/clips'
import { rateEvent, clearRating, markSessionSkips } from '../services/feedback'
import { evalVideo } from '../eval/run'
import { getSettings, updateSettings } from '../services/settings'
import { cancel } from '../jobs/queue'
import { bus } from '../jobs/bus'
import { mcpStatus, startMcp, stopMcp, rotateMcpToken } from '../mcp/controller'
import { logger } from '../util/log'
import type { ClippaEvents } from '@shared/ipc'

const log = logger('ipc')

type Handler = (args: unknown) => unknown | Promise<unknown>

const handlers: Record<InvokeMethod, Handler> = {
  // projects
  'projects.list': () => Projects.list(),
  'projects.create': (a) => Projects.create(a as Parameters<typeof Projects.create>[0]),
  'projects.get': (a) => Projects.get((a as { id: string }).id),
  'projects.update': (a) => {
    const { id, patch } = a as { id: string; patch: Parameters<typeof Projects.update>[1] }
    return Projects.update(id, patch)
  },
  'projects.delete': (a) => { Projects.delete((a as { id: string }).id); return null },

  // videos
  'videos.importUrl': (a) => importUrl(a as { projectId: string; url: string }),
  'videos.list': (a) => Videos.listByProject((a as { projectId: string }).projectId),
  'videos.get': (a) => Videos.get((a as { id: string }).id),
  'videos.startAnalysis': (a) => {
    const { id, opts } = a as { id: string; opts?: { profileId?: string } }
    return startAnalysis(id, opts)
  },
  'videos.rerunStage': (a) => rerunStage((a as { id: string; stage: string }).id, (a as { stage: string }).stage),
  'videos.streamPath': (a) => {
    const id = (a as { id: string }).id
    const v = Videos.get(id)
    return v?.localPath ? `clippa-media://local/video/${id}` : null
  },

  // events
  'events.list': (a) => {
    const { videoId, opts } = a as { videoId: string; opts?: Parameters<typeof Events.list>[1] }
    return Events.list(videoId, opts)
  },
  'events.get': (a) => Events.get((a as { id: string }).id),

  // clips
  'clips.create': (a) => createClip(a as Parameters<typeof createClip>[0]),
  'clips.update': (a) => {
    const { id, patch } = a as { id: string; patch: Parameters<typeof updateClipBounds>[1] }
    return updateClipBounds(id, patch)
  },
  'clips.delete': (a) => { deleteClip((a as { id: string }).id); return null },
  'clips.list': (a) => listClips((a as { videoId: string }).videoId),
  'clips.export': (a) => {
    const { ids, opts } = a as { ids: string[]; opts?: { preset?: string; dir?: string } }
    return exportClips(ids, opts)
  },

  // exports
  'exports.list': (a) => Exports.list((a as { projectId?: string }).projectId),
  'exports.listByClip': (a) => {
    const clipId = (a as { clipId: string }).clipId
    return Exports.list().filter(e => e.clipId === clipId)
  },
  'exports.streamPath': (a) => {
    const id = (a as { id: string }).id
    const e = Exports.get(id)
    return e ? `clippa-media://local/export/${id}` : null
  },
  'exports.revealInFolder': (a) => {
    const e = Exports.get((a as { id: string }).id)
    if (e) shell.showItemInFolder(e.path)
    return null
  },

  // jobs
  'jobs.list': (a) => Jobs.list(a as Parameters<typeof Jobs.list>[0]),
  'jobs.get': (a) => Jobs.get((a as { id: string }).id),
  'jobs.cancel': (a) => { cancel((a as { id: string }).id); return null },
  'jobs.logs': (a) => {
    const { id, sinceAt } = a as { id: string; sinceAt?: number }
    return Jobs.logs(id, sinceAt)
  },

  // profiles
  'profiles.list': () => Profiles.list(),
  'profiles.get': (a) => Profiles.get((a as { id: string }).id),
  'profiles.create': (a) => Profiles.create({ ...(a as Parameters<typeof Profiles.create>[0]), builtin: false }),
  'profiles.update': (a) => {
    const { id, patch } = a as { id: string; patch: Parameters<typeof Profiles.update>[1] }
    return Profiles.update(id, patch)
  },
  'profiles.delete': (a) => { Profiles.delete((a as { id: string }).id); return null },

  // settings
  'settings.get': () => getSettings(),
  'settings.update': (a) => updateSettings((a as { patch: Parameters<typeof updateSettings>[0] }).patch),

  // mcp
  'mcp.status': () => mcpStatus(),
  'mcp.start': async () => (await startMcp(), mcpStatus()),
  'mcp.stop': async () => (await stopMcp(), mcpStatus()),
  'mcp.rotateToken': () => rotateMcpToken(),

  // feedback
  'feedback.rate': (a) => {
    const { eventId, label, note } = a as { eventId: string; label: -1 | 0 | 1; note?: string }
    return rateEvent(eventId, label, { note })
  },
  'feedback.clear': (a) => { clearRating((a as { eventId: string }).eventId); return null },
  'feedback.listByEvent': (a) => Feedback.byEvent((a as { eventId: string }).eventId),
  'feedback.listByVideo': (a) => Feedback.list({ videoId: (a as { videoId: string }).videoId }),
  'feedback.markSessionSkips': (a) => {
    const { videoId, topEventIds } = a as { videoId: string; topEventIds: string[] }
    return markSessionSkips(videoId, topEventIds)
  },

  // eval
  'eval.goldensForVideo': (a) => Goldens.listByVideo((a as { videoId: string }).videoId),
  'eval.addGolden': (a) => Goldens.create(a as Parameters<typeof Goldens.create>[0]),
  'eval.deleteGolden': (a) => { Goldens.delete((a as { id: string }).id); return null },
  'eval.runForVideo': (a) => evalVideo((a as { videoId: string }).videoId),

  // system
  'system.chooseDirectory': async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0] ?? null
  },
  'system.openPath': async (a) => { await shell.openPath((a as { path: string }).path); return null },
  'system.revealInFolder': (a) => { shell.showItemInFolder((a as { path: string }).path); return null }
}

export function installIpcRouter(): void {
  ipcMain.handle(IPC_CHANNELS.invoke, async (_e, method: InvokeMethod, args: unknown) => {
    const handler = handlers[method]
    if (!handler) throw new Error(`unknown method: ${method}`)
    try {
      return await handler(args)
    } catch (err) {
      log.error('handler error', { method, err: (err as Error).message })
      throw err
    }
  })

  // Push events
  const forward = <K extends keyof ClippaEvents>(channel: K) => (payload: ClippaEvents[K]) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.event, channel, payload)
    }
  }
  bus.onT('job:progress', forward('job:progress'))
  bus.onT('job:log', forward('job:log'))
  bus.onT('job:done', forward('job:done'))
  bus.onT('job:error', forward('job:error'))
  bus.onT('video:updated', forward('video:updated'))
  bus.onT('events:updated', forward('events:updated'))
  bus.onT('clips:updated', forward('clips:updated'))
  bus.onT('exports:updated', forward('exports:updated'))
  bus.onT('feedback:updated', forward('feedback:updated'))
  bus.onT('mcp:status', forward('mcp:status'))
}
