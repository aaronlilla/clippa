import { useMemo } from 'react'
import { useJobs } from '../store'
import type { Job } from '@shared/types'

const STAGES: Array<{ type: Job['type']; label: string }> = [
  { type: 'ingest',        label: 'Ingest' },
  { type: 'download',      label: 'Download' },
  { type: 'probe',         label: 'Probe' },
  { type: 'audio_extract', label: 'Audio' },
  { type: 'frame_sample',  label: 'Frames' },
  { type: 'scene_detect',  label: 'Scenes' },
  { type: 'transcribe',    label: 'Transcribe' },
  { type: 'ocr',           label: 'OCR' },
  { type: 'signal_score',  label: 'Signals' },
  { type: 'event_build',   label: 'Events' }
]

export default function PipelineStatus({ videoId }: { videoId: string }): JSX.Element | null {
  const byId = useJobs(s => s.byId)

  const perStage = useMemo(() => {
    const map = new Map<Job['type'], Job>()
    for (const j of Object.values(byId)) {
      if (j.videoId !== videoId) continue
      const existing = map.get(j.type)
      if (!existing || j.createdAt > existing.createdAt) map.set(j.type, j)
    }
    return map
  }, [byId, videoId])

  const any = [...perStage.values()].some(Boolean)
  if (!any) return null

  return (
    <div className="bg-surface-1 border border-surface-3 rounded p-3 mb-4">
      <div className="text-[10px] uppercase tracking-wider text-neutral-500 mb-2">Pipeline</div>
      <div className="grid grid-cols-5 gap-2">
        {STAGES.map(s => {
          const job = perStage.get(s.type)
          return <StagePill key={s.type} label={s.label} job={job} />
        })}
      </div>
    </div>
  )
}

function StagePill({ label, job }: { label: string; job?: Job }): JSX.Element {
  const status = job?.status ?? 'idle'
  const bg =
    status === 'running' ? 'bg-sky-500/20 border-sky-500/50' :
    status === 'done' ? 'bg-emerald-500/15 border-emerald-500/40' :
    status === 'error' ? 'bg-red-500/20 border-red-500/50' :
    status === 'pending' ? 'bg-surface-2 border-surface-3' :
    status === 'cancelled' ? 'bg-amber-500/10 border-amber-500/30' :
    'bg-surface-2 border-surface-3'

  const pct = job ? Math.max(0, Math.min(1, job.progress)) * 100 : 0
  const dot =
    status === 'running' ? 'bg-sky-400 animate-pulse' :
    status === 'done' ? 'bg-emerald-400' :
    status === 'error' ? 'bg-red-500' :
    status === 'pending' ? 'bg-neutral-500' :
    'bg-neutral-700'

  return (
    <div className={`border rounded px-2 py-1.5 ${bg} relative overflow-hidden`}>
      <div className="flex items-center gap-1.5 relative z-10">
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${dot}`} />
        <span className="text-xs">{label}</span>
        {status === 'running' && <span className="text-[10px] text-neutral-300 ml-auto">{pct.toFixed(0)}%</span>}
      </div>
      {status === 'running' && (
        <div className="absolute bottom-0 left-0 h-0.5 bg-sky-400 transition-all duration-300" style={{ width: `${pct}%` }} />
      )}
    </div>
  )
}
