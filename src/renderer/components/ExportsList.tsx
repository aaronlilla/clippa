import { useEffect, useState } from 'react'
import type { ExportedClip } from '@shared/types'

export default function ExportsList({ videoId, clipIds }: { videoId: string; clipIds: string[] }): JSX.Element | null {
  const [exports, setExports] = useState<ExportedClip[]>([])
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [streams, setStreams] = useState<Record<string, string>>({})

  async function refresh(): Promise<void> {
    if (!clipIds.length) { setExports([]); return }
    const all = await Promise.all(clipIds.map(id => window.clippa.exports.listByClip(id)))
    const flat = all.flat().sort((a, b) => b.createdAt - a.createdAt)
    setExports(flat)
  }

  useEffect(() => {
    void refresh()
    const off = window.clippa.on('exports:updated', () => void refresh())
    return () => off()
    // re-run when the set of clipIds for this video changes
  }, [clipIds.join(',')])

  async function play(id: string): Promise<void> {
    if (!streams[id]) {
      const url = await window.clippa.exports.streamPath(id)
      if (url) setStreams(prev => ({ ...prev, [id]: url }))
    }
    setPlayingId(id)
  }

  if (!exports.length) return null

  return (
    <div className="mt-4 bg-surface-1 border border-surface-3 rounded">
      <div className="p-3 border-b border-surface-3 flex items-center justify-between">
        <h3 className="font-medium">Exported clips</h3>
        <span className="text-xs text-neutral-500">{exports.length} file{exports.length === 1 ? '' : 's'}</span>
      </div>
      <ul className="divide-y divide-surface-3">
        {exports.map(e => (
          <li key={e.id} className="p-3">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{e.path.split(/[\\/]/).pop()}</div>
                <div className="text-xs text-neutral-400 flex gap-3">
                  <span>{e.preset ?? 'source'}</span>
                  <span>{e.sizeBytes ? `${(e.sizeBytes / 1024 / 1024).toFixed(1)} MB` : '—'}</span>
                  <span>{new Date(e.createdAt).toLocaleString()}</span>
                </div>
              </div>
              <button
                onClick={() => void play(e.id)}
                className="text-xs bg-accent text-black px-2 py-1 rounded"
              >
                {playingId === e.id ? 'Playing' : 'Play'}
              </button>
              <button
                onClick={() => void window.clippa.exports.revealInFolder(e.id)}
                className="text-xs bg-surface-3 px-2 py-1 rounded"
              >Reveal</button>
            </div>
            {playingId === e.id && streams[e.id] && (
              <video
                className="w-full mt-3 rounded bg-black"
                src={streams[e.id]}
                controls
                autoPlay
                onError={(ev) => {
                  const err = ev.currentTarget.error
                  console.error('[export-preview] error', { id: e.id, err })
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
