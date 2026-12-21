import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { parseFeed, htmlFeed, sourceURL, type Entry } from '../server/feeds.ts'
import { download, publicIP, web } from '../server/net.ts'

process.env.READER_DB = ':memory:'
const { ingest, story, run, db, prune, day, catchUp } = await import('../server/db.ts')
const { browse, info, related, suggestions } = await import('../server/rank.ts')
const { sentences, selectQuotes, encoder, candidates } = await import('../server/ai.ts')
const { execute } = await import('../server/tools.ts')
const { matchHistory } = await import('../server/history.ts')

const entry = (n: number, age = 0): Entry => ({
  title: 'Dispatch ' + n,
  url: 'https://example.net/' + n,
  excerpt: '',
  published: Date.now() - day * age,
  image: '',
  media: '',
})
beforeEach(() => {
  db.exec(`delete from stories;delete from sources;delete from topics;delete from history;delete from sqlite_sequence;
 insert into sources(id,name,url,site,mode,kind,volume) values
 (1,'Quiet','https://quiet.com/rss','https://quiet.com/','auto','RSS',0.1),
 (2,'Firehose','https://hnrss.org/frontpage','https://hnrss.org/','digest','RSS',70),
 (3,'Social','https://social.net/@alice.rss','https://social.net/','normal','Mastodon',2),
 (4,'Channel','https://youtube.com/feeds/videos.xml','https://youtube.com/','normal','YouTube',3);`)
})
test('RSS, Atom, Mastodon and YouTube parsing', () => {
  const feed = parseFeed(
    '<rss><channel><title>Author</title><item><description><![CDATA[<p>A</p><p>B</p>]]></description><link>https://social.net/@alice/1?utm_medium=r</link><enclosure type="image/jpeg" url="https://social.net/p.jpg"/></item></channel></rss>',
    sourceURL('@alice@social.net'),
  )
  assert.equal(feed.kind, 'Mastodon')
  assert.equal(feed.entries[0].title, 'A B')
  assert.equal(feed.entries[0].url, 'https://social.net/@alice/1')
  assert.equal(feed.entries[0].image, 'https://social.net/p.jpg')
  const video = parseFeed(
    '<feed><title>Science</title><entry><link rel="alternate" href="https://www.youtube.com/watch?v=test"/><title>Cats &amp; Dogs</title><media:group><media:thumbnail url="https://i.ytimg.com/test.jpg"/></media:group></entry></feed>',
    sourceURL('youtube.com/channel/UCabc'),
  )
  assert.equal(video.kind, 'YouTube')
  assert.equal(video.entries[0].media, 'https://www.youtube.com/watch?v=test')
  assert.equal(video.entries[0].title, 'Cats & Dogs')
  assert.equal(
    sourceURL('youtube.com/playlist?list=PLabc'),
    'https://www.youtube.com/feeds/videos.xml?playlist_id=PLabc',
  )
  assert.throws(() => parseFeed('<!ENTITY x SYSTEM "x">', 'https://sample.org/rss'))
})
test('HTML fallback uses unique article links and supports custom selectors', () => {
  const doc = new JSDOM(
    '<nav><a href="/news">Navigate to news</a></nav><h2><a href="/a">A sufficiently long title</a></h2><h2><a href="/a">A sufficiently long title</a></h2><a class="note" href="/short">Note</a>',
  ).window.document
  assert.deepEqual(
    htmlFeed(doc, 'https://site.test/').entries.map((e) => e.url),
    ['https://site.test/a'],
  )
  assert.equal(htmlFeed(doc, 'https://site.test/', '.note').entries[0].title, 'Note')
})
test('network boundary rejects local destinations and credentials', async () => {
  for (const a of ['::1', '127.0.0.1', '169.254.169.254', '10.1.1.1', '::ffff:192.168.1.1', '0.0.0.0'])
    assert.equal(publicIP(a), false)
  assert.equal(web('https://user:pass@example.org'), '')
  assert.equal(web('javascript:alert(1)'), '')
  await assert.rejects(download('http://127.1/'), /reserved/)
})
test('incremental ingestion preserves user state and only invalidates changed text', () => {
  const e = entry(0)
  assert.equal(ingest(1, [e]), 1)
  run("update stories set saved=1,summary='Summary',vector='[1,2]',body='Long',seen=10")
  assert.equal(ingest(1, [e]), 0)
  assert.equal(story(1)?.summary, 'Summary')
  assert.equal(story(1)?.vector, '[1,2]')
  ingest(1, [{ ...e, title: 'Updated' }])
  assert.equal(story(1)?.vector, null)
  assert.equal(story(1)?.summary, '')
  assert.equal(story(1)?.seen, 10)
  assert.equal(story(1)?.saved, 1)
})
test('shelf lives, channel order, skip, catch up and Firefox matching', async () => {
  await execute('edit_source', { id: 1, priority: 5 })
  ingest(1, [entry(1, 30)])
  ingest(2, [entry(2, 5)])
  ingest(3, [entry(3, 3)])
  ingest(4, [entry(4, 1), entry(5, 20)])
  assert.deepEqual(
    (await browse({ view: 'queue' })).stories.map((s) => s.id),
    [1, 5, 4],
  )
  assert.equal(info().quiet, 1)
  assert.equal((await browse({ view: 'all' })).stories.length, 5)
  assert.equal((await browse({ category: 'video', view: 'queue', latest: true })).stories[0].id, 4)
  await execute('feedback', { id: 4, action: 'skip' })
  assert.equal(story(4)?.vote, 0)
  assert.equal(catchUp(4), 1)
  ingest(4, [entry(6, 0.5)])
  assert.equal((await browse({ view: 'queue', source: 4 })).stories.length, 0)
  run('update stories set visited=1 where id=1')
  assert.equal(info().quiet, 0)
  await execute('feedback', { id: 1, action: 'unread' })
  assert.equal(info().quiet, 1)
  assert.equal(story(1)?.ignore_visit, 1)
  assert.equal(candidates(50).filter((s) => s.source === 4).length, 0)
})
test('feedback, diversity and related coverage use local vectors', async () => {
  ingest(2, [entry(1), entry(2), entry(3)])
  ingest(1, [entry(4)])
  run("update stories set encoder=?,vector='[1,0]'", encoder)
  run("update stories set vector='[0,1]' where id=2")
  assert.ok(related(1).some((s) => s.id === 4))
  assert.equal(
    (await browse()).stories.filter((s) => s.group.includes(4) || (s.id === 4 && s.group.length)).length,
    1,
  )
  await execute('feedback', { id: 2, action: 'like' })
  assert.equal((await browse()).stories[0].id, 2)
  await execute('feedback', { id: 2, action: 'dislike' })
  assert.ok(!(await browse()).stories.some((s) => s.id === 2))
  await execute('topic', { name: 'Dispatch 3', action: 'track' })
  assert.equal(info().topics[0].count, 1)
  assert.equal((await browse({ topic: 'Dispatch 3' })).stories.length, 1)
  run(`update stories set links='["https://www.fresh.com/post"]' where id=3`)
  assert.ok(suggestions().some((d) => d.name === 'fresh.com'))
})
test('expiry preserves saved and recent votes and prevents resurrection', async () => {
  ingest(1, [entry(1), entry(2), entry(3), entry(4)])
  await execute('feedback', { id: 1, action: 'save' })
  await execute('feedback', { id: 2, action: 'like' })
  await execute('feedback', { id: 3, action: 'read' })
  prune(Date.now() + 31 * day)
  assert.equal(story(3), undefined)
  assert.equal(ingest(1, [entry(3)]), 0)
  prune(Date.now() + 91 * day)
  assert.equal(story(4), undefined)
  assert.ok(story(2))
  prune(Date.now() + 181 * day)
  assert.equal(story(2), undefined)
  assert.ok(story(1))
})
test('extractive summaries can only contain supplied sentences', () => {
  const source =
    'The judge imposed a sentence on the defendant. The witnesses left the courtroom a few minutes later.'
  const options = sentences(source)
  assert.equal(selectQuotes(options, [1, 1, 99]), options[1])
  assert.equal(selectQuotes(options, [-1]), options[0])
  assert.ok(source.includes(selectQuotes(options, [0])))
})
test('Firefox intersection drops non-matches and ignores hidden and unvisited URLs', () => {
  const path = mkdtempSync(join(tmpdir(), 'daybook-'))
  try {
    const file = join(path, 'places.sqlite')
    const places = new DatabaseSync(file)
    places.exec(`create table moz_places(url text,last_visit_date integer,hidden integer);
   insert into moz_places values ('https://a.org/?utm_medium=email',1,0),('https://b.org/',1,1),('https://c.org/',null,0),('https://d.org/',1,0)`)
    places.close()
    assert.deepEqual(
      [
        ...matchHistory(
          file,
          new Map([
            ['https://a.org/', [1, 2]],
            ['https://b.org/', [3]],
            ['https://c.org/', [4]],
          ]),
        ),
      ],
      [1, 2],
    )
  } finally {
    rmSync(path, { recursive: true })
  }
})
test('automatic priority uses reading behavior and never assigns 5', async () => {
  ingest(
    4,
    Array.from({ length: 15 }, (_, i) => entry(i)),
  )
  const channel = () => info().sources.find((s) => s.id === 4)!
  assert.equal(channel().priority, 2)
  run('update stories set visited=1')
  assert.equal(channel().priority, 4)
  assert.match(channel().explanation, /15 of 15/)
  run('update stories set vote=1')
  assert.equal(channel().priority, 4)
  await execute('edit_source', { id: 4, priority: 1 })
  assert.equal(channel().priority, 1)
  await execute('edit_source', { id: 4, action: 'automatic' })
  assert.equal(channel().priority, 4)
  assert.equal(
    info().sources.some((s) => s.priority === 5),
    false,
  )
  await assert.rejects(execute('edit_source', { id: 4, priority: 6 }))
})
test('source budgets filter recommendations while the minimum works across views', async () => {
  ingest(
    2,
    Array.from({ length: 18 }, (_, i) => entry(i)),
  )
  for (const [i, count] of [1, 3, 7, 15, 18].entries()) {
    await execute('edit_source', { id: 2, priority: i + 1 })
    assert.equal((await browse()).stories.length, count)
    assert.equal((await browse({ view: 'queue' })).stories.length, 18)
    assert.equal((await browse({ view: 'all', minPriority: 4 })).stories.length, i < 3 ? 0 : 18)
  }
  await execute('edit_source', { id: 1, priority: 5 })
  ingest(1, [entry(1)])
  assert.equal((await browse({ minPriority: 5 })).stories.length, 19)
  assert.equal(info().quiet, 19)
  await execute('feedback', { id: 1, action: 'read' })
  prune(Date.now() + 95 * day)
  assert.equal(info().quiet, 18)
  assert.equal(story(1), undefined)
})

