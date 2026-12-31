import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Keyboard,
  LoaderCircle,
  Mail,
  Star,
} from 'lucide-react'
import { tagName, type Tag } from '../server/tag-types.ts'
import type { readerStream, ReaderScope } from '../server/reader.ts'
import { type Card, type Article, type Publisher, tool, storyAge } from './client.ts'
import { useLoad } from './desk.tsx'
import { Player } from './article.tsx'
import './reader.css'

export type ReaderPage = Awaited<ReturnType<typeof readerStream>>
type StreamProps = {
  scope: ReaderScope
  sources: Publisher[]
  counts: ReaderPage['counts']
  select: (scope: ReaderScope) => void
}

const starFilter = (t: Tag) =>
  tagName(t) === 'starred' && (typeof t === 'string' || t.type === 'keyword')
const starred = (item: Card) => item.tags.includes('starred')
// Local read/star edits must affect every layout, including pages already fetched.
export function matchesReaderFilters(item: Card, scope: ReaderScope, counts: ReaderPage['counts']) {
  if (counts?.filter.hideRead && !item.unread) return false
  if ((scope === 'starred' || counts?.filter.tags?.some(starFilter)) && !starred(item)) return false
  return !counts?.filter.excludeTags?.some(starFilter) || !starred(item)
}
export function updateReaderCounts(counts: ReaderPage['counts'], old: Card, next: Card) {
  if (!counts) return
  const delta = Number(next.unread) - Number(old.unread)
  const unread = {
    ...counts.unread,
    [old.source]: Math.max(0, (counts.unread[old.source] ?? 0) + delta),
  }
  const starredUnread =
    counts.starredUnread + Number(next.unread && starred(next)) - Number(old.unread && starred(old))
  return { ...counts, unread, starredUnread }
}
export function readerScopeLabel(scope: ReaderScope, sources: Publisher[]) {
  if (scope === 'all') return 'All stories'
  if (scope === 'starred') return 'Starred items'
  if (typeof scope === 'number') return sources.find((s) => s.id === scope)?.name ?? 'Subscription'
  return scope
}
export function unreadCount(scope: ReaderScope, sources: Publisher[], counts: ReaderPage['counts']) {
  if (!counts) return 0
  if (scope === 'starred') return counts.starredUnread
  if (typeof scope === 'number') return counts.unread[scope] ?? 0
  return sources.reduce(
    (n, s) => n + (scope === 'all' || s.shelf === scope ? (counts.unread[s.id] ?? 0) : 0),
    0,
  )
}
export function useReaderShortcuts(enabled: boolean) {
  const tree = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!enabled) return
    function key(e: KeyboardEvent) {
      const nav = tree.current
      if (
        !nav?.offsetWidth ||
        !e.shiftKey ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')
      )
        return
      const shortcut = e.key.toLowerCase()
      const links = Array.from(nav.querySelectorAll<HTMLButtonElement>('[data-scope]'))
      const active =
        links.find((button) => button === document.activeElement) ??
        links.find((button) => button.hasAttribute('aria-current')) ??
        links[0]
      if (!active) return
      if (shortcut === 'n' || shortcut === 'p') {
        links[links.indexOf(active) + (shortcut === 'n' ? 1 : -1)]?.focus()
      } else if (shortcut === 'x') {
        active.closest('.shelf')?.querySelector<HTMLButtonElement>('[aria-expanded]')?.click()
      } else if (shortcut === 'o') active.click()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [enabled])
  return tree
}

export const readerKeys = {
  'j / k': 'Open next / previous item',
  'n / p': 'Scan next / previous headline',
  'o / Enter': 'Expand or collapse item',
  'Shift+n / p': 'Select next / previous subscription or folder',
  'Shift+x': 'Expand or collapse selected folder',
  'Shift+o': 'Open selected subscription or folder',
  'Shift+a': 'Mark all as read in the current list',
  m: 'Toggle read / unread',
  s: 'Toggle star',
  v: 'Open original',
  Escape: 'Collapse item',
  '/': 'Search the library',
  '?': 'Show shortcuts',
}

