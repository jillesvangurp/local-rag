import { test, beforeEach } from 'node:test'
import type { Filter } from '../server/rank.ts'
import { asReaderQuery } from '../server/browse-mode.ts'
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
const { sentences, selectQuotes, encoder } = await import('../server/ai.ts')
const { classificationCandidates, classifyHeadlines } = await import('../server/decisions.ts')
const { execute } = await import('../server/tools.ts')
const { feedSample } = await import('../server/library.ts')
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
test('feed previews provide safe publication and article links, without importing anything', () => {
  const feed = parseFeed(
    `<rss><channel><title>New site</title><link>https://new.test/blog/</link>
    <item><title>First</title><link>/one</link><dc:creator>Jan</dc:creator>
      <description><![CDATA[<p>A report.</p> The post First appeared first on New site.]]></description></item>
    <item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`,
    'https://news.test/feed',
  )
  const before = db.prepare('select total_changes()').get()
  const sample = feedSample(feed)
  assert.equal(sample.site, 'https://new.test/blog/')
  assert.deepEqual(sample.examples, ['First'])
  assert.deepEqual(sample.articles, [
    {
      title: 'First',
      url: 'https://news.test/one',
      published: undefined,
      author: 'Jan',
      excerpt: 'A report.',
    },
  ])
  const atom = parseFeed(
    '<feed><link rel="self" href="/rss"/><link rel="alternate" href="/journal"/></feed>',
    feed.url,
  )
  assert.equal(atom.site, 'https://news.test/journal')
  assert.equal(feedSample(atom).count, 0)
  assert.equal(
    parseFeed('<rss><channel><link>javascript:alert(1)</link></channel></rss>', feed.url).site,
    'https://news.test',
  )
  assert.deepEqual(db.prepare('select total_changes()').get(), before)
})

test('discovery previews skip followed feeds, duplicate URLs and stories already in the reader', () => {
  ingest(1, [entry(1)])
  run('insert into history values(?,?,?)', 1, entry(2).url, Date.now() + day)
  const feed = {
    name: 'New site',
    kind: 'RSS',
    url: 'https://new.test/feed',
    site: 'https://new.test',
    entries: [entry(1), entry(2), entry(3, 5), entry(3, 5), entry(4, 91), entry(5, 1)],
  }
  const before = db.prepare('select total_changes()').get()
  assert.equal(feedSample(feed).count, 4)
  assert.deepEqual(feedSample(feed, true).examples, ['Dispatch 5', 'Dispatch 3'])
  assert.equal(feedSample({ ...feed, url: 'https://quiet.com/rss' }, true).count, 0)
  const many = feedSample({ ...feed, entries: Array.from({ length: 15 }, (_, i) => entry(i)) })
  assert.equal(many.count, 15)
  assert.equal(many.articles.length, 10)
  assert.deepEqual(db.prepare('select total_changes()').get(), before)
})

