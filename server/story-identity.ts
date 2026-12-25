import type { Source, Story } from './db.ts'
import { videoURL } from './genre.ts'

const articleNumbers = new Map([
  ['nu.nl', /\/(\d{7,})\/[^/]+\.html$/],
  ['faz.net', /-(\d{8,})\.html$/],
  ['nbcnews.com', /-(rcna\d+|\d{9,})\/?$/],
])

// Only compare within one subscription and exact publication time. Liveblogs
// can reuse an article number for a later edition, and different publishers
// can carry the same wire copy.
export function articleKey(
  publisher: Pick<Source, 'kind' | 'category'>,
  article: Pick<Story, 'url' | 'excerpt' | 'fingerprint' | 'media'>,
) {
  if (
    !['RSS', 'Atom'].includes(publisher.kind) ||
    publisher.category === 'social' ||
    videoURL(article.url)
  )
    return
  const url = URL.parse(article.url)
  if (!url) return
  const host = url.hostname.replace(/^www\./, '')
  const id = articleNumbers.get(host)?.exec(url.pathname)?.[1]
  if (id) return host + '/' + id
  // Without a known URL format, require identical title and substantive copy.
  if (!article.media && article.excerpt.length >= 80 && article.fingerprint)
    return host + '/text/' + article.fingerprint
}

// Older libraries already contain one row per URL. Keep the original rows
// intact and resolve their IDs before counting, filtering or paginating.
export function distinctArticles<T extends Story>(
  rows: T[],
  sources: Map<number, Source>,
  notes: ReadonlyMap<number, string>,
) {
  const groups = new Map<string, T[]>()
  for (const [i, row] of rows.entries()) {
    if (row.publication !== 'time') continue
    // Rows arrive newest first. Only ties can contain an earlier URL.
    if (rows[i - 1]?.published !== row.published && rows[i + 1]?.published !== row.published) continue
    const key = articleKey(sources.get(row.source)!, row)
    if (!key) continue
    const identity = row.source + ':' + row.published + ':' + key
    const group = groups.get(identity)
    if (group) group.push(row)
    else groups.set(identity, [row])
  }
  const aliases = new Map<number, number>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    // Prefer the latest correction unless an older row has a note,
    // manual tags or a vote attached to it.
    const lead =
      group.find((s) => notes.has(s.id)) ??
      group.find((s) => s.saved) ??
      group.find((s) => s.vote || s.overrides !== '{}') ??
      group[0]
    for (const row of group) {
      if (row === lead) continue
      aliases.set(row.id, lead.id)
      lead.seen = Math.max(lead.seen, row.seen)
      lead.visited ||= row.visited
      lead.ignore_visit ||= row.ignore_visit
      lead.skipped = Math.max(lead.skipped, row.skipped)
    }
  }
  return { rows: rows.filter((row) => !aliases.has(row.id)), aliases }
}
