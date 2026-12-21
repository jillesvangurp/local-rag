import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { readerPort } from './port.ts'

// Forward to the running reader. No second database or model worker.
const client = new Client({ name: 'news-agent-bridge', version: '1.0.0' })
await client.connect(
  new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + readerPort + '/mcp')),
)
const server = new Server(
  { name: 'news-agent', title: 'News Agent', version: '1.0.0' },
  { capabilities: { tools: {} } },
)
server.setRequestHandler(ListToolsRequestSchema, () => client.listTools())
server.setRequestHandler(CallToolRequestSchema, async (req) => await client.callTool(req.params))
server.onclose = () => {
  void client.close()
}
await server.connect(new StdioServerTransport())