test('source tags are inherited and story overrides survive retagging and negative filters', async () => {
  ingest(1, [entry(1), entry(2)])
  ingest(2, [entry(3)])
  run('update stories set tags=\'["Europe","technology"]\'')
  await execute('tag', { target: 'source', id: 1, name: 'Reader Picks', action: 'add' })
  await execute('tag', { target: 'story', id: 1, name: '#europe', action: 'remove' })
  await execute('tag', { target: 'story', id: 2, name: 'Solar', action: 'add' })
  run('update stories set tags=\'["EUROPE","energy"]\'')
  assert.deepEqual(
    (
      await browse({ view: 'all', tags: ['Reader Picks', 'energy'], excludeTags: ['Europe'] })
    ).stories.map((s) => s.id),
    [1],
  )
  assert.deepEqual(
    (await browse({ view: 'all', tags: ['solar'] })).stories.map((s) => s.id),
    [2],
  )
  await execute('edit_source', { id: 2, shelf: 'News' })
  await execute('edit_source', { id: 1, shelf: 'Blogs' })
  assert.equal((await browse({ view: 'all', shelf: 'Blogs' })).stories.length, 2)
  await execute('tag', { target: 'source', id: 1, name: 'reader picks', action: 'remove' })
  assert.equal((await browse({ view: 'all', tags: ['reader picks'] })).stories.length, 0)
  assert.equal(info().tags.find((t) => t.name === 'europe')?.count, 2)
})

