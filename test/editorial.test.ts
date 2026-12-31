import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { machineTags, topics, tagNames } from '../server/editorial.ts'

process.env.READER_DB = ':memory:'
process.env.DECISION_MODEL = 'local-test'
const { db, run, ingest, story, day } = await import('../server/db.ts')
const { classifyHeadlines, classificationCandidates, materialize } =
  await import('../server/decisions.ts')
const { correct, explain } = await import('../server/learning.ts')
const { browse, details, info } = await import('../server/rank.ts')
const { edition } = await import('../server/desk.ts')
const { newspaper } = await import('../server/newspaper.ts')
const { editTag } = await import('../server/tags.ts')

const entry = (title: string, id: number, sections = '') => ({
  title,
  url: 'https://test.org/' + id,
  sections,
  excerpt: 'A new report cites documents and interviews with independent experts.',
  published: Date.now() - id * 60000,
  media: '',
  image: '',
})
const choice = (choice: string, confidence = 0.95) => ({ type: 'choice', choice, confidence })
beforeEach(() => {
  db.exec(`delete from stories; delete from sources; delete from topics; delete from preferences;
     delete from editions; delete from sqlite_sequence;
     insert into sources(id,name,url,site,kind,category,manual_priority) values
     (1,'Daily News','https://test.org/feed','https://test.org','RSS','news',5),
     (2,'Blog','https://example.org/feed','https://example.org','RSS','article',1)`)
})

test('machine labels are bounded, deduplicated English subjects across languages', () => {
  for (const topic of Object.keys(topics)) if (topic !== 'other') assert.ok(tagNames.includes(topic))
  assert.deepEqual(
    machineTags([
      ' AI ',
      '#KI',
      'artificial-intelligence',
      'Economie',
      'Wirtschaft',
      'Achterklap',
      'Show types',
      'news',
      'other',
      'constructor',
    ]),
    ['artificial intelligence', 'economy', 'gossip'],
  )
  assert.deepEqual(machineTags(['Sport', 'voetbal', 'Fußball', 'Sports', 'Sporten']), ['sports'])
})

test('specialist categories and German security headlines refine the main subject', () => {
  const tags = (title: string, sections: string) =>
    JSON.parse(materialize({ title, sections, geography: 'null' }, { topic: 'technology' }).tags)
  assert.deepEqual(tags('Storage costs fall', 'Solar Energy\nWind Energy'), [
    'technology',
    'clean power',
  ])
  assert.deepEqual(tags('Hydrogen fuel cells', 'Clean Transport\nTrains / Rail'), [
    'technology',
    'trains',
  ])
  assert.deepEqual(tags('Hackerangriff auf die Stadt', ''), ['technology', 'cybersecurity'])
})

test('the archive includes read, skipped and inactive stories, reuses identical evidence and preserves edits', async (t) => {
  const item = {
    ...entry('New AI research', 1, 'News\nSite specials\nKI'),
    published: Date.now() - 30 * day,
  }
  ingest(1, [item])
  ingest(2, [item])
  run('update sources set active=0 where id=2')
  run(`update stories set genre='article',genre_detail='background',summary='My summary',analysis='old',
    tags='["Sonderseite","AI","KI","privacy"]', seen=123,saved=1 where id=1`)
  run('update stories set skipped=12,visited=1 where id=2')
  editTag('story', 1, 'privacy', 'remove')
  editTag('story', 1, 'My collection', 'add')
  assert.equal(classificationCandidates(10).length, 0)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls++
    assert.ok(url.endsWith('/v1/systemone'))
    const { questions } = JSON.parse(String(init.body))
    assert.deepEqual(Object.keys(questions), ['topic', 'priority'])
    assert.match(questions.priority.criteria.lead, /named sources/)
    return Response.json({ answers: { topic: choice('technology'), priority: choice('lead', 0.31) } })
  })
  assert.equal(await classifyHeadlines(10, new Map()), 2)
  assert.equal(await classifyHeadlines(10, new Map()), 0)
  assert.equal(calls, 1)
  assert.deepEqual(details(1).tags, ['technology', 'artificial intelligence', 'my collection'])
  assert.deepEqual(JSON.parse(story(1)!.tags), ['technology', 'artificial intelligence', 'privacy'])
  assert.equal(story(1)!.genre_detail, 'background')
  assert.equal(story(1)!.summary, 'My summary')
  assert.equal(story(1)!.seen, 123)
  assert.equal(story(1)!.saved, 1)
  assert.equal(story(2)!.visited, 1)
  assert.equal(story(2)!.skipped, 12)
  assert.equal(details(1).readPriority, 'lead')
  assert.equal(details(2).readPriority, 'read')
  run('update sources set manual_priority=5 where id=2')
  assert.equal(details(2).readPriority, 'lead')
  correct({ id: 1, log: explain(1)[0].log, field: 'topic', value: 'science' })
  assert.deepEqual(details(1).tags, ['science', 'artificial intelligence', 'my collection'])
  ingest(1, [{ ...item, title: 'Updated' }])
  assert.equal(story(1)!.read_priority, '')
})

