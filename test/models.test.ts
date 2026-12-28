import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

process.env.READER_DB = ':memory:'
const { run, ingest, one } = await import('../server/db.ts')
const { modelSettings } = await import('../server/models.ts')
const { ask, embedQuery, health, work } = await import('../server/ai.ts')
const { chat, execute } = await import('../server/tools.ts')

const selection = { model: 'reader', chatModel: 'writer', encoder: 'vectors', decisionModel: 'tiny' }
const capabilities: Record<string, string[]> = {
  reader: ['completion'],
  writer: ['completion', 'tools'],
  vectors: ['embedding', 'tools', 'thinking'],
  smaller: ['embedding'],
  tiny: ['decision'],
  alternate: ['decision'],
  'remote:cloud': ['completion'],
}
function installed(url: string, model?: string) {
  if (url.endsWith('/tags'))
    return Response.json({ models: Object.keys(capabilities).map((name) => ({ name, size: 123 })) })
  if (url.endsWith('/show')) return Response.json({ capabilities: capabilities[model!] })
}

beforeEach(() => {
  run('delete from stories')
  run('delete from sources')
  run('delete from sqlite_sequence')
  run(
    "insert into sources(id,name,url,site,mode,kind,shelf,volume) values(1,'News','https://news.org/rss','https://news.org','auto','RSS','News',6)",
  )
  ingest(
    1,
    ['Cuba opens a new rail line', 'Brazil expands wind energy', 'Cuba hosts a summit'].map(
      (title, i) => ({
        title,
        excerpt: 'A report from the region.',
        published: Date.now() - i * 1000,
        url: 'https://news.org/' + i,
        image: '',
        media: '',
      }),
    ),
  )
  run("update stories set analysis='reader/v3'")
})

test('model settings validate local roles, persist, and separate vectors and analysis by model', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body || '{}'))
    const response = installed(url, model)
    if (response) return response
    if (url.endsWith('/embed'))
      return Response.json({ embeddings: [model === 'vectors' ? [1, 0] : [1]] })
    return Response.json({ message: { content: model } })
  })
  const { options } = await modelSettings(selection)
  assert.ok(!options.some((o) => o.name.includes('cloud')))
  assert.equal(options.find((o) => o.name === 'vectors')?.completion, false)
  for (const invalid of [
    { model: 'vectors' },
    { decisionModel: 'writer' },
    { encoder: 'reader' },
    { chatModel: 'remote:cloud' },
    { chatModel: 'missing' },
  ])
    await assert.rejects(modelSettings({ ...selection, ...invalid }), /installed local/)
  assert.deepEqual(
    JSON.parse(one<{ value: string }>("select value from preferences where key='models'")!.value),
    selection,
  )
  assert.equal((await ask([])).content, 'reader')
  assert.equal((await health()).chatModel, 'writer')
  assert.deepEqual(await embedQuery('Cuba'), [1, 0])
  assert.ok((await health()).decisions)
  await modelSettings({ ...selection, encoder: 'smaller', model: 'writer' })
  assert.equal((await ask([])).content, 'writer')
  assert.equal(one<{ n: number }>("select count(*) n from stories where analysis='reader/v3'")!.n, 3)
  assert.deepEqual(await embedQuery('Cuba'), [1])
})

test('switching decision models revisits eligible stories and ignores an in-flight reply from the old model', async (t) => {
  const { classifyHeadlines } = await import('../server/decisions.ts')
  const { story } = await import('../server/db.ts')
  let switchDuringRequest = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body || '{}'))
    const response = installed(url, model)
    if (response) return response
    assert.ok(url.endsWith('/v1/systemone'))
    if (switchDuringRequest) {
      switchDuringRequest = false
      await modelSettings(selection)
    }
    const choice = (choice: string) => ({ type: 'choice', choice, confidence: 0.9 })
    return Response.json({
      answers: {
        priority: choice('read'),
        topic: choice('transport'),
        genre: choice(model === 'tiny' ? 'report' : 'background'),
        scope: choice('local'),
      },
    })
  })
  await modelSettings(selection)
  assert.equal(await classifyHeadlines(), 3)
  assert.equal(story(1)?.genre_detail, 'report')
  assert.equal(await classifyHeadlines(), 0)
  run('update stories set seen=1 where id=2')
  const alternate = { ...selection, decisionModel: 'alternate' }
  await modelSettings(alternate)
  switchDuringRequest = true
  assert.equal(await classifyHeadlines(), 0)
  assert.equal(story(1)?.genre_detail, 'report')
  await modelSettings(alternate)
  assert.equal(await classifyHeadlines(), 2)
  assert.equal(story(1)?.genre_detail, 'background')
  assert.equal(story(1)?.genre, 'article')
  assert.equal(story(2)?.genre, 'news')
  assert.equal(await classifyHeadlines(), 0)
  assert.equal(story(1)?.analysis, 'reader/v3')
})

