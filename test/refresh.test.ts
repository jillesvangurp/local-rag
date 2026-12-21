import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'

process.env.READER_DB = ':memory:'
const { follow, refresh, story, run } = await import('../server/db.ts')
test('parallel refresh adds every result and reuses ETags', async (t) => {
  let version = 1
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
        statusCode: same ? 304 : 200,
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
})
