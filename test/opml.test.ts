import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'

process.env.READER_DB = ':memory:'
const { db, run, one, sources, ingest } = await import('../server/db.ts')
const { parseOpml, opml, importOpml } = await import('../server/opml.ts')
const { settings, setPref } = await import('../server/editor.ts')
const { areas } = await import('../server/areas.ts')
const { current } = await import('../server/rank.ts')
const { configSchema } = await import('../server/source-rules.ts')

function clear() {
  db.exec('delete from stories;delete from sources;delete from topics;delete from preferences')
}
beforeEach(clear)

test('plain OPML reads nested feeds, legacy attributes, entities and known groups only', async (t) => {
  const xml = `<opml version="1.0"><body><outline text="news"><outline title="Custom">
    <outline text="Caf&#233; &amp; Co" xmlUrl="https://1.1.1.1/rss?a=b&amp;c=d" htmlUrl="https://example.org/"/>
    <outline xmlurl="https://1.1.1.1/rss?a=b&amp;c=d"/>
    <outline title="Bad" xmlUrl="file:///test"/>
    <outline type="link" url="https://example.org/"/>
    </outline></outline></body></opml>`
  let requests = 0
  t.mock.method(https, 'get', (url: URL, _opts: unknown, cb: (res: Readable) => void) => {
    requests++
    assert.equal(url.href, 'https://1.1.1.1/rss?a=b&c=d')
    const data =
      '<rss><channel><title>Channel</title><language>nl_BE</language><item><title>Story</title><link>https://example.org/post</link></item></channel></rss>'
    queueMicrotask(() =>
      cb(Object.assign(Readable.from([Buffer.from(data)]), { statusCode: 200, headers: {} })),
    )
    return new EventEmitter()
  })
  const result = await importOpml(xml, { fresh: true })
  assert.equal(result.imported, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.errors.length, 1)
  const [s] = sources()
  assert.equal(s.shelf, 'News')
  assert.equal(s.locale, 'nl-BE')
  assert.equal(s.name, 'Café & Co')
  assert.equal(s.site, 'https://example.org/')
  assert.ok(one('select 1 from stories where skipped>0'))
  assert.equal((await importOpml(xml)).skipped, 2)
  assert.equal(requests, 1)
  assert.equal(
    parseOpml('<opml><body><outline @_xmlUrl="https://example.org/feed"/></body></opml>').feeds.length,
    1,
  )
})

function seed() {
  const config = configSchema.parse({
    defaultTags: ['press'],
    rules: [
      { name: 'Quotes "<&>"', field: 'title', pattern: 'A & B', addTags: ['rail'], priority: 'lead' },
      { name: 'After first', field: 'tag', pattern: 'rail', markRead: true },
      { name: 'Disabled', enabled: false, field: 'all', removeTags: ['rail'] },
    ],
  })
  run(
    `insert into sources(id,name,url,site,kind,selector,shelf,manual_priority,category,news_section,shared_limit,newsroom_override,interval_minutes,labels,source_rules)
       values (41,'Gazette & Co ','https://example.org/feed?a=1&b=2','https://example.org/','Website','main > a','News',5,'news','local',0,'Berlin',20,?,?)`,
    JSON.stringify(config.defaultTags),
    JSON.stringify(config.rules),
  )
  run(
    "insert into sources(name,url,site,kind,active) values ('Private clip','https://example.org/private','','Clip',1),('Old feed','https://example.org/old','','RSS',0)",
  )
  run("insert into topics(name,vector) values ('Trains','secret vector')")
  setPref('areas', [{ name: 'Berlin', aliases: ['Brandenburg'], sources: [41] }])
  setPref('weights', { rail: 2 })
  setPref('rules', [
    { scope: 'source', name: '41', field: 'depth', value: 60 },
    { scope: 'global', name: '', field: 'evidence', value: 20 },
  ])
  setPref('mix', { core: 70, adjacent: 10, challenge: 10, surprise: 10 })
  setPref('models', { private: 'secret model' })
}

test('extended OPML preserves ordered rules, source controls and references across databases', async () => {
  seed()
  run("update sources set locale='de-AT',negated_labels='[\"sports\"]' where id=41")
  const xml = opml(true)
  assert.doesNotMatch(xml, /secret|Private clip|Old feed/)
  assert.doesNotMatch(opml(), /lr:|rail|Trains|Brandenburg|markRead/)
  assert.equal(parseOpml(xml).feeds[0].settings, undefined)
  assert.equal(parseOpml(xml).library, undefined)
  clear()
  const result = await importOpml(xml, { extended: true })
  assert.deepEqual(result, { imported: 1, skipped: 0, queued: 1, errors: [] })
  const [feed] = sources()
  assert.notEqual(feed.id, 41)
  assert.equal(feed.locale, 'de-AT')
  assert.deepEqual(JSON.parse(feed.negated_labels), ['sports'])
  assert.deepEqual(areas()[0].sources, [feed.id])
  assert.equal(settings().rules[0].name, String(feed.id))
  assert.equal(opml(true), xml)
  ingest(feed.id, [
    {
      title: 'A & B',
      url: 'https://example.org/article',
      excerpt: '',
      image: '',
      media: '',
      published: Date.now(),
    },
  ])
  const [item] = current().items
  assert.ok(item.ruleRead)
  assert.equal(item.readPriority, 'lead')
  assert.ok(JSON.parse(item.tags).includes('rail'))
  run("update sources set name='Local',source_rules='[]',manual_priority=2")
  setPref('weights', { rail: -1 })
  assert.deepEqual(await importOpml(xml, { extended: true, fresh: true }), {
    imported: 0,
    skipped: 1,
    queued: 0,
    errors: [],
  })
  assert.equal(sources()[0].name, 'Local')
  assert.equal(sources()[0].manual_priority, 2)
  assert.equal(sources()[0].source_rules, '[]')
  assert.equal(sources()[0].cutoff, 0)
  assert.equal(settings().weights.rail, -1)
  assert.equal(areas().length, 1)
})

test('malformed files and invalid rules fail before imports, settings are opt-in', async () => {
  for (const xml of ['<opml>', '<!DOCTYPE opml><opml/>', '<rss><body/></rss>', '<opml><body/></opml>'])
    await assert.rejects(importOpml(xml))
  seed()
  const xml = opml(true).replace('A &amp; B', '')
  clear()
  await assert.rejects(importOpml(xml, { extended: true }), /Enter a pattern/)
  assert.equal(sources().length, 0)
  assert.equal(areas().length, 0)
  run(
    "insert into sources(name,url,site,kind) values ('Existing','https://example.org/feed?a=1&b=2','https://example.org/','RSS')",
  )
  assert.equal((await importOpml(xml)).skipped, 1)
  assert.equal(areas().length, 0)
  assert.equal(one('select 1 from topics'), undefined)
})