function InlineArticle({
  item,
  select,
  open,
  mark,
}: {
  item: Card
  select: StreamProps['select']
  open: () => void
  mark: () => void
}) {
  const { value, status } = useLoad<Article>('article', { id: item.id })
  return (
    <div className="gr-article">
      <a className="gr-title" href={item.url} target="_blank" rel="noreferrer">
        {item.title} <ArrowUpRight />
      </a>
      <div className="gr-byline">
        From <button onClick={() => select(item.source)}>{item.name}</button>
        {item.author && item.author !== item.name && ' by ' + item.author}
        {' · '}
        {storyAge(item)}
      </div>
      {item.media && ['podcast', 'video'].includes(item.category) && <Player item={item} />}
      {item.image &&
        (item.imageAlts ?? ['']).map((alt, i) => (
          <img key={i} loading="lazy" src={'/image/' + item.id + (i ? '/' + i : '')} alt={alt} />
        ))}
      <div className="gr-text">{value?.text || item.preview}</div>
      {status}
      {value && !value.extracted && item.category !== 'social' && (
        <a href={item.url} target="_blank" rel="noreferrer">
          Read full story at {item.name} <ArrowUpRight />
        </a>
      )}
      <div className="gr-actions">
        {!item.unread && <button onClick={mark}>Mark as unread</button>}
        <button onClick={open}>
          <BookOpen /> Open article view
        </button>
        <a href={item.url} target="_blank" rel="noreferrer">
          Original <ArrowUpRight />
        </a>
      </div>
    </div>
  )
}

