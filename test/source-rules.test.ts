import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import type { getRules } from '../server/rule-tools.ts'

process.env.READER_DB = ':memory:'
process.env.DECISION_MODEL = ''
const { db, run, ingest, story } = await import('../server/db.ts')
const { execute, tools } = await import('../server/tools.ts')
const { info, details, browse } = await import('../server/rank.ts')
const { editTag } = await import('../server/tags.ts')

const entry = (title: string, n: number) => ({
  title,
  url: 'https://example.org/stories/' + n,
  author: 'Müller',
  sections: 'Local\nVerkehr',
  excerpt: 'Train report',
  image: '',
  media: '',
  published: Date.now() - n * 1000,
})
const config = {
  defaultTags: ['#Region', 'region'],
  rules: [
    {
      name: 'Default',
      field: 'tag',
      regex: true,
      pattern: '^REGION$',
      addTags: ['city'],
      priority: 'skim',
    },
    {
      name: 'Rail',
      field: 'title',
      regex: true,
      pattern: '^(Tram|Zug)\\b',
      addTags: ['Trains'],
      removeTags: ['region', 'sports'],
      priority: 'lead',
    },
    { name: 'Regulars', field: 'tag', pattern: 'trains', markRead: true },
    { name: 'Off', field: 'all', enabled: false, priority: 'avoid' },
  ],
}
const get = () => execute('get_source_rules', { source: 1 }) as Promise<ReturnType<typeof getRules>>
const save = async (value: unknown) =>
  execute('set_source_rules', { source: 1, config: value, revision: (await get()).revision })
beforeEach(() => {
  db.exec(`delete from stories; delete from sources; delete from sqlite_sequence;
    insert into sources(id,name,url,site,kind,category) values
    (1,'Daily','https://example.org/feed','https://example.org','RSS','news'),
    (2,'Blog','https://other.org/feed','https://other.org','RSS','article')`)
  ingest(1, [entry('TRAM extension', 1), entry('Trampoline repairs', 2)])
  ingest(2, [entry('Tram delays', 3)])
  run(`update stories set tags='["sports"]' where id=1`)
})

test('ordered source rules work without a classifier, with reversible reads and priority in all views', async () => {
  const preview = (await execute('preview_source_rules', { source: 1, config })) as Awaited<
    ReturnType<typeof get>
  >
  assert.deepEqual(preview.counts, [2, 1, 1, 0])
  assert.equal(preview.newlyRead, 1)
  assert.equal(preview.changed, 2)
  assert.equal(details(1).read, false)
  assert.deepEqual(details(1).tags, ['sports'])
  await save(config)
  assert.deepEqual((await get()).config.defaultTags, ['region'])
  assert.deepEqual(details(1).tags, ['city', 'trains'])
  assert.equal(details(1).readPriority, 'lead')
  assert.equal(details(1).read, true)
  assert.equal(details(1).unread, false)
  assert.equal(story(1)!.seen, 0)
  assert.deepEqual(details(2).tags, ['region', 'city'])
  assert.equal(details(2).readPriority, 'skim')
  assert.deepEqual(details(3).tags, [])
  assert.equal(details(3).read, false)
  assert.equal(info().sources.find((s) => s.id === 1)?.unread, 1)
  assert.deepEqual((await browse({ view: 'history' })).stories, [])
  assert.deepEqual(
    (await browse({ view: 'all', tags: ['trains'], readPriority: 'lead' })).stories.map((s) => s.id),
    [1],
  )
  const stream = (await execute('reader_stream', { scope: 1, filter: { hideRead: true } })) as {
    stories: { id: number }[]
  }
  assert.deepEqual(
    stream.stories.map((s) => s.id),
    [2],
  )
  ingest(1, [entry('Zug kommt', 4)])
  assert.equal(details(4).read, true)
  run(
    `update stories set tags='["sports","climate"]',read_priority='avoid',read_confidence=1 where id=1`,
  )
  assert.deepEqual(details(1).tags, ['climate', 'city', 'trains'])
  assert.equal(details(1).readPriority, 'lead')
  assert.deepEqual(editTag('story', 1, 'trains', 'remove').tags, ['climate', 'city'])
  await execute('feedback', { id: 1, action: 'unread' })
  assert.equal(details(1).unread, true)
  await execute('feedback', { id: 2, action: 'read' })
  await save({ defaultTags: [], rules: [] })
  assert.equal(details(4).unread, true)
  assert.equal(details(2).read, true)
  assert.deepEqual(details(1).tags, ['sports', 'climate'])
  assert.equal(details(1).readPriority, 'avoid')
})

test('a default tag change does not crowd rare matches out of the preview', async () => {
  ingest(
    1,
    Array.from({ length: 40 }, (_, i) => entry('Other report ' + i, i + 10)),
  )
  ingest(1, [entry('Zug kommt', 100)])
  const result = (await execute('preview_source_rules', {
    source: 1,
    config: { ...config, rules: [config.rules[0], { ...config.rules[1], pattern: '^Zug' }] },
  })) as Awaited<ReturnType<typeof get>>
  assert.equal(result.changed, 43)
  assert.equal(result.examples.length, 20)
  assert.ok(result.examples.some((s) => s.title === 'Zug kommt' && s.matches.includes(2)))
})

