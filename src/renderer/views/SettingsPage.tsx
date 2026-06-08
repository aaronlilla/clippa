import { useEffect, useState } from 'react'
import type { Settings, McpStatus, Profile } from '@shared/types'

export default function SettingsPage(): JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [mcp, setMcp] = useState<McpStatus | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [newToken, setNewToken] = useState<string | null>(null)

  const refresh = async (): Promise<void> => {
    const [s, m, p] = await Promise.all([
      window.clippa.settings.get(),
      window.clippa.mcp.status(),
      window.clippa.profiles.list()
    ])
    setSettings(s); setMcp(m); setProfiles(p)
  }

  useEffect(() => {
    void refresh()
    const off = window.clippa.on('mcp:status', setMcp)
    return () => { off() }
  }, [])

  if (!settings || !mcp) return <div className="p-6 text-neutral-500">Loading…</div>

  async function save(patch: Partial<Settings>): Promise<void> {
    const next = await window.clippa.settings.update(patch as never)
    setSettings(next)
  }

  async function chooseDir(key: 'mediaDir' | 'exportDir'): Promise<void> {
    const path = await window.clippa.system.chooseDirectory()
    if (path) await save({ [key]: path } as Partial<Settings>)
  }

  async function rotateToken(): Promise<void> {
    const r = await window.clippa.mcp.rotateToken()
    setNewToken(r.token)
  }

  return (
    <div className="p-6 max-w-3xl space-y-8">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <Section title="Storage">
        <Row label="Media directory" value={settings.mediaDir} onChoose={() => void chooseDir('mediaDir')} />
        <Row label="Export directory" value={settings.exportDir} onChoose={() => void chooseDir('exportDir')} />
      </Section>

      <Section title="External tools">
        <Row
          label="yt-dlp path"
          value={settings.ytDlpPath ?? '(auto — from PATH)'}
          placeholder="Override yt-dlp binary"
          onText={(v) => void save({ ytDlpPath: v || null })}
        />
        <Row
          label="ffmpeg path"
          value={settings.ffmpegPath ?? '(auto — ffmpeg-static / PATH)'}
          placeholder="Override ffmpeg binary"
          onText={(v) => void save({ ffmpegPath: v || null })}
        />
      </Section>

      <Section title="Transcription (whisper.cpp)">
        <p className="text-xs text-neutral-500 max-w-prose">
          Install <a className="text-accent hover:underline" href="https://github.com/ggerganov/whisper.cpp" target="_blank" rel="noreferrer">whisper.cpp</a> and download a ggml model (e.g. <code>ggml-base.en.bin</code>).
          Leave blank to skip transcription.
        </p>
        <Row
          label="whisper-cli path"
          value={settings.whisperCliPath ?? ''}
          placeholder="C:\\tools\\whisper\\whisper-cli.exe"
          onText={(v) => void save({ whisperCliPath: v || null })}
        />
        <Row
          label="model path"
          value={settings.whisperModelPath ?? ''}
          placeholder="C:\\tools\\whisper\\ggml-base.en.bin"
          onText={(v) => void save({ whisperModelPath: v || null })}
        />
      </Section>

      <Section title="OCR (tesseract.js)">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.ocrEnabled}
            onChange={e => void save({ ocrEnabled: e.target.checked })}
          />
          Enable OCR over sampled frames (adds a few minutes on first run to download the English language data)
        </label>
        <label className="block text-xs text-neutral-400">
          Sample every {settings.ocrEveryNSec}s
          <input
            type="range" min={1} max={30} step={1}
            value={settings.ocrEveryNSec}
            onChange={e => void save({ ocrEveryNSec: Number(e.target.value) })}
            className="w-full"
          />
        </label>
      </Section>

      <Section title="Analysis profile">
        <select
          value={settings.activeProfileId ?? ''}
          onChange={e => void save({ activeProfileId: e.target.value || null })}
          className="w-full bg-surface-2 border border-surface-3 rounded px-3 py-2 text-sm"
        >
          <option value="">(use default: WoW Generic)</option>
          {profiles.map(p => (
            <option key={p.id} value={p.id}>{p.name} {p.builtin ? '(built-in)' : ''}</option>
          ))}
        </select>
        <SignalToggles
          activeProfileId={settings.activeProfileId}
          profiles={profiles}
          onProfilesChanged={refresh}
        />
      </Section>

      <Section title="MCP server (for agents)">
        <div className="text-sm space-y-2">
          <div className="flex items-center gap-2">
            <span className={`inline-block w-2 h-2 rounded-full ${mcp.running ? 'bg-emerald-400' : 'bg-neutral-500'}`} />
            <span>{mcp.running ? `running on ${mcp.host}:${mcp.port}` : 'stopped'}</span>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void window.clippa.mcp.start()} className="bg-surface-2 hover:bg-surface-3 px-3 py-1.5 rounded text-sm">Start</button>
            <button onClick={() => void window.clippa.mcp.stop()} className="bg-surface-2 hover:bg-surface-3 px-3 py-1.5 rounded text-sm">Stop</button>
            <button onClick={() => void rotateToken()} className="bg-surface-2 hover:bg-surface-3 px-3 py-1.5 rounded text-sm">Rotate token</button>
          </div>
          <div className="text-xs text-neutral-400">
            Endpoint: <code>http://{mcp.host}:{mcp.port}/mcp</code>
          </div>
          <div className="text-xs text-neutral-400">
            Token: {mcp.tokenPreview ?? '—'}
          </div>
          {newToken && (
            <div className="text-xs bg-amber-500/10 border border-amber-500/30 rounded p-2">
              New token — copy now, it won't be shown again:<br />
              <code className="break-all">{newToken}</code>
            </div>
          )}
          <p className="text-xs text-neutral-500 max-w-prose">
            External agents connect via MCP Streamable HTTP. Use the rotate button to invalidate old tokens.
            For stdio-only clients, run <code>npm run mcp:stdio</code> with <code>CLIPPA_MCP_TOKEN</code> in the env.
          </p>
        </div>
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <section className="bg-surface-1 border border-surface-3 rounded p-4 space-y-3">
      <h2 className="text-sm uppercase tracking-wide text-neutral-400">{title}</h2>
      {children}
    </section>
  )
}

