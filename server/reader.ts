import { z } from 'zod'
import { buckets } from './editorial.ts'
import { run } from './db.ts'
import { shelves } from './genre.ts'
import { aggregateStories, card, current, done, explorePredicates } from './rank.ts'

const id = z.number().int().positive()
export const readerScope = z.union([z.literal('all'), z.literal('starred'), z.enum(shelves), id])
export type ReaderScope = z.infer<typeof readerScope>
const period = z.number().int().nonnegative()
export const exploreOptions = z.strictObject({
  publishedHours: id.max(2160).optional(),
  publicationRange: z.object({ from: period.optional(), until: period.optional() }).optional(),
  readPriority: z.enum(buckets).optional(),
  minReadPriority: z.enum(buckets).optional(),
  hideRead: z.boolean().optional(),
  since: period.optional(),
  before: period.optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
  excludeTags: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
})
export type ReaderFilter = z.infer<typeof exploreOptions>
export const readerOptions = z.object({
  filter: exploreOptions.optional(),
  through: id.optional(),
  scope: readerScope.default('all'),
  before: z.object({ published: z.number(), id }).optional(),
  limit: id.max(100).default(60),
})

type Item = ReturnType<typeof current>['items'][number]
const starred = (item: Item) => item.tags.includes('"starred"')
function matches(scope: ReaderScope, item: Item) {
  if (scope === 'starred') return starred(item)
  return scope === 'all' || scope === item.source || scope === item.publisher.shelf
}

// Explore applies across subscriptions. The selected folder or source narrows
// the list and its charts, while the tree keeps all matching subscriptions.
function selection(scope: ReaderScope, filter: ReaderFilter, through: number, charts: boolean) {
  if (filter.publishedHours)
    filter = {
      ...filter,
      since: Date.now() - filter.publishedHours * 3600000,
      publishedHours: undefined,
    }
  const { matchesBase, matchesTime, matchesPriority } = explorePredicates(filter)
  const unread: Record<number, number> = {}
  const filtered = Object.values(filter).some((value) => (Array.isArray(value) ? value.length : !!value))
  const matching: Record<number, number> | undefined = filtered ? {} : undefined
  let starredUnread = 0
  const rows: Item[] = []
  const timeline: Item[] = []
  const priorities: Item[] = []
  for (const item of current().items) {
    if (
      item.id > through ||
      !item.publisher.active ||
      !matchesBase(item) ||
      (filter.hideRead && done(item))
    )
      continue
    const inScope = matches(scope, item)
    const inTime = matchesTime(item)
    const inPriority = matchesPriority(item)
    if (charts && inScope) {
      if (inPriority) timeline.push(item)
      if (inTime) priorities.push(item)
    }
    if (!inTime || !inPriority) continue
    if (inScope) rows.push(item)
    if (!charts) continue
    if (matching) matching[item.source] = (matching[item.source] || 0) + 1
    if (!done(item)) {
      unread[item.source] = (unread[item.source] || 0) + 1
      if (starred(item)) starredUnread++
    }
  }
  return {
    rows,
    counts: charts ? { unread, starredUnread, matching, through, filter } : undefined,
    facets: charts ? aggregateStories(rows, filter, Date.now(), timeline, priorities) : undefined,
  }
}

// Freeze relative dates for pagination and Mark all as read. Keep the library's
// publication order and individual posts without any ranking or expiry rules.
export function readerStream({
  scope,
  before,
  limit,
  filter = {},
  through = current().latestStory,
}: z.infer<typeof readerOptions>) {
  const { rows, counts, facets } = selection(scope, filter, through, !before)
  const start = before
    ? rows.findIndex(
        (s) => s.published < before.published || (s.published === before.published && s.id < before.id),
      )
    : 0
  const stories = start < 0 ? [] : rows.slice(start, start + limit).map((s) => card(s))
  return { stories, more: start >= 0 && start + limit < rows.length, counts, facets }
}

export const markReaderOptions = z.strictObject({
  scope: readerScope,
  through: id,
  filter: exploreOptions,
})

export function markReaderRead({ scope, through, filter }: z.infer<typeof markReaderOptions>) {
  const { aliases } = current()
  const { rows } = selection(scope, filter, through, false)
  const marked = new Set(rows.filter((item) => !done(item)).map((item) => item.id))
  const ids = [...marked]
  for (const [alias, lead] of aliases) if (marked.has(lead)) ids.push(alias)
  if (ids.length) {
    run(
      'update stories set seen=?, ignore_visit=1 where id in (select value from json_each(?))',
      Date.now(),
      JSON.stringify(ids),
    )
  }
  const { counts, facets } = selection(scope, filter, through, true)
  return { marked: [...marked], counts, facets }
}
