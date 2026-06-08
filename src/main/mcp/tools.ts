import { z } from 'zod'
import { Projects, Videos, Events, Clips, Exports, Jobs, Profiles, Feedback, Goldens } from '../db/repo'
import { importUrl, startAnalysis, rerunStage } from '../services/videos'
import { createClip, updateClipBounds, deleteClip, exportClips } from '../services/clips'
import { rateEvent, clearRating } from '../services/feedback'
import { evalVideo, evalSuite } from '../eval/run'
import { getSettings, updateSettings } from '../services/settings'
import type { EventCategory } from '@shared/types'

/**
 * Tools expose the app's capabilities to external agents. Each tool's input
 * is validated with zod and its JSON Schema is surfaced via list_tools.
 */
interface ToolDef<S extends z.ZodTypeAny> {
  name: string
  description: string
  schema: S
  handler(input: z.infer<S>): unknown | Promise<unknown>
}

function def<S extends z.ZodTypeAny>(t: ToolDef<S>): ToolDef<S> { return t }

const zId = z.string().min(1)

// Use `any` only at the registry boundary so we can carry heterogenous ToolDefs.
// Each entry is individually typed, only the container is loosened.
const REGISTRY: Array<ToolDef<z.ZodTypeAny>> = [
  // ---- projects ----
  def({
    name: 'list_projects',
    description: 'List all projects.',
    schema: z.object({}).strict(),
    handler: () => Projects.list()
  }),
  def({
    name: 'create_project',
    description: 'Create a new project.',
    schema: z.object({
      name: z.string().min(1),
      game: z.string().default('wow'),
      profileId: zId.nullable().optional(),
      notes: z.string().optional()
    }).strict(),
    handler: (i) => Projects.create(i)
  }),
  def({
    name: 'get_project',
    description: 'Get a single project by id.',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => Projects.get(i.id)
  }),
  def({
    name: 'delete_project',
    description: 'Delete a project and all its videos, events, clips, and exports.',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => { Projects.delete(i.id); return { ok: true } }
  }),

  // ---- videos / analysis ----
  def({
    name: 'import_vod_url',
    description: 'Add a Twitch VOD (or other URL supported by yt-dlp) to a project. Kicks off the full pipeline.',
    schema: z.object({ projectId: zId, url: z.string().url() }).strict(),
    handler: (i) => importUrl(i)
  }),
  def({
    name: 'list_videos',
    description: 'List videos in a project.',
    schema: z.object({ projectId: zId }).strict(),
    handler: (i) => Videos.listByProject(i.projectId)
  }),
  def({
    name: 'get_video',
    description: 'Get a video by id (includes duration, resolution, local path once downloaded).',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => Videos.get(i.id)
  }),
  def({
    name: 'start_analysis',
    description: 'Start (or restart) the full analysis pipeline for a video.',
    schema: z.object({ videoId: zId, profileId: zId.optional() }).strict(),
    handler: (i) => startAnalysis(i.videoId, { profileId: i.profileId })
  }),
  def({
    name: 'rerun_analysis_stage',
    description: 'Re-run a single pipeline stage for a video.',
    schema: z.object({
      videoId: zId,
      stage: z.enum([
        'ingest', 'download', 'probe', 'audio_extract', 'frame_sample',
        'transcribe', 'ocr', 'scene_detect', 'signal_score', 'event_build'
      ])
    }).strict(),
    handler: (i) => rerunStage(i.videoId, i.stage)
  }),

  // ---- events ----
  def({
    name: 'list_events',
    description: 'List detected events for a video, ordered by score descending. Supports category/minScore/q filters.',
    schema: z.object({
      videoId: zId,
      category: z.string().optional(),
      minScore: z.number().min(0).max(1).optional(),
      q: z.string().optional()
    }).strict(),
    handler: (i) => Events.list(i.videoId, { category: i.category, minScore: i.minScore, q: i.q })
  }),
  def({
    name: 'get_event',
    description: 'Get event metadata and contributing signals.',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => Events.get(i.id)
  }),
  def({
    name: 'search_events',
    description: 'Full-text search across event titles and summaries in a video.',
    schema: z.object({ videoId: zId, q: z.string().min(1) }).strict(),
    handler: (i) => Events.list(i.videoId, { q: i.q })
  }),

  // ---- clips ----
  def({
    name: 'create_clip',
    description: 'Create a clip with explicit bounds. If eventId is given, clip is linked to that event.',
    schema: z.object({
      videoId: zId,
      eventId: zId.nullable().optional(),
      title: z.string().min(1),
      startSec: z.number().min(0),
      endSec: z.number().min(0)
    }).strict().refine(v => v.endSec > v.startSec, 'endSec must be greater than startSec'),
    handler: (i) => createClip(i)
  }),
  def({
    name: 'update_clip_bounds',
    description: 'Adjust an existing clip\'s start/end/title/notes.',
    schema: z.object({
      id: zId,
      startSec: z.number().optional(),
      endSec: z.number().optional(),
      title: z.string().optional(),
      notes: z.string().optional()
    }).strict(),
    handler: ({ id, ...patch }) => updateClipBounds(id, patch)
  }),
  def({
    name: 'delete_clip',
    description: 'Delete a clip (does not delete already-exported files).',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => { deleteClip(i.id); return { ok: true } }
  }),
  def({
    name: 'list_clips',
    description: 'List clips for a video.',
    schema: z.object({ videoId: zId }).strict(),
    handler: (i) => Clips.listByVideo(i.videoId)
  }),
  def({
    name: 'export_clip',
    description: 'Export a single clip via ffmpeg. Returns the job id you can poll.',
    schema: z.object({
      id: zId,
      preset: z.enum(['source', 'web_1080p', 'web_720p', 'shorts']).default('source'),
      dir: z.string().optional()
    }).strict(),
    handler: (i) => exportClips([i.id], { preset: i.preset, dir: i.dir })
  }),
  def({
    name: 'export_clips',
    description: 'Batch export multiple clips.',
    schema: z.object({
      ids: z.array(zId).min(1),
      preset: z.enum(['source', 'web_1080p', 'web_720p', 'shorts']).default('source'),
      dir: z.string().optional()
    }).strict(),
    handler: (i) => exportClips(i.ids, { preset: i.preset, dir: i.dir })
  }),
  def({
    name: 'list_exports',
    description: 'List exported clips, optionally filtered by projectId.',
    schema: z.object({ projectId: zId.optional() }).strict(),
    handler: (i) => Exports.list(i.projectId)
  }),

  // ---- jobs ----
  def({
    name: 'list_jobs',
    description: 'List jobs; optional status filter.',
    schema: z.object({ status: z.string().optional(), limit: z.number().int().positive().max(500).optional() }).strict(),
    handler: (i) => Jobs.list(i)
  }),
  def({
    name: 'get_job',
    description: 'Get a single job with current status and progress.',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => Jobs.get(i.id)
  }),
  def({
    name: 'get_job_logs',
    description: 'Return log lines for a job, optionally since a Unix ms timestamp.',
    schema: z.object({ id: zId, sinceAt: z.number().int().optional() }).strict(),
    handler: (i) => Jobs.logs(i.id, i.sinceAt)
  }),

  // ---- profiles ----
  def({
    name: 'list_profiles',
    description: 'List analysis profiles.',
    schema: z.object({}).strict(),
    handler: () => Profiles.list()
  }),
  def({
    name: 'set_active_profile',
    description: 'Set the app-wide active profile used for new analysis runs.',
    schema: z.object({ profileId: zId }).strict(),
    handler: (i) => updateSettings({ activeProfileId: i.profileId })
  }),

  // ---- settings ----
  def({
    name: 'get_settings',
    description: 'Get the current app settings (media directory, export directory, MCP info).',
    schema: z.object({}).strict(),
    handler: () => getSettings()
  }),
  def({
    name: 'update_settings',
    description: 'Update app settings. Pass only the fields you want to change.',
    schema: z.object({
      mediaDir: z.string().optional(),
      exportDir: z.string().optional(),
      ytDlpPath: z.string().nullable().optional(),
      ffmpegPath: z.string().nullable().optional(),
      activeProfileId: zId.nullable().optional()
    }).strict(),
    handler: (i) => updateSettings(i)
  }),

  // ---- feedback ----
  def({
    name: 'rate_event',
    description: 'Record a thumbs up/down/neutral rating on an event. Upserts on (event, source). Source defaults to "mcp".',
    schema: z.object({
      eventId: zId,
      label: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
      note: z.string().optional(),
      source: z.enum(['mcp', 'llm']).optional()
    }).strict(),
    handler: (i) => rateEvent(i.eventId, i.label, { source: i.source ?? 'mcp', note: i.note })
  }),
  def({
    name: 'bulk_rate_events',
    description: 'Rate many events in one call. Useful for agent workflows labeling in bulk.',
    schema: z.object({
      items: z.array(z.object({
        eventId: zId,
        label: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
        note: z.string().optional()
      })).min(1),
      source: z.enum(['mcp', 'llm']).optional()
    }).strict(),
    handler: (i) => ({
      applied: i.items.map(item => rateEvent(item.eventId, item.label, { source: i.source ?? 'mcp', note: item.note }))
    })
  }),
  def({
    name: 'clear_event_rating',
    description: 'Remove the explicit rating on an event. Implicit rows (e.g. implicit_clip) remain.',
    schema: z.object({ eventId: zId }).strict(),
    handler: (i) => { clearRating(i.eventId); return { ok: true } }
  }),
  def({
    name: 'list_event_feedback',
    description: 'List feedback rows. Optional filters by videoId, profileId, label, or minimum timestamp.',
    schema: z.object({
      videoId: zId.optional(),
      profileId: zId.optional(),
      label: z.union([z.literal(-1), z.literal(0), z.literal(1)]).optional(),
      since: z.number().int().optional()
    }).strict(),
    handler: (i) => Feedback.list(i)
  }),
  def({
    name: 'get_event_features',
    description: 'Return the canonical feature vector for an event — the same inputs the local re-scorer consumes. Agents can use this to reason about events consistently.',
    schema: z.object({ eventId: zId }).strict(),
    handler: (i) => {
      const ev = Events.get(i.eventId)
      if (!ev) throw new Error('event not found')
      return extractEventFeatures(ev)
    }
  }),

  // ---- eval (Phase 2 placeholders; runForVideo wired in Phase 2.1) ----
  def({
    name: 'list_goldens',
    description: 'List golden-event ground-truth rows for a video. Used by the eval harness.',
    schema: z.object({ videoId: zId }).strict(),
    handler: (i) => Goldens.listByVideo(i.videoId)
  }),
  def({
    name: 'add_golden',
    description: 'Add a golden (ground-truth) event annotation. label=positive means "should be detected here"; negative means "should NOT be detected here".',
    schema: z.object({
      videoId: zId,
      startSec: z.number().min(0),
      endSec: z.number().min(0),
      label: z.enum(['positive', 'negative']),
      category: z.string().optional(),
      note: z.string().optional()
    }).strict().refine(v => v.endSec > v.startSec, 'endSec must be greater than startSec'),
    handler: (i) => Goldens.create({
      videoId: i.videoId, startSec: i.startSec, endSec: i.endSec,
      label: i.label, category: (i.category as EventCategory | undefined) ?? null,
      note: i.note ?? null
    })
  }),
  def({
    name: 'delete_golden',
    description: 'Remove a golden-event row.',
    schema: z.object({ id: zId }).strict(),
    handler: (i) => { Goldens.delete(i.id); return { ok: true } }
  }),
  def({
    name: 'eval_video',
    description: 'Run the eval harness on a single video against its golden events. Returns P@K, recall, nDCG@20, and per-category breakdown.',
    schema: z.object({ videoId: zId }).strict(),
    handler: (i) => evalVideo(i.videoId)
  }),
  def({
    name: 'eval_pipeline',
    description: 'Run the eval harness across multiple videos. Writes a JSON report under userData/eval and returns aggregate mAP + per-video P@K/recall/nDCG.',
    schema: z.object({ videoIds: z.array(zId).min(1) }).strict(),
    handler: (i) => evalSuite(i.videoIds)
  }),
  def({
    name: 'suggest_goldens',
    description: 'Return transcript + signal summary + current proposed events for a video so an external LLM can propose golden annotations in one pass.',
    schema: z.object({ videoId: zId, includeTranscript: z.boolean().default(true) }).strict(),
    handler: (i) => {
      const video = Videos.get(i.videoId)
      if (!video) throw new Error('video not found')
      const events = Events.list(i.videoId).slice(0, 50)
      return {
        video: {
          id: video.id,
          title: video.title,
          durationSec: video.durationSec,
          sourceUrl: video.sourceUrl
        },
        events: events.map(e => ({
          id: e.id, category: e.category, title: e.title,
          startSec: e.startSec, peakSec: e.peakSec, endSec: e.endSec,
          score: e.score, signals: e.signals.map(s => ({ kind: s.kind, detector: s.detector, weight: s.weight }))
        })),
        existingGoldens: Goldens.listByVideo(i.videoId),
        transcriptIncluded: i.includeTranscript,
        note: 'Use add_golden to record ground-truth ranges. positive = should fire here; negative = should NOT fire here.'
      }
    }
  })
]

