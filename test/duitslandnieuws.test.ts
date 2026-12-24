import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'

process.env.READER_DB = ':memory:'
process.env.READER_NO_WORKERS = '1'
const { source, story, run, refresh, follow } = await import('../server/db.ts')
const { previewFeed } = await import('../server/library.ts')
const { syncHistoryForSource } = await import('../server/sync-dashboard.ts')

test('Duitslandnieuws uses a validated cache during outages and returns to conditional RSS checks', async (t) => {
  const feed = 'https://duitslandnieuws.nl/feed/'
  const streamId = 'feed/http://duitslandnieuws.nl/feed/'
  const post = 'https://duitslandnieuws.nl/blog/2026/12/14/'
  const published = Date.now() - 60000
  const rss = (url: string) => `<rss><channel><title>Duitslandnieuws</title><item>
    <title>Original</title><link>${url}</link><pubDate>${new Date(published).toUTCString()}</pubDate>
    <description>Publisher text</description></item></channel></rss>`
  const item = (href: string) => ({
    origin: { streamId },
    alternate: [{ href }],
    published,
    title: 'Cached',
    content: { content: '<p>Full text</p>' },
    summary: { content: 'Preview' },
  })
  let items = [
    item(post + 'old/'),
    item(post + 'new/'),
    item('https://duitslandnieuws.nl/shops/spam'),
    item('https://other.example/blog/2026/12/14/new/'),
  ]
  let status = 200
  let body = rss(post + 'old/')
  let caches = 0
  let validator: string | undefined
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }])
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  t.mock.method(
    https,
    'get',
    (url: URL, opts: { headers: Record<string, string> }, cb: (response: Readable) => void) => {
      const cache = url.hostname === 'cloud.feedly.com'
      if (cache) {
        caches++
        assert.equal(url.searchParams.get('streamId'), streamId)
        assert.equal(opts.headers['If-None-Match'], undefined)
      } else {
        assert.equal(url.href, feed)
        validator = opts.headers['If-None-Match']
      }
      const data = cache ? JSON.stringify({ id: streamId, items }) : body
      const response = Object.assign(Readable.from([Buffer.from(data)]), {
        statusCode: cache ? 200 : status,
        headers: { etag: cache ? '"cache"' : '"publisher"' },
      })
      queueMicrotask(() => cb(response))
      return new EventEmitter()
    },
  )
  const { id } = await follow(feed, 5)
  assert.equal(caches, 0)
  run("update stories set summary='Keep me' where id=1")
  status = 500
  const preview = await previewFeed('duitslandnieuws.nl')
  assert.equal(preview.url, feed)
  assert.equal(preview.count, 2)
  assert.equal(preview.via, 'Feedly cache')
  assert.equal(story(2), undefined)
  assert.deepEqual(await refresh(id, true), { added: 1, errors: [] })
  assert.equal(source(id)?.etag, '"publisher"')
  assert.equal(source(id)?.via, 'Feedly cache')
  assert.equal(syncHistoryForSource(id)[0].outcome, 'Feedly cache')
  assert.equal(story(1)?.summary, 'Keep me')
  assert.equal(story(1)?.excerpt, 'Publisher text')
  assert.equal(story(2)?.excerpt, 'Full text')
  assert.equal(story(2)?.published, published)
  status = 200
  body = rss('https://duitslandnieuws.nl/shops/spam')
  assert.deepEqual(await refresh(id, true), { added: 0, errors: [] })
  assert.equal(caches, 3)
  items = []
  const success = source(id)?.succeeded
  assert.match((await refresh(id, true)).errors[0], /Feedly cache unavailable/)
  assert.equal(source(id)?.succeeded, success)
  status = 304
  assert.deepEqual(await refresh(id, true), { added: 0, errors: [] })
  assert.equal(validator, '"publisher"')
  assert.equal(source(id)?.via, '')
  assert.equal(caches, 4)
  status = 503
  assert.match((await refresh(id, true)).errors[0], /HTTP 503/)
  assert.equal(caches, 4)
  assert.ok(source(id)!.retry_after > Date.now())
})