test('place searches use fresh dated results, validate citations and honor explicit filters', async (t) => {
  const calls: { model: string; messages: { role: string; content: string }[]; format: any }[] = []
  const replies: object[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const args = JSON.parse(String(init.body || '{}'))
    const response = installed(url, args.model)
    if (response) return response
    calls.push(args)
    return Response.json({ message: { content: JSON.stringify(replies.shift()) } })
  })
  await modelSettings(selection)
  const messages = [
    { role: 'user', content: "what's up in Brazil?" },
    { role: 'assistant', content: 'No recent news stories found for Brazil.' },
    { role: 'user', content: "what's up in Cuba" },
  ]
  replies.push(
    { tool: 'browse' },
    { query: 'Cuba', filters: [] },
    {
      findings: [
        { id: 1, summary: 'Cuba opens a new rail line. [999]' },
        { id: 999, summary: 'Invented' },
      ],
    },
  )
  const answer = await chat({ messages })
  assert.deepEqual(answer.used, ['browse'])
  assert.match(answer.text, /rail line.*\[1\]/)
  assert.doesNotMatch(answer.text, /999|Invented/)
  assert.equal(calls.length, 3)
  assert.ok(calls.every((c) => c.model === 'writer' && c.messages[0].role === 'system'))
  assert.match(calls[0].messages[0].content, /Use browse for news/)
  assert.doesNotMatch(calls[0].messages[0].content, /rail line/)
  assert.deepEqual(Object.keys(calls[1].format.properties), ['query', 'filters'])
  assert.match(calls[1].messages[0].content, /Use query for places/)
  assert.doesNotMatch(JSON.stringify(calls[2].messages), /Brazil/)
  const evidence = JSON.parse(calls[2].messages.at(-1)!.content)
  assert.equal(evidence.query, 'Cuba')
  assert.equal(evidence.reports.length, 2)
  assert.ok(evidence.reports.every((r: { published: string }) => Date.parse(r.published)))
  replies.push({ tool: 'browse' }, { query: '', filters: [{ area: 'Cuba' }] }, { findings: [] })
  const fallback = await chat({ messages })
  assert.match(fallback.text, /Cuba hosts a summit/)
  run('update stories set seen=1 where id=1')
  replies.push(
    { tool: 'browse' },
    { query: 'Cuba', filters: [{ unread: true }, { source: 1 }] },
    { findings: [] },
  )
  const unread = await chat({ messages: [{ role: 'user', content: 'Unread about Cuba from source 1' }] })
  assert.doesNotMatch(unread.text, /rail line/)
  assert.match(unread.text, /summit/)
  assert.equal(((await execute('browse', { area: 'Cuba' })) as { stories: unknown[] }).stories.length, 0)
})

test('Ask can recommend publications outside the library without inventing links or following them', async (t) => {
  const replies: object[] = []
  const prompts: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith('/api/chat'))
    const { messages } = JSON.parse(String(init.body))
    prompts.push(messages[0].content)
    return Response.json({ message: { content: JSON.stringify(replies.shift()) } })
  })
  const messages = [{ role: 'user', content: 'what other sources would you suggest for berlin news' }]
  const pick = { name: 'Local Journal', domain: 'guessed.example', reason: 'District politics.' }
  replies.push({ tool: 'discover_sources' }, { query: 'Berlin' }, { recommendations: [pick] })
  const answer = await chat({ messages })
  assert.deepEqual(answer.used, ['discover_sources'])
  assert.match(prompts[2], /general knowledge/)
  assert.doesNotMatch(prompts[2], /only library evidence/)
  assert.match(answer.text, /Local Journal.*District politics/)
  assert.match(answer.text, /general knowledge/)
  assert.doesNotMatch(answer.text, /guessed|https?:|\[\d+\]/)

  run('update stories set links=\'["https://city.example/news"]\' where id=1')
  const city = { name: 'City Gazette', domain: 'city.example', reason: 'Transport reporting.' }
  replies.push(
    { tool: 'discover_sources' },
    { query: 'Cuba' },
    {
      recommendations: [city, city, { ...pick, name: 'News' }, { ...pick, domain: 'news.org' }],
    },
  )
  const next = await chat({ messages: [{ role: 'user', content: 'Suggest sources covering Cuba' }] })
  assert.match(next.text, /\[City Gazette\]\(https:\/\/city.example\)/)
  assert.equal(next.text.match(/Transport reporting/g)?.length, 1)
  assert.doesNotMatch(next.text, /District politics/)
  assert.equal(one<{ n: number }>('select count(*) n from sources')!.n, 1)
})

