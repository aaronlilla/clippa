import { SettingsRepo } from '../db/repo'
import { getPaths } from '../util/paths'
import type { Settings } from '@shared/types'

const KEY = 'app'

function defaults(): Settings {
  const p = getPaths()
  return {
    mediaDir: p.mediaDir,
    exportDir: p.exportDir,
    ytDlpPath: null,
    ffmpegPath: null,
    whisperCliPath: null,
    whisperModelPath: null,
    ocrEnabled: true,
    ocrEveryNSec: 5,
    mcp: { enabled: true, host: '127.0.0.1', port: 39127 },
    feedback: { implicitNegativesEnabled: true, sessionIdleMinutes: 5 },
    activeProfileId: null
  }
}

export function getSettings(): Settings {
  const raw = SettingsRepo.getRaw(KEY) as Partial<Settings> | undefined
  const d = defaults()
  return {
    ...d, ...raw,
    mcp: { ...d.mcp, ...raw?.mcp },
    feedback: { ...d.feedback, ...raw?.feedback }
  }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const cur = getSettings()
  const next: Settings = {
    ...cur, ...patch,
    mcp: { ...cur.mcp, ...(patch.mcp ?? {}) },
    feedback: { ...cur.feedback, ...(patch.feedback ?? {}) }
  }
  SettingsRepo.setRaw(KEY, next)
  return next
}
