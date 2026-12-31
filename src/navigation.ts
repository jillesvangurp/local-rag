import { useLayoutEffect } from 'react'
import type { Filter } from './client.ts'
import type { ReaderScope, ReaderFilter } from '../server/reader.ts'
import type { Place } from './desk.tsx'

export type Layout = 'reader' | 'full' | 'compact' | 'grid'
export type Destination = {
  filter: Filter
  place?: Place
  story?: number
  starred?: boolean
  queryId?: number
}
type Entry = Destination & { depth: number; scroll: number }

export function preferredLayout(): Layout {
  const previous = history.state?.reader
  if (
    previous?.place?.page === 'Rag Reader' ||
    previous?.place?.page === 'Google Reader' ||
    (!previous && location.hash === '#reader')
  )
    return 'reader'
  const view = localStorage.getItem('storyLayout')
  if (view === 'full' || view === 'compact' || view === 'grid' || view === 'reader') return view
  // Existing list users get Reader. Keep explicit grid and compact preferences.
  if (localStorage.getItem('allCards') === 'true') return 'grid'
  return localStorage.getItem('view') === 'compact' ? 'compact' : 'reader'
}

export function readerDestination(scope: ReaderScope, filter: ReaderFilter): Destination {
  return {
    starred: scope === 'starred' || undefined,
    filter: {
      view: 'all',
      ...filter,
      source: typeof scope === 'number' ? scope : undefined,
      shelf: typeof scope === 'string' && scope !== 'all' && scope !== 'starred' ? scope : undefined,
    },
  }
}

export function readEntry(): Entry {
  const previous = history.state?.reader
  if (previous) {
    const entry: Entry = previous
    const legacy = previous.place
    if (legacy?.page === 'Google Reader' || legacy?.page === 'Rag Reader')
      return {
        ...entry,
        ...readerDestination(legacy.scope ?? 'all', legacy.explore ?? {}),
        place: undefined,
        queryId: legacy.id,
      }
    // Older tabs can restore a retired view on reload or Back.
    const view = String(entry.filter.view)
    if (['queue', 'saved', 'skipped'].includes(view)) {
      const filter: Filter = { ...entry.filter, view: 'all' }
      if (view === 'queue' && (filter.source || filter.shelf)) filter.unread = true
      return { ...entry, filter }
    }
    return entry
  }
  const filter: Filter = { view: 'all', minPriority: Number(localStorage.getItem('minimum')) || 1 }
  let place: Place | undefined
  if (location.hash === '#sync') place = { page: 'Sync dashboard' }
  if (location.hash === '#news-map') place = { page: 'News Map' }
  if (location.hash === '#reader') return { filter: { view: 'all' }, depth: 0, scroll: 0 }
  if (location.hash === '#shared') place = { page: 'Shared links' }
  return { filter, place, depth: 0, scroll: 0 }
}

function address({ filter, place }: Destination) {
  let hash =
    !place && filter.view === 'all' && !filter.source && !filter.shelf && !filter.query ? '#all' : ''
  if (place?.page === 'Sync dashboard') return '#sync'
  if (place?.page === 'News Map') hash = '#news-map'
  if (place?.page === 'Shared links') hash = '#shared'
  return location.pathname + location.search + hash
}

export function replaceEntry(entry: Entry) {
  history.replaceState({ reader: entry }, '')
  return entry
}

export function pushEntry(from: Entry, to: Destination): Entry {
  // Browser Back steps through articles. The reader's Back to list skips the whole run.
  const next: Entry = { ...to, depth: to.story ? from.depth + 1 : 0, scroll: 0 }
  const same =
    from.starred === next.starred &&
    from.queryId === next.queryId &&
    from.story === to.story &&
    JSON.stringify(from.place) === JSON.stringify(to.place) &&
    JSON.stringify(from.filter) === JSON.stringify(to.filter)
  if (same) return from
  replaceEntry({ ...from, scroll: window.scrollY })
  history.pushState({ reader: next }, '', address(next))
  return next
}

export function useReaderScroll(entry: Entry) {
  useLayoutEffect(() => {
    history.scrollRestoration = 'manual'
    if (!history.state?.reader) replaceEntry(entry)
    // A native Back/Forward gesture doesn't pass through pushEntry.
    const remember = () => replaceEntry({ ...entry, scroll: window.scrollY })
    window.addEventListener('scrollend', remember)
    return () => window.removeEventListener('scrollend', remember)
  }, [entry])

  useLayoutEffect(() => {
    window.scrollTo(0, entry.scroll)
    if (window.scrollY + 1 >= entry.scroll) return
    // Scrolling to the current bottom also triggers the next page of a long feed.
    const observer = new ResizeObserver(restore)
    function restore() {
      window.scrollTo(0, entry.scroll)
      if (window.scrollY + 1 >= entry.scroll) observer.disconnect()
    }
    observer.observe(document.getElementById('root')!)
    const stop = () => observer.disconnect()
    window.addEventListener('wheel', stop)
    window.addEventListener('touchmove', stop)
    return () => {
      observer.disconnect()
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchmove', stop)
    }
  }, [entry])
}
