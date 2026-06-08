import { useMemo, useRef } from 'react'
import type { DetectedEvent, Clip } from '@shared/types'

interface Props {
  durationSec: number
  currentSec: number
  events: DetectedEvent[]
  clips: Clip[]
  selectedEventId: string | null
  onSeek(sec: number): void
  onSelectEvent(id: string): void
}

const CATEGORY_COLOR: Record<string, string> = {
  boss_kill: 'bg-yellow-400',
  wipe: 'bg-red-500',
  near_wipe: 'bg-orange-400',
  big_pull: 'bg-purple-400',
  combat_spike: 'bg-pink-400',
  loot: 'bg-amber-300',
  achievement: 'bg-emerald-400',
  reaction: 'bg-sky-400',
  laughter: 'bg-lime-400',
  panic: 'bg-rose-400',
  bug_or_strange: 'bg-fuchsia-400',
  pvp_play: 'bg-indigo-400',
  progression: 'bg-teal-400',
  generic: 'bg-neutral-400'
}

export default function Timeline(props: Props): JSX.Element {
  const { durationSec, currentSec, events, clips, selectedEventId, onSeek, onSelectEvent } = props
  const ref = useRef<HTMLDivElement>(null)

  const { pct, eventsWithPct, clipsWithPct } = useMemo(() => {
    const denom = Math.max(1, durationSec)
    return {
      pct: (currentSec / denom) * 100,
      eventsWithPct: events.map(e => ({
        e,
        startPct: (e.startSec / denom) * 100,
        widthPct: Math.max(0.4, ((e.endSec - e.startSec) / denom) * 100),
        peakPct: (e.peakSec / denom) * 100
      })),
      clipsWithPct: clips.map(c => ({
        c,
        startPct: (c.startSec / denom) * 100,
        widthPct: Math.max(0.4, ((c.endSec - c.startSec) / denom) * 100)
      }))
    }
  }, [events, clips, durationSec, currentSec])

  function onBarClick(e: React.MouseEvent): void {
    const el = ref.current; if (!el) return
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const frac = Math.max(0, Math.min(1, x / rect.width))
    onSeek(frac * durationSec)
  }

  return (
    <div className="select-none">
      {/* Clip track */}
      <div className="h-3 relative bg-surface-2 rounded-t mb-1">
        {clipsWithPct.map(({ c, startPct, widthPct }) => (
          <div
            key={c.id}
            title={c.title}
            className="absolute top-0 bottom-0 bg-accent/60 border-x border-accent"
            style={{ left: `${startPct}%`, width: `${widthPct}%` }}
          />
        ))}
      </div>

      {/* Event track + seekable bar */}
      <div ref={ref} onClick={onBarClick} className="h-8 relative bg-surface-2 rounded cursor-pointer">
        {eventsWithPct.map(({ e, startPct, widthPct, peakPct }) => {
          const color = CATEGORY_COLOR[e.category] ?? 'bg-neutral-400'
          const selected = selectedEventId === e.id
          return (
            <div
              key={e.id}
              title={`${e.title} — score ${e.score.toFixed(2)}`}
              className={`absolute top-1 bottom-1 ${color} opacity-70 hover:opacity-100 rounded-sm ${selected ? 'ring-2 ring-white' : ''}`}
              style={{ left: `${startPct}%`, width: `${widthPct}%` }}
              onClick={(ev) => { ev.stopPropagation(); onSelectEvent(e.id); onSeek(e.peakSec) }}
            >
              <div className="absolute top-0 bottom-0 w-0.5 bg-white/80" style={{ left: `${((peakPct - startPct) / widthPct) * 100}%` }} />
            </div>
          )
        })}
        {/* Playhead */}
        <div className="absolute top-0 bottom-0 w-0.5 bg-white" style={{ left: `${pct}%` }} />
      </div>

      <div className="flex justify-between text-[10px] text-neutral-500 mt-1">
        <span>0:00</span>
        <span>{formatSec(durationSec)}</span>
      </div>
    </div>
  )
}

function formatSec(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`
}
