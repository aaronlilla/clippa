import { NavLink, useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import type { McpStatus, Job } from '@shared/types'
import { useJobs } from '../store'

export default function Shell({ children }: { children: React.ReactNode }): JSX.Element {
  const [mcp, setMcp] = useState<McpStatus | null>(null)
  const upsertJob = useJobs(s => s.upsert)
  const updateProgress = useJobs(s => s.updateProgress)
  const byId = useJobs(s => s.byId)
  const navigate = useNavigate()

  const refreshJobs = async (): Promise<void> => {
    const active = await window.clippa.jobs.list({ limit: 50 })
    for (const j of active) upsertJob(j)
  }

  useEffect(() => {
    void window.clippa.mcp.status().then(setMcp)
    void refreshJobs()
    const poll = setInterval(() => { void refreshJobs() }, 2000)
    const offStatus = window.clippa.on('mcp:status', setMcp)
    const offProg = window.clippa.on('job:progress', async (p) => {
      updateProgress(p.jobId, p.status, p.progress)
      const fresh = await window.clippa.jobs.get(p.jobId)
      if (fresh) upsertJob(fresh)
    })
    const offDone = window.clippa.on('job:done', async (p) => {
      const fresh = await window.clippa.jobs.get(p.jobId); if (fresh) upsertJob(fresh)
    })
    const offErr = window.clippa.on('job:error', async (p) => {
      const fresh = await window.clippa.jobs.get(p.jobId); if (fresh) upsertJob(fresh)
    })
    return () => { clearInterval(poll); offStatus(); offProg(); offDone(); offErr() }
  }, [upsertJob, updateProgress])

  const jobs = Object.values(byId)
  const running = jobs.filter(j => j.status === 'running')
  const pending = jobs.filter(j => j.status === 'pending')
  const failed = jobs.filter(j => j.status === 'error')

  return (
    <div className="h-full grid grid-cols-[240px_1fr] bg-surface-0 text-neutral-100">
      <aside className="bg-surface-1 border-r border-surface-3 flex flex-col">
        <div className="px-4 py-4 border-b border-surface-3">
          <div className="text-lg font-semibold tracking-tight">Clippa</div>
          <div className="text-xs text-neutral-400">VOD review &amp; clipping</div>
        </div>
        <nav className="p-2 space-y-1 text-sm">
          <NavItem to="/projects" label="Projects" />
          <NavItem to="/jobs" label={`Jobs${running.length || pending.length ? ` · ${running.length + pending.length}` : ''}`} />
          <NavItem to="/settings" label="Settings" />
        </nav>

        <div className="flex-1 overflow-auto scrollbar-thin border-t border-surface-3">
          <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-neutral-500">Activity</div>
          {!running.length && !pending.length && !failed.length && (
            <div className="px-3 pb-3 text-xs text-neutral-500">Idle.</div>
          )}
          <ul className="px-2 pb-2 space-y-1">
            {running.map(j => <ActivityRow key={j.id} job={j} onClick={() => navigate('/jobs')} />)}
            {pending.slice(0, 5).map(j => <ActivityRow key={j.id} job={j} onClick={() => navigate('/jobs')} />)}
            {failed.slice(0, 3).map(j => <ActivityRow key={j.id} job={j} onClick={() => navigate('/jobs')} />)}
          </ul>
        </div>

        <div className="p-3 text-xs border-t border-surface-3">
          <div className="flex items-center gap-2">
            <span className={`inline-block w-2 h-2 rounded-full ${mcp?.running ? 'bg-emerald-400' : 'bg-neutral-500'}`} />
            <span className="text-neutral-400">MCP</span>
            <span className="text-neutral-200">{mcp?.running ? `${mcp.host}:${mcp.port}` : 'off'}</span>
          </div>
          {mcp?.tokenPreview && <div className="text-neutral-500 mt-1 truncate">token: {mcp.tokenPreview}</div>}
        </div>
      </aside>
      <main className="overflow-auto scrollbar-thin">{children}</main>
    </div>
  )
}

function NavItem({ to, label }: { to: string; label: string }): JSX.Element {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `block px-3 py-2 rounded ${isActive ? 'bg-surface-3 text-white' : 'text-neutral-300 hover:bg-surface-2'}`
      }
    >
      {label}
    </NavLink>
  )
}

function ActivityRow({ job, onClick }: { job: Job; onClick: () => void }): JSX.Element {
  const statusColor =
    job.status === 'running' ? 'bg-sky-400' :
    job.status === 'pending' ? 'bg-neutral-500' :
    job.status === 'error' ? 'bg-red-500' :
    job.status === 'done' ? 'bg-emerald-400' : 'bg-neutral-600'
  const pct = Math.max(0, Math.min(1, job.progress)) * 100
  return (
    <li
      onClick={onClick}
      className="bg-surface-2 hover:bg-surface-3 rounded px-2 py-1.5 cursor-pointer"
    >
      <div className="flex items-center gap-2 text-xs">
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${statusColor}`} />
        <span className="font-medium">{job.type}</span>
        {job.status === 'running' && <span className="text-neutral-400 ml-auto">{pct.toFixed(0)}%</span>}
        {job.status === 'error' && <span className="text-red-400 ml-auto">error</span>}
        {job.status === 'pending' && <span className="text-neutral-500 ml-auto">queued</span>}
      </div>
      {job.status === 'running' && (
        <div className="h-0.5 bg-surface-3 rounded mt-1 overflow-hidden">
          <div className="h-full bg-accent transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  )
}
