import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed } from '../server/feeds.ts'

process.env.READER_DB = ':memory:'
const { ingest, db, run, day } = await import('../server/db.ts')
const { browse, info, details } = await import('../server/rank.ts')
const { execute } = await import('../server/tools.ts')
const { newspaper } = await import('../server/newspaper.ts')
const { suggestAreas } = await import('../server/areas.ts')
const entry = (title: string, published = Date.now()) => ({
  title,
  published,
  url: 'https://example.org/' + encodeURIComponent(title),
  excerpt: '',
  image: '',
  media: '',
})
beforeEach(() => {
  db.exec(`delete from stories;delete from sources;delete from preferences;delete from topics;delete from sqlite_sequence;
    insert into sources(id,name,url,site,kind,category,manual_priority) values
    (1,'Daily News','https://news.example.org/feed','https://news.example.org','RSS','news',5),
    (2,'Blog','https://blog.example.org/feed','https://blog.example.org','RSS','article',3),
    (3,'Sam','https://social.example.org/@sam.rss','https://social.example.org','Mastodon','auto',1),
    (4,'Sam','https://bsky.app/profile/sam/rss','https://bsky.app','Bluesky','auto',5)`)
})
test('areas apply immediately to existing stories, with specific evidence ahead of linked sources', async () => {
  assert.deepEqual(info().areas, [])
  ingest(1, [
    entry('São Paulo opens bike route'),
    entry('Town hall hours change'),
    entry('President visits Sao Paulo for summit'),
    entry('Editorial: a letter'),
    entry('Ferry service resumes'),
  ])
  await execute('area', { action: 'add', name: 'Sao Paulo', aliases: ['São Paulo'] })
  await execute('area', { action: 'add', name: 'York', sources: [1] })
  await execute('area', { action: 'add', name: 'North Coast', sources: [1] })
  assert.deepEqual(details(1).coverage?.areas, ['Sao Paulo'])
  assert.deepEqual(details(2).coverage?.areas, ['York', 'North Coast'])
  assert.equal(details(2).coverage?.via, 'source')
  assert.deepEqual(details(2).coverage?.places, [])
  assert.deepEqual(
    (await browse({ section: 'world' })).stories.map((s) => s.id),
    [3],
  )
  assert.equal(details(4).coverage, null)
  run('update stories set geography=? where id=5', JSON.stringify({ scope: 'local', places: ['York'] }))
  assert.deepEqual(details(5).coverage?.areas, ['York'])
  await execute('area', { action: 'edit', name: 'York', sources: [] })
  assert.deepEqual(
    (await browse({ area: 'York' })).stories.map((s) => s.id),
    [5],
  )
  await assert.rejects(execute('area', { action: 'add', name: '  yORK ' }))
  await assert.rejects(execute('area', { action: 'add', name: 'São Paulo' }))
  await assert.rejects(execute('area', { action: 'edit', name: 'York', sources: [777] }))
  await execute('area', { action: 'remove', name: 'North Coast' })
  assert.equal(details(2).coverage?.section, 'other')
  ingest(1, [entry('Yorkshire highway closes')])
  assert.equal(details(6).coverage?.section, 'other')
  ingest(1, [{ ...entry('Ferry service resumes'), excerpt: 'Updated schedule' }])
  assert.deepEqual(details(5).coverage?.places, [])
})
test('RSS section hints work before Qwen classification', async () => {
  const feed = parseFeed(
    '<rss><channel><item><title>A new railway</title><link>https://paper.test/story</link><category>West Bay</category></item></channel></rss>',
    'https://paper.test/feed',
  )
  ingest(1, feed.entries)
  await execute('area', { action: 'add', name: 'West Bay' })
  assert.equal(details(1).coverage?.section, 'local')
  ingest(1, [{ ...feed.entries[0], sections: 'Buitenland' }])
  assert.equal(details(1).coverage?.section, 'world')
})
test('a source section routes old and new reporting ahead of geography without changing genres', async () => {
  await execute('area', { action: 'add', name: 'Berlin', sources: [1] })
  ingest(1, [entry('Berlin summit'), entry('Review: a tablet'), entry('Opinion: a proposal')])
  run(
    'update stories set geography=? where id=1',
    JSON.stringify({ scope: 'world', places: ['Berlin'] }),
  )
  assert.equal(details(1).coverage?.section, 'world')
  await execute('edit_source', { id: 1, newsSection: 'technology' })
  ingest(1, [entry('Local announcement')])
  await execute('edit_source', { id: 1, priority: 4 })
  assert.equal(info().sources.find((s) => s.id === 1)?.assignedNewsSection, 'technology')
  assert.deepEqual(details(1).coverage, {
    section: 'technology',
    areas: [],
    places: ['Berlin'],
    via: 'source',
  })
  assert.equal(details(2).category, 'article')
  assert.equal(details(3).category, 'opinion')
  assert.equal(details(4).coverage?.section, 'technology')
  const tech = await browse({ section: 'technology' })
  assert.deepEqual(tech.stories.map((s) => s.id).sort(), [1, 4])
  for (const section of ['world', 'local', 'other'] as const)
    assert.equal((await browse({ section })).stories.length, 0)
  const paper = await newspaper()
  assert.deepEqual(paper.technology.map((s) => s.id).sort(), [1, 4])
  assert.equal(paper.front.length + paper.other.length + paper.world.length, 0)
  assert.equal((await newspaper(5)).technology.length, 0)
  for (const newsSection of ['world', 'other'] as const) {
    await execute('edit_source', { id: 1, newsSection })
    assert.equal(details(4).coverage?.section, newsSection)
  }
  await execute('edit_source', { id: 1, newsSection: 'auto' })
  assert.equal(details(1).coverage?.section, 'world')
  assert.equal(details(4).coverage?.section, 'local')
})
test('a Local pin keeps a batch of regional politics out of every world view', async () => {
  const now = Date.now()
  ingest(1, [
    { ...entry('Bundesrat stimmt ab', now), url: 'https://news.example.org/politik/vote' },
    entry('President visits', now),
    entry('Election results', now),
    entry('Opinion: local policy', now),
  ])
  run(
    'update stories set geography=? where id=1',
    JSON.stringify({ scope: 'world', places: ['France'] }),
  )
  assert.equal((await browse({ category: 'news', section: 'world' })).stories.length, 3)
  await execute('edit_source', { id: 1, newsSection: 'local' })
  assert.equal(details(1).coverage?.section, 'local')
  assert.deepEqual(details(1).coverage?.areas, [])
  await execute('area', { action: 'add', name: 'Berlin', sources: [1] })
  ingest(1, [entry('Bundestag debates transport', now)])
  for (const view of ['home', 'all'] as const) {
    for (const latest of [true, false]) {
      const page = await browse({ view, category: 'news', section: 'world', latest })
      assert.equal(page.stories.length, 0)
    }
  }
  assert.deepEqual(details(1).coverage, {
    section: 'local',
    areas: ['Berlin'],
    places: ['France'],
    via: 'source',
  })
  assert.equal(details(4).category, 'opinion')
  assert.equal((await browse({ view: 'all', area: 'Berlin' })).stories.length, 4)
  const paper = await newspaper()
  assert.equal(paper.front.length + paper.world.length, 0)
  assert.ok(paper.local[0].stories.length)
  await execute('edit_source', { id: 1, newsSection: 'mixed' })
  assert.equal(details(1).coverage?.section, 'world')
})