test('Ask can explain background without attaching story citations or searching the library', async (t) => {
  const replies = [
    { tool: 'general' },
    { markdown: 'A wire service supplies reporting to other outlets. [1]' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { content: JSON.stringify(replies.shift()) } }),
  )
  const answer = await chat({ messages: [{ role: 'user', content: 'What is a wire service?' }] })
  assert.equal(answer.text, 'A wire service supplies reporting to other outlets.')
  assert.deepEqual(answer.used, [])
})

test('Ask renders a cited lead and separate briefing points, or just a direct answer', async (t) => {
  const replies = [
    { tool: 'browse' },
    { query: '', filters: [] },
    {
      summary: '**Cuba opens a new rail line.**',
      ids: [1, 1],
      points: [
        { id: 2, point: 'Brazil expands wind energy.' },
        { id: 3, point: 'Cuba hosts a summit.' },
      ],
    },
    { tool: 'answer' },
    { summary: 'The summit is in Cuba.', ids: [3, 999], points: [] },
  ]
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { messages, format } = JSON.parse(String(init.body))
    const reply = replies.shift()!
    if (reply.points) {
      assert.equal(format.properties.points.type, 'array')
      assert.match(messages[0].content, /why it matters/)
      assert.match(messages[0].content, /Combine reports/)
      if (reply.points.length) {
        const { asOf, evidence } = JSON.parse(messages.at(-1).content)
        assert.ok(Date.parse(asOf))
        const reports = JSON.parse(evidence)
        assert.equal(reports.length, 3)
        assert.ok(reports.every((r: { published: string }) => Date.parse(r.published)))
      }
    }
    return Response.json({ message: { content: JSON.stringify(reply) } })
  })
  const messages = [{ role: 'user', content: 'What matters this morning?' }]
  const brief = await chat({ messages })
  assert.equal(
    brief.text,
    '**Cuba opens a new rail line.** [1]\n\n- Brazil expands wind energy. [2]\n- Cuba hosts a summit. [3]',
  )
  const direct = await chat({ messages: [{ role: 'user', content: 'Where is the summit?' }] })
  assert.equal(direct.text, 'The summit is in Cuba. [3]')
})

test('maintenance, morning picks and article opens never use chat, even if decisions fail or are disabled', async (t) => {
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { model, input } = JSON.parse(String(init.body || '{}'))
    const response = installed(url, model)
    if (response) return response
    paths.push(new URL(url).pathname)
    if (url.endsWith('/embed')) return Response.json({ embeddings: input.map(() => [1, 0]) })
    return Response.json({ answers: { topic: { type: 'choice', choice: 'invented', confidence: 1 } } })
  })
  await modelSettings(selection)
  run("update stories set body='Feed article text', analysis=''")
  await work()
  assert.match((await health()).error, /Invalid decision/)
  await modelSettings({ ...selection, decisionModel: '' })
  await work()
  const { prepareMorning } = await import('../server/desk.ts')
  await prepareMorning()
  await execute('edition', {})
  await execute('article', { id: 1 })
  assert.deepEqual(paths.sort(), ['/api/embed', '/v1/systemone'])
  assert.equal(
    one<{ n: number }>("select count(*) n from stories where tags!='[]' or summary!=''")!.n,
    0,
  )
})

