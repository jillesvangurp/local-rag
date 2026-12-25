import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed } from '../server/feeds.ts'
process.env.READER_DB = ':memory:'
const { db, run, ingest, day, story, prune } = await import('../server/db.ts')
const { details, browse } = await import('../server/rank.ts')
const { execute, tools } = await import('../server/tools.ts')
const { timeline, threadAction, edition, entity, profile, configure, changes, translate } =
  await import('../server/desk.ts')
const { feedback, assess } = await import('../server/editor.ts')
const { collectLinks, outlinks } = await import('../server/discover.ts')
const { opml, annotate, healthReport, activity } = await import('../server/library.ts')
const { parseCaptions, progress, mediaInfo } = await import('../server/media.ts')
const { encoder } = await import('../server/ai.ts')
const entry = (n: number, title = 'The city approves a new rail network in Berlin') => ({
  url: 'https://example.net/' + n,
  title,
  excerpt: 'Today the city approved a new public railway scheme for the region.',
  published: Date.now() - day * (n / 10),
  media: '',
  image: '',
})
beforeEach(() => {
  db.exec(`delete from stories;delete from history;delete from sources;delete from threads;delete from preferences;delete from editions;delete from sqlite_sequence;
 insert into sources(id,name,url,site,mode,kind,shelf,volume) values(1,'News & Sport','https://news.org/rss','https://news.org','auto','RSS','News',6),
 (2,'Regional','https://region.org/rss','https://region.org','auto','RSS','News',4),(3,'Channel','https://www.youtube.com/feeds/videos.xml','https://www.youtube.com','auto','YouTube','YouTube',3);`)
})
test('persistent timeline, checkpoints, mutes and repeat suppression leave unread items available', async () => {
  ingest(1, [entry(1)])
  const thread = details(1).thread
  threadAction(1, 'follow')
  ingest(2, [entry(2)])
  assert.equal(details(2).thread, thread)
  assert.equal(timeline(2).state, 'follow')
  threadAction(2, 'caught_up')
  assert.ok(timeline(1).stories.every((s) => !s.newer))
  assert.equal((await browse()).stories.length, 0)
  threadAction(1, 'mute')
  assert.equal((await browse()).stories.length, 0)
  assert.equal((await browse({ view: 'all', unread: true })).stories.length, 2)
  threadAction(1, 'normal')
  await execute('feedback', { id: 2, action: 'read' })
  assert.equal((await browse()).stories.length, 0)
  assert.equal((await browse({ view: 'all' })).stories.length, 2)
})
test('cross-language grouping uses matching vectors and keeps unrelated episodes separate', async () => {
  ingest(1, [entry(1)])
  ingest(2, [entry(2, 'Der Berliner Senat hat dem Bau einer neuen Bahnstrecke in der Stadt zugestimmt')])
  run('update stories set encoder=?,vector=\'[1,0]\',entities=\'["Berlin","Rail"]\'', encoder)
  assert.equal(details(1).thread, details(2).thread)
  assert.equal(entity('Berlin').count, 2)
  assert.equal((await browse({ view: 'all', language: 'en' })).stories.length, 1)
  ingest(
    3,
    [entry(4, 'Skiing in the Alps Episode 104'), entry(5, 'Skiing in the Alps Episode 105')].map(
      (s, i) => ({ ...s, url: 'https://youtube.com/watch?v=clip' + i }),
    ),
  )
  assert.notEqual(details(3).thread, details(4).thread)
})
test('quality controls, explicit interest and temporary feedback are reversible', async () => {
  ingest(1, [entry(1)])
  run(`update stories set tags='["trains"]'`)
  feedback(1, 'dissent')
  assert.equal(profile().terms[0].inferred, 1)
  configure({ name: 'trains', weight: -2 })
  assert.equal(profile().terms[0].value, -2)
  feedback(1, 'mute')
  assert.equal((await browse()).stories.length, 0)
  run('update signals set created=?', Date.now() - day * 8)
  assert.equal((await browse()).stories.length, 1)
  assert.equal(profile().signals.length, 0)
  configure({ rule: { scope: 'source', name: '1', field: 'evidence', value: 95 } })
  assert.equal((await browse()).stories.length, 0)
  assert.equal((await browse({ view: 'all' })).stories.length, 1)
  await execute('edit_source', { id: 1, priority: 5 })
  assert.equal((await browse()).stories.length, 1)
  assert.throws(() => configure({ mix: { core: 20, challenge: 20, adjacent: 0, surprise: 0 } }))
})
test('editions respect time budgets and use one pick per event', async () => {
  ingest(1, [entry(1), entry(2), entry(3, 'Europe approves the new clean power bill today')])
  for (const minutes of [5, 15, 45]) {
    const e = await edition(minutes, false, false)
    assert.ok(e.used > 0 && e.used <= minutes)
    assert.equal(e.stories.length, 2)
    assert.equal(e.generated, (await edition(minutes, false, false)).generated)
  }
})
test('evidence checks remove unsupported citations and forecasts, cache grades and preserve numbers', async (t) => {
  ingest(1, [entry(1), entry(2)])
  run("update stories set body='A new report for 2027',title=title||' 2027'")
  const responses = [
    {
      markdown: 'A fact [1] [99]',
      forecasts: [
        {
          prediction: 'Forecast',
          earlier: 1,
          later: 2,
          status: 'supported',
          evidence: 'Wrong chronology',
        },
      ],
    },
    {
      originality: 70,
      evidence: 84,
      depth: 20,
      promotion: 20,
      sensationalism: 10,
      density: 61,
      accuracy: 75,
      why: 'Test',
    },
    { English: 'A train in 2127' },
    { English: 'A train in 2027' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(responses.shift()) } }),
  )
  const result = await changes(1)
  assert.deepEqual(result.forecasts, [])
  assert.equal(result.markdown.trim(), 'A fact [1]')
  await assess(1)
  await assess(1)
  assert.equal(details(1).grades.evidence, 84)
  assert.equal((await translate(1, 'English', 'headline')).text, 'A train in 2027')
  assert.equal(responses.length, 0)
})
test('podcast enclosure, duration, transcript timing and resumed playback', async () => {
  const feed = parseFeed(
    '<rss><channel><item><title>A show</title><link>https://news.org/p</link><enclosure type="audio/mpeg" url="https://news.org/p.mp3"/><itunes:duration>1:03:04</itunes:duration></item></channel></rss>',
    'https://news.org/rss',
  )
  ingest(1, feed.entries)
  assert.equal(details(1).category, 'podcast')
  assert.equal(mediaInfo(1).duration, 3784)
  progress(1, 42)
  run('update stories set seen=1')
  assert.equal((await browse({ view: 'media', resume: true })).stories[0].position, 42)
  assert.equal((await browse({ view: 'all', resume: true, minSeconds: 3600 })).stories[0].position, 42)
  assert.equal((await browse({ view: 'all', maxSeconds: 800 })).stories.length, 0)
  assert.deepEqual(parseCaptions('{"events":[{"tStartMs":60900,"segs":[{"utf8":"Hi"}]}]}'), [
    { start: 60, text: 'Hi' },
  ])
})
test('health, OPML escaping, notes and time accounting', async () => {
  ingest(1, [entry(1), entry(2), entry(3)])
  annotate(1, 'Save for a rainy day')
  activity(1, 21)
  assert.match(opml(), /News &amp; Sport/)
  assert.equal(healthReport().seconds, 21)
  assert.equal(story(1)?.saved, 0)
  await execute('edit_source', { id: 1, action: 'unfollow' })
  prune(Date.now() + 181 * day)
  const filter = { view: 'all', annotated: true } as const
  assert.equal((await browse(filter)).stories[0].note, 'Save for a rainy day')
  annotate(1, '')
  assert.equal((await browse(filter)).stories.length, 0)
  prune(Date.now() + 181 * day)
  assert.equal(story(1), undefined)
})
test('blogroll, speaker and social link discovery stay tied to a source', () => {
  const links = collectLinks(
    '<section class="blogroll"><a href="https://writer.org/blog">A writer</a></section><section class="speakers"><a href="https://speaker.org">Keynote</a></section>',
    'https://news.org',
  )
  assert.deepEqual(
    links.map((l) => l.kind),
    ['Blogroll', 'Conference'],
  )
  ingest(1, [entry(1)])
  run('insert into source_links values(1,?,?,?)', links[0].url, links[0].label, links[0].kind)
  assert.equal(outlinks({ source: 1 })[0].name, 'writer.org')
  assert.equal(outlinks({ source: 2 }).length, 0)
  for (const name of [
    'profile',
    'threads',
    'assess',
    'research',
    'annotate',
    'media',
    'entity',
    'translate',
  ])
    assert.ok(tools[name])
})

