import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed } from '../server/feeds.ts'
import { postAttachments } from '../server/bluesky.ts'

process.env.READER_DB = ':memory:'
const { db, run, ingest, story, day, loadPostAttachments } = await import('../server/db.ts')
const { sharedLinks } = await import('../server/shared.ts')
const { execute } = await import('../server/tools.ts')
const { browse, info } = await import('../server/rank.ts')
const { editTag } = await import('../server/tags.ts')
const { newsMap } = await import('../server/news-map.ts')
const sky = 'https://bsky.app/profile/did:plc:a/rss'
const mastodon = 'https://social.example/@a.rss'
const now = Date.now()
function post(id: number, excerpt: string, published = now) {
  return {
    title: 'Post ' + id,
    excerpt,
    url: 'https://social.example/@a/' + id,
    published,
    image: '',
    media: '',
  }
}
beforeEach(() => {
  db.exec(`delete from stories; delete from sources; delete from sqlite_sequence;
    insert into sources(id,name,kind,url,site,mode) values
    (1,'Alex','Mastodon','${mastodon}','https://social.example/@a','auto'),
    (2,'Alex','Bluesky','${sky}','https://bsky.app/profile/a','auto'),
    (3,'Daily','RSS','https://daily.example/rss','https://daily.example','auto');
    update sources set category='news' where id=3;`)
})

test('links use full anchor targets, ignore mentions and refresh changed destinations with the same label', () => {
  const feed = (slug: string) =>
    parseFeed(
      `<rss><channel><item><link>https://social.example/@a/5</link>
    <description><![CDATA[<p><a class="mention" href="https://other.example/u/b">@b</a>
    <a rel="tag" href="https://other.example/tags/reading">#reading</a>
    <a href="https://daily.example/${slug}?utm_source=x#start">Full report</a>
    <a href="javascript:alert(1)">unsafe</a> Also (https://daily.example/more).</p>]]></description>
    </item></channel></rss>`,
      mastodon,
    ).entries
  ingest(1, feed('initial'))
  run('update stories set seen=23,saved=1')
  assert.equal(ingest(1, feed('edited')), 0)
  assert.deepEqual(
    sharedLinks().links.map(({ url, title }) => [url, title]),
    [
      ['https://daily.example/edited', 'Full report'],
      ['https://daily.example/more', ''],
    ],
  )
  assert.equal(story(1)?.seen, 23)
  assert.equal(story(1)?.saved, 1)
})

test('Bluesky facets and cards are recovered even for previously loaded galleries', async () => {
  const uri = 'at://did:plc:a/app.bsky.feed.post/abc'
  ingest(2, [{ ...post(1, 'See the report'), url: 'https://bsky.app/profile/a/post/abc' }])
  run("update stories set gallery='[]'")
  await loadPostAttachments(2, sky, [], (uris) =>
    postAttachments(uris, async () => ({
      url: '',
      status: 200,
      headers: {},
      data: Buffer.from(
        JSON.stringify({
          posts: [
            {
              uri,
              embed: {
                $type: 'app.bsky.embed.recordWithMedia#view',
                media: { external: { uri: 'https://daily.example/one', title: 'Report' } },
              },
              record: {
                facets: [
                  {
                    features: ['one', 'two'].map((slug) => ({
                      $type: 'app.bsky.richtext.facet#link',
                      uri: 'https://daily.example/' + slug,
                    })),
                  },
                ],
              },
            },
          ],
        }),
      ),
    })),
  )
  assert.deepEqual(
    sharedLinks().links.map((l) => [l.title, l.url]),
    [
      ['Report', 'https://daily.example/one'],
      ['', 'https://daily.example/two'],
    ],
  )
  await loadPostAttachments(2, sky, [], async () => assert.fail('already loaded'))
})