test('Ask carries the open article through routing, direct answers, follow-ups and coverage search', async (t) => {
  const calls: { role: string; content: string }[][] = []
  const replies: object[] = [
    { tool: 'answer' },
    { summary: 'The rail line opens.', points: [], ids: [1, 999] },
    { tool: 'browse' },
    { query: 'Cuba', filters: [] },
    { findings: [{ id: 3, summary: 'Cuba hosts a summit.' }] },
  ]
  run(
    'update stories set body=? where id=1',
    'The new rail line. '.repeat(750) + 'Final sentence from the article.',
  )
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const args = JSON.parse(String(init.body))
    calls.push(args.messages)
    return Response.json({ message: { content: JSON.stringify(replies.shift()) } })
  })
  const messages = [{ role: 'user', content: 'What is the main point here?' }]
  const reply = await chat({ id: 1, messages })
  assert.equal(reply.text, 'The rail line opens. [1]')
  messages.push(
    { role: 'assistant', content: reply.text },
    { role: 'user', content: 'Any other coverage of it?' },
  )
  await chat({ id: 1, messages })
  assert.equal(calls.length, 5)
  for (const thread of calls) {
    const evidence = thread.find((m) => m.role === 'user' && m.content.includes('currentStory'))
    assert.ok(evidence)
    const { currentStory } = JSON.parse(evidence.content)
    assert.equal(currentStory.id, 1)
    assert.equal(currentStory.excerptOnly, false)
    assert.match(currentStory.text, /Final sentence from the article/)
  }
})

test('saved query TL;DR ranks the complete first page and resolves only its original links', async (t) => {
  const { briefQuery } = await import('../server/query-brief.ts')
  const now = Date.now()
  ingest(
    1,
    Array.from({ length: 64 }, (_, n) => ({
      title: 'Local dispatch ' + n,
      url: 'https://news.org/dispatch/' + n,
      excerpt: 'A report from the region. '.repeat(30),
      published: now - 10000 - n * 1000,
      image: '',
      media: '',
    })),
  )
  run('update stories set seen=1 where id<=3')
  run("update stories set body='Additional local evidence' where title='Local dispatch 29'")
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith('/chat'))
    const { messages } = JSON.parse(String(init.body))
    const { name, reports } = JSON.parse(messages[1].content)
    calls++
    const count = name === 'Browse' ? 30 : 60
    assert.deepEqual(
      reports.map((r: { title: string }) => r.title),
      Array.from({ length: count }, (_, n) => 'Local dispatch ' + n),
    )
    assert.ok(reports.every((r: { preview: string }) => r.preview.length > 0))
    if (count === 30) assert.equal(reports[29].excerpt, 'Additional local evidence')
    assert.match(messages[0].content, /descending importance/)
    const reply = {
      highlights: [
        { report: count, heading: 'Lead', summary: 'The biggest change.', url: 'https://wrong.org' },
        { report: count + 1, heading: 'Outside page', summary: 'Drop me.' },
      ],
      also: [
        { report: count, point: 'Repeated.' },
        { report: 1, point: 'Less important.' },
      ],
    }
    return Response.json({ message: { content: JSON.stringify(reply) } })
  })
  for (const [mode, count] of [
    ['browse', 30],
    ['reader', 60],
  ] as const) {
    const state =
      mode === 'browse'
        ? { mode, filter: { view: 'all', hideRead: true } }
        : { mode, scope: 1, filter: { hideRead: true } }
    const { id } = (await execute('save_query', {
      name: mode === 'browse' ? 'Browse' : 'Reader',
      state,
    })) as { id: number }
    const result = await briefQuery(id)
    assert.equal(result.count, count)
    assert.equal(result.highlights.length, 1)
    assert.equal(result.highlights[0].source.url, 'https://news.org/dispatch/' + (count - 1))
    assert.deepEqual(
      result.also.map((p) => p.source.title),
      ['Local dispatch 0'],
    )
    assert.deepEqual(await execute('brief_query', { id }), result)
    await execute('save_query', { id, name: mode, state: { ...state, filter: { locale: 'de-DE' } } })
    assert.equal((await briefQuery(id)).count, 0)
    await execute('remove_query', { id })
    await assert.rejects(briefQuery(id), /no longer exists/)
  }
  assert.equal(calls, 2)
  assert.equal(one<{ n: number }>('select count(*) n from stories where seen>0')!.n, 3)
})
