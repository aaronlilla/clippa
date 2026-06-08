#!/usr/bin/env node
/**
 * Stdio bridge: a tiny CLI that lets stdio-only MCP clients (editors, agents
 * using MCP stdio transport) talk to the running Clippa app's local HTTP
 * MCP server.
 *
 * Usage:
 *   node out/main/mcp/stdio-bridge.js
 *
 * Environment:
 *   CLIPPA_MCP_URL   default http://127.0.0.1:39127/mcp
 *   CLIPPA_MCP_TOKEN required bearer token (print from app Settings > MCP)
 *
 * The bridge creates its own MCP Server instance backed by a direct connection
 * to the app's HTTP transport using the StreamableHTTPClientTransport, then
 * relays stdio <-> HTTP. Each stdio client gets its own HTTP session.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js'

async function main(): Promise<void> {
  const url = process.env.CLIPPA_MCP_URL ?? 'http://127.0.0.1:39127/mcp'
  const token = process.env.CLIPPA_MCP_TOKEN
  if (!token) {
    process.stderr.write('CLIPPA_MCP_TOKEN is required. Get it from the Clippa app > Settings > MCP.\n')
    process.exit(2)
  }

  const upstream = new Client({ name: 'clippa-stdio-bridge', version: '0.1.0' }, {})
  await upstream.connect(new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } }
  }))

  const local = new Server({ name: 'clippa-bridge', version: '0.1.0' }, { capabilities: { tools: {}, resources: {} } })

  local.setRequestHandler(ListToolsRequestSchema, async () => upstream.listTools())
  local.setRequestHandler(CallToolRequestSchema, async (req) =>
    upstream.callTool({ name: req.params.name, arguments: req.params.arguments ?? {} })
  )
  local.setRequestHandler(ListResourcesRequestSchema, async () => upstream.listResources())
  local.setRequestHandler(ReadResourceRequestSchema, async (req) =>
    upstream.readResource({ uri: req.params.uri })
  )

  const stdio = new StdioServerTransport()
  await local.connect(stdio)
  process.stderr.write(`[clippa-bridge] connected to ${url}\n`)
}

main().catch(err => {
  process.stderr.write(`[clippa-bridge] fatal: ${err?.stack ?? err?.message ?? err}\n`)
  process.exit(1)
})
