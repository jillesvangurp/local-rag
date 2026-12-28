import type { Filter } from './rank.ts'

// Keep the filter button and the server in agreement about implicit feed defaults.
export function browseMode(f: Filter) {
  const view = f.view ?? 'home'
  const feed = !f.source && !f.query && ['home', 'discover', 'quiet'].includes(view)
  const currentOnly = !f.resume && (f.unread || feed || (view === 'media' && !f.query && !f.source))
  const hideRead = currentOnly ? f.unread || f.hideRead !== false : !!f.hideRead
  return { feed, currentOnly, hideRead }
}

export function hasStoryFilters(filter: Filter) {
  return !!(
    filter.category ||
    filter.publishedHours ||
    filter.publicationRange ||
    filter.since ||
    filter.before ||
    filter.minReadPriority ||
    filter.readPriority ||
    filter.tags?.length ||
    filter.excludeTags?.length ||
    filter.locale ||
    filter.language ||
    filter.minSeconds ||
    filter.maxSeconds ||
    filter.minScores ||
    filter.maxScores ||
    filter.resume ||
    filter.annotated
  )
}
export async function firstPage<T extends { stories: unknown[] }>(
  filter: Filter,
  browse: (filter: Filter) => Promise<T>,
): Promise<T & { fallback?: Filter }> {
  const page = await browse(filter)
  if (page.stories.length || filter.view !== 'quiet') return page
  // Leave the unfiltered inbox empty when the reader has caught up.
  if (!hasStoryFilters(filter)) return page
  const fallback: Filter = { ...filter, view: 'home', minPriority: 1 }
  const broader = await browse(fallback)
  return broader.stories.length ? { ...broader, fallback } : page
}
