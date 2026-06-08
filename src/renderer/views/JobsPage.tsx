import { useEffect, useState } from 'react'
import type { Job, JobLogLine } from '@shared/types'

export default function JobsPage(): JSX.Element {
  const [jobs, setJobs] = useState<Job[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [logs, setLogs] = useState<JobLogLine[]>([])

  const refresh = (): void => { void window.clippa.jobs.list({ limit: 100 }).then(setJobs) }
  useEffect(() => {
    refresh()
    const offs = [
      window.clippa.on('job:progress', () => refresh()),
      window.clippa.on('job:done', () => refresh()),
      window.clippa.on('job:error', () => refresh()),
      window.clippa.on('job:log', (line) => {
        setLogs(prev => (line.jobId === selected ? [...prev, line] : prev))
      })
    ]
    return () => offs.forEach(fn => fn())
  }, [selected])

  useEffect(() => {
    if (!selected) { setLogs([]); return }
    void window.clippa.jobs.logs(selected).then(setLogs)
  }, [selected])

  return (
    <div className="p-6 grid grid-cols-[2fr_3fr] gap-4 h-full">
      <div className="bg-surface-1 border border-surface-3 rounded flex flex-col">
        <div className="p-3 border-b border-surface-3 flex items-center justify-between">
          <h2 className="font-medium">Jobs</h2>
          <button onClick={refresh} className="text-xs text-neutral-400 hover:text-white">Refresh</button>
        </div>
        <ul className="overflow-auto scrollbar-thin divide-y divide-surface-3">
          {jobs.map(j => (
            <li key={j.id}
                className={`p-3 cursor-pointer hover:bg-surface-2 ${selected === j.id ? 'bg-surface-2' : ''}`}
                onClick={() => setSelected(j.id)}>
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium">{j.type}</div>
                <StatusBadge status={j.status} />
              </div>
              <div className="text-[11px] text-neutral-500 truncate">{j.id}</div>
              {j.status === 'running' && (
                <div className="h-1 bg-surface-3 rounded mt-2 overflow-hidden">
                  <div className="h-full bg-accent" style={{ width: `${(j.progress * 100).toFixed(0)}%` }} />
                </div>
              )}
              {j.error && <div className="text-xs text-red-400 mt-1 truncate">{j.error}</div>}
            </li>
          ))}
        </ul>
      </div>

      <div className="bg-surface-1 border border-surface-3 rounded flex flex-col">
        <div className="p-3 border-b border-surface-3 flex items-center justify-between">
          <h2 className="font-medium">Logs</h2>
          {selected && <button onClick={() => void window.clippa.jobs.cancel(selected)} className="text-xs text-red-400">Cancel</button>}
        </div>
        <pre className="flex-1 overflow-auto scrollbar-thin text-[11px] leading-relaxed font-mono p-3">
          {logs.map((l, i) => (
            <div key={i} className={logColor(l.level)}>
              {new Date(l.at).toISOString().slice(11, 19)} [{l.level}] {l.message}
            </div>
          ))}
          {!selected && <span className="text-neutral-500">Select a job to view logs.</span>}
        </pre>
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }): JSX.Element {
  const map: Record<string, string> = {
    pending: 'text-neutral-400',
    running: 'text-sky-400',
    done: 'text-emerald-400',
    error: 'text-red-400',
    cancelled: 'text-amber-400'
  }
  return <span className={`text-xs uppercase tracking-wide ${map[status] ?? 'text-neutral-400'}`}>{status}</span>
}

function logColor(level: string): string {
  if (level === 'error') return 'text-red-400'
  if (level === 'warn') return 'text-amber-400'
  if (level === 'debug') return 'text-neutral-500'
  return 'text-neutral-200'
}