test('Show read includes read and visited posts without changing feed scope or unread counts', async () => {
  ingest(1, [entry('Opened report', 1), entry('Visited report', 2), entry('Unread report', 3)])
  ingest(2, [entry('Other publisher', 4)])
  run('update stories set seen=123 where id in (1,4)')
  run('update stories set visited=1 where id=2')
  assert.equal(info().quiet, 1)
  for (const view of ['quiet', 'home', 'discover'] as const) {
    const filter = { view, latest: true }
    assert.deepEqual(
      (await browse(filter)).stories.map((s) => s.id),
      [3],
    )
    const shown = await browse({ ...filter, hideRead: false })
    assert.deepEqual(shown.stories.map((s) => s.id).sort(), view === 'quiet' ? [1, 2, 3] : [1, 2, 3, 4])
    assert.deepEqual(
      (await browse({ ...filter, hideRead: true })).stories.map((s) => s.id),
      [3],
    )
  }
  assert.equal(info().quiet, 1)
})

test('newsworthiness sorts ahead of freshness and source limits, while All stories stays chronological', async (t) => {
  ingest(2, [
    entry('Routine release', 1),
    entry('Helpful analysis', 2),
    entry('Public records reveal fraud', 3),
  ])
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { questions } = JSON.parse(String(init.body))
    assert.ok(questions.priority && questions.topic)
    return Response.json({
      answers: { topic: choice('economy'), priority: choice(['skim', 'read', 'lead'][calls++]) },
    })
  })
  assert.equal(await classifyHeadlines(), 3)
  assert.equal(calls, 3)
  assert.deepEqual(
    (await browse()).stories.map((s) => s.id),
    [3],
  )
  run('update sources set manual_priority=5')
  assert.deepEqual(
    (await browse()).stories.map((s) => s.readPriority),
    ['lead', 'read', 'skim'],
  )
  assert.deepEqual(
    (await browse({ view: 'all', unread: true, latest: true })).stories.map((s) => s.id),
    [1, 2, 3],
  )
  run(`insert into signals values(3,'poor',?)`, Date.now())
  assert.equal(details(3).readPriority, 'skim')
})

