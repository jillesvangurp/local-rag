import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FeedPool } from '../server/pool.ts'
import { setTimeout as delay } from 'node:timers/promises'

test('independent hosts run concurrently up to the shared cap', async () => {
  const pool = new FeedPool()
  let active = 0,
    peak = 0
  await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      pool.run(i + '.example.org', false, async () => {
        peak = Math.max(peak, ++active)
        await delay(15)
        active--
      }),
    ),
  )
  assert.equal(peak, 24)
})
test('Mastodon checks are serialized and spaced without holding up other servers', async () => {
  const pool = new FeedPool(2)
  const order: string[] = []
  const start = Date.now()
  await Promise.all([
    pool.run('social.example', true, async () => {
      order.push('start')
      await delay(60)
      order.push('end')
    }),
    pool.run('social.example', true, async () => {
      assert.ok(Date.now() - start >= 1500)
      order.push('next')
    }),
    pool.run('elsewhere.example', true, async () => {
      order.push('other')
    }),
  ])
  assert.deepEqual(order, ['start', 'other', 'end', 'next'])
})
test('even a slow YouTube or Bluesky request holds its hostname until it finishes', async () => {
  const pool = new FeedPool()
  await Promise.all(
    ['www.youtube.com', 'bsky.app', 'news.example'].map(async (host) => {
      let finished = false
      await Promise.all([
        pool.run(host, false, async () => {
          await delay(420)
          finished = true
        }),
        pool.run(host, false, async () => {
          assert.equal(finished, true)
        }),
      ])
    }),
  )
})
