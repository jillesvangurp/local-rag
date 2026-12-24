import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
process.env.READER_DB = ':memory:'
process.env.DECISION_MODEL = 'tiny'
const { ingest, db, run, story, day } = await import('../server/db.ts')
const { classifyHeadlines } = await import('../server/decisions.ts')
const { changeLearning, correct, explain, learn, learningStatus } = await import('../server/learning.ts')
const { version, plan } = await import('../server/rules.ts')
const { decide, hints, trust } = await import('../server/votes.ts')
const { discover, propose, reviewOptions } = await import('../server/patterns.ts')
const { arbitrate } = await import('../server/review.ts')
const { editTag } = await import('../server/tags.ts')
const { summarize } = await import('../server/ai.ts')
const entry = (n: number, path = 'features') => ({
  url: 'https://test.org/' + path + '/' + n,
  title: 'Story ' + n,
  excerpt: 'News about a new product',
  image: '',
  media: '',
  published: Date.now() - 1000 * n,
})
const rule = (field: string, value: string, pattern = 'whole feed') =>
  propose({ source: 1, field, value, pattern, exception: '', support: 20, agreed: 20 }, 'Test')
const choice = (choice: string) => ({ type: 'choice', choice, confidence: 0.93 })
const response = () =>
  Response.json({
    answers: {
      priority: choice('read'),
      genre: choice('report'),
      topic: choice('health'),
      scope: choice('other'),
    },
  })
const reply = (content: object) => Response.json({ message: { content: JSON.stringify(content) } })
beforeEach(() => {
  db.exec(`delete from stories;delete from sources;delete from topics;delete from preferences;delete from rule_reviews;delete from sqlite_sequence;
  insert into sources(id,name,url,site,mode,kind,shelf,volume) values(1,'News','https://test.org/feed','https://test.org','auto','RSS','News',7)`)
})

test('learned answers omit individual questions or the entire request, but preserve explicit labels and audits', async (t) => {
  ingest(1, [entry(1), { ...entry(2), section: 'opinion' }, entry(3), entry(4)])
  run("update stories set fingerprint='00000001'||id")
  run("update stories set fingerprint='00000014' where id=3")
  run("update stories set url='https://test.org/news/4' where id=4")
  rule('genre', 'report')
  rule('scope', 'other')
  rule('topic', 'sports', 'path /features/')
  run("update learned_rules set state='active',created=0")
  const calls: string[][] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, opts?: RequestInit) => {
    calls.push(Object.keys(JSON.parse(String(opts!.body)).questions))
    return response()
  })
  assert.equal(await classifyHeadlines(), 4)
  assert.deepEqual(calls, [
    ['topic', 'genre', 'scope', 'priority'],
    ['topic', 'priority'],
  ])
  assert.equal(story(1)!.genre_detail, 'report')
  assert.equal(story(1)!.genre_confidence, null)
  assert.equal(story(2)!.genre_detail, '')
  assert.equal(learningStatus().totals.avoided, 2)
  assert.equal(learningStatus().totals.partial, 1)
  assert.equal(learningStatus().rules[0].audit.tested, 1)
  assert.equal(explain(1).find((r) => r.field === 'topic')?.votes['Rule 3'], 'sports')
  assert.equal(discover().length, 0)
  assert.equal(await classifyHeadlines(), 0)
})

test('a shadow rule needs independent future observations over multiple days and suspends on a failed audit', async (t) => {
  rule('genre', 'report')
  run('update learned_rules set created=0')
  ingest(
    1,
    Array.from({ length: 50 }, (_, i) => entry(i + 1)),
  )
  t.mock.method(globalThis, 'fetch', async () => response())
  await classifyHeadlines(49)
  assert.equal(learningStatus().rules[0].state, 'shadow')
  run('update rule_checks set recorded=recorded-?', day)
  await classifyHeadlines()
  assert.equal(learningStatus().rules[0].state, 'active')
  ingest(1, [entry(51)])
  run("update stories set fingerprint='00000000' where id=51")
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      answers: {
        priority: choice('read'),
        genre: choice('service'),
        topic: choice('health'),
        scope: choice('other'),
      },
    }),
  )
  await classifyHeadlines()
  assert.equal(learningStatus().rules[0].state, 'suspended')
  await changeLearning({ action: 'disable', id: 1 })
  assert.equal(plan(story(1)!, ['genre'], {}, false).rules.length, 0)
  await changeLearning({ action: 'retest', id: 1 })
  assert.equal(learningStatus().rules[0].validation.tested, 0)
})

