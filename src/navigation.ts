import { useLayoutEffect } from 'react'
import type { Filter } from './client.ts'
import type { Place } from './desk.tsx'

export const readerName = 'Rag Reader'
export type Destination = { filter: Filter; place?: Place; story?: number }
type Entry = Destination & { depth: number; scroll: number; readerDepth?: number }

export function readEntry(): Entry {
  const entry: Entry | undefined = history.state?.reader
  if (entry) {
    if (entry.place?.page === 'Google Reader')
      return { ...entry, place: { ...entry.place, page: readerName } }
    // Older tabs can restore a retired view on reload or Back.
    const view = String(entry.filter.view)
    if (['queue', 'saved', 'skipped'].includes(view)) {
      const filter: Filter = { ...entry.filter, view: 'all' }
      if (view === 'queue' && (filter.source || filter.shelf)) filter.unread = true
      return { ...entry, filter }
    }
    return entry
  }
  const filter: Filter = { view: 'home', minPriority: Number(localStorage.getItem('minimum')) || 1 }
  if (location.hash === '#all') filter.view = 'all'
  let place: Place | undefined
  if (location.hash === '#sync') place = { page: 'Sync dashboard' }
  if (location.hash === '#news-map') place = { page: 'News Map' }
  if (location.hash === '#reader') place = { page: readerName, scope: 'all' }
  if (location.hash === '#shared') place = { page: 'Shared links' }
  return { filter, place, depth: 0, scroll: 0 }
}

function address({ filter, place }: Destination) {
  let hash =
    !place && filter.view === 'all' && !filter.source && !filter.shelf && !filter.query ? '#all' : ''
  if (place?.page === 'Sync dashboard') return '#sync'
  if (place?.page === 'News Map') hash = '#news-map'
  if (place?.page === readerName) hash = '#reader'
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
  // Exit Reader returns through folder changes to the view that launched it.
  // A tab opened directly at #reader has no such history entry.
  if (to.place?.page === readerName) {
    if (from.place?.page !== readerName) next.readerDepth = 1
    else if (from.readerDepth) next.readerDepth = from.readerDepth + 1
  }
  const same =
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
