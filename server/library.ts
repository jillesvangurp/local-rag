import { readdir, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { audioDir } from './paths.ts'
import { story, run, one, all, day, sources, eligibleEntry } from './db.ts'
import { current, details, done } from './rank.ts'
import { fetchFeed, type Feed } from './feeds.ts'
import { shelf } from './tags.ts'

export function opml() {
  const xml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const feeds = sources().filter((p) => p.kind !== 'Clip')
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>Local Rag</title></head><body>\n' +
    feeds
      .map(
        (p) =>
          '<outline type="rss" text="' +
          xml(p.name) +
          '" xmlUrl="' +
          xml(p.url) +
          '" htmlUrl="' +
          xml(p.site) +
          '" category="' +
          shelf(p) +
          '"/>',
      )
      .join('\n') +
    '\n</body></opml>'
  )
}
export async function maintain() {
  for (const name of await readdir(audioDir).catch(() => [])) {
    if (!/^[a-f0-9]{64}$/.test(name)) continue
    const file = join(audioDir, name)
    if ((await stat(file)).mtimeMs < Date.now() - day * 7) await unlink(file)
  }
}
export function activity(id: number, seconds: number) {
  if (!story(id)) throw Error('Unknown story')
  run(
    'insert into engagement(story,seconds,last) values(?,?,?) on conflict(story) do update set seconds=seconds+excluded.seconds,last=excluded.last',
    id,
    seconds,
    Date.now(),
  )
  return { id }
}
export function healthReport(days = 90) {
  const { items, publishers } = current()
  const measured = new Map(
    all<{ story: number; seconds: number }>(
      'select story,seconds from engagement where last>=?',
      Date.now() - day * days,
    ).map((t) => [t.story, t.seconds]),
  )
  const grouped = new Map<number, typeof items>()
  const copies = new Map<string, Set<number>>()
  for (const s of items)
    if (s.publisher.active && (s.arrived > Date.now() - day * days || measured.has(s.id))) {
      const list = grouped.get(s.source) || []
      list.push(s)
      grouped.set(s.source, list)
      const seen = copies.get(s.url) || new Set()
      seen.add(s.source)
      copies.set(s.url, seen)
    }
  const useful = (s: (typeof items)[number]) =>
    s.vote > 0 || s.signal === 'dissent' || (s.seen && !s.signal && s.vote >= 0)
  const rows = [...publishers.values()]
    .filter((p) => p.active)
    .map((p) => {
      const group = grouped.get(p.id) || []
      const common = new Map<number, number>()
      for (const s of group)
        for (const peer of copies.get(s.url)!)
          if (peer !== s.source) common.set(peer, 1 + (common.get(peer) || 0))
      const duplicates = [...common]
        .filter(([id, n]) => n >= 3 && n >= 0.65 * Math.min(group.length, grouped.get(id)!.length))
        .map(([id]) => publishers.get(id)!.name)
      const half = Date.now() - (day * days) / 2
      const before = group.filter((s) => s.arrived < half),
        after = group.filter((s) => s.arrived >= half)
      const declining =
        before.length >= 5 &&
        after.length >= 5 &&
        before.filter(useful).length / before.length - after.filter(useful).length / after.length > 0.2
      return {
        id: p.id,
        name: p.name,
        priority: p.priority,
        shelf: p.shelf,
        error: p.error,
        duplicates,
        declining,
        total: group.length,
        opened: group.filter((s) => s.seen || s.visited).length,
        positive: group.filter(useful).length,
        unread: group.filter((s) => !done(s)).length,
        seconds: group.reduce((n, s) => n + (measured.get(s.id) || 0), 0),
        last: p.succeeded,
      }
    })
  return {
    days,
    rows,
    seconds: rows.reduce((n, r) => n + r.seconds, 0),
    opened: rows.reduce((n, r) => n + r.opened, 0),
    broken: rows.filter((r) => r.error).length,
  }
}
export function annotate(id: number, note: string) {
  id = details(id).id
  if (!note.trim()) run('delete from annotations where story=?', id)
  else run('insert or replace into annotations values(?,?,?)', id, note, Date.now())
  return details(id)
}
export async function previewFeed(url: string, selector = '', unseenOnly = false) {
  const feed = await fetchFeed(url, selector)
  if (!feed) throw Error('No feed found')
  return feedSample(feed, unseenOnly)
}

export function feedSample(feed: Feed, unseenOnly = false) {
  const now = Date.now()
  const entries = new Map(feed.entries.filter((e) => eligibleEntry(e, now)).map((e) => [e.url, e]))
  if (unseenOnly && entries.size) {
    if (one('select 1 from sources where active=1 and url=?', feed.url)) entries.clear()
    else {
      const urls = JSON.stringify([...entries.keys()])
      for (const { url } of all<{ url: string }>(
        'select url from stories where url in (select value from json_each(?)) union select url from history where url in (select value from json_each(?))',
        urls,
        urls,
      ))
        entries.delete(url)
    }
  }
  const articles = [...entries.values()]
    .sort((a, b) => b.published - a.published)
    .slice(0, 10)
    .map(({ title, url, author, published, undated, feedSummary, excerpt }) => {
      const clean = (text: string) =>
        text.replace(/(?:^|\s)The post .{1,450} appeared first on .{1,160}$/, '').trim()
      const text = clean(feedSummary || '') || clean(excerpt)
      return {
        title,
        url,
        author,
        published: undated ? undefined : published,
        excerpt: title.startsWith(text)
          ? ''
          : text.length > 240
            ? text.slice(0, 239).trimEnd() + '…'
            : text,
      }
    })
  return {
    name: feed.name,
    via: feed.via,
    url: feed.url,
    site: feed.site,
    kind: feed.kind,
    count: entries.size,
    articles,
    examples: articles.slice(0, 4).map((s) => s.title),
  }
}
