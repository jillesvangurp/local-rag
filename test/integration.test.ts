import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

test(
  'HTTP and stdio MCP share the UI library and reject cross-origin requests',
  { timeout: 22000 },
  async (t) => {
    const PORT = '' + (35000 + Math.floor(Math.random() * 20000))
    const server = spawn(process.execPath, ['server/index.ts'], {
      env: { ...process.env, PORT, READER_DB: ':memory:', READER_NO_WORKERS: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(() => {
      server.kill()
    })
    const base = 'http://127.0.0.1:' + PORT
    await once(server.stdout, 'data')
    const forbidden = await fetch(base + '/api/tool/library', {
      method: 'POST',
      headers: { origin: 'https://example.com', 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(forbidden.status, 403)
    for (const transport of [
      new StreamableHTTPClientTransport(new URL(base + '/mcp')),
      new StdioClientTransport({ command: process.execPath, args: ['server/stdio.ts'], env: { PORT } }),
    ]) {
      const c = new Client({ name: 'test', version: '1' })
      await c.connect(transport)
      try {
        const list = await c.listTools()
        assert.ok(
          ['tag', 'insight', 'browse', 'refresh'].every((name) =>
            list.tools.some((tool) => tool.name === name),
          ),
        )
        assert.ok(!list.tools.find((tool) => tool.name === 'firefox'))
        const response = await c.callTool({
          name: 'topic',
          arguments: { name: 'Weather', action: 'track' },
        })
        assert.ok(!response.isError)
        const { topics } = await fetch(base + '/api/tool/library', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then((r) => r.json())
        assert.equal(topics[0].name, 'Weather')
        await c.callTool({ name: 'topic', arguments: { name: 'Weather', action: 'remove' } })
      } finally {
        await c.close()
      }
    }
  },
)
