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
    const { db, ingest } = await import('../server/db.ts')
    db.exec(
      "insert into sources(id,name,url,site,kind) values(1,'Sample','https://example.org/rss','https://example.org','RSS')",
    )
    ingest(
      1,
      ['Gardening', 'Transit', 'Astronomy'].map((title, i) => ({
        title,
        url: 'https://example.org/' + i,
        published: Date.now() - (i + 1) * 60000,
        excerpt: '',
        image: '',
        media: '',
      })),
    )
    db.exec(`update stories set tags='["sports"]' where id=2`)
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
        const call = async (name: string, args: Record<string, unknown> = {}) => {
          const response = await c.callTool({ name, arguments: args })
          const text = (response.content as { text: string }[])[0].text
          assert.ok(!response.isError, text)
          return JSON.parse(text)
        }
        for (const name of ['list_queries', 'run_query', 'brief_query', 'save_query', 'remove_query']) {
          const hints = list.tools.find((tool) => tool.name === name)?.annotations
          const write = name === 'save_query' || name === 'remove_query'
          assert.equal(hints?.readOnlyHint, !write)
          assert.equal(hints?.destructiveHint, write)
        }
        const filter = { excludeTags: [{ type: 'keyword', value: 'sports' }], hideRead: true }
        const saved = await call('save_query', {
          name: 'Highlights',
          state: { mode: 'browse', filter: { view: 'all', ...filter } },
        })
        const { id } = saved
        assert.deepEqual((await call('list_queries')).savedQueries, [saved])
        const checkPages = async () => {
          const first = await call('run_query', { id, limit: 1 })
          assert.equal(first.stories[0].title, 'Gardening')
          assert.equal(first.more, true)
          const last = await call('run_query', first.next)
          assert.equal(last.stories[0].title, 'Astronomy')
          assert.equal(last.more, false)
        }
        await checkPages()
        const edited = await call('save_query', {
          id,
          name: 'Reader highlights',
          state: { mode: 'reader', scope: 1, filter: { ...filter, publishedHours: 24 } },
        })
        assert.equal(edited.id, id)
        assert.deepEqual((await call('list_queries', { id })).savedQueries, [edited])
        await checkPages()
        const rules = (name: string, args: object = {}) => call(name, { source: 1, ...args })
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
        const { topics, savedQueries } = await fetch(base + '/api/tool/library', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then((r) => r.json())
        assert.equal(topics[0].name, 'Weather')
        assert.deepEqual(savedQueries, [edited])
        assert.deepEqual(await call('remove_query', { id }), { removed: true })
        assert.deepEqual((await call('list_queries')).savedQueries, [])
        assert.equal((await c.callTool({ name: 'run_query', arguments: { id } })).isError, true)
        await c.callTool({ name: 'topic', arguments: { name: 'Weather', action: 'remove' } })
      } finally {
        await c.close()
      }
    }
  },
)
