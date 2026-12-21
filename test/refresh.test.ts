import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'

process.env.READER_DB = ':memory:'
process.env.READER_NO_WORKERS = '1'
const { startRefresh, refreshAll, refreshStatus } = await import('../server/refresh.ts')
const { follow, refresh, story, run, source } = await import('../server/db.ts')
test('parallel refresh adds every result and reuses ETags', async (t) => {
  let version = 1
  let fail = false
  let matches = 0
  t.mock.method(
    https,
    'get',
    (_url: URL, options: { headers: Record<string, string> }, cb: (response: Readable) => void) => {
      const req = new EventEmitter()
      const etag = '"' + version + '"'
      const same = options.headers['If-None-Match'] === etag
      if (same) matches++
      const body =
        '<rss><channel><title>Channel</title><item><title>New item</title><link>https://example.net/' +
        version +
        '</link></item></channel></rss>'
      const response = Object.assign(Readable.from(same ? [] : [Buffer.from(body)]), {
        statusCode: fail ? 503 : same ? 304 : 200,
        headers: { etag },
      })
      queueMicrotask(() => cb(response))
      return req
    },
  )
  for (let i = 1; i <= 5; i++) await follow('https://1.1.1.1/feed/' + i)
  run("update stories set summary='Cached' where id=1")
  version++
  assert.deepEqual(await refresh(undefined, true), { added: 5, errors: [] })
  assert.deepEqual(await refresh(undefined, true), { added: 0, errors: [] })
  assert.equal(matches, 5)
  assert.equal(story(1)?.summary, 'Cached')
  run('update sources set active=0 where id=5')
  const job = startRefresh()
  assert.equal(job.running, true)
  assert.equal(job.total, 4)
  assert.equal(startRefresh(), job)
  await Promise.all([refreshAll(), refreshAll()])
  assert.equal(matches, 9)
  assert.equal(refreshStatus().running, false)
  assert.equal(job.checked, 4)
  assert.equal(source(1)?.checked, source(1)?.succeeded)
  const success = source(1)?.succeeded
  const other = source(2)?.checked
  fail = true
  const failed = await refresh(1, true)
  assert.equal(failed.errors.length, 1)
  assert.ok(failed.errors[0].includes('(' + source(1)?.kind + ')'))
  assert.equal(source(1)?.succeeded, success)
  assert.equal(source(2)?.checked, other)
  fail = false
  version++
  assert.deepEqual(await refresh(1, true), { added: 1, errors: [] })
  assert.equal(source(1)?.checked, source(1)?.succeeded)
  assert.equal(source(2)?.checked, other)
})