test('a linked Mixed politics feed can report on regional government', async () => {
  const report = (title: string, id: number) => ({
    ...entry(title),
    url: 'https://news.example.org/politik/beitrag/' + id,
  })
  ingest(1, [
    report('Der Park bleibt offen', 1),
    { ...report('Brandenburg plant neue Bahnlinie', 2), sections: 'Politik' },
    report('Bundesrat stimmt ab', 3),
    { ...report('Talks resume', 4), sections: 'Ausland' },
    report('Delegation visits Berlin', 5),
  ])
  run('update stories set geography=? where id=5', JSON.stringify({ scope: 'world', places: [] }))
  await execute('edit_source', { id: 1, newsSection: 'mixed' })
  assert.equal(details(1).coverage?.section, 'world')
  await execute('area', { action: 'add', name: 'Berlin', aliases: ['Brandenburg'], sources: [1] })
  assert.equal(details(1).coverage?.via, 'source')
  assert.deepEqual(details(2).coverage?.areas, ['Berlin'])
  assert.equal(details(2).coverage?.via, 'text')
  for (const id of [3, 4, 5]) assert.equal(details(id).coverage?.section, 'world')
  const { resolver } = await import('../server/locations.ts')
  const map = resolver(info().areas)
  assert.equal(map.fromTitle('Neue Bahnlinie in Brandenburg')?.name, 'Brandenburg, Germany')
  assert.equal(map.followed[0].point?.name, 'Berlin, Germany')
  await execute('edit_source', { id: 1, newsSection: 'auto' })
  assert.equal(details(1).coverage?.section, 'world')
})