test('recent news wins publisher slots before older leads, with editorial order inside each window', async () => {
  const now = Date.now()
  const hoursAgo = (hours: number) => now - (hours * day) / 24
  run("update sources set category='news' where id=2")
  ingest(1, [
    { ...entry('Schools reopen', 1), published: hoursAgo(0.5) },
    { ...entry('Senate passes budget', 2), published: hoursAgo(2) },
    { ...entry('Central bank raises rates', 3), published: hoursAgo(18) },
    { ...entry('Port workers end strike', 4), published: hoursAgo(4) },
  ])
  ingest(2, [
    { ...entry('Council publishes report', 5), published: hoursAgo(1) },
    { ...entry('Minister resigns', 6), published: hoursAgo(11) },
  ])
  run("update stories set read_priority='lead', read_confidence=.95 where id in (2,3,4,6)")
  const ids = (page: Awaited<ReturnType<typeof browse>>) => page.stories.map((s) => s.id)
  const news = { category: 'news' } as const
  const picks = ids(await browse(news))
  // The half-hour-old report leads. Inside the 1–3 hour window the
  // two-hour-old lead beats a newer report, which wins its source's slot.
  assert.deepEqual(picks, [1, 2, 5, 4, 3])
  assert.deepEqual(ids(await browse()), picks)
  assert.deepEqual(ids(await browse({ ...news, offset: 2, limit: 2 })), picks.slice(2, 4))
  assert.deepEqual(ids(await browse({ ...news, latest: true })), [1, 5, 2, 4, 3])
  assert.deepEqual(ids(await browse({ ...news, view: 'all', unread: true })), [1, 5, 2, 4, 6, 3])
})

test('a fresh skim cannot displace a developing lead, but old leads yield to new reporting', async () => {
  ingest(1, [
    entry('Brief update', 5),
    entry('Council votes on pollution limits', 75),
    entry('New public transport plan', 240),
  ])
  run("update stories set read_priority=case id when 1 then 'skim' else 'lead' end, read_confidence=.95")
  assert.deepEqual(
    (await browse({ category: 'news' })).stories.map((s) => s.id),
    [2, 1, 3],
  )
  assert.deepEqual(
    (await newspaper()).front.map((s) => s.id),
    [2, 1],
  )
})

test('a grouped report leaves room for a different story from a highlights-only source', async () => {
  run("update sources set category='news' where id=2")
  const report = entry('Earthquake closes mountain railway', 1)
  ingest(1, [report])
  ingest(2, [report, entry('New bridge receives final permit', 20)])
  const picks = (await browse()).stories
  assert.deepEqual(
    picks.map((s) => s.id),
    [1, 3],
  )
  assert.deepEqual(picks[0].group, [2])
  assert.deepEqual(
    (await browse({ latest: true })).stories.map((s) => s.id),
    [2, 1],
  )
})

test('slower sections keep room for editorial picks without leading with weeks-old work', async () => {
  ingest(1, [entry('Latest report', 10), entry('Investigation', 480), entry('Archive', 2880)])
  run("update stories set read_priority='lead', read_confidence=.95 where id>1")
  for (const category of ['article', 'video', 'podcast', 'opinion', 'social'] as const) {
    run('update sources set category=? where id=1', category)
    const picks = (await browse({ category })).stories
    assert.equal(picks[0].id, ['opinion', 'social'].includes(category) ? 1 : 2)
    assert.equal(picks.at(-1)?.id, 3)
  }
})

test('story thresholds filter even top sources before grouping, counting and paging', async () => {
  ingest(1, [
    entry('Match results', 1),
    entry('Brief update', 2),
    entry('Council meeting', 3),
    entry('Budget documents released', 4),
  ])
  run(`update stories set tags='["sports"]', read_priority='lead', read_confidence=.95 where id=1`)
  run("update stories set read_priority='skim' where id=2")
  run("update stories set read_priority='lead', read_confidence=.95 where id=4")
  const filter = { view: 'all', minPriority: 4, aggregate: true, limit: 1 } as const
  const page = await browse({ ...filter, minReadPriority: 'read' })
  assert.equal(page.stories[0].id, 3)
  assert.equal(page.facets?.total, 2)
  assert.equal(page.facets?.reading.avoid, undefined)
  assert.equal(page.facets?.readingDistribution.avoid, 1)
  assert.equal(
    page.facets?.tags.some((t) => t.name === 'sports'),
    false,
  )
  assert.equal((await browse({ ...filter, minReadPriority: 'read', offset: 1 })).stories[0].id, 4)
  assert.equal((await browse({ ...filter, minReadPriority: 'lead' })).facets?.total, 1)
  assert.equal((await browse({ ...filter, minReadPriority: 'skim' })).facets?.total, 3)
  assert.equal((await browse({ ...filter, readPriority: 'avoid' })).stories[0].id, 1)
  const cut = await browse({
    ...filter,
    minReadPriority: 'read',
    publicationRange: { from: story(3)!.published },
  })
  assert.equal(cut.facets?.total, 1)
  assert.equal(
    cut.facets?.timeline.reduce((a, b) => a + b),
    2,
  )
  assert.equal(cut.facets?.readingDistribution.lead, undefined)
  run('update stories set seen=1 where id=3')
  run('update stories set visited=1 where id=4')
  run('update stories set skipped=1 where id=2')
  const hidden = await browse({ ...filter, minReadPriority: 'skim', hideRead: true })
  assert.equal(hidden.facets?.total, 1)
  assert.equal(hidden.stories[0].id, 2)
  assert.equal((await browse({ ...filter, minReadPriority: 'skim', hideRead: false })).facets?.total, 3)
})