test('Qwen research restricts links and names to evidence, coalesces requests and invalidates by content', async (t) => {
  ingest(1, [entry(1)])
  run("update stories set body='Jane Austen at Bath Abbey', links='[\"https://example.com/abbey\"]'")
  let calls = 0
  const mocked = [
    { people: ['Jane Austen', 'Invented'], entities: ['Bath Abbey'], tags: ['Books'] },
    {
      links: [0, 43],
      recommendations: [{ id: 555, reason: 'Invalid' }],
      questions: ['Why?'],
      searches: ['history'],
    },
    { markdown: '**Austen**' },
    { markdown: '**New text**' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(mocked[calls++]) } }),
  )
  const get = (part: string) => execute('insight', { id: 1, part })
  const [a, b] = await Promise.all([get('people'), get('people')])
  assert.deepEqual(a, b)
  assert.equal(calls, 1)
  assert.deepEqual((a as { people: string[] }).people, ['Jane Austen'])
  assert.deepEqual(((await get('explore')) as { links: string[] }).links, ['https://example.com/abbey'])
  assert.deepEqual(await get('tldr'), { markdown: '**Austen**' })
  await get('tldr')
  assert.equal(calls, 3)
  run("update stories set body='Revised report'")
  assert.deepEqual(await get('tldr'), { markdown: '**New text**' })
  assert.equal(calls, 4)
})

