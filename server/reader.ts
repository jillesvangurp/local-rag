import { resolvePublication } from './publication-range.ts'
import { lengthNames, tagTypes } from './tag-types.ts'
import { languageFilter, localeFilter } from './locale.ts'
import { z } from 'zod'
import { buckets } from './editorial.ts'
import { run } from './db.ts'
import { fields } from './editor.ts'
import { newsSections, shelves } from './genre.ts'
import {
  aggregateStories,
  card,
  categories,
  current,
  done,
  explorePredicates,
  search,
  views,
} from './rank.ts'

const id = z.number().int().positive()
export const readerScope = z.union([z.literal('all'), z.literal('starred'), z.enum(shelves), id])
export type ReaderScope = z.infer<typeof readerScope>
const period = z.number().int().nonnegative()
const name = z.string().trim().min(1).max(64)
const tagList = z
  .array(
    z.union([
      name,
      z
        .strictObject({
          type: z.enum(tagTypes),
          value: name,
        })
        .refine((tag) => {
          if (tag.type === 'language') return languageFilter.safeParse(tag.value).success
          if (tag.type === 'locale') return localeFilter.safeParse(tag.value).success
          if (tag.type === 'publisher') return /^[1-9]\d*$/.test(tag.value)
          if (tag.type === 'length') return Object.hasOwn(lengthNames, tag.value)
          return true
        }, 'Invalid tag value'),
    ]),
  )
  .max(30)
  .optional()
  .describe(
    'Plain tag names or typed tags. Source matches subscription labels, publisher uses the source ID as a string, language matches the source language across regions (en), locale accepts en or en-GB, length is long, short or unknown.',
  )
const priority = z
  .number()
  .int()
  .min(1)
  .max(5)
  .describe('1 highlights only, 5 every item. Use 5 only when explicitly requested.')
const scores = z.partialRecord(z.enum(fields), z.number().min(0).max(100))
const language = z.string().regex(/^[a-z]{2,3}$/)
export const exploreOptions = z.strictObject({
  thread: id.optional(),
  language: language.optional(),
  minSeconds: period.optional(),
  maxSeconds: period.optional(),
  resume: z.boolean().optional(),
  annotated: z.boolean().optional(),
  minScores: scores.optional(),
  maxScores: scores.optional(),
  view: z.enum(views).optional(),
  minPriority: priority.optional(),
  query: z.string().trim().max(250).optional(),
  topic: z.string().trim().min(1).max(100).optional(),
  category: z.enum(categories).exclude(['auto']).optional(),
  section: z.enum([...newsSections, 'nonlocal', 'general']).optional(),
  area: z.string().trim().min(1).max(100).optional(),
  locale: localeFilter.optional(),
  publishedHours: id.max(2160).optional(),
  publicationRange: z
    .object({
      from: period.optional(),
      until: period.optional(),
      fromAgoMs: z.number().int().optional(),
      untilAgoMs: z.number().int().optional(),
    })
    .optional(),
  readPriority: z.enum(buckets).optional(),
  minReadPriority: z.enum(buckets).optional(),
  hideRead: z.boolean().optional(),
  since: period.optional(),
  before: period.optional(),
  tags: tagList,
  excludeTags: tagList,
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
async function selection(scope: ReaderScope, filter: ReaderFilter, through: number, charts: boolean) {
  const now = Date.now()
  filter = resolvePublication(filter, now)
  const { matchesBase, matchesTime, matchesPriority } = explorePredicates(filter)
  const unread: Record<number, number> = {}
  const filtered = Object.values(filter).some((value) => (Array.isArray(value) ? value.length : !!value))
  const matching: Record<number, number> | undefined = filtered ? {} : undefined
  let starredUnread = 0
  const rows: Item[] = []
  const timeline: Item[] = []
  const priorities: Item[] = []
  const eligible = (item: Item) =>
    item.id <= through && item.publisher.active && matchesBase(item) && !(filter.hideRead && done(item))
  const { items } = current()
  // Apply the saved constraints before the search engine limits its results.
  const pool = filter.query
    ? items.filter(
        (item) => eligible(item) && matches(scope, item) && matchesTime(item) && matchesPriority(item),
      )
    : items
  const hits = filter.query && pool.length ? await search(filter.query, pool) : undefined
  for (const item of pool) {
    if (hits ? !hits.has(item.id) : !eligible(item)) continue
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
    facets: charts ? aggregateStories(rows, filter, now, timeline, priorities) : undefined,
  }
}

// Freeze relative dates for pagination and Mark all as read. Keep the library's
// publication order and individual posts without any ranking or expiry rules.
export async function readerStream({
  scope,
  before,
  limit,
  filter = {},
  through = current().latestStory,
}: z.infer<typeof readerOptions>) {
  const { rows, counts, facets } = await selection(scope, filter, through, !before)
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

export async function markReaderRead({ scope, through, filter }: z.infer<typeof markReaderOptions>) {
  const { aliases } = current()
  const { rows } = await selection(scope, filter, through, false)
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
  const { counts, facets } = await selection(scope, filter, through, true)
  return { marked: [...marked], counts, facets }
}
