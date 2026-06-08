import { create } from 'zustand'
import type { Job } from '@shared/types'

interface JobState {
  byId: Record<string, Job>
  upsert(job: Job): void
  updateProgress(id: string, status: string, progress: number): void
}

export const useJobs = create<JobState>((set) => ({
  byId: {},
  upsert: (job) => set((s) => ({ byId: { ...s.byId, [job.id]: job } })),
  updateProgress: (id, status, progress) => set((s) => {
    const cur = s.byId[id]
    if (!cur) return {}
    return { byId: { ...s.byId, [id]: { ...cur, status: status as Job['status'], progress } } }
  })
}))

interface SelectionState {
  selectedEventId: string | null
  seekTargetSec: number | null
  selectEvent(id: string | null, seekSec?: number | null): void
}

export const useSelection = create<SelectionState>((set) => ({
  selectedEventId: null,
  seekTargetSec: null,
  selectEvent: (id, seekSec = null) => set({ selectedEventId: id, seekTargetSec: seekSec })
}))