test('source labels and concurrent edits use the same revision, invalid changes cannot replace working rules', async () => {
  const old = await get()
  editTag('source', 1, 'region', 'add')
  await assert.rejects(
    execute('set_source_rules', { source: 1, config, revision: old.revision }),
    /changed/,
  )
  await save(config)
  const saved = await get()
  for (const patch of [
    { pattern: '(' },
    { pattern: '(?=no)' },
    { pattern: '' },
    { addTags: ['City'], removeTags: ['city'] },
    { addTags: [], priority: null },
  ]) {
    const rules = [{ ...config.rules[0], ...patch }]
    await assert.rejects(save({ defaultTags: [], rules }), /Rule 1/)
  }
  assert.deepEqual(await get(), saved)
  await assert.rejects(execute('get_source_rules', { source: 300 }), /Unknown source/)
  await save({
    defaultTags: [],
    rules: [
      { name: 'Writer', field: 'author', pattern: 'müller', addTags: ['author'] },
      { name: 'Section', field: 'section', pattern: '^verkehr$', regex: true, addTags: ['section'] },
      { name: 'URL', field: 'url', pattern: '/stories/', addTags: ['url'] },
      { name: 'Text', field: 'excerpt', pattern: 'train', addTags: ['text'] },
    ],
  })
  assert.deepEqual(details(2).tags, ['author', 'section', 'url', 'text'])
})

test('local review receives scoped evidence and returns validated edits without writing', async (t) => {
  await save(config)
  const baseline = await get()
  assert.equal(tools.review_source_rules.write, false)
  assert.equal(tools.set_source_rules.write, true)
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /127.0.0.1:11434\/api\/chat$/)
    const { messages } = JSON.parse(String(options.body))
    assert.match(messages[0].content, /Improve Tram coverage/)
    const sample = JSON.parse(messages[1].content)
    assert.equal(sample.rules[1].matches, 1)
    assert.equal(sample.stories.length, 2)
    assert.ok(!messages[1].content.includes('Tram delays'))
    const content = JSON.stringify({
      reason: 'The transport section matches both stories.',
      addDefaultTags: ['Local'],
      removeDefaultTags: [],
      edits: [
        { target: 'replace 2', rule: { ...config.rules[1], pattern: 'Tram' } },
        {
          target: 'append',
          rule: { name: 'Transit', field: 'section', pattern: 'Verkehr', addTags: ['transport'] },
        },
      ],
    })
    return Response.json({ message: { content } })
  })
  const review = (await execute('review_source_rules', {
    source: 1,
    guidance: 'Improve Tram coverage',
  })) as typeof baseline
  assert.deepEqual(review.counts, [2, 2, 2, 0, 2])
  assert.deepEqual(review.config.defaultTags, ['region', 'local'])
  assert.deepEqual(await get(), baseline)
  await save(review.config)
  assert.ok(details(2).tags.includes('transport'))
})

test('AI gets one correction for invalid regexes and cannot save its own proposal', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    calls++
    const { messages } = JSON.parse(String(options.body))
    if (calls % 2 === 0) assert.match(messages.at(-1).content, /Validation error.*Rule 1/)
    const pattern = calls === 2 ? 'Tram' : '(?!Football)Tram'
    const content = JSON.stringify({
      reason: 'Tram news.',
      addDefaultTags: [],
      removeDefaultTags: [],
      edits: [
        {
          target: 'append',
          rule: { name: 'Transit', field: 'title', pattern, regex: true, priority: 'lead' },
        },
      ],
    })
    return Response.json({ message: { content } })
  })
  const review = (await execute('review_source_rules', { source: 1 })) as Awaited<ReturnType<typeof get>>
  assert.equal(review.config.rules[0].pattern, 'Tram')
  assert.equal(calls, 2)
  await assert.rejects(execute('review_source_rules', { source: 1 }), /Rule 1/)
  assert.equal(calls, 4)
  assert.equal((await get()).config.rules.length, 0)
})

