import { compileRules, normalize, storedConfig } from './source-rules.ts'
import { correctVote } from './votes.ts'
import { source, story, one, run } from './db.ts'
export { normalize }
export const sharedTag = 'shared'
export function isShared(item: { tags: string }) {
  return JSON.parse(item.tags).includes(sharedTag)
}
export { shelf, shelves } from './genre.ts'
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
  const log = one<{ id: number }>(
    'select max(id) id from decision_log where story=? and fingerprint=? and version=?',
    id,
    row.fingerprint,
    row.genre_version,
  )
  if (log?.id) correctVote(log.id, 'tag:' + tag, action === 'add' ? 'yes' : 'no')
  const publisher = source(row.source)!
  const { apply } = compileRules(storedConfig(publisher))
  return { tags: apply({ ...row, overrides: edits }, row.tags).tags }
}