test('new figures stay visible when a later headline updates the same event', async () => {
  ingest(1, [entry(3, 'Berlin transport authority orders 20 electric coaches')])
  await execute('feedback', { id: 1, action: 'read' })
  ingest(2, [entry(1, 'Berlin transport authority orders 40 electric coaches')])
  assert.equal(details(1).thread, details(2).thread)
  assert.equal((await browse()).stories.at(0)?.id, 2)
})

test('chat and the source report agree when Qwen suggests an unrelated issue filter', async (t) => {
  ingest(1, [entry(1)])
  const { chat } = await import('../server/tools.ts')
  const answers = [{ tool: 'source_health' }, { days: 3, issue: 'declining' }]
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(answers.shift()) } }),
  )
  const result = await chat({
    messages: [
      { role: 'user', content: 'Which subscriptions produced nothing worthwhile in 3 months?' },
    ],
  })
  assert.match(result.text, /1 subscriptions? · 90 days/)
})

test('counterevidence is traceable to an exact excerpt from the reading history', async (t) => {
  ingest(1, [entry(1)])
  run('update stories set seen=1')
  const { investigate } = await import('../server/discover.ts')
  const quote = 'approved a new public railway scheme'
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      message: {
        content: JSON.stringify({
          findings: [
            { id: 1, quote, reason: 'The railway received approval.' },
            { id: 1, quote: 'This is an invented statement', reason: 'The project was rejected.' },
            { id: 999, quote, reason: 'A phantom source.' },
          ],
        }),
      },
    }),
  )
  const result = await investigate('Berlin rail network', 'contradictions')
  assert.match(result.markdown, /railway scheme.*\[1\]/)
  assert.doesNotMatch(result.markdown, /phantom|invented/)
  assert.equal(result.stories.length, 1)
})

test('source suggestions ignore marketing redirects and short token substrings', () => {
  ingest(1, [entry(1, 'Electric vehicle research on EV range')])
  run(
    'update stories set links=?',
    JSON.stringify([
      'https://ads.example.org/click-12345',
      'https://research.net/report',
      'https://ads.example.net/?ref=999',
    ]),
  )
  assert.deepEqual(
    outlinks({ query: 'EV' }).map((s) => s.name),
    ['research.net'],
  )
  assert.equal(outlinks({ query: 'AI' }).length, 0)
})
