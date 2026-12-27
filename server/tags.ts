import { compileRules, normalize, storedConfig } from './source-rules.ts'
import { correctVote } from './votes.ts'
import { source, story, one, run } from './db.ts'
import { tagTypes, type TagGroups, type Tag, type TypedTag } from './tag-types.ts'
import { localeTag, matchesLocale } from './locale.ts'
export { normalize }
export const sharedTag = 'shared'
export function isShared(item: { tags: string }) {
  return JSON.parse(item.tags).includes(sharedTag)
}
export { shelf, shelves } from './genre.ts'
export function editTag(
  target: 'story' | 'source',
  id: number,
  name: string,
  action: 'add' | 'remove' | 'negate',
) {
  const tag = normalize(name)
  if (!tag) throw Error('Enter a tag')
  if (target === 'source') {
    const row = source(id)
    if (!row) throw Error('Unknown source')
    const labels = new Set<string>(JSON.parse(row.labels))
    const negated = new Set<string>(JSON.parse(row.negated_labels))
    if (action === 'negate') negated.add(tag)
    else negated.delete(tag)
    if (action === 'add') labels.add(tag)
    else labels.delete(tag)
    run(
      'update sources set labels=?,negated_labels=? where id=?',
      JSON.stringify([...labels]),
      JSON.stringify([...negated]),
      id,
    )
    return { tags: [...labels], negatedTags: [...negated] }
  }
  const row = story(id)
  if (!row) throw Error('Unknown story')
  // false preserves the old removal override. null is a visible, reversible veto.
  const overrides = JSON.parse(row.overrides)
  const clearing = action === 'remove' && overrides[tag] === null
  const edits = JSON.stringify({
    ...overrides,
    [tag]: clearing ? undefined : action === 'negate' ? null : action === 'add',
  })
  run('update stories set overrides=? where id=?', edits, id)
  const log = one<{ id: number }>(
    'select max(id) id from decision_log where story=? and fingerprint=? and version=?',
    id,
    row.fingerprint,
    row.genre_version,
  )
  if (log?.id && !clearing && action !== 'negate')
    correctVote(log.id, 'tag:' + tag, action === 'add' ? 'yes' : 'no')
  const publisher = source(row.source)!
  const { apply } = compileRules(storedConfig(publisher))
  const { tags, own, negated } = apply({ ...row, overrides: edits }, row.tags)
  return { tags, keywords: [...own], negatedTags: negated }
}

// Use the same reading rate as the time estimate on cards. A short teaser
// doesn't establish that the linked article is short.
export const charactersPerMinute = 1250
export function lengthTag(type: string, size: number, fullText: boolean, seconds: number) {
  if (type === 'video' || type === 'podcast')
    return seconds > 0 ? (seconds >= 300 ? 'long' : 'short') : 'unknown'
  if (size >= 5 * charactersPerMinute) return 'long'
  return fullText || type === 'social' ? 'short' : 'unknown'
}

export function tagMatcher(input: Tag) {
  if (typeof input === 'string') {
    const name = normalize(input)
    return (tags: TagGroups) => tags.keyword.includes(name) || tags.source.includes(name)
  }
  if (input.type === 'language') {
    const language = localeTag(input.value)
    return (tags: TagGroups) => !!language && tags.language.includes(language)
  }
  if (input.type === 'locale') {
    const tag = localeTag(input.value)
    return (tags: TagGroups) => !!tag && matchesLocale(tags.locale[0], tag)
  }
  const name = normalize(input.value)
  return (tags: TagGroups) => tags[input.type].includes(name)
}

export function countTags(items: { tagGroups: TagGroups }[]) {
  const values: (TypedTag & { count: number })[] = []
  for (const type of tagTypes) {
    const counts = new Map<string, number>()
    for (const { tagGroups } of items) {
      for (const name of tagGroups[type]) counts.set(name, (counts.get(name) || 0) + 1)
    }
    for (const [value, count] of [...counts].sort((a, b) => b[1] - a[1]))
      values.push({ type, value, count })
  }
  return values
}
