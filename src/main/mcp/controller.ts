import { randomBytes, createHash } from 'node:crypto'
import { getSettings, updateSettings } from '../services/settings'
import { McpTokens, SettingsRepo } from '../db/repo'
import { bus } from '../jobs/bus'
import { logger } from '../util/log'
import type { McpStatus } from '@shared/types'
import { startHttpTransport, stopHttpTransport, isHttpRunning } from './transport-http'

const log = logger('mcp')
const TOKEN_KEY = 'mcp.currentToken' // stored in plain settings table for Phase 1; move to OS keychain later

export function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex')
}

export function getCurrentToken(): string | null {
  const raw = SettingsRepo.getRaw(TOKEN_KEY)
  return typeof raw === 'string' ? raw : null
}

function setCurrentToken(token: string): void {
  const hash = sha256(token)
  McpTokens.revokeAll()
  McpTokens.insert(hash, 'primary')
  SettingsRepo.setRaw(TOKEN_KEY, token)
}

export function ensureTokenExists(): string {
  const existing = getCurrentToken()
  if (existing) return existing
  const t = 'clp_' + randomBytes(24).toString('base64url')
  setCurrentToken(t)
  return t
}

export function rotateMcpToken(): { token: string } {
  const t = 'clp_' + randomBytes(24).toString('base64url')
  setCurrentToken(t)
  return { token: t }
}

export function mcpStatus(): McpStatus {
  const { mcp } = getSettings()
  const token = getCurrentToken()
  return {
    running: isHttpRunning(),
    host: mcp.host,
    port: mcp.port,
    tokenPreview: token ? `${token.slice(0, 6)}…${token.slice(-4)}` : null
  }
}

export async function startMcp(): Promise<void> {
  const settings = getSettings()
  if (!settings.mcp.enabled) {
    log.info('mcp disabled in settings; skipping start')
    bus.emitT('mcp:status', mcpStatus())
    return
  }
  ensureTokenExists()
  await startHttpTransport({ host: settings.mcp.host, port: settings.mcp.port })
  bus.emitT('mcp:status', mcpStatus())
  log.info('mcp server started', { host: settings.mcp.host, port: settings.mcp.port })
}

export async function stopMcp(): Promise<void> {
  await stopHttpTransport()
  bus.emitT('mcp:status', mcpStatus())
  log.info('mcp server stopped')
}

export async function setMcpEnabled(enabled: boolean): Promise<void> {
  updateSettings({ mcp: { ...getSettings().mcp, enabled } })
  if (enabled) await startMcp(); else await stopMcp()
}