export function ReaderList({
  visible,
  title,
  sources,
  scope,
  counts,
  select,
  stories: loaded,
  loading,
  enabled,
  change,
  refreshCharts,
  markAll,
  marking,
  warn,
  open,
  help,
}: StreamProps & {
  visible: boolean
  title: string
  stories: Card[]
  loading: boolean
  enabled: boolean
  change: (id: number, patch: Partial<Card>) => void
  refreshCharts: (page: ReaderPage) => void
  markAll: (pending: Promise<void>[]) => void
  marking: boolean
  warn: (message: string) => void
  open: (id: number) => void
  help: () => void
}) {
  const [selected, setSelected] = useState<number>()
  const [expanded, setExpanded] = useState<number>()
  // The expanded item stays available until the reader closes it.
  const stories = loaded.filter((s) => s.id === expanded || matchesReaderFilters(s, scope, counts))
  const jump = useRef(false)
  const index = stories.findIndex((s) => s.id === selected)
  const count = unreadCount(scope, sources, counts)
  const pending = useRef(new Map<number, Promise<void>>())

  // Recount the filtered archive after edits without replacing the open
  // article or losing pages already fetched. Coalesce rapid keyboard edits.
  const [recount, setRecount] = useState(false)
  useEffect(() => {
    if (!recount || !counts || marking || loading) return
    let active = true
    const timer = setTimeout(async () => {
      await Promise.all(pending.current.values())
      if (!active) return
      try {
        const summary = await tool<ReaderPage>('reader_stream', {
          scope,
          filter: counts.filter,
          through: counts.through,
          limit: 1,
        })
        if (active) refreshCharts(summary)
      } catch (e) {
        if (active) warn((e as Error).message)
      } finally {
        if (active) setRecount(false)
      }
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [recount, counts, marking, loading])

  const [confirming, setConfirming] = useState(false)
  const prompt = useRef<HTMLDivElement>(null)
  const markButton = useRef<HTMLButtonElement>(null)
  function confirmMarkAll() {
    if (count && !loading && !marking) setConfirming(true)
  }
  function cancelMarkAll() {
    setConfirming(false)
    requestAnimationFrame(() => markButton.current?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    if (!confirming) return
    if (!enabled || loading || !count) {
      setConfirming(false)
      return
    }
    function outside(e: Event) {
      if (!prompt.current?.contains(e.target as Node)) setConfirming(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [confirming, enabled, loading, count])

  // Keep rapid read/unread toggles in order, even while the body is loading.
  function edit(item: Card, star = false) {
    const { id, unread, tags } = item
    if (star || counts?.filter.hideRead) setRecount(true)
    const add = !starred(item)
    change(
      id,
      star
        ? { tags: add ? [...tags, 'starred'] : tags.filter((t) => t !== 'starred') }
        : { unread: !unread, read: unread },
    )
    const queue = pending.current
    const save = (queue.get(id) ?? Promise.resolve())
      .then(async () => {
        if (star)
          await tool('tag', { id, target: 'story', name: 'starred', action: add ? 'add' : 'remove' })
        else await tool('feedback', { id, action: unread ? 'read' : 'unread' })
      })
      .catch((e) => {
        change(id, star ? { tags } : { unread, read: item.read })
        warn(e.message)
      })
      .finally(() => {
        if (queue.get(id) === save) queue.delete(id)
      })
    queue.set(id, save)
  }
  function choose(item: Card, expand: boolean) {
    jump.current = true
    setSelected(item.id)
    setExpanded(expand ? item.id : undefined)
    if (expand && item.unread) edit(item)
  }
  function step(direction: number, expand = true) {
    const next = stories[index + direction]
    if (next) choose(next, expand)
  }
  useLayoutEffect(() => {
    if (!jump.current) return
    jump.current = false
    const row = document.getElementById('headline-' + selected)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: expanded ? 'start' : 'nearest' })
  }, [selected, expanded])
  useEffect(() => {
    if (!enabled || loading || marking) return
    function key(e: KeyboardEvent) {
      if (confirming) {
        if (e.key === 'Escape') {
          e.preventDefault()
          cancelMarkAll()
        }
        return
      }
      const target = e.target as HTMLElement
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        target.closest('input, textarea, select, [contenteditable], video, audio')
      )
        return
      if (e.shiftKey) {
        if (e.key.toLowerCase() === 'a' && !e.repeat) {
          e.preventDefault()
          confirmMarkAll()
        }
        return
      }
      const item = stories[Math.max(index, 0)]
      if (!item) return
      switch (e.key) {
        case 'j':
        case 'n':
          step(1, e.key === 'j')
          break
        case 'k':
        case 'p':
          step(-1, e.key === 'k')
          break
        case 'Enter':
          if (target.closest('button,a')) return
          choose(item, expanded !== item.id)
          break
        case 'o':
          choose(item, expanded !== item.id)
          break
        case 'Escape':
          if (expanded) choose(item, false)
          break
        case 'm':
          edit(item)
          break
        case 's':
          edit(item, true)
          break
        case 'v':
          window.open(item.url, '_blank', 'noopener,noreferrer')
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  if (!visible && !expanded) return null
  return (
    <div className="gr-list">
      <div className="gr-bar">
        {confirming ? (
          <div className="gr-confirm" role="group" aria-labelledby="gr-confirm-text" ref={prompt}>
            <p id="gr-confirm-text">
              Mark{' '}
              <strong>
                {count.toLocaleString()} {counts?.matching ? 'matching ' : ''}
                {count === 1 ? 'item' : 'items'}
              </strong>{' '}
              in <strong>{title}</strong> as read?
            </p>
            <button onClick={cancelMarkAll}>Cancel</button>
            <button
              autoFocus
              className="gr-accept"
              onClick={() => {
                setConfirming(false)
                markAll([...pending.current.values()])
              }}
            >
              Mark as read
            </button>
          </div>
        ) : (
          <>
            {counts && (
              <>
                <b className="gr-count">{count.toLocaleString()} unread</b>
                <button
                  ref={markButton}
                  className="gr-mark-all"
                  title="Mark all as read (Shift+A)"
                  onClick={confirmMarkAll}
                  disabled={!count || loading || marking}
                >
                  {marking ? 'Marking…' : 'Mark all as read'}
                </button>
              </>
            )}
            <button className="gr-help" title="Keyboard shortcuts (?)" onClick={help}>
              <Keyboard />
            </button>
            <button title="Previous item (k)" disabled={index <= 0} onClick={() => step(-1)}>
              <ChevronUp />
            </button>
            <button title="Next item (j)" disabled={index + 1 >= stories.length} onClick={() => step(1)}>
              <ChevronDown />
            </button>
          </>
        )}
      </div>
      {loading ? (
        <div className="empty">
          <LoaderCircle className="spin" />
        </div>
      ) : (
        !stories.length && (
          <p className="empty">
            {counts?.matching
              ? 'No items match these filters.'
              : scope === 'starred'
                ? 'Star an item to see it here.'
                : 'No items in this subscription yet.'}
          </p>
        )
      )}
      {!loading &&
        stories.map((item) => {
          const isOpen = expanded === item.id
          if (!visible && !isOpen) return null
          const preview = item.preview.startsWith(item.title)
            ? item.preview.slice(item.title.length)
            : item.preview
          const star = starred(item)
          return (
            <article
              key={item.id}
              inert={marking}
              className={
                'gr-row' +
                (item.unread ? ' gr-unread' : '') +
                (item.id === selected ? ' gr-selected' : '')
              }
            >
              <div className="gr-line">
                <button
                  className={star ? 'gr-gold' : ''}
                  title={star ? 'Remove star (s)' : 'Add star (s)'}
                  aria-pressed={star}
                  onClick={() => edit(item, true)}
                >
                  <Star fill={star ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="gr-headline"
                  id={'headline-' + item.id}
                  aria-expanded={isOpen}
                  onClick={() => choose(item, !isOpen)}
                >
                  <span>{item.name}</span>
                  <span>
                    {item.title}
                    {preview && <em> – {preview}</em>}
                  </span>
                  <time title={new Date(item.published).toLocaleString()}>{storyAge(item)}</time>
                </button>
                {!item.unread && (
                  <button
                    className="gr-mark"
                    title="Mark as unread"
                    aria-label="Mark as unread"
                    onClick={() => edit(item)}
                  >
                    <Mail />
                  </button>
                )}
                <a title="Open original (v)" href={item.url} target="_blank" rel="noreferrer">
                  <ArrowUpRight />
                </a>
              </div>
              {isOpen && (
                <InlineArticle
                  item={item}
                  select={select}
                  open={() => open(item.id)}
                  mark={() => edit(item)}
                />
              )}
            </article>
          )
        })}
    </div>
  )
}