test('discovery excludes known publications and suggests each domain only once', () => {
  run("update sources set site='https://quantamagazine.org/' where id=1")
  ingest(2, [entry(1)])
  run(
    `update stories set links='["https://www.quantamagazine.org/one","https://www.carbonbrief.org/story"]'`,
  )
  const names = suggestions().map((s) => new URL(s.url).hostname.replace(/^www\./, ''))
  assert.ok(!names.includes('quantamagazine.org'))
  assert.equal(names.filter((n) => n === 'carbonbrief.org').length, 1)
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
test('publisher slug changes update a story in place, including corrected headlines', async () => {
  const cases = [
    [
      'https://www.nbcnews.com/video/santa-across-275842117932',
      'https://www.nbcnews.com/video/santa-around-275842117932',
    ],
    ['https://www.faz.net/a/old-accg-201741734.html', 'https://www.faz.net/b/new-201741734.html'],
    ['https://www.nu.nl/a/6420928/singaporte.html', 'https://www.nu.nl/a/6420928/singapore.html'],
  ]
  for (const [i, [url, corrected]] of cases.entries()) {
    const original = { ...entry(i, i), url }
    const next = { ...original, url: corrected, title: i === 2 ? 'Singapore' : original.title }
    const id = i + 1
    assert.equal(ingest(1, [original]), 1)
    run("update stories set saved=1,seen=10,summary='Summary' where id=?", id)
    assert.equal(ingest(1, [next], true), 0)
    assert.equal(story(id)?.url, url)
    assert.equal(ingest(1, [next]), 0)
    assert.equal(story(id)?.url, corrected)
    assert.equal(story(id)?.title, next.title)
    assert.equal(story(id)?.saved, 1)
    assert.equal(story(id)?.seen, 10)
    assert.equal(story(id)?.summary, i === 2 ? '' : 'Summary')
  }
  assert.equal((await browse({ view: 'all' })).stories.length, 3)
})

test('legacy URL aliases share read state and count once before filters and pagination', async () => {
  const original = {
    ...entry(1),
    url: 'https://www.nu.nl/a/6420928/singaporte.html',
    title: 'Buschauffeur in Singaporte',
  }
  const corrected = {
    ...original,
    url: 'https://www.nu.nl/a/6420928/singapore.html',
    title: 'Buschauffeur in Singapore',
  }
  // Simulate two rows created by the old URL-only importer.
  ingest(1, [original, { ...corrected, published: original.published - 1 }, entry(3, 1)])
  run('update stories set published=? where id=2', original.published)
  run('update stories set seen=10 where id=1')
  const filter = { view: 'all', source: 1, latest: true, limit: 1, aggregate: true } as const
  const page = await browse(filter)
  assert.equal(page.facets?.total, 2)
  assert.equal(page.stories[0].title, corrected.title)
  assert.equal(page.stories[0].reports, 1)
  assert.equal(page.stories[0].read, true)
  assert.equal((await browse({ ...filter, offset: 1 })).stories[0].id, 3)
  assert.equal((await browse({ ...filter, hideRead: true })).stories[0].id, 3)
  assert.equal(info().unread, 1)
  assert.deepEqual(
    await execute('article', { id: 1, preview: true }),
    await execute('article', { id: 2, preview: true }),
  )
  await execute('feedback', { id: 2, action: 'unread' })
  assert.equal(info().unread, 2)
  await execute('feedback', { id: 1, action: 'read' })
  assert.equal((await browse({ view: 'all', unread: true })).stories[0].id, 3)
  assert.equal((await browse({ view: 'history' })).stories[0].id, 2)
})

test('an older rated copy stays accessible without moving the sync cursor backward', async () => {
  const item = { ...entry(1), url: 'https://www.faz.net/a/first-201741734.html' }
  ingest(1, [
    item,
    { ...item, url: 'https://www.faz.net/a/second-201741734.html', published: item.published - 1 },
  ])
  run('update stories set vote=1 where id=1')
  run('update stories set published=? where id=2', item.published)
  assert.equal(info().latestStory, 2)
  assert.equal((await browse({ view: 'all' })).stories[0].id, 1)
  await execute('annotate', { id: 2, note: 'Follow up' })
  await execute('feedback', { id: 2, action: 'neutral' })
  const annotated = await browse({ view: 'all', annotated: true })
  assert.equal(annotated.stories[0].note, 'Follow up')
  await execute('annotate', { id: 2, note: '' })
  const result = await browse({ view: 'all' })
  assert.equal(result.stories.length, 1)
  assert.equal(result.stories[0].id, 2)
  assert.equal(result.stories[0].vote, 0)
})

test('feed identity keeps other editions, reports, sources and social posts distinct', () => {
  const a = {
    ...entry(1),
    url: 'https://www.faz.net/a/ticker-201741734.html',
    excerpt: 'Full report. '.repeat(10),
  }
  const b = { ...a, url: 'https://www.faz.net/b/changed-201741734.html' }
  assert.equal(
    ingest(1, [
      a,
      { ...b, published: a.published - 1000 },
      { ...a, url: 'https://www.faz.net/a/other-201741735.html' },
    ]),
    3,
  )
  assert.equal(ingest(2, [b]), 1)
  const first = { ...a, url: 'https://example.net/old' }
  const second = { ...a, url: 'https://example.net/new' }
  assert.equal(ingest(1, [first, second]), 1)
  assert.equal(ingest(3, [first, second]), 2)
  assert.equal(
    ingest(1, [
      { ...first, url: 'https://elsewhere.test/old' },
      { ...first, excerpt: 'Other report' },
    ]),
    2,
  )
  assert.equal(
    ingest(1, [{ ...first, url: 'https://example.net/listen', media: 'https://example.net/show.mp3' }]),
    1,
  )
  assert.equal(info().total, 10)
})

test('shelf lives, channel order, subscription cutoff and Firefox matching', async () => {
  await execute('edit_source', { id: 1, priority: 5 })
  ingest(1, [entry(1, 30)])
  ingest(2, [entry(2, 5)])
  ingest(3, [entry(3, 3)])
  ingest(4, [entry(4, 1), entry(5, 20)])
  assert.deepEqual(
    (await browse({ view: 'all', unread: true })).stories.map((s) => s.id),
    [4, 5, 1],
  )
  assert.deepEqual(
    (await browse({ view: 'all', unread: true, shelf: 'YouTube' })).stories.map((s) => s.id),
    [4, 5],
  )
  assert.deepEqual(
    (await browse({ view: 'all', unread: true, oldest: true })).stories.map((s) => s.id),
    [1, 5, 4],
  )
  assert.equal(info().quiet, 1)
  assert.equal((await browse({ view: 'all' })).stories.length, 5)
  assert.equal(
    (await browse({ category: 'video', view: 'all', unread: true, latest: true })).stories[0].id,
    4,
  )
  await execute('feedback', { id: 4, action: 'read' })
  assert.equal(story(4)?.vote, 0)
  assert.equal(catchUp(4), 1)
  ingest(4, [entry(6, 0.5)])
  assert.equal((await browse({ view: 'all', unread: true, source: 4 })).stories.length, 0)
  run('update stories set visited=1 where id=1')
  assert.equal(info().quiet, 0)
  await execute('feedback', { id: 1, action: 'unread' })
  assert.equal(info().quiet, 1)
  assert.equal(story(1)?.ignore_visit, 1)
  assert.equal(classificationCandidates(50).filter((s) => s.source === 4).length, 0)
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
test('retired views and actions are unavailable through the shared tools', async () => {
  ingest(1, [entry(1)])
  for (const view of ['queue', 'saved', 'skipped']) await assert.rejects(execute('browse', { view }))
  for (const action of ['save', 'unsave', 'skip'])
    await assert.rejects(execute('feedback', { id: 1, action }))
  await assert.rejects(execute('edit_source', { id: 1, action: 'catch_up' }))
  for (const tool of ['clip', 'backlog']) await assert.rejects(execute(tool, {}), /Unknown tool/)
  const card = (await browse()).stories[0]
  assert.equal('saved' in card || 'skipped' in card || 'saved' in info(), false)
  assert.equal(card.unread, true)
})

test('expiry preserves legacy bookmarks and recent votes and prevents resurrection', async () => {
  ingest(1, [entry(1), entry(2), entry(3), entry(4)])
  run('update stories set saved=1 where id=1')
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
    assert.equal((await browse({ view: 'all', unread: true })).stories.length, 18)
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

test('people insights use linked accounts on cached results without tracking a topic', async (t) => {
  ingest(1, [entry(1)])
  run("update stories set body='Jo Díaz (@diaz@books.example) writes about books.'")
  const data = { people: ['Jo Díaz'], entities: [], tags: [], profiles: ['https://invented.example'] }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(data) } }),
  )
  const get = async () =>
    ((await execute('insight', { id: 1, part: 'people' })) as import('../server/insights.ts').People)
      .profiles['Jo Díaz']
  assert.deepEqual(
    (await get()).map((p) => p.handle),
    ['@diaz@books.example'],
  )
  run("insert into source_links values(1,'https://bsky.app/profile/jo.example','Jo Díaz','Reference')")
  assert.deepEqual(
    (await get()).map((p) => p.handle),
    ['@jo.example', '@diaz@books.example'],
  )
  const { entity } = await import('../server/desk.ts')
  assert.deepEqual(entity('Jo Díaz').profiles, await get())
  assert.deepEqual(info().topics, [])
})

test('Qwen research restricts links and names to evidence, coalesces requests and invalidates by content', async (t) => {
  ingest(1, [entry(1)])
  run("update stories set body='Jane Austen at Bath Abbey', links='[\"https://example.com/abbey\"]'")
  let calls = 0
  const mocked = [
    {
      people: ['Jane Austen', 'Invented'],
      entities: ['Bath Abbey'],
      tags: ['Books', 'Kultur', 'Site-only'],
    },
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
  assert.deepEqual((a as { tags: string[] }).tags, ['culture'])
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
  const find = (category: Filter['category']) =>
    browse({ view: 'all', category }).then((p) => p.stories.map((s) => s.title))
  assert.deepEqual(await find('news'), ['Poll shows shift in public opinion'])
  const paper = info().sources.find((s) => s.id === 1)!
  assert.equal(paper.shelfUnread, 1)
  assert.ok(paper.unread > paper.shelfUnread)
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

test('decisions tag fresh stories, preserve explicit genres and cache until text changes', async (t) => {
  await execute('edit_source', { id: 1, shelf: 'News' })
  ingest(1, [entry(1), entry(2, 8), { ...entry(3), title: 'Editorial: a letter' }, entry(4)])
  ingest(2, [entry(5)])
  run('update stories set visited=1 where id=4')
  run("insert into topics(name) values ('Clean power')")
  const genres: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, opts?: RequestInit) => {
    assert.ok(url.endsWith('/v1/systemone'))
    const { state, questions } = JSON.parse(String(opts?.body))
    const choice = (choice: string) => ({ type: 'choice', choice, confidence: 0.91 })
    assert.match(questions.tag0.instructions, /clean power/)
    if (questions.genre) genres.push(state)
    return Response.json({
      answers: {
        priority: { type: 'choice', choice: 'read', confidence: 0.9 },
        topic: choice('energy'),
        genre: choice(state === 'Dispatch 1' ? 'opinion' : 'report'),
        scope: choice('world'),
        tag0: { type: 'noul', noul: 0.93 },
      },
    })
  })
  assert.equal(await classifyHeadlines(), 3)
  assert.deepEqual(genres, ['Dispatch 1'])
  assert.deepEqual(JSON.parse(story(5)!.tags), ['energy', 'clean power'])
  assert.equal((await browse({ category: 'opinion', view: 'all' })).stories.length, 2)
  assert.equal(await classifyHeadlines(), 0)
  ingest(1, [entry(1)])
  assert.equal(await classifyHeadlines(), 0)
  ingest(1, [{ ...entry(1), title: 'New report' }])
  assert.equal(story(1)?.genre_detail, '')
  assert.equal(story(1)?.genre_confidence, null)
  assert.equal(await classifyHeadlines(), 1)
  assert.equal(story(1)?.genre, 'news')
  assert.deepEqual(genres, ['Dispatch 1', 'New report'])
})

test('six editorial choices retain the winning format and map to three reader tabs', async (t) => {
  await execute('edit_source', { id: 1, shelf: 'News' })
  const formats = ['report', 'opinion', 'background', 'service', 'gossip', 'humor']
  const topics = ['justice', 'safety', 'weather', 'games', 'other', 'culture']
  ingest(
    1,
    formats.map((_, i) => entry(i + 1)),
  )
  run("update stories set genre='article', genre_version='decision/d1-omni:600m/1', tags='[\"sports\"]'")
  run("update stories set analysis='old/v3',tags='[\"curated\"]' where id=6")
  await execute('tag', { id: 1, target: 'story', action: 'add', name: 'important' })
  await execute('tag', { id: 2, target: 'story', action: 'remove', name: 'safety' })
  t.mock.method(globalThis, 'fetch', async (url: string, opts?: RequestInit) => {
    assert.ok(url.endsWith('/v1/systemone'))
    const { state, questions } = JSON.parse(String(opts?.body))
    assert.equal(questions.genre.instructions, 'Which best describes this article?')
    assert.deepEqual(Object.keys(questions.genre.criteria), formats)
    const i = Number(state.split(' ')[1]) - 1
    assert.ok(Object.hasOwn(questions.topic.criteria, topics[i]))
    return Response.json({
      answers: {
        priority: { type: 'choice', choice: 'read', confidence: 0.9 },
        genre: { type: 'choice', choice: formats[i], confidence: 0.31 },
        topic: { type: 'choice', choice: topics[i], confidence: 0.91 },
        scope: { type: 'choice', choice: 'other', confidence: 0.8 },
      },
    })
  })
  assert.equal(await classifyHeadlines(), formats.length)
  assert.equal(await classifyHeadlines(), 0)
  for (const [i, format] of formats.entries()) {
    const s = story(i + 1)!
    assert.equal(s.genre_detail, format)
    assert.equal(s.genre_confidence, 0.31)
    assert.match(s.genre_version, /^decision\/.+\/3$/)
  }
  const cards = (await browse({ view: 'all' })).stories.sort((a, b) => a.id - b.id)
  assert.deepEqual(
    cards.map((s) => s.category),
    ['news', 'opinion', 'article', 'article', 'article', 'article'],
  )
  assert.deepEqual(
    cards.map((s) => s.tags),
    [['justice', 'important'], [], ['weather'], ['games'], [], ['culture']],
  )
})

test('feed sections and fixed media types take precedence over a stale inferred genre', async (t) => {
  await execute('edit_source', { id: 1, shelf: 'News' })
  ingest(1, [
    { ...entry(1), section: 'opinion' },
    { ...entry(2), section: 'article' },
    { ...entry(3), audio: true },
  ])
  run("update stories set genre='news',genre_version='old'")
  t.mock.method(globalThis, 'fetch', async (_url: string, opts?: RequestInit) => {
    const { questions } = JSON.parse(String(opts?.body))
    assert.equal(questions.genre, undefined)
    return Response.json({
      answers: {
        priority: { type: 'choice', choice: 'read', confidence: 0.9 },
        topic: { type: 'choice', choice: 'other', confidence: 0.9 },
        scope: { type: 'choice', choice: 'local', confidence: 0.6 },
      },
    })
  })
  assert.equal(await classifyHeadlines(), 3)
  const cards = (await browse({ view: 'all' })).stories.sort((a, b) => a.id - b.id)
  assert.deepEqual(
    cards.map((s) => s.category),
    ['opinion', 'article', 'podcast'],
  )
  assert.equal(story(1)?.genre_detail, '')
  assert.equal(story(2)?.genre_confidence, null)
})

test('decisions keep older analysis and tag edits and discard stale responses', async (t) => {
  ingest(1, [entry(1), entry(2), entry(3)])
  run(
    `update stories set genre='news', genre_version='old', geography='{"scope":"world","places":["Cuba"]}', summary='Earlier summary' where id=1`,
  )
  await execute('tag', { id: 1, target: 'story', action: 'remove', name: 'energy' })
  t.mock.method(globalThis, 'fetch', async (_url: string, opts?: RequestInit) => {
    const { state } = JSON.parse(String(opts?.body))
    if (state === 'Dispatch 2') ingest(1, [{ ...entry(2), title: 'Updated' }])
    return Response.json({
      answers: {
        priority: { type: 'choice', choice: 'read', confidence: 0.9 },
        topic: { type: 'choice', choice: 'energy', confidence: state === 'Dispatch 3' ? 0.1 : 0.9 },
      },
    })
  })
  await classifyHeadlines()
  assert.equal(story(1)?.summary, 'Earlier summary')
  assert.deepEqual(JSON.parse(story(1)!.geography).places, ['Cuba'])
  assert.deepEqual(((await execute('article', { id: 1, preview: true })) as { tags: string[] }).tags, [])
  assert.deepEqual(
    classificationCandidates(10).map((s) => s.id),
    [2],
  )
  assert.equal(story(2)?.tags, '[]')
  assert.equal(story(3)?.tags, '[]')
})

test('RSS and Atom summaries are searchable previews, separate from full feed text and cached analysis', async () => {
  const rss = parseFeed(
    '<rss><channel><item><title>A report</title><link>https://paper.test/a</link><description><![CDATA[<p>Havana brief</p><script>hidden</script>]]></description><content:encoded>Full report</content:encoded></item></channel></rss>',
    'https://paper.test/feed',
  )
  const atom = parseFeed(
    '<feed><entry><title>Another story</title><link href="https://paper.test/b"/><summary>Atom brief</summary><content>Full article</content></entry></feed>',
    'https://paper.test/atom',
  )
  ingest(1, [...rss.entries, ...atom.entries])
  run("update stories set summary='Cached AI',media='https://paper.test/video'")
  const article = (await execute('article', { id: 1 })) as { preview: string; text: string; ai: boolean }
  assert.equal(article.preview, 'Havana brief')
  assert.equal(article.text, 'Full report')
  assert.equal(article.ai, false)
  assert.equal(story(2)?.excerpt, 'Full article')
  assert.equal((await browse({ view: 'all', query: 'Havana' })).stories[0].id, 1)
  assert.equal(
    ((await execute('article', { id: 2, preview: true })) as { preview: string }).preview,
    'Atom brief',
  )
  ingest(1, [{ ...rss.entries[0], feedSummary: 'Updated brief' }])
  assert.equal(story(1)?.feed_summary, 'Updated brief')
  assert.equal(story(1)?.summary, 'Cached AI')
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
  for (const view of ['all', 'quiet'] as const) {
    assert.deepEqual(
      (await browse({ view })).stories.map((s) => s.id),
      [2],
    )
  }
  assert.equal(info().sources.find((s) => s.id === 4)?.unread, 1)
  assert.deepEqual(related(2), [])
  assert.deepEqual(
    classificationCandidates(10).map((s) => s.id),
    [2],
  )
  assert.equal(story(1), undefined)
  await assert.rejects(async () => execute('article', { id: 1 }), /Unknown story/)
  assert.equal(db.prepare('select saved from stories where id=1').get()?.saved, 1)
})

test('All stories aggregates full filtered results by publication, priority and exact multi-word tags', async () => {
  ingest(1, [entry(1), entry(2, 1)])
  ingest(2, [entry(3, 10)])
  run('update stories set tags=\'["science","new york"]\',overrides=\'{"new york":true}\'')
  run('update sources set manual_priority=id+2 where id<=2')
  const page = await browse({ view: 'all', aggregate: true, limit: 1 })
  assert.equal(page.stories.length, 1)
  assert.equal(page.facets?.total, 3)
  const from = story(2)!.published
  const until = story(1)!.published
  const narrowed = await browse({ view: 'all', aggregate: true, publicationRange: { from, until } })
  assert.deepEqual(
    narrowed.stories.map((s) => s.id),
    [2],
  )
  assert.equal(narrowed.facets?.total, 1)
  assert.equal(
    narrowed.facets?.timeline.reduce((a, b) => a + b),
    3,
  )
  assert.equal(narrowed.facets?.tags.find((t) => t.name === 'new york')?.count, 1)
  assert.equal((await browse({ view: 'all', publicationRange: { from }, offset: 1 })).stories.length, 1)
  assert.equal((await browse({ view: 'all', publicationRange: { until } })).stories.length, 2)
  assert.equal(
    page.facets?.timeline.reduce((a, b) => a + b),
    3,
  )
  assert.deepEqual(page.facets?.priorities, [
    { level: 3, count: 2 },
    { level: 4, count: 1 },
  ])
  assert.equal(page.facets?.tags.find((t) => t.name === 'new york')?.count, 3)
  assert.equal(
    (await browse({ view: 'all', aggregate: true, since: Date.now() - day * 2 })).facets?.total,
    2,
  )
  assert.equal((await browse({ view: 'all', aggregate: true, minPriority: 4 })).facets?.total, 1)
  assert.equal(
    (await browse({ view: 'all', aggregate: true, readPriority: page.stories[0].readPriority })).facets
      ?.total,
    page.facets?.reading[page.stories[0].readPriority],
  )
  assert.equal((await browse({ view: 'all', offset: 1, aggregate: true })).facets, undefined)
  assert.equal((await browse({ view: 'all', aggregate: true, tags: ['missing'] })).facets?.total, 0)
})

test('Reader lists the complete active archive by publication time and pages across ties', async () => {
  const { readerStream } = await import('../server/reader.ts')
  const published = Date.now() - 7 * day
  ingest(1, [{ ...entry(1), published: published + 2000 }])
  ingest(2, [{ ...entry(2), published: published + 1000 }])
  ingest(3, [
    { ...entry(3), published },
    { ...entry(4), published },
  ])
  ingest(4, [entry(5)])
  run('update sources set active=0 where id=4')
  run("update sources set manual_priority=1, shelf='Blogs' where id in (1,2)")
  run("update stories set seen=1, vote=-1, read_priority='avoid' where id=1")
  run('update stories set skipped=1 where id=2')
  run('update stories set overrides=? where id=3', JSON.stringify({ shared: true, starred: true }))
  const first = (await execute('reader_stream', {
    limit: 3,
    minPriority: 5,
    unread: true,
    oldest: true,
  })) as Awaited<ReturnType<typeof readerStream>>
  assert.deepEqual(
    first.stories.map((s) => s.id),
    [1, 2, 4],
  )
  assert.equal(first.more, true)
  assert.deepEqual(first.counts?.unread, { 3: 2 })
  assert.equal(first.counts?.starredUnread, 1)
  assert.equal(first.counts?.through, 4)
  ingest(3, [entry(6)])
  const next = await readerStream({ scope: 'all', before: first.stories[2], limit: 3 })
  assert.deepEqual(
    next.stories.map((s) => s.id),
    [3],
  )
  assert.equal(next.more, false)
  assert.deepEqual(
    (await readerStream({ scope: 'Blogs', limit: 20 })).stories.map((s) => s.id),
    [1, 2],
  )
  assert.deepEqual(
    (await readerStream({ scope: 3, limit: 20 })).stories.map((s) => s.id),
    [6, 4, 3],
  )
  assert.deepEqual(
    (await readerStream({ scope: 'starred', limit: 20 })).stories.map((s) => s.id),
    [3],
  )
})

test('Rag Reader marks a complete list including later pages, keeping other scopes and new arrivals unread', async () => {
  const { readerStream, markReaderRead } = await import('../server/reader.ts')
  ingest(
    1,
    Array.from({ length: 64 }, (_, i) => entry(i + 1)),
  )
  ingest(2, [entry(65)])
  ingest(3, [entry(66), entry(67)])
  ingest(4, [entry(68)])
  run("update sources set shelf='Blogs' where id in (1,2)")
  run('update sources set active=0 where id=4')
  run('update stories set seen=123 where id=1')
  run('update stories set visited=1 where id=2')
  run('update stories set overrides=? where id in (3,66)', JSON.stringify({ starred: true }))
  const page = await readerStream({ scope: 1, limit: 60 })
  assert.ok(page.more)
  const through = page.counts!.through
  ingest(1, [entry(69, 5)])
  const source = await markReaderRead({ scope: 1, through, filter: {} })
  assert.equal(source.marked.length, 62)
  assert.ok(story(64)?.seen)
  assert.equal(story(1)?.seen, 123)
  assert.equal(story(2)?.visited, 1)
  assert.equal(story(65)?.seen, 0)
  assert.equal(story(69)?.seen, 0)
  assert.ok(source.counts)
  assert.deepEqual(source.counts.unread, { 2: 1, 3: 2 })
  assert.equal(source.counts.starredUnread, 1)
  assert.deepEqual((await markReaderRead({ scope: 'Blogs', through, filter: {} })).marked, [65])
  assert.deepEqual((await markReaderRead({ scope: 'starred', through, filter: {} })).marked, [66])
  assert.deepEqual((await markReaderRead({ scope: 'all', through, filter: {} })).marked, [67])
  assert.equal(story(68)?.seen, 0)
  assert.equal(story(69)?.seen, 0)
  assert.deepEqual((await markReaderRead({ scope: 'all', through, filter: {} })).marked, [])
})

test('saved slider ranges roll forward while Reader keeps its current selection frozen', async (t) => {
  const { readerStream, markReaderRead } = await import('../server/reader.ts')
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  ingest(1, [entry(1), entry(2, 1), entry(3, 2)])
  const from = now - 2 * day
  const until = now - day
  await execute('save_query', {
    name: 'Browse window',
    state: { mode: 'browse', filter: { view: 'all', publicationRange: { from, until } } },
  })
  // Dragging just one handle inside a histogram bar must also move the other edge.
  await execute('save_query', {
    name: 'Reader window',
    state: {
      mode: 'reader',
      scope: 'all',
      filter: { since: from, before: now, publicationRange: { until } },
    },
  })
  const [browseQuery, readerQuery] = info().savedQueries
  const rolling = { fromAgoMs: 2 * day, untilAgoMs: day }
  assert.deepEqual(browseQuery.state.filter, { view: 'all', publicationRange: rolling })
  assert.deepEqual(readerQuery.state.filter, { publicationRange: rolling })
  const read = () => readerStream({ scope: 'all', filter: readerQuery.state.filter, limit: 10 })
  const ids = async () => (await browse(browseQuery.state.filter)).stories.map((s) => s.id)
  const first = await read()
  assert.deepEqual(await ids(), [3])
  assert.deepEqual(
    first.stories.map((s) => s.id),
    [3],
  )
  const { through, filter } = first.counts!
  assert.deepEqual(filter.publicationRange, { from, until })
  now += day
  assert.deepEqual(await ids(), [2])
  assert.deepEqual(
    (await read()).stories.map((s) => s.id),
    [2],
  )
  assert.deepEqual((await markReaderRead({ scope: 'all', through, filter })).marked, [3])
  assert.equal(story(2)?.seen, 0)
  for (const { id } of [browseQuery, readerQuery]) await execute('remove_query', { id })
})

test('run_query keeps Reader pages in one window and refreshes it on the next run', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  ingest(1, [entry(1, 0.25), entry(2, 0.75)])
  ingest(2, [entry(3, 0.5)])
  const saved = await execute('save_query', {
    name: 'Latest from Quiet',
    state: { mode: 'reader', scope: 1, filter: { publicationRange: { from: now - day } } },
  })
  const [query] = info().savedQueries
  assert.deepEqual(saved, query)
  const runPage = (args: object) =>
    execute('run_query', args) as Promise<{ stories: { id: number }[]; next: object }>
  const first = await runPage({ id: query.id, limit: 1 })
  assert.deepEqual(
    first.stories.map((s) => s.id),
    [1],
  )
  ingest(1, [entry(4, 0.5)])
  now += day
  ingest(1, [entry(5)])
  const last = await runPage(first.next)
  assert.deepEqual(
    last.stories.map((s) => s.id),
    [2],
  )
  assert.equal(last.next, undefined)
  const fresh = await runPage({ id: query.id })
  assert.deepEqual(
    fresh.stories.map((s) => s.id),
    [5],
  )
  assert.equal(story(1)?.seen, 0)
  await execute('remove_query', { id: query.id })
})

test('saved one-sided sliders keep the opposite end open and bar selections stay fixed', async (t) => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const from = now - day
  const until = now - day / 2
  for (const [filter, expected] of [
    [{ publicationRange: { from } }, { publicationRange: { fromAgoMs: day } }],
    [{ publicationRange: { until } }, { publicationRange: { untilAgoMs: day / 2 } }],
    [
      { since: from, before: until },
      { since: from, before: until },
    ],
  ]) {
    await execute('save_query', { name: 'Window', state: { mode: 'browse', filter } })
    const [saved] = info().savedQueries
    assert.deepEqual(saved.state.filter, expected)
    await execute('remove_query', { id: saved.id })
  }
})

test('Browse queries in Reader keep scope and filters through paging and bulk read', async () => {
  const { readerOptions, readerStream, markReaderRead } = await import('../server/reader.ts')
  run(
    "update sources set shelf='News',category='news',news_section='local',manual_priority=4 where id in (1,2)",
  )
  await execute('area', { action: 'add', name: 'York', sources: [1] })
  ingest(1, [
    { ...entry(1), title: 'Tram update' },
    { ...entry(2, 1), title: 'Tram plans' },
    { ...entry(3), title: 'Rail plans' },
    { ...entry(4), title: 'Tram news', section: 'opinion' },
  ])
  ingest(2, [{ ...entry(5), title: 'Tram route' }])
  const filter = {
    view: 'all',
    shelf: 'News',
    category: 'news',
    section: 'local',
    area: 'York',
    query: 'tram',
    language: 'und',
    minPriority: 4,
    unread: true,
    oldest: true,
  } as const
  const state = asReaderQuery({ mode: 'browse', filter })
  assert.equal(state.scope, 'News')
  assert.equal(state.filter.hideRead, true)
  assert.equal(asReaderQuery({ mode: 'browse', filter: { source: 2 } }).scope, 2)
  const first = await readerStream(readerOptions.parse({ ...state, limit: 1 }))
  assert.deepEqual(
    first.stories.map((s) => s.id),
    [1],
  )
  assert.deepEqual(first.counts?.matching, { 1: 2 })
  const { through, filter: applied } = first.counts!
  const selection = { scope: state.scope, through, filter: applied }
  const next = await readerStream({ ...selection, before: first.stories[0], limit: 1 })
  assert.deepEqual(
    next.stories.map((s) => s.id),
    [2],
  )
  assert.deepEqual((await markReaderRead(selection)).marked, [1, 2])
  for (const id of [3, 4, 5]) assert.equal(story(id)?.seen, 0)
  await execute('area', { action: 'remove', name: 'York' })
})

test('Reader Explore filters the list, tree and bulk read selection before pagination', async () => {
  const { readerStream, markReaderRead } = await import('../server/reader.ts')
  ingest(1, [entry(1), entry(2, 1), entry(3, 10)])
  ingest(2, [entry(4)])
  ingest(3, [entry(5)])
  run('update stories set overrides=? where id in (1,2,3,4)', JSON.stringify({ shared: true }))
  run('update stories set seen=1 where id=4')
  const filter = { tags: ['shared'], publishedHours: 72 }
  const page = await readerStream({ scope: 'all', filter, limit: 1 })
  assert.equal(page.facets?.total, 3)
  assert.deepEqual(page.counts?.matching, { 1: 2, 2: 1 })
  assert.deepEqual(page.counts?.unread, { 1: 2 })
  assert.ok(page.more)
  const { through, filter: applied } = page.counts!
  const next = await readerStream({
    scope: 'all',
    before: page.stories[0],
    filter: applied,
    through,
    limit: 10,
  })
  assert.equal(next.stories.length, 2)
  assert.equal(next.stories.at(-1)?.id, 2)
  const source = await readerStream({ scope: 1, filter, limit: 10 })
  assert.equal(source.facets?.total, 2)
  assert.deepEqual(source.counts?.matching, page.counts?.matching)
  const one = await readerStream({
    scope: 'all',
    limit: 10,
    filter: { ...filter, hideRead: true, publicationRange: { until: Date.now() - day / 2 } },
  })
  assert.deepEqual(one.counts?.matching, { 1: 1 })
  assert.deepEqual(
    one.stories.map((s) => s.id),
    [2],
  )
  assert.equal(
    one.facets?.timeline.reduce((a, b) => a + b, 0),
    2,
  )
  const marked = await markReaderRead({ scope: 'all', filter: one.counts!.filter, through })
  assert.deepEqual(marked.marked, [2])
  assert.equal(marked.facets?.total, 0)
  assert.equal(story(1)?.seen, 0)
  assert.equal(story(3)?.seen, 0)
  assert.equal(story(4)?.seen, 1)
  assert.equal(story(5)?.seen, 0)
  const tier = await readerStream({
    scope: 'all',
    limit: 10,
    filter: {
      excludeTags: ['shared'],
      readPriority: (await readerStream({ scope: 3, limit: 1 })).stories[0].readPriority,
    },
  })
  assert.deepEqual(
    tier.stories.map((s) => s.id),
    [5],
  )
})

test('source locales default to English and accept regional feeds and manual corrections', async () => {
  const { detectLocale } = await import('../server/locale.ts')
  const url = 'https://example.org/feed'
  assert.equal(detectLocale({ url }, []), 'en-US')
  assert.equal(detectLocale({ url }, [], 'nl'), 'nl-NL')
  assert.equal(detectLocale({ url }, [], 'invalid'), 'en-US')
  assert.equal(detectLocale({ url, newsroom: 'United Kingdom' }, [], 'en'), 'en-GB')
  assert.equal(
    feedSample(parseFeed('<feed xml:lang="de-AT"><title>Wien</title></feed>', url)).locale,
    'de-AT',
  )
  assert.equal(
    detectLocale({ url }, [
      {
        title: 'Nieuws',
        excerpt:
          'De regering heeft vandaag bekendgemaakt dat het nieuwe plan voor het openbaar vervoer volgende week wordt besproken.',
      },
    ]),
    'nl-NL',
  )
  await assert.rejects(execute('edit_source', { id: 1, locale: 'nl' }))
  await assert.rejects(execute('edit_source', { id: 1, locale: 'zz-XX' }))
  await execute('edit_source', { id: 1, locale: 'zh_hant_tw' })
  await execute('edit_source', { id: 1, priority: 4 })
  assert.equal(info().sources.find((s) => s.id === 1)?.locale, 'zh-Hant-TW')
})

test('source locale filters apply to existing stories, counts and bulk read before paging', async () => {
  const { readerStream, markReaderRead } = await import('../server/reader.ts')
  ingest(1, [entry(1), entry(2, 1)])
  ingest(2, [entry(3)])
  ingest(3, [entry(4)])
  assert.equal((await browse({ view: 'all', locale: 'nl' })).stories.length, 0)
  await execute('edit_source', { id: 1, locale: 'nl_NL' })
  await execute('edit_source', { id: 2, locale: 'nl-BE' })
  const result = await browse({ view: 'all', locale: 'nl', aggregate: true, limit: 1 })
  assert.equal(result.facets?.total, 3)
  assert.equal(result.stories.length, 1)
  const dutch = { type: 'language', value: 'nl' } as const
  const belgian = { type: 'locale', value: 'nl-BE' } as const
  assert.deepEqual(
    result.facets?.tagCounts.find((t) => t.type === 'language'),
    { ...dutch, count: 3 },
  )
  const regional = (await execute('browse', {
    view: 'all',
    tags: [dutch],
    excludeTags: [belgian],
  })) as typeof result
  assert.deepEqual(
    regional.stories.map((s) => s.locale),
    ['nl-NL', 'nl-NL'],
  )
  const excluded = await readerStream({ scope: 'all', filter: { excludeTags: [dutch] }, limit: 10 })
  assert.deepEqual(
    excluded.stories.map((s) => s.id),
    [4],
  )
  assert.deepEqual(excluded.counts?.unread, { 3: 1 })
  await assert.rejects(execute('browse', { tags: [{ type: 'language', value: 'nl-BE' }] }))
  const exact = (await execute('browse', { view: 'all', locale: 'NL-be' })) as typeof result
  assert.deepEqual(
    exact.stories.map((s) => s.locale),
    ['nl-BE'],
  )
  const filter = { locale: 'nl-NL' }
  const page = await readerStream({ scope: 'all', filter, limit: 1 })
  assert.deepEqual(page.counts?.unread, { 1: 2 })
  assert.equal(page.facets?.total, 2)
  assert.equal(page.more, true)
  const { marked } = await markReaderRead({ scope: 'all', filter, through: page.counts!.through })
  assert.deepEqual(marked, [1, 2])
  assert.equal(story(3)?.seen, 0)
  assert.equal(story(4)?.seen, 0)
})
