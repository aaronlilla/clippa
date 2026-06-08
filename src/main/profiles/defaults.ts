import type { Profile, ProfileConfig } from '@shared/types'
import { Profiles } from '../db/repo'

const WOW_GENERIC: ProfileConfig = {
  audio: { rmsWindowSec: 1.0, rmsSpikeZ: 1.5, shoutFreqHzMin: 250, shoutFreqHzMax: 4000 },
  transcript: {
    keywords: [
      'pop everything', 'use cds', 'cooldowns', 'lust', 'bloodlust', 'heroism', 'combat res',
      "let's go", 'holy shit', 'oh my god', 'one shot', 'wipe', 'wiped', 'dead', 'res',
      'clutch', 'pop', 'kick', 'interrupt', 'boss', 'kill', 'pull', 'big pull'
    ],
    keywordWeight: 0.8
  },
  ocr: {
    keywords: [
      'You have slain', 'Achievement', 'Mythic Keystone', 'Dungeon Complete',
      'You Died', 'Release Spirit', 'Honor Kill', 'Killing Blow', 'Encounter'
    ],
    keywordWeight: 0.9
  },
  scene: { minCutSpacingSec: 3, visualChangeThreshold: 0.22 },
  scoring: {
    categoryWeights: {
      boss_kill: 1.3, wipe: 0.9, near_wipe: 1.1, big_pull: 1.1,
      combat_spike: 0.8, loot: 0.8, achievement: 1.2, reaction: 1.0,
      laughter: 1.0, panic: 1.0, bug_or_strange: 1.1,
      pvp_play: 1.1, progression: 1.2, generic: 0.6
    },
    minScore: 0.15,
    mergeWindowSec: 5
  },
  clip: { defaultLeadSec: 10, defaultTailSec: 5, minLenSec: 5, maxLenSec: 90 }
}

const BUILTINS: Array<Omit<Profile, 'builtin'>> = [
  {
    id: 'prf_wow_generic',
    name: 'WoW — Generic Highlights',
    game: 'wow',
    description: 'General-purpose profile for WoW highlight detection across dungeon, raid, and PvP content.',
    config: WOW_GENERIC
  },
  {
    id: 'prf_wow_mplus',
    name: 'WoW — Mythic+',
    game: 'wow',
    description: 'Tuned for Mythic+ dungeons: big pulls, death spikes, keystone UI moments.',
    config: {
      ...WOW_GENERIC,
      transcript: {
        ...WOW_GENERIC.transcript,
        keywords: [...WOW_GENERIC.transcript.keywords, 'timed', 'on time', 'in time', 'key', 'depleted']
      },
      scoring: {
        ...WOW_GENERIC.scoring,
        categoryWeights: { ...WOW_GENERIC.scoring.categoryWeights, big_pull: 1.4, wipe: 1.1 }
      }
    }
  }
]

export function seedBuiltinProfiles(): void {
  for (const p of BUILTINS) {
    Profiles.upsertBuiltin({ ...p, builtin: true })
  }
}
