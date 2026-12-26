import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { cooldown, download } from '../server/net.ts'
import { Readable } from 'node:stream'

process.env.READER_DB = ':memory:'
process.env.READER_NO_WORKERS = '1'
const { startRefresh, refreshAll, refreshStatus } = await import('../server/refresh.ts')
const { follow, refresh, story, run, source } = await import('../server/db.ts')

test('an immediate connection failure reaches the request error handler', async (t) => {
  const failure = Object.assign(new Error('Network unreachable'), { code: 'ENETUNREACH' })
  t.mock.method(https, 'get', (url: URL, options: https.RequestOptions) => {
    const req = new EventEmitter()
    // Node wires socket errors to the request after starting the lookup.
    options.lookup!(url.hostname, { family: 4 }, () => {
      assert.ok(req.listenerCount('error'), 'connection started before error handling was ready')
      req.emit('error', failure)
    })
    return req
  })
  await assert.rejects(download('https://1.0.0.1/feed'), failure)
})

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

test('busy news polls faster, including when a publisher returns 304', async (t) => {
  const entries = Array.from(
    { length: 10 },
    (_, n) => `<item><title>Report ${n}</title><link>https://example.net/${n}</link></item>`,
  ).join('')
  let unchanged = false
  t.mock.method(https, 'get', (_url: URL, opts: unknown, cb: (response: Readable) => void) => {
    const body = Buffer.from(`<rss><channel><title>Daily News</title>${entries}</channel></rss>`)
    const response = Object.assign(Readable.from(unchanged ? [] : [body]), {
      statusCode: unchanged ? 304 : 200,
      headers: { etag: '"edition"' },
    })
    queueMicrotask(() => cb(response))
    return new EventEmitter()
  })
  const { id } = await follow('https://8.8.8.8/rss')
  const minutes = () => (source(id)!.due - source(id)!.succeeded) / 60000
  assert.equal(minutes(), 10)
  unchanged = true
  for (const [group, volume, expected] of [
    ['News', 10, 10],
    ['News', 3, 30],
    ['News', 0.5, 180],
    ['Blogs', 10, 30],
    ['Blogs', 3, 60],
  ] as const) {
    run('update sources set volume=?,shelf=? where id=?', volume, group, id)
    assert.deepEqual(await refresh(id, true), { added: 0, errors: [] })
    assert.equal(minutes(), expected)
  }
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

test('custom intervals, due-only jobs, scheduled checks and dashboard history agree', async (t) => {
  const { execute } = await import('../server/tools.ts')
  const { syncStatus, scheduledRefresh } = await import('../server/refresh.ts')
  const { syncDashboard, syncHistoryForSource } = await import('../server/sync-dashboard.ts')
  const { ingest, prune, day } = await import('../server/db.ts')
  run('update sources set active=0')
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const requests: string[] = []
  t.mock.method(https, 'get', (url: URL, opts: unknown, cb: (r: Readable) => void) => {
    requests.push(url.hostname)
    queueMicrotask(() => cb(Object.assign(Readable.from([]), { statusCode: 304, headers: {} })))
    return new EventEmitter()
  })
  for (const id of [41, 42, 43])
    run(
      "insert into sources(id,kind,name,url,selector,checked,succeeded) values(?,'RSS','Sample',?,'',?,?)",
      id,
      'https://8.8.8.' + (id - 40) + '/feed',
      now,
      now,
    )
  const edit = (id: number, intervalMinutes: number) => execute('edit_source', { id, intervalMinutes })
  await edit(41, 15)
  await edit(42, 43200)
  await assert.rejects(edit(42, 1))
  assert.equal(source(42)!.due, now + 30 * day)
  const later = now + day
  run("update sources set due=?,retry_after=?,error='Previous error' where id=43", later, later)
  await edit(43, 15)
  assert.equal(source(43)!.due, later)
  now += 15 * 60000
  assert.equal(syncStatus().dueCount, 1)
  const job = startRefresh('due')
  assert.equal(job.total, 1)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(job.running, false)
  assert.deepEqual(job.errors, [])
  assert.deepEqual(requests, ['8.8.8.1'])
  assert.equal(source(41)!.due, now + 15 * 60000)
  assert.equal(syncHistoryForSource(41)[0].trigger, 'due')
  await scheduledRefresh()
  assert.equal(refreshStatus(), job)
  now += 15 * 60000
  await scheduledRefresh()
  assert.equal(refreshStatus().mode, 'scheduled')
  assert.equal(syncHistoryForSource(41).length, 2)
  await edit(41, 0)
  assert.equal(source(41)!.due, now + 180 * 60000)
  ingest(41, [
    {
      title: 'Just arrived',
      url: 'https://example.net/latest',
      published: now - day,
      image: '',
      media: '',
      excerpt: '',
    },
  ])
  assert.equal(syncStatus(0).arrivals, 1)
  const row = syncDashboard(1).rows.find((s) => s.id === 41)!
  assert.equal(
    row.checks.reduce((a, b) => a + b),
    2,
  )
  assert.equal(row.arrivals.at(-1), 1)
  prune(now + 31 * day)
  assert.equal(syncHistoryForSource(41).length, 0)
})

test('scheduled sync retries after a minute offline and clears the failure on recovery', async (t) => {
  const { scheduledRefresh } = await import('../server/refresh.ts')
  run('update sources set active=0')
  run("insert into sources(id,kind,name,url,selector) values(51,'RSS','Feed','https://1.0.0.2/rss','')")
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let attempts = 0
  t.mock.method(https, 'get', (_url: URL, _opts: unknown, cb: (response: Readable) => void) => {
    const req = new EventEmitter()
    queueMicrotask(() => {
      if (++attempts === 1)
        req.emit('error', Object.assign(new Error('Network unreachable'), { code: 'ENETUNREACH' }))
      else cb(Object.assign(Readable.from([]), { statusCode: 304, headers: {} }))
    })
    return req
  })
  await scheduledRefresh()
  assert.equal(source(51)!.failures, 1)
  assert.equal(source(51)!.due, now + 60000)
  now += 59000
  await scheduledRefresh()
  assert.equal(attempts, 1)
  now += 1000
  await scheduledRefresh()
  assert.equal(attempts, 2)
  assert.equal(source(51)!.failures, 0)
  assert.equal(source(51)!.error, '')
  assert.equal(source(51)!.succeeded, now)
})
