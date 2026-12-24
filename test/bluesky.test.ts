import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gallery, postAttachments, postUri } from '../server/bluesky.ts'
import { parseFeed } from '../server/feeds.ts'

process.env.READER_DB = ':memory:'
const { db, ingest, loadPostAttachments, run, story } = await import('../server/db.ts')
const profile = 'https://bsky.app/profile/example.org'
const feed = 'https://bsky.app/profile/did:plc:abc/rss'
const uri = 'at://did:plc:abc/app.bsky.feed.post/'
const url = profile + '/post/'
const photo = {
  thumb: 'https://cdn.bsky.app/img/feed_thumbnail/1',
  fullsize: 'https://cdn.bsky.app/img/feed_fullsize/1',
  alt: 'Night sky',
}
const page = (posts: unknown[]) => ({
  url: '',
  status: 200,
  headers: {},
  data: Buffer.from(JSON.stringify({ posts })),
})

test('Bluesky keeps image-only posts and resolves handles using the RSS guid', () => {
  const xml = `<rss><channel><item><link>${url}abc</link><description/>
    <guid isPermaLink="false">${uri}abc</guid></item></channel></rss>`
  const [entry] = parseFeed(xml, profile + '/rss').entries
  assert.equal(entry.title, 'Media post')
  assert.equal(postUri(profile + '/rss', entry.url, entry.guid), uri + 'abc')
  assert.equal(postUri(feed, entry.url), uri + 'abc')
  assert.equal(postUri(profile + '/rss', url + 'other', entry.guid), undefined)
  assert.deepEqual(parseFeed(xml, 'https://example.org/rss').entries, [])
})

test('image lookups match URIs, keep attachment order and tolerate a failed batch', async () => {
  const uris = Array.from({ length: 26 }, (_, i) => uri + i)
  const batches: string[][] = []
  const result = await postAttachments(uris, async (input) => {
    const target = new URL(input)
    batches.push(target.searchParams.getAll('uris'))
    if (batches.length === 2) throw Error('offline')
    return page([
      { uri: uris[2], embed: { images: [photo] } },
      { uri: uris[1] },
      {
        uri: uris[0],
        embed: {
          $type: 'app.bsky.embed.recordWithMedia#view',
          media: {
            images: [photo, { fullsize: 'https://unrelated.example/photo' }, { thumb: photo.thumb }],
          },
        },
      },
    ])
  })
  assert.deepEqual(batches, [uris.slice(0, 25), uris.slice(25)])
  assert.deepEqual(result.get(uris[0])?.images, [
    photo,
    { thumb: photo.thumb, fullsize: photo.thumb, alt: '' },
  ])
  assert.deepEqual(result.get(uris[1])?.images, [])
  assert.deepEqual(result.get(uris[2])?.images, [photo])
  assert.equal(result.has(uris[3]), false)
  assert.equal(result.has(uris[25]), false)
})

test('refresh fills older posts without resetting reading state and retries only missing results', async () => {
  db.exec(
    `insert into sources(id,name,url,site,kind) values(1,'Example','${feed}','${profile}','Bluesky')`,
  )
  const entries = ['a', 'b', 'c'].map((key) => ({
    url: url + key,
    title: key,
    excerpt: key,
    image: '',
    media: '',
    published: Date.now(),
  }))
  ingest(1, entries)
  run('update stories set saved=1,seen=42 where id=1')
  await loadPostAttachments(
    1,
    feed,
    [],
    async () =>
      new Map([
        [uri + 'a', { images: [photo], links: [] }],
        [uri + 'b', { images: [], links: [] }],
      ]),
  )
  assert.equal(story(1)?.image, photo.fullsize)
  assert.equal(story(1)?.seen, 42)
  assert.equal(story(1)?.saved, 1)
  assert.equal(story(3)?.gallery, null)
  assert.equal(ingest(1, entries), 0)
  await loadPostAttachments(1, feed, entries, async (uris) => {
    assert.deepEqual(uris, [uri + 'c'])
    return new Map([[uri + 'c', { images: [], links: [] }]])
  })
  assert.deepEqual(gallery(story(1)!.gallery), [photo])
  ingest(1, [{ ...entries[0], title: 'Edited' }])
  assert.equal(story(1)?.gallery, null)
})
