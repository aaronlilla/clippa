import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  type CallToolRequest,
  type ListResourcesRequest,
  type ReadResourceRequest
} from '@modelcontextprotocol/sdk/types.js'
import { tools, runTool } from './tools'
import { resources, readResource } from './resources'
import { logger } from '../util/log'

const log = logger('mcp:server')

/**
 * Build a fresh MCP Server instance. One server per transport session.
 */
export function buildMcpServer(): Server {
  const server = new Server(
    { name: 'clippa', version: '0.1.0' },
    { capabilities: { tools: {}, resources: {} } }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(t => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema
    }))
  }))

  server.setRequestHandler(CallToolRequestSchema, async (req: CallToolRequest) => {
    const name = req.params.name
    const args = (req.params.arguments ?? {}) as Record<string, unknown>
    log.debug('tool call', { name })
    try {
      const result = await runTool(name, args)
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        isError: true,
        content: [{ type: 'text', text: `error: ${msg}` }]
      }
    }
  })

  server.setRequestHandler(ListResourcesRequestSchema, async (_req: ListResourcesRequest) => ({
    resources: resources()
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (req: ReadResourceRequest) => {
    const uri = req.params.uri
    const body = await readResource(uri)
    return {
      contents: [{
        uri,
        mimeType: 'application/json',
        text: JSON.stringify(body, null, 2)
      }]
    }
  })

  return server
}