test('exclusions beat source priority and model leads even in cached editions', async () => {
  ingest(1, [
    entry('Government publishes budget', 1),
    entry('Match results', 2),
    entry('Couple splits', 3),
    entry('Top beauty hacks', 4),
    entry('You won’t believe the secret', 5),
    entry('Club signs new player', 6, 'Voetbal'),
    entry('TV update', 7, 'Achterklap'),
    entry('Consumer guide', 8),
    entry('Fresh allegations', 9),
    entry('A private matter', 10),
  ])
  run("update stories set read_priority='lead', read_confidence=.95")
  const before = await edition(15)
  assert.ok(before.stories.some((row) => row.id === 2))
  run(`update stories set tags='["sports"]' where id=2`)
  run("update stories set genre_detail='gossip' where id=3")
  run("update stories set read_priority='avoid' where id=8")
  run("insert into signals values(9,'bait',?)", Date.now())
  run(`update stories set tags='["lifestyle"]' where id=10`)
  for (const view of ['home', 'discover'] as const) {
    for (const order of [{}, { latest: true }, { oldest: true }]) {
      const page = await browse({ view, limit: 1, ...order })
      assert.deepEqual(
        page.stories.map((s) => s.id),
        [1],
      )
      assert.equal(page.more, false)
    }
  }
  assert.deepEqual(
    (await newspaper()).front.map((s) => s.id),
    [1],
  )
  assert.deepEqual(
    (await edition(15)).stories.map((s) => s.id),
    [1],
  )
  assert.equal((await browse({ view: 'quiet' })).stories.length, 10)
  assert.equal((await browse({ view: 'all' })).stories.length, 10)
  assert.equal((await browse({ source: 1 })).stories.length, 10)
  assert.equal((await browse({ tags: ['sports'] })).stories[0].id, 2)
})

test('weak evidence cannot take the lead, and changes to a preview invalidate the cached decision', async (t) => {
  const item = {
    ...entry('New finding', 1),
    excerpt: '',
    feedSummary: 'Article URL: https://example.org/reports/analysis-of-this-announcement',
  }
  ingest(2, [item])
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ answers: { topic: choice('science'), priority: choice('lead') } }),
  )
  await classifyHeadlines()
  assert.equal(details(1).readPriority, 'read')
  ingest(2, [
    { ...item, feedSummary: 'Published measurements establish a clear link between the two events.' },
  ])
  assert.equal(story(1)!.read_priority, '')
  assert.equal(await classifyHeadlines(), 1)
  assert.equal(details(1).readPriority, 'lead')
  const rubric = {
    originality: 90,
    accuracy: 90,
    density: 80,
    evidence: 95,
    promotion: 0,
    depth: 80,
    sensationalism: 80,
    why: 'Clickbait',
  }
  run("insert into analysis_cache values(1,'rubric','test',?)", JSON.stringify(rubric))
  assert.equal(details(1).readPriority, 'avoid')
  assert.equal((await browse()).stories.length, 0)
})
