import type { Filter } from './rank.ts'

// Keep the filter button and the server in agreement about implicit feed defaults.
export function browseMode(f: Filter) {
  const view = f.view ?? 'home'
  const feed = !f.source && !f.query && ['home', 'discover', 'quiet'].includes(view)
  const currentOnly = !f.resume && (f.unread || feed || (view === 'media' && !f.query && !f.source))
  const hideRead = currentOnly ? f.unread || f.hideRead !== false : !!f.hideRead
  return { feed, currentOnly, hideRead }
}
