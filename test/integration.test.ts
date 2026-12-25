import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    const dir = mkdtempSync(join(tmpdir(), 'rag-mcp-'))
    process.env.READER_DB = join(dir, 'fixture.sqlite')
    const { db } = await import('../server/db.ts')
    db.exec(
      "insert into sources(id,name,url,site,kind) values(1,'Sample','https://example.org/rss','https://example.org','RSS')",
    )
    db.close()
    const server = spawn(process.execPath, ['server/index.ts'], {
      env: { ...process.env, PORT, READER_NO_WORKERS: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(() => {
      server.kill()
      rmSync(dir, { recursive: true, force: true })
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
          [
            'tag',
            'insight',
            'browse',
            'refresh',
            'get_source_rules',
            'preview_source_rules',
            'review_source_rules',
            'set_source_rules',
          ].every((name) => list.tools.some((tool) => tool.name === name)),
        )
        assert.ok(!list.tools.find((tool) => tool.name === 'firefox'))
        const rules = async (name: string, args: object = {}) => {
          const response = await c.callTool({ name, arguments: { source: 1, ...args } })
          const text = (response.content as { text: string }[])[0].text
          assert.ok(!response.isError, text)
          return JSON.parse(text)
        }
        const { revision } = await rules('get_source_rules')
        const config = {
          defaultTags: ['test'],
          rules: [{ name: 'Title', field: 'title', pattern: '^Foo', regex: true, priority: 'skim' }],
        }
        await rules('preview_source_rules', { config })
        await rules('set_source_rules', { revision, config })
        const check = await fetch(base + '/api/tool/get_source_rules', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ source: 1 }),
        }).then((r) => r.json())
        assert.equal(check.config.rules[0].priority, 'skim')
        await rules('set_source_rules', {
          revision: check.revision,
          config: { defaultTags: [], rules: [] },
        })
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