test('typed tags separate keywords, source labels, publisher, language, locale and length before pagination', async () => {
  const { readerStream, markReaderRead } = await import('../server/reader.ts')
  editTag('source', 1, 'sports', 'add')
  editTag('story', 3, 'sports', 'add')
  run("update sources set locale='nl-BE' where id=1")
  run('update stories set body=? where id=1', 'a'.repeat(6250))
  run("update stories set body='Brief article' where id=2")
  const keyword = { type: 'keyword', value: 'sports' } as const
  const label = { type: 'source', value: 'sports' } as const
  const publisher = { type: 'publisher', value: '1' } as const
  const language = { type: 'language', value: 'nl' } as const
  const locale = { type: 'locale', value: 'nl-BE' } as const
  const length = { type: 'length', value: 'short' } as const
  const all = await browse({ view: 'all', aggregate: true, limit: 1 })
  assert.equal(all.stories.length, 1)
  assert.deepEqual(all.stories[0].tagGroups, {
    keyword: ['sports'],
    source: ['sports'],
    publisher: ['1'],
    language: ['nl'],
    locale: ['nl-BE'],
    length: ['long'],
  })
  for (const tag of [keyword, label, publisher, language, locale, length]) {
    const count = tag === length ? 1 : 2
    assert.equal(
      all.facets?.tagCounts.find((t) => t.type === tag.type && t.value === tag.value)?.count,
      count,
    )
    const page = (await execute('browse', { view: 'all', excludeTags: [tag] })) as typeof all
    assert.equal(page.stories.length, 3 - count)
  }
  assert.equal((await browse({ view: 'all', tags: ['sports'] })).stories.length, 3)
  assert.deepEqual(
    (await browse({ view: 'all', tags: [keyword], excludeTags: [label] })).stories.map((s) => s.id),
    [3],
  )
  const filter = { tags: [label, publisher, language, locale, length], excludeTags: [keyword] }
  const page = await readerStream({ scope: 'all', limit: 1, filter })
  assert.deepEqual(page.counts?.unread, { 1: 1 })
  assert.deepEqual(
    (await markReaderRead({ scope: 'all', filter, through: page.counts!.through })).marked,
    [2],
  )
  assert.equal(story(1)?.seen, 0)
  assert.equal(story(3)?.seen, 0)
  assert.deepEqual(details(3).tagGroups.length, ['unknown'])
  run("update sources set category='video' where id=1")
  run('insert into media_index(story,duration) values(1,299),(2,300)')
  assert.deepEqual(details(1).tagGroups.length, ['short'])
  assert.deepEqual(details(2).tagGroups.length, ['long'])
})
test('explicit negations survive reclassification and clearing restores defaults', async () => {
  await execute('tag', { target: 'story', id: 1, name: 'Sports', action: 'negate' })
  run(`update stories set tags='["sports","science"]' where id=1`)
  assert.deepEqual(details(1).tags, ['science'])
  assert.deepEqual(details(1).negatedTags, ['sports'])
  editTag('story', 1, 'sports', 'remove')
  assert.deepEqual(details(1).tags, ['sports', 'science'])
  assert.deepEqual(details(1).negatedTags, [])
  const revision = (await get()).revision
  editTag('source', 1, 'sports', 'negate')
  assert.notEqual((await get()).revision, revision)
  assert.deepEqual((await get()).config.negatedTags, ['sports'])
  assert.deepEqual(details(1).tags, ['science'])
  ingest(1, [entry('Football', 4)])
  run(`update stories set tags='["sports"]' where id=4`)
  assert.deepEqual(details(4).tags, [])
  editTag('story', 4, 'sports', 'add')
  assert.deepEqual(details(4).tags, ['sports'])
  editTag('source', 1, 'sports', 'remove')
  assert.deepEqual(details(1).tags, ['sports', 'science'])
})

test('saved queries retain full browse and Reader filters, and resolve against new stories', async () => {
  const name = 'Daily highlights'
  const state = {
    mode: 'browse',
    filter: {
      view: 'all',
      source: 1,
      category: 'news',
      query: 'tram',
      latest: true,
      locale: 'en-US',
      tags: [{ type: 'length', value: 'short' }],
      excludeTags: [{ type: 'keyword', value: 'sports' }],
      hideRead: true,
      minPriority: 3,
      minReadPriority: 'skim',
      publishedHours: 24,
      publicationRange: { fromAgoMs: 200, untilAgoMs: 100 },
      minSeconds: 30,
      maxSeconds: 600,
      minScores: { evidence: 60 },
      annotated: true,
    },
  }
  await execute('save_query', { name, state })
  const [saved] = info().savedQueries
  assert.deepEqual(saved.state, state)
  await assert.rejects(execute('save_query', { name: name.toLowerCase(), state }), /already/)
  await assert.rejects(
    execute('save_query', { name: 'invalid', state: { mode: 'browse', filter: { offset: 10 } } }),
  )
  await assert.rejects(
    execute('save_query', {
      name: 'invalid',
      state: { mode: 'reader', scope: 'all', filter: { minReadPriority: 'bad' } },
    }),
  )
  const reader = {
    mode: 'reader',
    scope: 1,
    filter: {
      locale: 'en',
      excludeTags: [...state.filter.excludeTags, { type: 'language', value: 'de' }],
      publishedHours: 24,
    },
  }
  await execute('save_query', { id: saved.id, name: 'Daily', state: reader })
  const [updated] = info().savedQueries
  assert.deepEqual(updated, { id: saved.id, name: 'Daily', state: reader })
  const count = async () =>
    ((await execute('reader_stream', updated.state)) as { stories: unknown[] }).stories.length
  assert.equal(await count(), 1)
  ingest(1, [entry('More news', 4)])
  assert.equal(await count(), 2)
  await execute('edit_source', { id: 1, locale: 'en-GB' })
  assert.equal(await count(), 2)
  await execute('edit_source', { id: 1, locale: 'de-DE' })
  assert.equal(await count(), 0)
  await execute('edit_source', { id: 1, locale: 'en-US' })
  await execute('remove_query', { id: saved.id })
  assert.deepEqual(info().savedQueries, [])
  assert.equal(await count(), 2)
})
