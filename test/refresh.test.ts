import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { cooldown } from '../server/net.ts'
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
  assert.deepEqual(await refresh(1, true), { added: 0, errors: [], deferred: 1 })
  assert.deepEqual(await refresh(2, true), { added: 0, errors: [], deferred: 1 })
  const resume = source(1)!.retry_after + 1
  t.mock.method(Date, 'now', () => resume)
  fail = false
  version++
  assert.deepEqual(await refresh(1, true), { added: 1, errors: [] })
  assert.equal(source(1)?.checked, source(1)?.succeeded)
  assert.equal(source(2)?.checked, other)
})

test('retry hints include seconds, HTTP dates and the Mastodon reset time', () => {
  const now = Date.now()
  const reset = new Date(now + 63000).toISOString()
  assert.equal(cooldown({ status: 429, headers: { 'retry-after': '60' } }, now), now + 60000)
  assert.equal(
    cooldown(
      { status: 200, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } },
      now,
    ),
    now + 63000,
  )
  const date = new Date(now + 60000).toUTCString()
  assert.equal(cooldown({ status: 503, headers: { 'retry-after': date } }, now), Date.parse(date))
  assert.equal(cooldown({ status: 304, headers: {} }, now), 0)
})

test('one Mastodon rate limit defers the queue on that server only', async (t) => {
  run('update sources set active=0')
  for (const [id, host] of [
    [11, '2.2.2.2'],
    [12, '2.2.2.2'],
    [13, '3.3.3.3'],
    [14, '4.4.4.4'],
  ] as const)
    run(
      "insert into sources(id,kind,name,url,selector,checked) values(?,'Mastodon','Feed',?,'',?)",
      id,
      'https://' + host + '/@user' + id + '.rss',
      id === 14 ? Date.now() : 0,
    )
  const requests: string[] = []
  t.mock.method(https, 'get', (url: URL, opts: unknown, cb: (r: Readable) => void) => {
    requests.push(url.hostname)
    const limited = url.hostname === '2.2.2.2'
    queueMicrotask(() =>
      cb(
        Object.assign(Readable.from([]), {
          statusCode: limited ? 429 : 304,
          headers: limited ? { 'retry-after': '3600' } : {},
        }),
      ),
    )
    return new EventEmitter()
  })
  const before = Date.now()
  const result = await refresh(undefined, true)
  assert.equal(result.errors.length, 1)
  assert.equal(result.deferred, 2)
  assert.ok(source(12)!.retry_after >= before + 3600000)
  assert.equal(source(12)!.checked, 0)
  assert.equal((await refresh(12, true)).deferred, 1)
  assert.equal((await refresh(13, true)).deferred, 1)
  assert.deepEqual(requests.sort(), ['2.2.2.2', '3.3.3.3'])
})