test('only disagreements escalate, blind reviews influence the right field, corrections win, stale reviews are discarded', async (t) => {
  ingest(1, [
    entry(1, 'news'),
    entry(2, 'news'),
    entry(3, 'news'),
    entry(4, 'news'),
    entry(5, 'news'),
    entry(6),
  ])
  t.mock.method(globalThis, 'fetch', async (url: string, opts?: RequestInit) => {
    const data = JSON.parse(String(opts!.body))
    if (String(url).endsWith('systemone'))
      return Response.json({
        answers: {
          priority: choice('read'),
          genre: choice('background'),
          topic: choice('science'),
          scope: choice('local'),
        },
      })
    assert.match(data.messages[0].content, /English/)
    assert.doesNotMatch(data.messages[1].content, /Classifier/)
    run('update stories set visited=1 where id=1')
    return reply(Object.fromEntries(Object.keys(data.format.properties).map((k) => [k, 'report'])))
  })
  await classifyHeadlines()
  assert.equal(learningStatus().pending, 5)
  assert.equal(await arbitrate(() => true), 4)
  assert.equal(story(1)!.genre_detail, 'background')
  assert.equal(story(2)!.genre_detail, 'report')
  assert.equal(story(6)!.genre_detail, 'background')
  assert.equal(learningStatus().pending, 0)
  const votes = decide(
    ['genre', 'topic'],
    { genre: { URL: 'report' }, topic: { URL: 'economy' } },
    [],
    { genre: { value: 'background', confidence: 0.8 }, topic: { value: 'health', confidence: 0.9 } },
    trust(),
  )
  assert.deepEqual(
    votes.map((d) => d.chosen),
    ['report', 'health'],
  )
  const log = explain(2)[0].log
  correct({ id: 2, log, field: 'genre', value: 'service' })
  assert.equal(story(2)!.genre_detail, 'service')
  assert.equal(trust().find((s) => s.method === 'URL')!.edits, 1)
  assert.equal(trust().find((s) => s.method === 'URL')!.reviewed, 3)
  run("update stories set genre_version='other' where id=2")
  await classifyHeadlines()
  assert.equal(story(2)!.genre_detail, 'service')
  assert.throws(() => correct({ id: 2, log, field: 'genre', value: 'humor' }))
})

test('statistics and teacher can only propose observed patterns and never activate them from training data', async (t) => {
  ingest(
    1,
    Array.from({ length: 12 }, (_, i) => entry(i + 1, 'news')),
  )
  run("update stories set genre_detail='report',genre_confidence=.93,genre_version=?", version('tiny'))
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return reply({ test: [0, 0, 999], retire: [4] })
  })
  await learn()
  assert.equal(calls, 0)
  await changeLearning({ action: 'schedule', automatic: true })
  await learn()
  await learn()
  assert.equal(calls, 1)
  const status = learningStatus()
  assert.equal(status.rules.length, 1)
  assert.equal(status.rules[0].state, 'shadow')
  assert.equal(status.rules[0].validation.tested, 0)
  assert.equal(status.totals.stories, 0)
  assert.equal(status.last?.error, '')
  assert.equal(plan(story(1)!, ['genre'], {}, false).applied.genre, undefined)
  await changeLearning({ action: 'activate', id: 1 })
  assert.equal(plan(story(1)!, ['genre'], {}, false).applied.genre.value, 'report')
  rule('genre', 'opinion')
  run("update learned_rules set state='active'")
  assert.equal(plan(story(1)!, ['genre'], {}, false).applied.genre, undefined)
  run("update learned_rules set version='old'")
  assert.equal(plan(story(1)!, ['genre'], {}, false).rules.length, 0)
})
test('regional politics is still a topic without a blanket world vote', () => {
  ingest(1, [{ ...entry(1, 'politik'), sections: 'Politik' }])
  const fields = ['scope', 'topic']
  assert.equal(hints(story(1)!, fields).scope.URL, 'world')
  assert.deepEqual(hints(story(1)!, fields, true), { topic: { RSS: 'politics', URL: 'politics' } })
})