test('automatic sections distinguish specialist feeds, mixed publishers and explicit groups', async () => {
  run(
    "update sources set url='https://feeds.arstechnica.com/arstechnica/index',category='auto' where id=1",
  )
  ingest(1, [
    entry('International summit'),
    { ...entry('New chip'), sections: 'Technology' },
    { ...entry('New app'), url: 'https://example.org/tech/app' },
  ])
  const publisher = () => info().sources.find((s) => s.id === 1)!
  assert.equal(publisher().shelf, 'News')
  assert.equal(publisher().newsSection, 'technology')
  assert.equal(details(1).coverage?.section, 'technology')
  await execute('edit_source', { id: 1, newsSection: 'mixed' })
  assert.equal(details(1).coverage?.section, 'world')
  assert.equal(details(2).coverage?.section, 'technology')
  assert.equal(details(3).coverage?.section, 'technology')
  await execute('edit_source', { id: 1, newsSection: 'auto', shelf: 'Blogs' })
  assert.equal(details(1).coverage, null)
  await execute('edit_source', { id: 1, shelf: 'News' })
  run("update sources set url='https://example.org/world/rss' where id=1")
  assert.equal(details(2).coverage?.section, 'world')
  run("update sources set url='https://example.org/rss/technology.xml' where id=1")
  assert.equal(details(1).coverage?.section, 'technology')
  assert.deepEqual(await suggestAreas(), [])
})
test('area suggestions stay optional, cite real publishers and exclude followed names', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      message: {
        content: JSON.stringify({
          s1: { country: 'Finland', nativeCountryName: 'Suomi', region: 'Helsinki' },
          s77: { country: 'Fake', nativeCountryName: '', region: '' },
        }),
      },
    }),
  )
  const candidates = await suggestAreas()
  assert.deepEqual(
    candidates.map((a) => a.name),
    ['Finland', 'Helsinki'],
  )
  assert.deepEqual(candidates[0].aliases, ['Suomi'])
  assert.deepEqual(candidates[0].sources, [1])
  assert.deepEqual(info().areas, [])
  await execute('area', { name: 'Suomi', action: 'add' })
  assert.deepEqual(
    (await suggestAreas()).map((a) => a.name),
    ['Helsinki'],
  )
})
test('newspaper follows interests and priority, separates sections and does not repeat threads', async () => {
  await execute('area', { action: 'add', name: 'Coast' })
  await execute('area', { action: 'add', name: 'Hills' })
  await execute('area', { action: 'add', name: 'Quiet Island' })
  await execute('topic', { action: 'track', name: 'Spacecraft' })
  ingest(1, [
    entry('Spacecraft launches'),
    entry('Hills trail opens'),
    entry('Coast ferry service'),
    entry('Peace summit'),
    entry('Quarterly earnings'),
    entry('Literary prize'),
    entry('Opinion: sport'),
    entry('Old', Date.now() - day * 6),
    entry('Skipped'),
  ])
  ingest(2, [entry('The long read')])
  ingest(3, [entry('Hello')])
  run('update stories set skipped=1 where id=9')
  const paper = await newspaper()
  assert.equal(paper.front[0].title, 'Spacecraft launches')
  assert.deepEqual(
    paper.page2.map((s) => s.id),
    [10],
  )
  assert.deepEqual(
    paper.local.map((a) => [a.name, a.stories[0]?.id]),
    [
      ['Coast', 3],
      ['Hills', 2],
      ['Quiet Island', undefined],
    ],
  )
  assert.ok(paper.other.every((s) => s.coverage?.section === 'other'))
  assert.ok(paper.world.every((s) => s.coverage?.section === 'world'))
  assert.deepEqual(
    [...paper.front, ...paper.world, ...paper.other].map((s) => s.id).sort(),
    [1, 4, 5, 6],
  )
  assert.equal((await newspaper(5)).page2.length, 0)
})
test('social posts group per account and local day before source limits and pagination', async () => {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const midnight = today.getTime()
  ingest(3, [
    entry('yesterday', midnight - 1),
    entry('first', midnight),
    entry('next', midnight + 1),
    entry('latest', midnight + 2),
  ])
  ingest(4, [entry('unrelated', midnight + 3), entry('different', midnight + 4)])
  const first = await browse({ view: 'all', limit: 1 })
  assert.equal(first.more, true)
  assert.deepEqual(
    first.stories[0].posts.map((p) => p.id),
    [5],
  )
  const next = await browse({ view: 'all', limit: 1, offset: 1 })
  assert.equal(next.stories[0].id, 4)
  assert.deepEqual(
    next.stories[0].posts.map((p) => p.id),
    [3, 2],
  )
  assert.equal((await browse({ view: 'all', offset: 2 })).stories[0].id, 1)
  const home = await browse({ latest: true })
  assert.equal(home.stories.length, 2)
  assert.equal(home.stories[1].posts.length, 2)
  assert.deepEqual(home.stories[1].group, [])
  await execute('feedback', { id: 3, action: 'read' })
  assert.deepEqual(
    (await browse({ view: 'all', unread: true, source: 3, latest: true })).stories[0].posts.map(
      (p) => p.id,
    ),
    [2],
  )
  assert.equal(details(4).read, false)
})
test('custom social feeds keep separate RSS authors apart', async () => {
  await execute('edit_source', { id: 1, category: 'social' })
  const feed = parseFeed(
    '<rss><channel>' +
      ['Pat', 'Lee', 'Pat']
        .map(
          (a, i) =>
            '<item><author>' +
            a +
            '</author><title>Post ' +
            i +
            '</title><link>https://news.example.org/' +
            i +
            '</link></item>',
        )
        .join('') +
      '</channel></rss>',
    'https://news.example.org/feed',
  )
  ingest(1, feed.entries)
  const { stories } = await browse()
  assert.equal(stories.length, 2)
  assert.equal(stories.find((s) => s.author === 'Pat')?.posts.length, 1)
})