/**
 * Canonical feature extractor. Shared between MCP (`get_event_features`) and
 * the future local re-scorer so agents and the model agree on what "features"
 * means. Keep stable — adding columns is fine, reordering breaks agents.
 */
export function extractEventFeatures(ev: import('@shared/types').DetectedEvent): Record<string, number | string> {
  const byKind: Record<string, { count: number; maxWeight: number; totalWeight: number }> = {}
  for (const s of ev.signals) {
    const k = s.kind
    if (!byKind[k]) byKind[k] = { count: 0, maxWeight: 0, totalWeight: 0 }
    byKind[k].count += 1
    byKind[k].maxWeight = Math.max(byKind[k].maxWeight, s.weight)
    byKind[k].totalWeight += s.weight
  }
  return {
    eventId: ev.id,
    videoId: ev.videoId,
    category: ev.category,
    score: ev.score,
    durationSec: Number((ev.endSec - ev.startSec).toFixed(3)),
    peakOffsetSec: Number((ev.peakSec - ev.startSec).toFixed(3)),
    startSec: ev.startSec,
    endSec: ev.endSec,
    peakSec: ev.peakSec,
    numSignals: ev.signals.length,
    numKinds: Object.keys(byKind).length,
    countAudioShout:       byKind['audio_shout']?.count ?? 0,
    countAudioRms:         byKind['audio_rms']?.count ?? 0,
    countSceneCut:         byKind['scene_cut']?.count ?? 0,
    countTranscriptKw:     byKind['transcript_keyword']?.count ?? 0,
    countOcrKw:            byKind['ocr_keyword']?.count ?? 0,
    countCustom:           byKind['custom']?.count ?? 0,
    maxWeightAudioShout:   byKind['audio_shout']?.maxWeight ?? 0,
    maxWeightAudioRms:     byKind['audio_rms']?.maxWeight ?? 0,
    maxWeightSceneCut:     byKind['scene_cut']?.maxWeight ?? 0,
    maxWeightTranscriptKw: byKind['transcript_keyword']?.maxWeight ?? 0,
    maxWeightOcrKw:        byKind['ocr_keyword']?.maxWeight ?? 0,
    maxWeightCustom:       byKind['custom']?.maxWeight ?? 0
  }
}