test('group before paging, keep all accounts per URL, and leave the independently followed article alone', async () => {
  const url = 'https://daily.example/article?a=1&b=2'
  ingest(1, [
    post(1, url, now - 300),
    post(2, 'New ' + url + '#top', now - 5),
    post(3, 'https://daily.example/old', now - 8 * day),
  ])
  ingest(2, [
    post(
      4,
      'http://www.daily.example/article/?b=2&a=1&utm_source=feed https://daily.example/article?a=3',
      now - 100,
    ),
  ])
  ingest(3, [{ ...post(5, 'https://ignored.example/'), url }])
  const page = sharedLinks({ limit: 1 })
  assert.equal(page.total, 2)
  assert.deepEqual(page.links[0].tags, ['shared'])
  assert.deepEqual(
    page.links[0].sources.map((a) => [a.id, a.post]),
    [
      [1, post(2, '').url],
      [2, post(4, '').url],
    ],
  )
  assert.equal(page.links[0].url, url)
  assert.equal(sharedLinks({ offset: 1 }).links[0].url, 'https://daily.example/article?a=3')
  assert.equal(sharedLinks({ days: 30 }).total, 3)
  assert.equal(sharedLinks({ source: 1, multiple: true }).links[0].sources.length, 2)
  assert.deepEqual(await execute('shared_links', { limit: 1 }), page)
  assert.equal((await browse({ category: 'news', view: 'all' })).stories[0].url, url)
  assert.equal(info().total, 5)
  assert.equal(
    info().tags.some((t) => t.name === 'shared'),
    false,
  )
  assert.equal(story(2)?.seen, 0)
  run('update sources set active=0 where id=2')
  assert.equal(sharedLinks().total, 1)
  assert.equal(sharedLinks({ multiple: true }).total, 0)
})

test('daily limits count unique links, keep credit, and mute independently of regular posts', async () => {
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(12, 0, 0, 0)
  const time = yesterday.getTime()
  ingest(1, [
    post(1, 'https://a.example/ https://a.example/ https://b.example/ https://c.example/', time),
    post(2, 'https://d.example/', time - day),
  ])
  ingest(2, [post(3, 'https://c.example/', time - 200)])
  await execute('set_shared_limit', { id: 1, dailyLimit: 1 })
  const limited = sharedLinks()
  assert.equal(limited.accounts[0].count, 4)
  assert.deepEqual(
    limited.links.map((l) => l.url),
    ['https://a.example/', 'https://c.example/', 'https://d.example/'],
  )
  assert.equal(limited.links[1].sources.length, 2)
  assert.equal(limited.links[1].published, time - 200)
  await execute('set_shared_limit', { id: 1, dailyLimit: 0 })
  assert.equal(sharedLinks().total, 1)
  assert.equal(sharedLinks().links[0].sources[0].id, 2)
  assert.equal((await browse({ view: 'all', source: 1 })).stories.length, 2)
  await execute('set_shared_limit', { id: 1, dailyLimit: -1 })
  assert.equal(sharedLinks().total, 4)
  await assert.rejects(execute('set_shared_limit', { id: 3, dailyLimit: 0 }))
  await assert.rejects(execute('set_shared_limit', { id: 1, dailyLimit: -2 }))
})

test('regular feeds and news map default to excluding #shared, with explicit tag lookup still available', async () => {
  ingest(3, [post(1, 'Economy report')])
  editTag('story', 1, '#Shared', 'add')
  assert.equal(info().unread, 0)
  for (const view of ['queue', 'home', 'all', 'discover'] as const)
    assert.equal((await browse({ view })).stories.length, 0)
  assert.equal(newsMap().stories.length, 0)
  assert.equal((await browse({ tags: ['#shared'] })).stories.length, 1)
  editTag('story', 1, 'shared', 'remove')
  assert.equal((await browse({ category: 'news' })).stories.length, 1)
})

test('chat lists clickable links and their sharers, using the same canonical URLs as the reader', async (t) => {
  ingest(1, [post(1, 'See https://youtu.be/abcd?si=123 https://youtube.com/shorts/skip')])
  ingest(2, [post(2, 'https://www.youtube.com/watch?v=abcd', now - 100)])
  const { chat } = await import('../server/tools.ts')
  const answers = [{ tool: 'shared_links' }, { multiple: true }]
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(answers.shift()) } }),
  )
  const reply = await chat({ messages: [{ role: 'user', content: 'What links did my friends share?' }] })
  assert.equal(sharedLinks().total, 1)
  assert.equal(reply.text, '- [See](<https://youtu.be/abcd?si=123>) · Alex (Mastodon), Alex (Bluesky)')
})
