import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildMcpServer } from './server'
import { sha256, getCurrentToken } from './controller'
import { McpTokens } from '../db/repo'
import { logger } from '../util/log'

const log = logger('mcp:http')

interface Session {
  transport: StreamableHTTPServerTransport
}

let http: HttpServer | null = null
const sessions = new Map<string, Session>()

export function isHttpRunning(): boolean {
  return http !== null
}

export async function startHttpTransport(opts: { host: string; port: number }): Promise<void> {
  if (http) return
  http = createServer((req, res) => void handle(req, res))
  await new Promise<void>((resolve, reject) => {
    http!.once('error', reject)
    http!.listen(opts.port, opts.host, () => resolve())
  })
}

export async function stopHttpTransport(): Promise<void> {
  if (!http) return
  for (const s of sessions.values()) await s.transport.close().catch(() => {})
  sessions.clear()
  await new Promise<void>(r => http!.close(() => r()))
  http = null
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // CORS preflight for local browsers / agent toolkits
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders())
    res.end()
    return
  }

  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', ...corsHeaders() })
    res.end(JSON.stringify({ ok: true, name: 'clippa', version: '0.1.0' }))
    return
  }

  if (!req.url?.startsWith('/mcp')) {
    res.writeHead(404, corsHeaders()); res.end('not found'); return
  }

  if (!authorize(req)) {
    res.writeHead(401, { 'www-authenticate': 'Bearer realm="clippa"', ...corsHeaders() })
    res.end('unauthorized')
    return
  }

  try {
    // StreamableHTTP transport handles session routing via Mcp-Session-Id header.
    const existingId = (req.headers['mcp-session-id'] as string | undefined) ?? undefined
    let session = existingId ? sessions.get(existingId) : undefined

    if (!session) {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
          log.info('session initialized', { id })
        }
      })
      const server = buildMcpServer()
      await server.connect(transport)
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId)
      }
      session = { transport }
      // Transport assigns sessionId on first request; store under resulting id after handle.
    }

    await session.transport.handleRequest(req, res)
    if (session.transport.sessionId && !sessions.has(session.transport.sessionId)) {
      sessions.set(session.transport.sessionId, session)
    }
  } catch (err) {
    log.error('mcp http error', { err: (err as Error).message })
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json', ...corsHeaders() })
      res.end(JSON.stringify({ error: (err as Error).message }))
    }
  }
}

function corsHeaders(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type, authorization, mcp-session-id',
    'access-control-expose-headers': 'mcp-session-id'
  }
}

function authorize(req: IncomingMessage): boolean {
  const auth = req.headers['authorization']
  if (!auth || typeof auth !== 'string') return false
  const m = auth.match(/^Bearer\s+(.+)$/i)
  if (!m) return false
  const token = m[1]!.trim()
  const current = getCurrentToken()
  if (current && token === current) return true
  // Also allow any non-revoked token (supports future multi-token scenarios)
  return McpTokens.isValid(sha256(token))
}
