import { source, story, run, type Source } from './db.ts'
export const shelves = ['News', 'Blogs', 'YouTube', 'Mastodon', 'Bluesky'] as const
export function shelf(s: Source) {
  if (s.shelf) return s.shelf
  if (['YouTube', 'Mastodon', 'Bluesky'].includes(s.kind)) return s.kind
  if (s.category === 'news') return 'News'
  if (
    s.category === 'article' ||
    /substack\.com|simonwillison\.net/.test(s.url) ||
    (new URL(s.url).pathname.endsWith('/feed') && s.volume < 2)
  )
    return 'Blogs'
  return 'News'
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