test('News Map keeps events, affected places and publisher bases independent', async () => {
  const { newsMap, setNewsroom } = await import('../server/news-map.ts')
  await execute('area', { action: 'add', name: 'Berlin', aliases: ['Berlijn'], sources: [1] })
  ingest(1, [
    entry('Ferry funding approved'),
    entry('Town hall hours change'),
    entry('Roads close in Berlijn'),
    entry('Old', Date.now() - day * 8),
    entry('Skipped'),
    entry('Editorial: a letter'),
  ])
  ingest(2, [entry('News in Paris')])
  run('update sources set newsroom=? where id=1', 'Netherlands')
  run(
    'update stories set geography=? where id=1',
    JSON.stringify({
      scope: 'world',
      eventLocation: 'Paris, France',
      places: ['Germany', 'Deutschland', 'Unknown Place'],
    }),
  )
  run('update stories set skipped=1 where id=5')
  const map = newsMap()
  assert.equal(map.stories.length, 3)
  assert.equal(map.followed[0].point?.name, 'Berlin, Germany')
  const story = map.stories.find((s) => s.id === 1)!
  assert.equal(story.event[0].name, 'Paris, France')
  assert.deepEqual(
    story.affected.map((p) => p.name),
    ['Germany'],
  )
  assert.equal(story.publisher[0].name, 'Netherlands')
  assert.deepEqual(map.stories.find((s) => s.id === 2)!.event, [])
  assert.deepEqual(map.stories.find((s) => s.id === 2)!.affected, [])
  assert.equal(map.stories.find((s) => s.id === 3)!.via.event, 'Headline estimate')
  assert.equal(map.stories.find((s) => s.id === 3)!.event[0].name, 'Berlin, Germany')
  assert.throws(() => setNewsroom(1, 'Unknown impossible office'))
  await execute('newsroom', { id: 1, place: 'Amsterdam, Netherlands' })
  assert.equal(newsMap().stories[0].publisher[0].name, 'Amsterdam, Netherlands')
  setNewsroom(1, '')
  assert.deepEqual(newsMap().stories[0].publisher, [])
  setNewsroom(1, null)
  assert.equal(newsMap().stories[0].publisher[0].name, 'Netherlands')
  await execute('edit_source', { id: 1, priority: 1 })
  assert.equal(newsMap(2).stories.length, 0)
  await execute('edit_source', { id: 1, action: 'unfollow' })
  assert.equal(newsMap().stories.length, 0)
})