test('publisher groups keep blog posts out of News and section labels split mixed newsrooms', async () => {
  const rss = parseFeed(
    '<rss><channel><item><title>A city plan</title><link>https://paper.test/a</link><category>Local</category><category>Opinion</category></item></channel></rss>',
    'https://paper.test/feed',
  )
  const atom = parseFeed(
    '<feed><entry><title>Eine Idee</title><link href="https://paper.test/b"/><category term="Kommentar"/></entry></feed>',
    'https://paper.test/atom',
  )
  assert.equal(atom.entries[0].section, 'opinion')
  await execute('edit_source', { id: 1, shelf: 'News', category: 'news' })
  ingest(1, [
    ...rss.entries,
    ...atom.entries,
    { ...entry(1), title: 'Poll shows shift in public opinion' },
    { ...entry(2), url: 'https://paper.test/opinion/letters' },
    { ...entry(3), title: 'Opinie: onze stad' },
    { ...entry(4), title: 'Review: the new camera' },
  ])
  ingest(2, [entry(5)])
  assert.equal(info().sources.find((s) => s.id === 2)?.shelf, 'Blogs')
  const find = (category: string) =>
    browse({ view: 'all', category }).then((p) => p.stories.map((s) => s.title))
  assert.deepEqual(await find('news'), ['Poll shows shift in public opinion'])
  assert.equal((await find('article')).length, 2)
  assert.equal((await find('opinion')).length, 4)
  assert.equal((await browse({ view: 'all', source: 1 })).stories.length, 6)
  await execute('edit_source', { id: 1, shelf: 'Blogs' })
  assert.deepEqual(await find('news'), [])
  assert.equal(info().sources.find((s) => s.id === 1)?.assignedShelf, 'Blogs')
  await execute('edit_source', { id: 1, shelf: '' })
  assert.equal((await find('news')).length, 1)
  ingest(1, [{ ...rss.entries[0], section: '' }])
  assert.equal((await find('news')).length, 2)
})

