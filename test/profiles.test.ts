import { test } from 'node:test'
import https from 'node:https'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { articleProfiles, findProfiles, linkedProfile } from '../server/profiles.ts'
import { collectLinks } from '../server/links.ts'

const name = 'Jo Díaz'
const bluesky = {
  network: 'Bluesky',
  handle: '@jo.example',
  url: 'https://bsky.app/profile/jo.example',
}
const mastodon = {
  network: 'Mastodon',
  handle: '@diaz@mastodon.social',
  url: 'https://mastodon.social/@diaz',
}

test('match full linked names and normalize post links without guessing from nearby names', () => {
  const links = collectLinks(
    `<a href="${bluesky.url}/post/123?ref=abc">Jo Díaz</a>
     <a href="${mastodon.url}/123#comments">JO DÍAZ</a>
     <a href="https://bsky.app/profile/another.example">Other Person</a>
     <a href="https://medium.com/@jo">Jo Díaz</a>`,
    'https://news.example/article',
  )
  assert.deepEqual(articleProfiles(name, links, ''), [bluesky, mastodon])
  assert.deepEqual(articleProfiles('Jo', links, ''), [])
  assert.equal(
    articleProfiles(name, [{ label: 'Jo Díaz on Mastodon', url: 'https://books.example/@jo' }], '')[0]
      .handle,
    '@jo@books.example',
  )
  assert.deepEqual(articleProfiles(name, links, 'Jo Díaz (@other.bsky.social)'), [mastodon])
  for (const url of [
    'https://bsky.app.evil.example/profile/jo.example',
    'https://bsky.app/profile/jo.example/likes',
    'https://bsky.app/profile/jo%2Fexample',
    'https://www.youtube.com/@jo',
    'https://bad@mastodon.social/@jo',
    'https://mastodon.local/@jo',
  ])
    assert.equal(linkedProfile(url), undefined)
})

test('explicit handles support custom domains, repeated accounts and names with punctuation', () => {
  const text =
    'Jo Díaz (Bluesky: @jo.example). Jo Díaz (@diaz@mastodon.social). Jo Díaz (@diaz@mastodon.social)'
  assert.deepEqual(articleProfiles(name, [], text), [bluesky, mastodon])
  assert.deepEqual(
    articleProfiles('J. Doe', [], 'J. Doe (@writer@books.example)')[0].url,
    'https://books.example/@writer',
  )
  assert.deepEqual(articleProfiles('J. Doe', [], 'JX Doe (@writer@books.example)'), [])
  assert.deepEqual(articleProfiles(name, [], 'Jo Díaz (@jo) and Jo Díaz (@jo.example)'), [])
})

test('Wikidata requires one exact human match and one distinct valid handle per network', async () => {
  const person = { value: 'http://www.wikidata.org/entity/Q123' }
  const row = { person, bluesky: { value: 'jo.example' }, mastodon: { value: 'diaz@mastodon.social' } }
  const search = (bindings: object[]) =>
    findProfiles('Jo "JJ" Díaz', async (input) => {
      const url = new URL(input)
      assert.equal(url.origin, 'https://query.wikidata.org')
      assert.ok(url.searchParams.get('query')!.includes(JSON.stringify('Jo "JJ" Díaz') + '@en'))
      return {
        url: input,
        status: 200,
        headers: {},
        data: Buffer.from(JSON.stringify({ results: { bindings } })),
      }
    })
  assert.deepEqual((await search([row, row])).profiles, [bluesky, mastodon])
  assert.deepEqual((await search([])).profiles, [])
  assert.deepEqual((await search([row, { person: { value: 'Q456' } }])).profiles, [])
  assert.deepEqual((await search([row, { person, bluesky: { value: 'second.example' } }])).profiles, [
    mastodon,
  ])
  assert.deepEqual(
    (
      await search([
        {
          person,
          bluesky: { value: 'https://evil.example' },
          mastodon: { value: 'user@evil.example/path' },
        },
      ])
    ).profiles,
    [],
  )
})

test('an extracted article retains the names attached to social profile links', async (t) => {
  process.env.READER_DB = ':memory:'
  const { run, ingest, story } = await import('../server/db.ts')
  const { ensureBody } = await import('../server/ai.ts')
  const { entity } = await import('../server/desk.ts')
  const html = `<html><title>Books</title><article><p>Read the latest from <a href="${bluesky.url}">Jo Díaz</a> in the forthcoming edition of this novel.</p></article></html>`
  t.mock.method(https, 'get', (_url: URL, _options: object, callback: (response: Readable) => void) => {
    const response = Object.assign(Readable.from([Buffer.from(html)]), { statusCode: 200, headers: {} })
    queueMicrotask(() => callback(response))
    return new EventEmitter()
  })
  run(
    "insert into sources(id,name,url,site,mode,kind) values(1,'Books','https://1.1.1.1/feed','https://1.1.1.1','auto','RSS')",
  )
  ingest(1, [
    {
      url: 'https://1.1.1.1/article',
      title: 'Books',
      published: Date.now(),
      image: '',
      media: '',
      excerpt: '',
    },
  ])
  await ensureBody(story(1)!)
  assert.deepEqual(entity(name).profiles, [bluesky])
})