test('feed coordinates take priority, respect zero and update independently of article text', async () => {
  const { newsMap } = await import('../server/news-map.ts')
  const feed = (point: string) =>
    parseFeed(
      '<rss><channel><item><title>Press conference</title><link>https://news.example.org/map</link>' +
        point +
        '</item></channel></rss>',
      'https://news.example.org/feed',
    ).entries
  ingest(1, feed('<georss:point>52.52 13.41</georss:point>'))
  run(
    'update stories set geography=?',
    JSON.stringify({ scope: 'world', eventLocation: 'Paris', places: ['France'] }),
  )
  const report = () => newsMap().stories[0]
  assert.equal(report().event[0].lat, 52.52)
  assert.equal(report().event[0].lng, 13.41)
  assert.equal(report().via.event, 'Feed coordinates')
  ingest(1, feed('<geo:lat>0</geo:lat><geo:long>-75</geo:long>'))
  assert.equal(report().event[0].lat, 0)
  assert.equal(report().event[0].lng, -75)
  ingest(1, feed('<georss:point>95 183</georss:point>'))
  assert.equal(report().event[0].name, 'Paris, France')
  assert.equal(report().affected[0].name, 'France')
})

test('publisher estimates are cached separately and cannot overwrite a manual location', async (t) => {
  const { locateNewsrooms } = await import('../server/ai.ts')
  const { newsMap, setNewsroom } = await import('../server/news-map.ts')
  ingest(1, [entry('A story')])
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    setNewsroom(1, 'Paris, France')
    return Response.json({
      message: { content: JSON.stringify({ s1: { headquartersCountry: 'Germany' } }) },
    })
  })
  await locateNewsrooms()
  await locateNewsrooms()
  assert.equal(calls, 1)
  assert.equal(newsMap().stories[0].publisher[0].name, 'Paris, France')
  setNewsroom(1, null)
  assert.equal(newsMap().stories[0].publisher[0].name, 'Germany')
})

test('source tags count distinct articles with overrides, without propagating inferred labels', async () => {
  ingest(1, [entry('One'), entry('Two'), entry('Three')])
  ingest(2, [entry('Different source')])
  run('update stories set tags=? where id in (1,2,4)', JSON.stringify([' #Weather ', 'WEATHER', 'wind']))
  await execute('tag', { target: 'story', id: 2, action: 'remove', name: 'wind' })
  await execute('tag', { target: 'story', id: 1, action: 'add', name: 'Rain' })
  await execute('tag', { target: 'source', id: 1, action: 'add', name: 'Starred' })
  const result = () => info().sources.find((p) => p.id === 1)!
  assert.equal(result().articleTags[0].name, 'weather')
  assert.deepEqual(Object.fromEntries(result().articleTags.map((t) => [t.name, t.count])), {
    weather: 2,
    wind: 1,
    rain: 1,
  })
  assert.deepEqual(result().manualTags, ['starred'])
  assert.ok(result().tags.includes('weather'))
  assert.deepEqual(details(3).tags, ['starred'])
  assert.equal(info().tags.find((t) => t.name === 'weather')?.count, 3)
  await execute('tag', { target: 'story', id: 1, action: 'remove', name: 'Weather' })
  assert.equal(result().articleTags.find((t) => t.name === 'weather')?.count, 1)
  run('delete from stories where id=2')
  assert.ok(!result().tags.includes('weather'))
})
