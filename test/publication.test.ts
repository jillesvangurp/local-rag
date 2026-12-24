import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { publicationDate } from '../server/publication.ts'
import { storyAge } from '../src/client.ts'
import { htmlFeed } from '../server/feeds.ts'
process.env.READER_DB = ':memory:'
const { db, run, story, day, ingest, fillPublicationDates } = await import('../server/db.ts')
const { browse, details } = await import('../server/rank.ts')
const url = 'https://www.rbb24.de/politik/report'
const read = (html: string) => publicationDate(new JSDOM(html, { url }).window.document)
const ld = (value: object) => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>'
const original = '2024-12-08T14:17:52.000+01:00'
const modified = '2024-12-12T16:58:20.000+01:00'
const expected = { published: Date.parse(original), precision: 'time' }

test('original article dates win over updates, other pages and embedded media', () => {
  const video = { '@type': 'VideoObject', datePublished: modified }
  const main = { '@type': 'NewsArticle', '@id': url, datePublished: original, dateModified: modified }
  assert.deepEqual(
    read(
      '<script type="application/ld+json">broken</script>' +
        ld({
          '@graph': [video, { ...main, '@id': url + '/other', datePublished: modified }, main],
        }),
    ),
    expected,
  )
  assert.deepEqual(
    read(
      '<meta property="article:modified_time" content="' +
        modified +
        '"><meta property="article:published_time" content="' +
        original +
        '">',
    ),
    expected,
  )
  assert.deepEqual(read(ld({ ...video, mainEntityOfPage: url, datePublished: original })), expected)
  assert.equal(read(ld(video) + '<time datetime="' + modified + '"></time>'), undefined)
  assert.equal(read(ld({ ...main, datePublished: '2999-12-12T10:00:00Z' })), undefined)
})

test('publication days and update-only galleries remain distinguishable', () => {
  const day = new Date(2024, 11, 7).getTime()
  assert.deepEqual(read('<div class="date __published">Publication date: 7 December 2024</div>'), {
    published: day,
    precision: 'date',
  })
  assert.deepEqual(read('<p>Stand: <time datetime="07.12.2024 17:20:00"></time></p>'), {
    published: day,
    precision: 'updated',
  })
  assert.match(storyAge({ published: day, publication: 'updated' }), /^Updated /)
})

beforeEach(() => {
  db.exec(`delete from stories; delete from sources; delete from sqlite_sequence;
    insert into sources(id,kind,url,name,category) values (1,'Website','https://www.rbb24.de/politik/','Regional','news')`)
})
const undated = () =>
  htmlFeed(
    new JSDOM('<article><a href="/politik/report">Regional news report</a></article>').window.document,
    url + '/index',
  ).entries[0]

test('a late publication date changes sorting and expiry without rewriting arrival or user state', async () => {
  const item = undated()
  ingest(1, [
    item,
    {
      ...item,
      title: 'Recent reporting',
      url: url + '/new',
      published: Date.now() - day,
      undated: false,
    },
  ])
  run("update stories set summary='Kept',tags='[\"energy\"]' where id=1")
  const first = story(1)!
  assert.equal(first.publication, 'pending')
  const ids = async () => (await browse({ view: 'all', latest: true })).stories.map((s) => s.id)
  assert.deepEqual(await ids(), [2, 1])
  const published = Date.now() - 10 * day
  await fillPublicationDates(async () => ({ published, precision: 'time' }))
  ingest(1, [item])
  assert.equal(story(1)!.published, published)
  assert.equal(details(1).arrived, first.arrived)
  assert.equal(story(1)!.summary, 'Kept')
  assert.deepEqual(details(1).tags, ['energy'])
  assert.deepEqual(await ids(), [2, 1])
  assert.deepEqual(
    (await browse({ category: 'news' })).stories.map((s) => s.id),
    [2],
  )
  await fillPublicationDates(async () => assert.fail('known dates are not fetched again'))
})

test('a dated feed wins over a pending lookup and external links are never probed', async () => {
  const item = undated()
  ingest(1, [item, { ...item, url: 'https://elsewhere.test/report' }])
  const published = Date.now() - day
  const checked: string[] = []
  await fillPublicationDates(async (link) => {
    checked.push(link)
    ingest(1, [{ ...item, published, undated: false }])
    return { published: Date.now() - day * 3, precision: 'date' }
  })
  assert.deepEqual(checked, [url])
  assert.equal(story(1)!.published, published)
  assert.equal(story(2)!.publication, 'arrival')
  assert.match(storyAge(details(2)), /^Fetched /)
})