const SIGNAL_KINDS: Array<{ kind: string; label: string; desc: string }> = [
  { kind: 'audio_shout', label: 'Audio shout (RMS z-score)', desc: 'Big volume spikes vs. the VOD baseline.' },
  { kind: 'audio_rms', label: 'Audio top-5% (fallback)', desc: 'Surfaces the loudest seconds even on flat audio.' },
  { kind: 'custom', label: 'Silence-before-loud', desc: 'Quiet pre-roll into a sudden spike. "Wipe / clutch" signature.' },
  { kind: 'scene_cut', label: 'Scene cut', desc: 'Frame-to-frame visual change beyond threshold.' },
  { kind: 'transcript_keyword', label: 'Transcript keywords', desc: 'Whisper transcript hits on profile keyword list.' },
  { kind: 'ocr_keyword', label: 'OCR keywords', desc: 'On-screen UI text hits on profile keyword list.' }
]

function SignalToggles({ activeProfileId, profiles, onProfilesChanged }: {
  activeProfileId: string | null
  profiles: Profile[]
  onProfilesChanged: () => void
}): JSX.Element | null {
  const active = profiles.find(p => p.id === (activeProfileId ?? 'prf_wow_generic')) ?? profiles[0]
  if (!active) return null
  const enabledMap = active.config.signals?.enabled ?? {}

  async function toggle(kind: string, next: boolean): Promise<void> {
    const patch = {
      config: {
        ...active!.config,
        signals: {
          ...(active!.config.signals ?? {}),
          enabled: { ...enabledMap, [kind]: next }
        }
      }
    }
    try {
      await window.clippa.profiles.update(active!.id, patch)
      onProfilesChanged()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  async function cloneAndEdit(): Promise<void> {
    const dup = await window.clippa.profiles.create({
      name: `${active!.name} (custom)`,
      game: active!.game,
      description: active!.description,
      config: active!.config
    })
    await window.clippa.settings.update({ activeProfileId: (dup as Profile).id })
    onProfilesChanged()
  }

  return (
    <div className="mt-3 border-t border-surface-3 pt-3 space-y-2">
      <div className="flex items-baseline justify-between">
        <div className="text-xs uppercase tracking-wide text-neutral-400">Signal toggles</div>
        {active.builtin && (
          <button onClick={() => void cloneAndEdit()} className="text-xs bg-surface-3 px-2 py-0.5 rounded hover:bg-accent-soft">
            Clone to customize
          </button>
        )}
      </div>
      <ul className="space-y-1">
        {SIGNAL_KINDS.map(s => {
          const isOn = enabledMap[s.kind as keyof typeof enabledMap] !== false
          return (
            <li key={s.kind} className="flex items-start gap-3 text-xs">
              <input
                type="checkbox"
                checked={isOn}
                disabled={active.builtin}
                onChange={e => void toggle(s.kind, e.target.checked)}
                className="mt-0.5"
              />
              <div className="flex-1">
                <div className={active.builtin ? 'text-neutral-500' : 'text-neutral-200'}>{s.label}</div>
                <div className="text-neutral-500">{s.desc}</div>
              </div>
            </li>
          )
        })}
      </ul>
      {active.builtin && (
        <p className="text-[11px] text-neutral-500">
          Built-in profiles can't be edited in place. Clone to customize.
        </p>
      )}
    </div>
  )
}

function Row({ label, value, onChoose, onText, placeholder }: {
  label: string
  value: string
  onChoose?: () => void
  onText?: (v: string) => void
  placeholder?: string
}): JSX.Element {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="grid grid-cols-[160px_1fr_auto] items-center gap-2 text-sm">
      <div className="text-neutral-400">{label}</div>
      {onText ? (
        <input
          value={draft === '(auto — from PATH)' || draft === '(auto — ffmpeg-static / PATH)' ? '' : draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={e => onText(e.target.value)}
          placeholder={placeholder}
          className="bg-surface-2 border border-surface-3 rounded px-2 py-1"
        />
      ) : (
        <div className="truncate text-neutral-300 bg-surface-2 border border-surface-3 rounded px-2 py-1">{value}</div>
      )}
      {onChoose && <button onClick={onChoose} className="text-xs bg-surface-3 px-2 py-1 rounded">Browse…</button>}
    </div>
  )
}