function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  // Minimal JSON Schema generator for zod object schemas used by these tools.
  // We intentionally avoid a heavy zod-to-json-schema dep; cover the shapes we use.
  return zodToJsonSchema(schema)
}

function zodToJsonSchema(s: z.ZodTypeAny): Record<string, unknown> {
  if (s instanceof z.ZodEffects) return zodToJsonSchema(s._def.schema)
  if (s instanceof z.ZodOptional) return zodToJsonSchema(s._def.innerType)
  if (s instanceof z.ZodNullable) {
    const inner = zodToJsonSchema(s._def.innerType)
    return { ...inner, nullable: true }
  }
  if (s instanceof z.ZodDefault) return zodToJsonSchema(s._def.innerType)
  if (s instanceof z.ZodString) return { type: 'string' }
  if (s instanceof z.ZodNumber) return { type: 'number' }
  if (s instanceof z.ZodBoolean) return { type: 'boolean' }
  if (s instanceof z.ZodLiteral) return { const: s._def.value }
  if (s instanceof z.ZodEnum) return { type: 'string', enum: s._def.values }
  if (s instanceof z.ZodArray) return { type: 'array', items: zodToJsonSchema(s._def.type) }
  if (s instanceof z.ZodObject) {
    const shape = s._def.shape() as Record<string, z.ZodTypeAny>
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const [k, v] of Object.entries(shape)) {
      properties[k] = zodToJsonSchema(v)
      if (!(v instanceof z.ZodOptional || v instanceof z.ZodDefault)) required.push(k)
    }
    return { type: 'object', properties, required, additionalProperties: false }
  }
  return {}
}

export const tools = REGISTRY.map(t => ({
  name: t.name,
  description: t.description,
  inputSchema: toJsonSchema(t.schema)
}))

export async function runTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const t = REGISTRY.find(x => x.name === name)
  if (!t) throw new Error(`unknown tool: ${name}`)
  const parsed = t.schema.parse(args)
  return await t.handler(parsed)
}
