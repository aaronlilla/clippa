import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Video, DetectedEvent, Clip, Profile, EventFeedback, FeedbackLabel, Settings } from '@shared/types'
import { VideoPlayer, type VideoPlayerHandle } from '../components/VideoPlayer'
import Timeline from '../components/Timeline'
import PipelineStatus from '../components/PipelineStatus'
import ExportsList from '../components/ExportsList'

type RatedFilter = 'all' | 'rated' | 'unrated' | 'positive' | 'negative'

export default function VideoPage(): JSX.Element {
  const { projectId = '', videoId = '' } = useParams()
  const [video, setVideo] = useState<Video | null>(null)
  const [events, setEvents] = useState<DetectedEvent[]>([])
  const [clips, setClips] = useState<Clip[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [feedback, setFeedback] = useState<EventFeedback[]>([])
  const [streamPath, setStreamPath] = useState<string | null>(null)
  const [currentSec, setCurrentSec] = useState(0)
  const [duration, setDuration] = useState(0)
  const [filter, setFilter] = useState<{ q: string; minScore: number; kind: string; rated: RatedFilter }>(
    { q: '', minScore: 0, kind: '', rated: 'all' }
  )
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  const playerRef = useRef<VideoPlayerHandle>(null)

  async function refresh(): Promise<void> {
    const [v, evs, cls, prfs, fbk] = await Promise.all([
      window.clippa.videos.get(videoId),
      window.clippa.events.list(videoId),
      window.clippa.clips.list(videoId),
      window.clippa.profiles.list(),
      window.clippa.feedback.listByVideo(videoId)
    ])
    setVideo(v); setEvents(evs); setClips(cls); setProfiles(prfs); setFeedback(fbk)
    if (v?.localPath) {
      const url = await window.clippa.videos.streamPath(videoId)
      setStreamPath(url)
    } else {
      setStreamPath(null)
    }
  }

  useEffect(() => {
    void refresh()
    const offs = [
      window.clippa.on('video:updated', p => { if (p.videoId === videoId) void refresh() }),
      window.clippa.on('events:updated', p => { if (p.videoId === videoId) void refresh() }),
      window.clippa.on('clips:updated', p => { if (p.videoId === videoId) void refresh() }),
      window.clippa.on('feedback:updated', p => { if (p.videoId === videoId) void refresh() })
    ]
    return () => offs.forEach(fn => fn())
  }, [videoId])

  /** Map from eventId -> latest explicit rating (-1 / 0 / +1), or undefined if unrated. */
  const ratingByEvent = useMemo(() => {
    const m = new Map<string, FeedbackLabel>()
    for (const f of feedback) {
      if (f.source === 'explicit_up' || f.source === 'explicit_down') {
        const prev = m.get(f.eventId)
        if (!prev) m.set(f.eventId, f.label)
      }
    }
    return m
  }, [feedback])

  const visibleEvents = useMemo(() => {
    return events.filter(e => {
      if (e.score < filter.minScore) return false
      if (filter.kind !== '' && !e.signals.some(s => s.kind === filter.kind)) return false
      if (filter.q !== '' && !(e.title + ' ' + (e.summary ?? '')).toLowerCase().includes(filter.q.toLowerCase())) return false
      const r = ratingByEvent.get(e.id)
      switch (filter.rated) {
        case 'rated':    return r !== undefined
        case 'unrated':  return r === undefined
        case 'positive': return r === 1
        case 'negative': return r === -1
        default:         return true
      }
    })
  }, [events, filter, ratingByEvent])

  const kindsInView = useMemo(() => {
    const s = new Set<string>()
    for (const e of events) for (const sig of e.signals) s.add(sig.kind)
    return [...s].sort()
  }, [events])

  function seek(sec: number): void {
    setCurrentSec(sec)
    playerRef.current?.seek(sec)
  }

  function selectEvent(id: string): void {
    setSelectedEventId(id)
    setLastInteractionAt(Date.now()); setSkipsFlushed(false)
    const e = events.find(x => x.id === id); if (e) seek(e.peakSec)
  }

  async function startAnalysis(): Promise<void> {
    await window.clippa.videos.startAnalysis(videoId)
  }

  async function createClipFromEvent(e: DetectedEvent): Promise<void> {
    const leadSec = 10, tailSec = 5
    await window.clippa.clips.create({
      videoId, eventId: e.id,
      title: e.title,
      startSec: Math.max(0, e.peakSec - leadSec),
      endSec: Math.min(duration || e.endSec, e.peakSec + tailSec)
    })
  }

  const rate = useCallback(async (eventId: string, label: FeedbackLabel): Promise<void> => {
    const current = ratingByEvent.get(eventId)
    // Second press of the same value clears the rating.
    if (current === label) {
      await window.clippa.feedback.clear(eventId)
    } else {
      await window.clippa.feedback.rate(eventId, label)
    }
  }, [ratingByEvent])

  /**
   * Implicit negative mining. If the video has been open > `sessionIdleMinutes`
   * since the user's last interaction with the events panel AND at least one
   * clip has been created AND the top-10 by score contains untouched events,
   * flush those as weak negatives. Runs once per session per event set.
   */
  const [lastInteractionAt, setLastInteractionAt] = useState(Date.now())
  const [skipsFlushed, setSkipsFlushed] = useState(false)
  useEffect(() => {
    setLastInteractionAt(Date.now()); setSkipsFlushed(false)
  }, [videoId])
  useEffect(() => {
    if (skipsFlushed) return
    let cancelled = false
    const tick = async (): Promise<void> => {
      const settings = await window.clippa.settings.get() as Settings
      if (!settings.feedback.implicitNegativesEnabled) return
      const idleMs = Date.now() - lastInteractionAt
      const idleLimit = Math.max(60_000, settings.feedback.sessionIdleMinutes * 60_000)
      if (idleMs < idleLimit) return
      if (!clips.length) return
      const topIds = [...events].sort((a, b) => b.score - a.score).slice(0, 10).map(e => e.id)
      const touched = new Set<string>()
      for (const f of feedback) if (f.eventId) touched.add(f.eventId)
      for (const c of clips) if (c.eventId) touched.add(c.eventId)
      if (selectedEventId) touched.add(selectedEventId)
      const candidates = topIds.filter(id => !touched.has(id))
      if (!candidates.length) return
      if (cancelled) return
      await window.clippa.feedback.markSessionSkips(videoId, candidates)
      setSkipsFlushed(true)
    }
    const iv = setInterval(() => { void tick() }, 60_000)
    return () => { cancelled = true; clearInterval(iv) }
  }, [videoId, lastInteractionAt, skipsFlushed, clips, events, feedback, selectedEventId])

  // Keyboard shortcuts: j/k = prev/next event, +/- = rate selected, 0 = clear.
  useEffect(() => {
    function onKey(ev: KeyboardEvent): void {
      const target = ev.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (!visibleEvents.length) return
      const currentIdx = selectedEventId ? visibleEvents.findIndex(e => e.id === selectedEventId) : -1
      if (ev.key === 'j') {
        const next = visibleEvents[Math.min(visibleEvents.length - 1, currentIdx + 1)]
        if (next) { setSelectedEventId(next.id); seek(next.peakSec) }
        ev.preventDefault()
      } else if (ev.key === 'k') {
        const prev = visibleEvents[Math.max(0, currentIdx - 1)]
        if (prev) { setSelectedEventId(prev.id); seek(prev.peakSec) }
        ev.preventDefault()
      } else if ((ev.key === '+' || ev.key === '=') && selectedEventId) {
        void rate(selectedEventId, 1); ev.preventDefault()
      } else if ((ev.key === '-' || ev.key === '_') && selectedEventId) {
        void rate(selectedEventId, -1); ev.preventDefault()
      } else if (ev.key === '0' && selectedEventId) {
        void window.clippa.feedback.clear(selectedEventId); ev.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visibleEvents, selectedEventId, rate])

  async function exportAll(): Promise<void> {
    if (!clips.length) return
    await window.clippa.clips.export(clips.map(c => c.id), { preset: 'source' })
  }

  if (!video) return <div className="p-6 text-neutral-500">Loading…</div>

  return (
    <div className="p-6 max-w-[1600px]">
      <Link to={`/projects/${projectId}`} className="text-sm text-neutral-400 hover:text-white">← Project</Link>
      <div className="flex items-baseline justify-between mt-1 mb-4">
        <h1 className="text-xl font-semibold">{video.title ?? video.sourceUrl}</h1>
        <div className="flex gap-2">
          <button onClick={() => void startAnalysis()} className="text-sm bg-surface-2 hover:bg-surface-3 px-3 py-1.5 rounded">Re-analyze</button>
          <button onClick={() => void exportAll()} disabled={!clips.length} className="text-sm bg-accent text-black px-3 py-1.5 rounded disabled:opacity-50">
            Export {clips.length} clip{clips.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>

      <PipelineStatus videoId={videoId} />

      <div className="grid grid-cols-[1fr_380px] gap-4">
        <div>
          <VideoPlayer
            ref={playerRef}
            src={streamPath}
            onTimeUpdate={setCurrentSec}
            onDuration={(d) => { setDuration(d); if (video && !video.durationSec) setVideo({ ...video, durationSec: d }) }}
          />
          <div className="mt-3 bg-surface-1 border border-surface-3 rounded p-3">
            <Timeline
              durationSec={video.durationSec ?? duration ?? 0}
              currentSec={currentSec}
              events={events}
              clips={clips}
              selectedEventId={selectedEventId}
              onSeek={seek}
              onSelectEvent={selectEvent}
            />
          </div>

          <ClipsPanel clips={clips} video={video} onSeek={seek} />
          <ExportsList videoId={videoId} clipIds={clips.map(c => c.id)} />
        </div>

        <aside className="bg-surface-1 border border-surface-3 rounded flex flex-col min-h-[70vh]">
          <div className="p-3 border-b border-surface-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-medium">Events</h3>
              <span className="text-xs text-neutral-500">{visibleEvents.length} / {events.length}</span>
            </div>
            <input
              value={filter.q}
              onChange={e => setFilter(f => ({ ...f, q: e.target.value }))}
              placeholder="Filter titles & summaries"
              className="w-full bg-surface-2 border border-surface-3 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <label className="block text-xs text-neutral-400">
              Min score: {filter.minScore.toFixed(2)}
              <input
                type="range" min={0} max={1} step={0.05}
                value={filter.minScore}
                onChange={e => setFilter(f => ({ ...f, minScore: Number(e.target.value) }))}
                className="w-full"
              />
            </label>
            {kindsInView.length > 0 && (
              <div className="flex flex-wrap gap-1 text-[10px]">
                <button
                  onClick={() => setFilter(f => ({ ...f, kind: '' }))}
                  className={`px-2 py-0.5 rounded border ${filter.kind === '' ? 'bg-accent text-black border-accent' : 'border-surface-3 text-neutral-400 hover:border-accent-soft'}`}
                >All</button>
                {kindsInView.map(k => (
                  <button
                    key={k}
                    onClick={() => setFilter(f => ({ ...f, kind: f.kind === k ? '' : k }))}
                    className={`px-2 py-0.5 rounded border ${filter.kind === k ? 'bg-accent text-black border-accent' : 'border-surface-3 text-neutral-400 hover:border-accent-soft'}`}
                  >{SIGNAL_CHIP[k]?.label ?? k}</button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1 text-[10px]">
              {(['all','unrated','rated','positive','negative'] as RatedFilter[]).map(r => (
                <button
                  key={r}
                  onClick={() => setFilter(f => ({ ...f, rated: r }))}
                  className={`px-2 py-0.5 rounded border ${filter.rated === r ? 'bg-accent text-black border-accent' : 'border-surface-3 text-neutral-400 hover:border-accent-soft'}`}
                >{r}</button>
              ))}
            </div>
          </div>

          <ul className="flex-1 overflow-auto scrollbar-thin divide-y divide-surface-3">
            {visibleEvents.map(e => (
              <li key={e.id}
                  className={`p-3 cursor-pointer hover:bg-surface-2 ${selectedEventId === e.id ? 'bg-surface-2' : ''}`}
                  onClick={() => selectEvent(e.id)}>
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium truncate">{e.title}</div>
                  <div className="text-xs text-neutral-400 ml-2">{e.score.toFixed(2)}</div>
                </div>
                <div className="text-[11px] text-neutral-500 flex gap-2 flex-wrap mt-1">
                  <span className="uppercase tracking-wide">{e.category.replace(/_/g, ' ')}</span>
                  <span>· {formatSec(e.startSec)}–{formatSec(e.endSec)}</span>
                </div>
                <SignalChips signals={e.signals} />
                {e.summary && <div className="text-xs text-neutral-400 mt-1 line-clamp-2">{e.summary}</div>}
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={(ev) => { ev.stopPropagation(); void createClipFromEvent(e) }}
                    className="text-[11px] bg-surface-3 hover:bg-surface-3/70 px-2 py-0.5 rounded"
                  >+ Clip</button>
                  <RatingButtons
                    rating={ratingByEvent.get(e.id)}
                    onRate={(label) => void rate(e.id, label)}
                  />
                </div>
              </li>
            ))}
            {!visibleEvents.length && <li className="p-4 text-xs text-neutral-500">No events match the current filter.</li>}
          </ul>

          {profiles.length > 0 && (
            <div className="p-3 border-t border-surface-3 text-xs text-neutral-400">
              <div>Profiles loaded: {profiles.length}</div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

function ClipsPanel({ clips, video, onSeek }: { clips: Clip[]; video: Video; onSeek(sec: number): void }): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null)

  async function update(c: Clip, patch: Partial<Clip>): Promise<void> {
    await window.clippa.clips.update(c.id, {
      startSec: patch.startSec ?? c.startSec,
      endSec: patch.endSec ?? c.endSec,
      title: patch.title ?? c.title
    })
  }
  async function del(id: string): Promise<void> { await window.clippa.clips.delete(id) }
  async function exportOne(id: string): Promise<void> { await window.clippa.clips.export([id]) }

  if (!clips.length) {
    return (
      <div className="mt-4 text-sm text-neutral-500 bg-surface-1 border border-surface-3 rounded p-3">
        No clips yet. Click + Clip on an event, or select a range on the timeline.
      </div>
    )
  }
  return (
    <div className="mt-4 bg-surface-1 border border-surface-3 rounded">
      <div className="p-3 border-b border-surface-3 flex items-center justify-between">
        <h3 className="font-medium">Clips</h3>
        <span className="text-xs text-neutral-500">{clips.length}</span>
      </div>
      <ul className="divide-y divide-surface-3">
        {clips.map(c => (
          <li key={c.id} className="p-3 flex items-center gap-3">
            <button onClick={() => onSeek(c.startSec)} className="text-xs text-neutral-400 hover:text-white">
              {formatSec(c.startSec)} → {formatSec(c.endSec)}
            </button>
            {editing === c.id ? (
              <input
                autoFocus defaultValue={c.title}
                onBlur={e => { void update(c, { title: e.target.value }); setEditing(null) }}
                onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur() }}
                className="flex-1 bg-surface-2 border border-surface-3 rounded px-2 py-1 text-sm"
              />
            ) : (
              <button onClick={() => setEditing(c.id)} className="flex-1 text-left text-sm truncate hover:text-accent">
                {c.title}
              </button>
            )}
            <div className="flex gap-2">
              <button onClick={() => void update(c, { startSec: Math.max(0, c.startSec - 1) })} className="text-xs bg-surface-3 px-2 py-0.5 rounded">In -1s</button>
              <button onClick={() => void update(c, { startSec: c.startSec + 1 })} className="text-xs bg-surface-3 px-2 py-0.5 rounded">In +1s</button>
              <button onClick={() => void update(c, { endSec: Math.max(c.startSec + 0.5, c.endSec - 1) })} className="text-xs bg-surface-3 px-2 py-0.5 rounded">Out -1s</button>
              <button onClick={() => void update(c, { endSec: c.endSec + 1 })} className="text-xs bg-surface-3 px-2 py-0.5 rounded">Out +1s</button>
              <button onClick={() => void exportOne(c.id)} className="text-xs bg-accent text-black px-2 py-0.5 rounded">Export</button>
              <button onClick={() => void del(c.id)} className="text-xs text-red-400 hover:text-red-300">Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

/**
 * Map of EventSignal.kind -> short label + tailwind text color. Kept separate
 * from Timeline's category colors so kinds stay visually distinct from the
 * category classification they feed into.
 */
const SIGNAL_CHIP: Record<string, { label: string; color: string }> = {
  audio_shout:        { label: 'shout',      color: 'text-rose-300 bg-rose-500/10 border-rose-500/30' },
  audio_rms:          { label: 'loud',       color: 'text-amber-300 bg-amber-500/10 border-amber-500/30' },
  scene_cut:          { label: 'cut',        color: 'text-sky-300 bg-sky-500/10 border-sky-500/30' },
  transcript_keyword: { label: 'transcript', color: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  ocr_keyword:        { label: 'ocr',        color: 'text-violet-300 bg-violet-500/10 border-violet-500/30' },
  custom:             { label: 'custom',     color: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/30' }
}

function RatingButtons({ rating, onRate }: { rating: FeedbackLabel | undefined; onRate: (l: FeedbackLabel) => void }): JSX.Element {
  const up = rating === 1
  const down = rating === -1
  return (
    <div className="flex gap-1 ml-auto">
      <button
        title="Thumbs up (+)"
        onClick={(ev) => { ev.stopPropagation(); onRate(1) }}
        className={`text-[11px] px-2 py-0.5 rounded border ${up ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200' : 'border-surface-3 text-neutral-400 hover:border-emerald-500/50'}`}
      >👍</button>
      <button
        title="Thumbs down (-)"
        onClick={(ev) => { ev.stopPropagation(); onRate(-1) }}
        className={`text-[11px] px-2 py-0.5 rounded border ${down ? 'bg-rose-500/20 border-rose-400 text-rose-200' : 'border-surface-3 text-neutral-400 hover:border-rose-500/50'}`}
      >👎</button>
    </div>
  )
}

function SignalChips({ signals }: { signals: DetectedEvent['signals'] }): JSX.Element | null {
  if (!signals.length) return null
  // Group by kind, summing weight and keeping top detector name for tooltip.
  const byKind = new Map<string, { total: number; count: number; top: { detector: string; weight: number } }>()
  for (const s of signals) {
    const cur = byKind.get(s.kind)
    if (!cur) {
      byKind.set(s.kind, { total: s.weight, count: 1, top: { detector: s.detector, weight: s.weight } })
    } else {
      cur.total += s.weight
      cur.count += 1
      if (s.weight > cur.top.weight) cur.top = { detector: s.detector, weight: s.weight }
    }
  }
  return (
    <div className="flex flex-wrap gap-1 mt-1">
      {[...byKind.entries()].map(([kind, agg]) => {
        const style = SIGNAL_CHIP[kind] ?? { label: kind, color: 'text-neutral-300 bg-surface-2 border-surface-3' }
        return (
          <span
            key={kind}
            title={`${kind} · ${agg.count}× · top=${agg.top.detector} @ ${agg.top.weight.toFixed(2)}`}
            className={`text-[10px] px-1.5 py-0.5 rounded border ${style.color}`}
          >
            {style.label}{agg.count > 1 ? `×${agg.count}` : ''}
          </span>
        )
      })}
    </div>
  )
}