test('Qwen only classifies fresh undecided news, reusing cached results until text changes', async (t) => {
  const { classifyHeadlines } = await import('../server/ai.ts')
  await execute('edit_source', { id: 1, shelf: 'News' })
  ingest(1, [entry(1), entry(2, 7), { ...entry(3), title: 'Editorial: a letter' }, entry(4)])
  ingest(2, [entry(5)])
  run('update stories set visited=1 where id=4')
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url: unknown, opts?: RequestInit) => {
    const payload = JSON.parse(String(opts?.body))
    assert.deepEqual(Object.keys(JSON.parse(payload.messages[1].content)), ['s0'])
    return Response.json({
      message: {
        content: JSON.stringify({
          s0: {
            geography: { scope: 'world', places: [], eventLocation: 'Paris, France' },
            genre: calls++ ? 'news' : 'opinion',
          },
        }),
      },
    })
  })
  assert.equal(await classifyHeadlines(), 1)
  assert.equal((await browse({ category: 'opinion', view: 'all' })).stories.length, 2)
  assert.equal(await classifyHeadlines(), 0)
  ingest(1, [entry(1)])
  assert.equal(await classifyHeadlines(), 0)
  ingest(1, [{ ...entry(1), title: 'New report' }])
  assert.equal(await classifyHeadlines(), 1)
  assert.equal(story(1)?.genre, 'news')
  assert.equal(calls, 2)
})

test('YouTube filters Shorts in channel and playlist feeds without dropping ordinary videos', () => {
  const xml = `<feed><title>Channel</title>
    <entry><title>Untagged</title><link href="https://www.youtube.com/shorts/clip1?feature=share"/></entry>
    <entry><title>Something #Shorts</title><link href="https://m.youtube.com/watch?v=clip2"/></entry>
    <entry><title>Another clip</title><link href="https://youtu.be/clip3"/><summary>#YouTubeShorts</summary></entry>
    <entry><title>How Shorts work</title><link href="https://www.youtube.com/watch?v=normal"/></entry>
  </feed>`
  for (const key of ['channel_id', 'playlist_id']) {
    const feed = parseFeed(xml, 'https://www.youtube.com/feeds/videos.xml?' + key + '=abc')
    assert.deepEqual(
      feed.entries.map((s) => s.title),
      ['How Shorts work'],
    )
    assert.equal(feed.entries[0].media, 'https://www.youtube.com/watch?v=normal')
    assert.equal(parseFeed(xml.replace('watch?v=normal', 'shorts/normal'), feed.url).entries.length, 0)
  }
  assert.equal(ingest(4, [{ ...entry(1), url: 'https://youtube.com/shorts/test' }]), 0)
  assert.equal(
    ingest(1, [{ ...entry(2), url: 'https://example.net/shorts/test', title: 'Clothes #shorts' }]),
    1,
  )
})

test('old Shorts are absent from browsing, recommendations, AI and MCP even at priority five', async () => {
  await execute('edit_source', { id: 4, priority: 5 })
  ingest(4, [entry(1), entry(2)])
  run("update stories set url='https://www.youtube.com/shorts/old',saved=1 where id=1")
  run("update stories set encoder=?,vector='[1,0]'", encoder)
  for (const view of ['queue', 'all', 'quiet'] as const) {
    assert.deepEqual(
      (await browse({ view })).stories.map((s) => s.id),
      [2],
    )
  }
  assert.equal((await browse({ view: 'saved' })).stories.length, 0)
  assert.equal(info().sources.find((s) => s.id === 4)?.unread, 1)
  assert.deepEqual(related(2), [])
  assert.deepEqual(
    candidates(10).map((s) => s.id),
    [2],
  )
  assert.equal(story(1), undefined)
  await assert.rejects(async () => execute('article', { id: 1 }), /Unknown story/)
  assert.equal(db.prepare('select saved from stories where id=1').get()?.saved, 1)
})
