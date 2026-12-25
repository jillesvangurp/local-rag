import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Run outside the checkout so missing dependencies cannot resolve from the developer's install.
export async function checkPackage(archive: string, portable: boolean) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'Local Rag test-')))
  const windows = process.platform === 'win32'
  const probe = createServer()
  try {
    if (windows) execFileSync('tar.exe', ['-xf', archive], { cwd: home })
    else execFileSync('unzip', ['-q', archive], { cwd: home })
    let app = join(home, 'Local Rag')
    for (const name of ['data', '.env', '.git', 'test', 'node_modules/vite', 'node_modules/playwright'])
      assert(!existsSync(join(app, name)), name)
    assert.equal(existsSync(join(app, 'runtime')), !portable)

    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const address = probe.address()
    assert(address && typeof address !== 'string')
    const url = 'http://127.0.0.1:' + address.port
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      READER_DATA_DIR: '',
      READER_DB: '',
      READER_NO_WORKERS: '1',
      PORT: String(address.port),
    }
    const options = { cwd: home, env }
    function command(): [string, string[]] {
      if (!windows) return [join(app, 'Local Rag.command'), ['--no-open']]
      return [
        portable ? process.execPath : join(app, 'runtime/node.exe'),
        [join(app, 'start.mjs'), '--no-open'],
      ]
    }
    const [executable, args] = command()
    const config = execFileSync(executable, [...args.slice(0, -1), 'mcp:config'], options)
    const bridge = JSON.parse(config.toString()).mcpServers.daybook
    assert.equal(bridge.env.PORT, env.PORT)
    assert.equal(bridge.args[0], join(app, 'server/stdio.ts'))
    if (!portable) assert.equal(bridge.command, join(app, windows ? 'runtime/node.exe' : 'runtime/node'))
    const busy = spawnSync(...command(), { ...options, timeout: 15000, encoding: 'utf8' })
    assert.equal(busy.status, 1, busy.stderr)
    assert.match(busy.stderr, /already in use/)
    assert(!busy.stdout.includes(url))
    probe.close()
    await once(probe, 'close')

    async function post(route: string, body = {}) {
      const response = await fetch(url + '/api/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      })
      assert.equal(response.status, 200, route)
      return response.json()
    }
    for (const first of [true, false]) {
      if (!first) {
        const moved = join(home, 'Updated reader')
        renameSync(app, moved)
        app = moved
      }
      const child = spawn(...command(), { ...options, stdio: ['ignore', 'pipe', 'inherit'] })
      const exited = once(child, 'exit')
      const timeout = setTimeout(() => child.kill(), 30000)
      try {
        let log = ''
        for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
          log += chunk
          if (log.includes(url)) break
        }
        assert(log.includes(url), log)
        const page = await (await fetch(url)).text()
        const asset = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
        assert(asset && (await fetch(url + asset)).ok)
        const library = await post('tool/library')
        assert.equal(library.total, 0)
        if (first) {
          assert.deepEqual(library.topics, [])
          await post('tool/topic', { name: 'Test topic', action: 'track' })
          const labels = await post('map-labels', { bounds: [13, 52, 14, 53] })
          assert(labels.some((l: { name: string }) => l.name === 'Berlin'))
        } else {
          assert.equal(library.topics[0].name, 'Test topic')
        }
        assert(existsSync(join(home, '.local-rag/daybook.sqlite')))
        assert(!existsSync(join(app, 'data')))
      } finally {
        clearTimeout(timeout)
        child.kill()
        await exited
      }
    }
    console.log('Verified ZIP startup, port conflict, UI assets, map and library persistence.')
  } finally {
    if (probe.listening) probe.close()
    rmSync(home, { recursive: true, force: true })
  }
}
