import { Projects, Videos, Events, Clips, Exports, Jobs, Assets } from '../db/repo'
import { readFileSync, existsSync } from 'node:fs'

/**
 * MCP resources: read-only URIs an agent can subscribe to for structured state.
 *
 * URI scheme: clippa://<kind>[/<id>][/<sub>]
 *   clippa://projects                        -> all projects
 *   clippa://project/{id}                    -> project + videos summary
 *   clippa://video/{id}                      -> video metadata
 *   clippa://video/{id}/events               -> detected events
 *   clippa://video/{id}/transcript           -> transcript segments (if any)
 *   clippa://video/{id}/clips                -> clips for the video
 *   clippa://job/{id}/log                    -> job log lines
 *   clippa://exports                         -> all exports
 */

export function resources(): Array<{ uri: string; name: string; mimeType: string; description: string }> {
  const base = [
    { uri: 'clippa://projects', name: 'Projects', mimeType: 'application/json', description: 'All projects.' },
    { uri: 'clippa://exports', name: 'Exports', mimeType: 'application/json', description: 'All exported clips.' }
  ]
  // Also enumerate per-video resources so agents can discover them.
  for (const p of Projects.list()) {
    base.push({
      uri: `clippa://project/${p.id}`,
      name: `Project: ${p.name}`,
      mimeType: 'application/json',
      description: `Project ${p.name} with its videos.`
    })
    for (const v of Videos.listByProject(p.id)) {
      base.push({
        uri: `clippa://video/${v.id}/events`,
        name: `Events: ${v.title ?? v.id}`,
        mimeType: 'application/json',
        description: 'Detected events for this video.'
      })
      base.push({
        uri: `clippa://video/${v.id}/clips`,
        name: `Clips: ${v.title ?? v.id}`,
        mimeType: 'application/json',
        description: 'Clips defined for this video.'
      })
    }
  }
  return base
}

export async function readResource(uri: string): Promise<unknown> {
  const url = new URL(uri)
  if (url.protocol !== 'clippa:') throw new Error(`unsupported scheme: ${url.protocol}`)
  const host = url.host // "projects", "project", "video", "job", "exports"
  const parts = url.pathname.split('/').filter(Boolean)

  switch (host) {
    case 'projects': return Projects.list()
    case 'exports': return Exports.list()
    case 'project': {
      const [id] = parts
      if (!id) throw new Error('project id required')
      const project = Projects.get(id)
      if (!project) throw new Error('project not found')
      return { project, videos: Videos.listByProject(id) }
    }
    case 'video': {
      const [id, sub] = parts
      if (!id) throw new Error('video id required')
      const video = Videos.get(id)
      if (!video) throw new Error('video not found')
      if (!sub) return video
      if (sub === 'events') return Events.list(id)
      if (sub === 'clips') return Clips.listByVideo(id)
      if (sub === 'transcript') {
        const a = Assets.getByKind(id, 'transcript')
        if (!a || !existsSync(a.path)) return { segments: [] }
        return JSON.parse(readFileSync(a.path, 'utf8'))
      }
      throw new Error(`unknown video sub-resource: ${sub}`)
    }
    case 'job': {
      const [id, sub] = parts
      if (!id) throw new Error('job id required')
      if (sub === 'log') return Jobs.logs(id)
      return Jobs.get(id)
    }
    default:
      throw new Error(`unknown resource: ${uri}`)
  }
}
