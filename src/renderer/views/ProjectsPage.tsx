import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Project } from '@shared/types'

export default function ProjectsPage(): JSX.Element {
  const [projects, setProjects] = useState<Project[]>([])
  const [name, setName] = useState('')

  const refresh = (): void => { void window.clippa.projects.list().then(setProjects) }
  useEffect(() => { refresh() }, [])

  async function onCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    await window.clippa.projects.create({ name: trimmed, game: 'wow' })
    setName('')
    refresh()
  }

  async function onDelete(id: string): Promise<void> {
    if (!confirm('Delete this project and all its data?')) return
    await window.clippa.projects.delete(id)
    refresh()
  }

  return (
    <div className="p-6 max-w-4xl">
      <h1 className="text-2xl font-semibold mb-4">Projects</h1>

      <form onSubmit={onCreate} className="flex gap-2 mb-6">
        <input
          value={name} onChange={e => setName(e.target.value)}
          placeholder="New project name"
          className="flex-1 bg-surface-2 border border-surface-3 rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent"
        />
        <button type="submit" className="bg-accent hover:bg-accent/80 text-black font-medium px-4 py-2 rounded text-sm">
          Create
        </button>
      </form>

      <ul className="space-y-2">
        {projects.map(p => (
          <li key={p.id} className="bg-surface-1 border border-surface-3 rounded p-3 flex items-center justify-between hover:border-accent-soft">
            <Link to={`/projects/${p.id}`} className="flex-1">
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-neutral-400">{new Date(p.updatedAt).toLocaleString()} · {p.game}</div>
            </Link>
            <button onClick={() => void onDelete(p.id)} className="text-xs text-neutral-400 hover:text-red-400 ml-4">
              Delete
            </button>
          </li>
        ))}
        {!projects.length && <li className="text-neutral-500 text-sm">No projects yet. Create one above.</li>}
      </ul>
    </div>
  )
}
