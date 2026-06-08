import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Project, Video } from '@shared/types'
import PipelineStatus from '../components/PipelineStatus'

export default function ProjectPage(): JSX.Element {
  const { projectId = '' } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [videos, setVideos] = useState<Video[]>([])
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = async (): Promise<void> => {
    const [p, v] = await Promise.all([
      window.clippa.projects.get(projectId),
      window.clippa.videos.list(projectId)
    ])
    setProject(p); setVideos(v)
  }

  useEffect(() => {
    void refresh()
    const off = window.clippa.on('video:updated', () => void refresh())
    return () => { off() }
  }, [projectId])

  async function onImport(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    try {
      await window.clippa.videos.importUrl({ projectId, url: url.trim() })
      setUrl('')
      await refresh()
    } finally { setBusy(false) }
  }

  if (!project) return <div className="p-6 text-neutral-500">Loading…</div>

  return (
    <div className="p-6 max-w-5xl">
      <Link to="/projects" className="text-sm text-neutral-400 hover:text-white">← Projects</Link>
      <h1 className="text-2xl font-semibold mt-1 mb-4">{project.name}</h1>

      <section className="mb-8">
        <h2 className="text-sm uppercase tracking-wide text-neutral-400 mb-2">Import VOD</h2>
        <form onSubmit={onImport} className="flex gap-2">
          <input
            value={url} onChange={e => setUrl(e.target.value)}
            placeholder="https://www.twitch.tv/videos/…"
            className="flex-1 bg-surface-2 border border-surface-3 rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <button
            disabled={busy}
            className="bg-accent hover:bg-accent/80 text-black font-medium px-4 py-2 rounded text-sm disabled:opacity-50"
          >
            {busy ? 'Starting…' : 'Download & Analyze'}
          </button>
        </form>
        <p className="text-xs text-neutral-500 mt-1">
          Requires <code>yt-dlp</code> on PATH (or set its location in Settings).
        </p>
      </section>

      <section>
        <h2 className="text-sm uppercase tracking-wide text-neutral-400 mb-2">Videos</h2>
        <ul className="space-y-2">
          {videos.map(v => (
            <li key={v.id} className="bg-surface-1 border border-surface-3 rounded p-3 hover:border-accent-soft">
              <Link to={`/projects/${projectId}/videos/${v.id}`} className="block mb-2">
                <div className="font-medium">{v.title ?? v.sourceUrl}</div>
                <div className="text-xs text-neutral-400 flex flex-wrap gap-x-3">
                  <span>{v.channel ?? '—'}</span>
                  <span>{v.durationSec ? formatDuration(v.durationSec) : 'unknown'}</span>
                  <span>{v.width && v.height ? `${v.width}×${v.height}` : '—'}</span>
                  <span className={v.localPath ? 'text-emerald-400' : 'text-neutral-500'}>
                    {v.localPath ? 'downloaded' : 'pending'}
                  </span>
                </div>
              </Link>
              <PipelineStatus videoId={v.id} />
            </li>
          ))}
          {!videos.length && <li className="text-neutral-500 text-sm">No videos yet.</li>}
        </ul>
      </section>
    </div>
  )
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`
}
