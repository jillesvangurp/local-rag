import { sourceSection } from './genre.ts'
import { source, story, run, type Source } from './db.ts'
export const shelves = ['News', 'Blogs', 'YouTube', 'Mastodon', 'Bluesky'] as const
export function shelf(s: Source) {
  if (s.shelf) return s.shelf
  if (['YouTube', 'Mastodon', 'Bluesky'].includes(s.kind)) return s.kind
  if (s.category === 'news') return 'News'
  if (s.category === 'article' || s.category === 'opinion') return 'Blogs'
  if (s.news_section !== 'auto') return 'News'
  const { hostname, pathname } = new URL(s.url)
  if (
    /(^|\.)(substack\.com|medium\.com|hnrss\.org|blogspot\.com|wordpress\.com|simonwillison\.net)$/.test(
      hostname,
    ) ||
    /^blogs?\./.test(hostname) ||
    /\/(?:blogs?|newsletter|opinion|insights)(?:\/|$)/i.test(pathname) ||
    /\b(?:blogs?|newsletter|opinion|essays?)\b/i.test(s.name)
  )
    return 'Blogs'
  if (sourceSection(s) !== 'mixed') return 'News'
  if (/news|nieuws|zeitung|nachrichten|\btimes\b|\bjournal\b/i.test(s.name + ' ' + hostname + pathname))
    return 'News'
  return s.volume >= 3 && !/\/feed\/?$/.test(pathname) ? 'News' : 'Blogs'
}
export const normalize = (s: string) =>
  s.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase()
export function tagsOf(tags: string, labels: string, overrides: string) {
  const values = new Set<string>(
    [...JSON.parse(labels), ...JSON.parse(tags)].map(normalize).filter(Boolean),
  )
  for (const [key, allowed] of Object.entries(JSON.parse(overrides))) {
    if (allowed) values.add(key)
    else values.delete(key)
  }
  return [...values]
}
export function editTag(target: 'story' | 'source', id: number, name: string, action: 'add' | 'remove') {
  const tag = normalize(name)
  if (!tag) throw Error('Enter a tag')
  if (target === 'source') {
    const row = source(id)
    if (!row) throw Error('Unknown source')
    const labels = new Set<string>(JSON.parse(row.labels))
    if (action === 'add') labels.add(tag)
    else labels.delete(tag)
    run('update sources set labels=? where id=?', JSON.stringify([...labels]), id)
    return { tags: [...labels] }
  }
  const row = story(id)
  if (!row) throw Error('Unknown story')
  const edits = JSON.stringify({ ...JSON.parse(row.overrides), [tag]: action === 'add' })
  run('update stories set overrides=? where id=?', edits, id)
  return { tags: tagsOf(row.tags, source(row.source)!.labels, edits) }
}
