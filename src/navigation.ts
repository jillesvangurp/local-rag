import { useLayoutEffect } from 'react'
import type { Filter } from './client.ts'
import { pages, type Place } from './desk.tsx'

export type Destination = { filter: Filter; place?: Place; story?: number }
type Entry = Destination & { depth: number; scroll: number }

export function readEntry(): Entry {
  if (history.state?.reader) return history.state.reader
  const filter: Filter = { view: 'home', minPriority: Number(localStorage.getItem('minimum')) || 1 }
  if (location.hash === '#all') filter.view = 'all'
  let place: Place | undefined
  if (location.hash.startsWith('#clip=')) place = { page: pages[4][0] }
  if (location.hash === '#sync') place = { page: 'Sync dashboard' }
  if (location.hash === '#news-map') place = { page: 'News Map' }
  if (location.hash === '#shared') place = { page: 'Shared links' }
  return { filter, place, depth: 0, scroll: 0 }
}

function address({ filter, place }: Destination) {
  let hash = !place && filter.view === 'all' && !filter.source && !filter.query ? '#all' : ''
  if (place?.page === 'Sync dashboard') return '#sync'
  if (place?.page === 'News Map') hash = '#news-map'
  if (place?.page === 'Shared links') hash = '#shared'
  if (place?.page === pages[4][0] && location.hash.startsWith('#clip=')) hash = location.hash
  return location.pathname + location.search + hash
}

export function replaceEntry(entry: Entry) {
  history.replaceState({ reader: entry }, '')
  return entry
}

export function pushEntry(from: Entry, to: Destination): Entry {
  // Browser Back steps through articles. The reader's Back to list skips the whole run.
  const next = { ...to, depth: to.story ? from.depth + 1 : 0, scroll: 0 }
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