test('headline aliases and later feed labels challenge learned exclusions', async (t) => {
  ingest(1, [
    { ...entry(1), title: 'Gericht verbietet KI-Brillen' },
    { ...entry(2), title: 'An AI boom', sections: 'Policy & Politics\nAI' },
    { ...entry(3), sections: 'Uncategorized\nLLM' },
    { ...entry(4), title: 'Kinder spielen im Park' },
  ])
  run("insert into topics(name) values ('Artificial intelligence')")
  run("update stories set fingerprint='00000001'||id")
  rule('tag:artificial intelligence', 'no')
  run("update learned_rules set state='active',created=0")
  const asked: boolean[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { questions } = JSON.parse(String(init.body))
    asked.push(!!questions.tag0)
    const { answers } = await response().json()
    return Response.json({ answers: { ...answers, tag0: { type: 'noul', noul: 0.1 } } })
  })
  await classifyHeadlines()
  assert.deepEqual(asked, [true, true, true, false])
  const tag = (id: number) => explain(id).find((d) => d.field === 'tag:artificial intelligence')!
  assert.equal(tag(1).votes['Topic text'], 'yes')
  assert.equal(tag(2).disputed, 1)
  assert.equal(tag(3).votes.RSS, 'yes')
  assert.equal(tag(4).votes.Classifier, undefined)
})

test('review candidates give smaller publishers and positive rules a turn', () => {
  const proposal = (source: number, value: string) => ({
    source,
    field: 'tag:energy',
    value,
    pattern: 'whole feed',
    exception: '',
    support: 20,
    agreed: 20,
    name: 'Source',
    examples: [],
    misses: [],
    exceptions: [],
  })
  const negatives = Array.from({ length: 30 }, (_, i) => ({
    ...proposal(1, 'no'),
    pattern: 'category ' + i,
  }))
  const positive = proposal(1, 'yes')
  const small = proposal(2, 'yes')
  const options = reviewOptions([...negatives, positive, small])
  assert.equal(options.length, 24)
  assert.deepEqual(options.slice(0, 3), [positive, small, negatives[0]])
})

test('tag edits correct the tracked topic by name and suspend conflicting rules', async (t) => {
  ingest(1, [entry(1)])
  run("insert into topics(name) values ('Climate')")
  run("update stories set fingerprint='00000001'")
  rule('tag:climate', 'yes')
  run("update learned_rules set state='active'")
  t.mock.method(globalThis, 'fetch', async () => response())
  await classifyHeadlines()
  assert.ok(JSON.parse(story(1)!.tags).includes('climate'))
  assert.ok(!editTag('story', 1, 'climate', 'remove').tags.includes('climate'))
  assert.equal(learningStatus().rules[0].state, 'suspended')
  assert.equal(explain(1).find((d) => d.field === 'tag:climate')!.correction, 'no')
})
test('English summary translates selected evidence and preserves figures and original names', async (t) => {
  const excerpt =
    'Die Stadt Berlin plant im kommenden Jahr den Bau von 45 neuen Wohnungen im Zentrum der Stadt.'
  ingest(1, [{ ...entry(1), excerpt, media: 'local' }])
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, opts?: RequestInit) => {
    const { messages } = JSON.parse(String(opts!.body))
    calls.push(messages[0].content)
    return calls.length === 1
      ? reply({ selection: [0], tags: ['housing'], entities: ['Berlin'], quality: 0.8 })
      : reply({ English: 'Berlin plans to build «N1» new homes downtown next year.' })
  })
  const result = await summarize(story(1)!)
  assert.equal(result!.summary, 'Berlin plans to build 45 new homes downtown next year.')
  assert.equal(result!.excerpt, excerpt)
  assert.ok(calls.every((c) => c.includes('English')))
})
test('generative replies retry foreign prose, preserve quoted evidence and reject repeated failures', async (t) => {
  const { ask } = await import('../server/ai.ts')
  const original =
    'Die Stadt Berlin plant im kommenden Jahr den Bau von neuen Wohnungen im Zentrum der Stadt. Der Stadtrat hat die Entscheidung gestern getroffen.'
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () =>
    reply({
      markdown: ++calls === 2 ? 'Berlin plans new housing downtown.' : original,
      quote: original,
    }),
  )
  const result = await ask([{ role: 'user', content: 'Wie geht es weiter?' }])
  assert.equal(JSON.parse(result.content).quote, original)
  assert.equal(calls, 2)
  await assert.rejects(ask([]), /English/)
  assert.equal(calls, 4)
})
test('unavailable reviewer leaves the existing answer and dispute intact for retry', async (t) => {
  ingest(1, [entry(1, 'news')])
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).endsWith('chat')) throw Error('Offline')
    return Response.json({
      answers: {
        priority: choice('read'),
        genre: choice('service'),
        topic: choice('science'),
        scope: choice('other'),
      },
    })
  })
  await classifyHeadlines()
  await learn(true)
  assert.match(learningStatus().last!.error, /Offline/)
  assert.equal(learningStatus().pending, 1)
  assert.equal(story(1)!.genre_detail, 'service')
})
