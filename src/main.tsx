import { savedPublication } from '../server/publication-range.ts'
import type { Tag, TypedTag } from '../server/tag-types.ts'
import type { ReaderScope, markReaderRead } from '../server/reader.ts'
import { asReaderQuery, browseMode, firstPage, hasStoryFilters } from '../server/browse-mode.ts'
import { Rules, type OpenRules } from './rules.tsx'
import {
  SavedQueries,
  QueryBriefing,
  QueryForm,
  queryKey,
  viewNames,
  type Query,
} from './saved-queries.tsx'
import { StoryExplorer } from './explorer.tsx'
import { Areas, NewsFilters, NewspaperPage, SocialPosts, useNewspaper } from './news.tsx'
import { DiscoverSources } from './discover.tsx'
import {
  readerDestination,
  type Layout,
  preferredLayout,
  pushEntry,
  readEntry,
  replaceEntry,
  useReaderScroll,
  type Destination,
} from './navigation.ts'
import { SharedLinks } from './shared.tsx'
import { DeskPage, pages, ExtraFilters, DiscoverMore, type Nav, type Place } from './desk.tsx'
import { ArticleExtras, Player, clock } from './article.tsx'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ListFilter,
  MapPin,
  Link2,
  Map as MapIcon,
  Sparkles,
  Search,
  Plus,
  Menu,
  Newspaper,
  Compass,
  Star,
  Wrench,
  Settings2,
  Settings,
  Check,
  ArrowLeft,
  ArrowUpRight,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Rows3,
  List,
  LayoutList,
  LayoutGrid,
  Activity,
  Layers,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  LoaderCircle,
  Hash,
  X,
  CheckCheck,
  PlayCircle,
  Globe2,
  ScrollText,
  PenLine,
  Headphones,
  MessagesSquare,
  Clapperboard,
  BookOpen,
} from 'lucide-react'
import '@fontsource-variable/inter'
import '@fontsource-variable/source-serif-4'
import './style.css'
import './design.css'
import {
  useReaderShortcuts,
  ReaderList,
  readerKeys,
  unreadCount,
  matchesReaderFilters,
  updateReaderCounts,
  type ReaderPage,
} from './reader.tsx'
import {
  groups,
  Theme,
  LocaleFilter,
  localeSelection,
  TagFilter,
  TagEditor,
  changeTag,
  tagLabel,
  typeLabels,
} from './controls.tsx'
import { Research, Tldr } from './research.tsx'
import {
  type Filter,
  type Card,
  type Library,
  type Page,
  type Article,
  request,
  tool,
  types,
  newsSections,
  storyAge,
} from './client.ts'
import { SyncControls, SourceRefresh } from './refresh.tsx'
import {
  Chat,
  Dialog,
  Logo,
  Settings as Preferences,
  Follow,
  Sources,
  Priority,
  SourceGroup,
} from './panels.tsx'
function MapLoadError() {
  return (
    <div className="empty" role="alert">
      <MapIcon />
      <p>News Map couldn’t load. Reload the reader to try again.</p>
      <button className="outline" onClick={() => location.reload()}>
        <RefreshCw />
        Reload reader
      </button>
    </div>
  )
}
// An open tab can still request the previous build's map bundle. Reloading
// fetches the current asset URLs and clears the browser's failed import.
const SyncDashboard = lazy(() => import('./sync-dashboard.tsx'))
const NewsMap = lazy(() => import('./news-map.tsx').catch(() => ({ default: MapLoadError })))
const classIcons = [Globe2, PenLine, MessagesSquare, ScrollText, Clapperboard, Headphones]
const date = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
function Photo({ s, grid = false }: { s: Card; grid?: boolean }) {
  const [failed, bad] = useState(false)
  if (!s.image || failed) {
    if (!grid) return null
    return (
      <div className="source-cover" aria-hidden="true">
        <Logo id={s.source} name={s.name} kind={s.kind} />
      </div>
    )
  }
  return (
    <div className="photo">
      <img
        alt={s.imageAlts?.[0] || ''}
        src={'/image/' + s.id + (s.imageAlts ? '/thumb' : '')}
        loading="lazy"
        onError={() => bad(true)}
      />
      {s.imageAlts && s.imageAlts.length > 1 && <span>{s.imageAlts.length} images</span>}
      {s.media && <PlayCircle />}
    </div>
  )
}
const readingLabels = { lead: 'Read first', read: 'Read', skim: 'Skim', avoid: 'Low interest' }
function Byline({ s }: { s: Card }) {
  const published =
    s.publication === 'pending' || s.publication === 'arrival'
      ? 'Publication date unknown'
      : s.publication === 'time'
        ? 'Published ' + new Date(s.published).toLocaleString()
        : (s.publication === 'updated' ? 'Updated ' : 'Published ') +
          new Date(s.published).toLocaleDateString()
  return (
    <div className="by">
      <Logo id={s.source} name={s.name} kind={s.kind} />
      <b>
        {s.category === 'social' && s.author && !['Mastodon', 'Bluesky'].includes(s.kind)
          ? s.author + ' · '
          : ''}
        {s.name}
      </b>
      <span className={'rank rank' + s.priority} title={'Source priority ' + s.priority + ' of 5'}>
        {s.priority}
      </span>
      <span>·</span>
      <time title={published + (s.arrived ? ' · Fetched ' + new Date(s.arrived).toLocaleString() : '')}>
        {storyAge(s)}
      </time>
      {s.visited && <span>· Firefox</span>}
      {s.read && !s.visited && <Check aria-label="Already read" size={14} />}
    </div>
  )
}
function storyTags(s: Card, compact: boolean): TypedTag[] {
  const groups = s.tagGroups
  const result: TypedTag[] = [
    { type: 'language', value: groups.language[0] },
    { type: 'locale', value: s.locale },
  ]
  if (groups.length[0] !== 'unknown') result.push({ type: 'length', value: groups.length[0] })
  for (const name of groups.source.slice(0, compact ? 1 : 2))
    result.push({ type: 'source', value: name })
  for (const name of groups.keyword.slice(0, compact ? 2 : 4))
    result.push({ type: 'keyword', value: name })
  return result
}
// The query determines ordering and pagination. All layouts share its results.
function readerQuery({ filter, place, starred }: Destination) {
  if (place || filter.view !== 'all' || filter.oldest) return
  const query = asReaderQuery({ mode: 'browse', filter })
  if (starred) query.scope = 'starred'
  return query
}
function App() {
  const [entry, setEntry] = useState(readEntry)
  const { filter, place, story } = entry
  const [layout, setLayout] = useState(preferredLayout)
  const stream = readerQuery(entry)
  const readerScope = entry.starred ? 'starred' : (filter.source ?? filter.shelf ?? 'all')
  const readerMode = !place && layout === 'reader'
  const chronologicalList = !!stream
  const browseFilter = useMemo(() => {
    if (chronologicalList) return
    const f = entry.starred
      ? changeTag(filter, { type: 'keyword', value: 'starred' }, 'include')
      : filter
    return f.hideRead && (f.source || f.shelf) && !f.resume ? { ...f, unread: true } : f
  }, [chronologicalList, entry.starred, filter])
  const readerKey = JSON.stringify(stream)
  function selectStream(scope: ReaderScope) {
    // All stories leaves a search or topic. Moving between sources keeps Explore filters.
    if (
      scope === 'all' &&
      (readerScope === 'all' || filter.query || filter.topic || filter.thread || place)
    )
      return go({ view: 'all' })
    const applied =
      !place && filter.view === 'all'
        ? asReaderQuery({ mode: 'browse', filter }).filter
        : { minPriority: filter.minPriority }
    navigate(readerDestination(scope, applied))
  }
  useReaderScroll(entry)
  const tail = useRef<HTMLDivElement>(null)
  const [lib, library] = useState<Library>()
  const [page, show] = useState<
    Page & { counts?: ReaderPage['counts']; offset: number; fallback?: Filter }
  >({
    stories: [],
    more: false,
    offset: 0,
  })
  const [query, search] = useState(place ? '' : filter.query || '')
  const [latestStory, setLatestStory] = useState<number>()
  const [feedRevision, refreshViews] = useState(0)
  const [loading, busy] = useState(true)
  const showReader = readerMode && (loading || !!lib?.total)
  const [marking, setMarking] = useState(false)
  const [paging, setPaging] = useState<'idle' | 'loading' | 'error'>('idle')
  const [msg, toast] = useState('')
  const [error, warn] = useState('')
  const [question, prefill] = useState('')
  const [chat, talk] = useState(false)
  const [dialog, modal] = useState('')
  const [ruleTarget, targetRules] = useState<{ source?: number; review: boolean }>({ review: false })
  const openRules: OpenRules = (source, review = false) => {
    targetRules({ source, review })
    popup('rules')
  }
  const [url, setUrl] = useState('')
  const [expanded, expand] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem('readerFolders') ?? '[]'),
  )
  function toggleGroup(group: string) {
    const next = expanded.includes(group) ? expanded.filter((g) => g !== group) : [...expanded, group]
    expand(next)
    localStorage.setItem('readerFolders', JSON.stringify(next))
  }
  const sidebar = useReaderShortcuts(readerMode && !story && !dialog && !chat)
  const [sourceQuery, findSource] = useState('')
  const [side, toggle] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [current, focusStory] = useState<Card>()
  const [article, read] = useState<Article>()
  const [refreshing, spin] = useState(false)
  const allStories =
    !place && !entry.starred && filter.view === 'all' && !filter.query && !filter.source && !filter.shelf
  const grid = layout === 'grid'
  const compact = layout === 'compact'
  function switchLayout(next: Layout) {
    localStorage.setItem('storyLayout', next)
    setLayout(next)
  }
  const [revision, reload] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const navigationVersion = useRef(0)
  const selected = lib?.sources.find((s) => s.id === filter.source)
  const home = filter.view === 'home' && !filter.topic && !filter.source && !filter.query
  const paper = place?.page === 'Newspaper'
  const mapping = place?.page === 'News Map'
  const shared = place?.page === 'Shared links'
  const discovering = place?.page === 'Discover'
  const [mapStories, mapOrder] = useState<{ id: number }[]>([])
  const manageAreas = () => popup('areas')
  const currentQuery: Query | undefined = stream
    ? { ...stream }
    : !place && browseFilter
      ? { mode: 'browse', filter: browseFilter }
      : undefined
  if (currentQuery && page.facets)
    currentQuery.filter = savedPublication(currentQuery.filter, page.facets.now)
  const currentKey = currentQuery && queryKey(currentQuery)
  const openedQuery = stream && lib?.savedQueries.find((q) => q.id === entry.queryId)
  const activeQuery =
    openedQuery && queryKey(asReaderQuery(openedQuery.state)) === currentKey
      ? openedQuery
      : currentKey
        ? lib?.savedQueries.find((q) => queryKey(q.state) === currentKey)
        : undefined
  const dialogQuery =
    dialog === 'savedQuery' || dialog === 'queryBrief'
      ? lib?.savedQueries.find((q) => q.id === Number(url))
      : undefined
  const saveQuery = () => popup('savedQuery')
  const briefButton = activeQuery && (
    <button
      className="ai-trigger"
      aria-label={'TL;DR for ' + activeQuery.name}
      onClick={() => popup('queryBrief', String(activeQuery.id))}
    >
      <Sparkles /> TL;DR
    </button>
  )
  const title =
    place?.page ||
    activeQuery?.name ||
    (entry.starred && 'Starred items') ||
    selected?.name ||
    filter.shelf ||
    (filter.query ? 'Search results' : filter.area || filter.topic || viewNames[filter.view ?? 'all'])
  const issue = useNewspaper(paper, filter.minPriority, lib?.areas)
  const stories = page.counts
    ? page.stories.filter((s) => matchesReaderFilters(s, readerScope, page.counts))
    : page.stories
  const sequence = mapping ? mapStories : paper ? issue.stories : stories
  const index = sequence.findIndex((s) => s.id === current?.id)
  const update = () => reload((r) => r + 1)
  function display(next: typeof entry, card?: Card) {
    navigationVersion.current++
    const nextStream = readerQuery(next)
    if (
      !next.place &&
      (JSON.stringify(nextStream) !== readerKey || (!nextStream && next.filter !== filter))
    )
      busy(true)
    setEntry(next)
    read((old) => (old?.id === next.story ? old : undefined))
    focusStory((old) => card ?? (old?.id === next.story ? old : undefined))
    search(next.place ? '' : next.filter.query || '')
    warn('')
    toggle(false)
    modal('')
    talk(false)
  }
  useEffect(() => {
    function restore() {
      const next = readEntry()
      display(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [readerKey, filter])
  function navigate(to: Destination, card?: Card) {
    const next = pushEntry(entry, to)
    display(next, card)
    if (next === entry) window.scrollTo(0, 0)
  }
  function visit(place: Place) {
    navigate({ filter, place })
  }
  const navigation: Nav = {
    visit,
    go,
    open,
    update: (item) => {
      if (item) focusStory((prev) => (prev?.id === item.id ? item : prev))
      update()
    },
    follow: (url) => popup('follow', url),
  }
  function refine(f: Filter) {
    go(f, entry.starred)
  }
  function go(f: Filter, starred?: boolean) {
    const minimum = f.minPriority ?? filter.minPriority ?? 1
    localStorage.setItem('minimum', String(minimum))
    navigate({ filter: { ...f, minPriority: minimum }, starred })
  }
  function filterBy(tag: Tag, exclude = false) {
    const base = current
      ? {
          view: 'all' as const,
          tags: filter.tags,
          excludeTags: filter.excludeTags,
          locale: filter.locale,
          minPriority: 1,
        }
      : filter
    go(changeTag(base, tag, exclude ? 'exclude' : 'include'))
  }
  function popup(name: string, value = '') {
    warn('')
    modal(name)
    setUrl(value)
    toggle(false)
  }
  useEffect(() => {
    let active = true
    busy(true)
    setPaging('idle')
    const first = browseFilter
      ? firstPage(browseFilter, (f) => tool<Page>('browse', { ...f, aggregate: f.view !== 'history' }))
      : tool<ReaderPage>('reader_stream', { scope: readerScope, filter: stream?.filter })
    Promise.all([tool<Library>('library', { limit: 5000 }), first])
      .then(([l, p]) => {
        if (active) {
          library(l)
          setLatestStory(l.latestStory)
          show({ ...p, offset: p.stories.length })
        }
      })
      .catch((e) => {
        if (active) {
          show({ stories: [], more: false, offset: 0 })
          warn(e.message)
        }
      })
      .finally(() => {
        if (active) busy(false)
      })
    return () => {
      active = false
    }
  }, [browseFilter, readerKey, revision])
  const pagingFailed = paging === 'error'
  useEffect(() => {
    if (place || story || loading || marking || pagingFailed || !page.more || !tail.current) return
    let active = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!active || !entry.isIntersecting) return
        observer.disconnect()
        setPaging('loading')
        const last = page.stories.at(-1)
        const load =
          stream && last
            ? tool<ReaderPage>('reader_stream', {
                scope: readerScope,
                filter: page.counts?.filter,
                through: page.counts?.through,
                before: { published: last.published, id: last.id },
              })
            : tool<Page>('browse', { ...(page.fallback ?? browseFilter), offset: page.offset })
        load
          .then((next) => {
            if (!active) return
            show((old) => {
              // Rankings can shift between requests. Count all results but render each story once.
              const seen = new Set(old.stories.map((story) => story.id))
              return {
                ...old,
                stories: [...old.stories, ...next.stories.filter((story) => !seen.has(story.id))],
                offset: old.offset + next.stories.length,
                more: next.more && next.stories.length > 0,
              }
            })
            setPaging('idle')
          })
          .catch(() => {
            if (active) setPaging('error')
          })
      },
      { rootMargin: '0px 0px 500px' },
    )
    observer.observe(tail.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [
    browseFilter,
    readerKey,
    revision,
    place,
    story,
    loading,
    marking,
    pagingFailed,
    page.more,
    page.offset,
    page.fallback,
  ])
  useEffect(() => {
    document.addEventListener('daybook-history', update)
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (chat) talk(false)
        else if (!dialog) {
          if (side) toggle(false)
          else if (story) back()
        }
        return
      }
      if (
        chat ||
        dialog ||
        e.metaKey ||
        e.ctrlKey ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)
      )
        return
      if (e.key === '/') {
        e.preventDefault()
        searchRef.current?.focus()
      }
      if (e.key === '?') popup('keys')
      if (place || (readerMode && !story)) return
      if (current && e.key === 'u') void act(current, 'unread')
      if (current && e.key === 'l') void act(current, 'like', true)
      if (current && e.key === 'o') window.open(current.url, '_blank', 'noopener,noreferrer')
      if (e.key === 'j' && sequence[index + 1]) open(sequence[index + 1].id)
      if (e.key === 'k' && index > 0) open(sequence[index - 1].id)
    }
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('keydown', keyboard)
      document.removeEventListener('daybook-history', update)
    }
  })
  useEffect(() => {
    const t = setTimeout(() => toast(''), 3300)
    return () => clearTimeout(t)
  }, [msg])
  useEffect(() => {
    if (!story) return
    let active = true
    tool<Article>('article', { id: story })
      .then((a) => {
        if (active) {
          read(a)
          focusStory((old) =>
            old?.id === a.id
              ? {
                  ...old,
                  preview: a.preview,
                  minutes: a.minutes,
                  tagGroups: { ...old.tagGroups, length: a.tagGroups.length },
                }
              : a,
          )
        }
      })
      .catch((e) => {
        if (active) warn(e.message)
      })
    return () => {
      active = false
    }
  }, [story])
  async function change(name: string, args: object) {
    try {
      warn('')
      const res = await tool<{ name?: string; added?: number; errors?: string[] }>(name, args)
      if (dialog !== 'sources') modal('')
      if (name === 'follow') {
        toast('Following ' + res.name + ' · ' + res.added + ' stories')
        go({ view: 'all' })
      } else toast('Library updated')
      if (name === 'topic' && filter.topic) go({ view: 'all' })
      if (paper && name === 'edit_source' && ('newsSection' in args || 'shelf' in args)) issue.reload()
      update()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function markAll(pending: Promise<void>[]) {
    if (!readerScope || !page.counts || marking) return
    const version = navigationVersion.current
    setMarking(true)
    warn('')
    try {
      await Promise.all(pending)
      const result = await request<Awaited<ReturnType<typeof markReaderRead>>>('reader/mark-read', {
        scope: readerScope,
        through: page.counts.through,
        filter: page.counts.filter,
      })
      if (version !== navigationVersion.current) {
        update()
        return
      }
      const ids = new Set(result.marked)
      show((p) => ({
        ...p,
        counts: result.counts,
        facets: result.facets,
        stories: p.stories.map((s) => (ids.has(s.id) ? { ...s, read: true, unread: false } : s)),
      }))
      toast(`Marked ${ids.size.toLocaleString()} ${ids.size === 1 ? 'item' : 'items'} as read`)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setMarking(false)
    }
  }
  function updateCard(id: number, patch: Partial<Card>) {
    show((p) => {
      const previous = p.stories.find((s) => s.id === id)
      if (!previous) return p
      const next = { ...previous, ...patch, group: previous.group, posts: previous.posts }
      return {
        ...p,
        counts: updateReaderCounts(p.counts, previous, next),
        stories: p.stories.map((s) => (s.id === id ? next : s)),
      }
    })
  }
  async function act(s: Card, action: string, stay = false) {
    const version = navigationVersion.current
    try {
      const fresh = await tool<Card>('feedback', { id: s.id, action })
      focusStory((old) =>
        old?.id === s.id ? { ...old, ...fresh, group: old.group, posts: old.posts } : old,
      )
      const refreshCard = (item: Card) =>
        item.id === s.id ? { ...item, ...fresh, group: item.group, posts: item.posts } : item
      if (paper)
        issue.set(
          (value) =>
            value && {
              ...value,
              front: value.front.map(refreshCard),
              page2: value.page2.map(refreshCard),
              local: value.local.map((a) => ({ ...a, stories: a.stories.map(refreshCard) })),
              world: value.world.map(refreshCard),
              technology: value.technology.map(refreshCard),
              other: value.other.map(refreshCard),
            },
        )
      updateCard(s.id, fresh)
      if (action === 'dislike' || action === 'unread' || (action === 'read' && !stay)) {
        if (!stay && story === s.id && version === navigationVersion.current) back()
        else update()
      } else {
        library(await tool<Library>('library', { limit: 5000 }))
      }
      if (!stay)
        toast(
          (
            {
              like: 'More like this',
              dislike: 'Less like this',
              read: 'Marked read',
              unread: 'Marked unread',
              neutral: 'Preference removed',
            } as Record<string, string>
          )[action],
        )
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function open(id: number) {
    const request = ++navigationVersion.current
    talk(false)
    warn('')
    try {
      const s =
        (!mapping && (paper ? issue.stories : page.stories).find((s) => s.id === id)) ||
        article?.related.find((s) => s.id === id) ||
        (await tool<Card>('article', { id, preview: true }))
      if (request !== navigationVersion.current) return
      navigate({ filter, place, story: id, starred: entry.starred, queryId: entry.queryId }, s)
      if (!s.read) void act(s, 'read', true)
    } catch (e) {
      if (request === navigationVersion.current) warn((e as Error).message)
    }
  }
  function back() {
    if (entry.depth && entry.depth < history.length) history.go(-entry.depth)
    // The browser may have evicted the list during a long reading session.
    else {
      display(replaceEntry({ ...entry, story: undefined, depth: 0, scroll: 0 }))
      update()
    }
  }
  function actions(s: Card, detail = false) {
    return (
      <div className="actions">
        <button
          title={s.unread ? 'Mark read' : 'Mark unread'}
          className="icon"
          onClick={() => act(s, s.unread ? 'read' : 'unread')}
        >
          <CheckCheck />
        </button>
        <i />
        <button
          title="More like this"
          className={'icon ' + (s.vote === 1 ? 'on' : '')}
          onClick={() => act(s, s.vote === 1 ? 'neutral' : 'like')}
        >
          <ThumbsUp />
        </button>
        <button
          title="Less like this"
          className={'icon ' + (s.vote === -1 ? 'on' : '')}
          onClick={() => act(s, s.vote === -1 ? 'neutral' : 'dislike')}
        >
          <ThumbsDown />
        </button>
        {detail && (
          <button
            className="outline"
            onClick={() => {
              prefill('')
              talk(true)
            }}
          >
            <Sparkles />
            Ask AI
          </button>
        )}
      </div>
    )
  }
  function storyRow(s: Card, hero = false) {
    return (
      <article className={(hero ? 'hero ' : 'row ') + (s.read ? 'read' : '')} key={s.id}>
        <div
          role="link"
          tabIndex={0}
          className="storyLink"
          onClick={() => open(s.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') open(s.id)
          }}
        >
          {!compact && <Photo s={s} grid={grid} />}
          <div className="copy">
            <Byline s={s} />
            <h2>{s.title}</h2>
            {compact && s.imageAlts && !s.posts.length && (
              <small>{s.imageAlts.length === 1 ? '1 image' : s.imageAlts.length + ' images'}</small>
            )}
            {!compact && s.preview !== s.title && (
              <p>
                {s.category === 'social' && s.preview.startsWith(s.title)
                  ? s.preview.slice(s.title.length)
                  : s.preview}
              </p>
            )}
            <div className="tagline story-tags">
              {storyTags(s, compact).map((tag) => (
                <button
                  key={tag.type + ':' + tag.value}
                  className="token"
                  data-tag={tag.type}
                  title={typeLabels[tag.type]}
                  onKeyDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    filterBy(tag)
                  }}
                >
                  {tagLabel(tag)}
                </button>
              ))}
            </div>
            {!compact && (
              <div className="metadata">
                {s.reason === 'Never miss' ? (
                  <span className="never">
                    <Star size={13} fill="currentColor" />
                    Never miss
                  </span>
                ) : s.group.length ? (
                  <span className="tag">
                    <Layers size={13} />
                    {s.group.length + 1} reports
                  </span>
                ) : s.reason && !['Recent', 'Outside your usual reads'].includes(s.reason) ? (
                  <span className="tag">{s.reason}</span>
                ) : null}
                <span>{types[s.category]}</span>
                <span title="Reading priority">{readingLabels[s.readPriority]}</span>
                {s.coverage?.section === 'local' && (
                  <span
                    className="location"
                    title={s.coverage.via === 'source' ? 'Based on linked publisher' : 'Based on story'}
                  >
                    {s.coverage.areas.join(' · ') || newsSections.local}
                  </span>
                )}
                {s.coverage && s.coverage.section !== 'local' && (
                  <span>{newsSections[s.coverage.section]}</span>
                )}
                {s.language !== 'und' && <span>{s.language.toUpperCase()}</span>}
                {!!s.duration && (
                  <span>
                    {s.position ? 'Resume ' + clock(s.position) + ' / ' : ''}
                    {clock(s.duration)}
                  </span>
                )}
                {s.category !== 'social' && s.reports > 1 && !s.group.length && (
                  <span>{s.reports} reports</span>
                )}
                {s.category === 'article' && <span>· {s.minutes} min read</span>}
              </div>
            )}
          </div>
        </div>
        {actions(s)}
      </article>
    )
  }
  function leftNav() {
    const savedQueries = lib && (
      <SavedQueries
        queries={lib.savedQueries}
        active={activeQuery?.id}
        edit={(id) => popup('savedQuery', String(id))}
        open={(state, id) => {
          const query =
            state.mode === 'browse' && state.filter.view === 'all' && !state.filter.oldest
              ? asReaderQuery(state)
              : state
          // Reopening the active query also refreshes its rolling time window.
          if (query.filter.publicationRange || query.filter.publishedHours) update()
          if (query.mode === 'reader')
            navigate({ ...readerDestination(query.scope, query.filter), queryId: id })
          else if (query.filter.minPriority === undefined) navigate({ filter: query.filter })
          else go(query.filter)
        }}
      />
    )
    const counts = stream ? page.counts : undefined
    const matching = counts?.filter.hideRead ? counts.unread : counts?.matching
    const sources = lib?.sources ?? []
    const allUnread = unreadCount('all', sources, counts)
    const matchingSources = sources.filter((s) => !matching || matching[s.id])
    function scopeLink(scope: ReaderScope) {
      return {
        'data-scope': scope,
        onClick: () => selectStream(scope),
        'aria-current': !place && !activeQuery && readerScope === scope ? ('page' as const) : undefined,
      }
    }
    function storyNavigation() {
      return (
        <nav ref={sidebar}>
          <button
            {...scopeLink('all')}
            aria-label="All stories"
            className={
              allStories && !activeQuery && !filter.area && !filter.topic && !filter.thread
                ? 'active'
                : ''
            }
          >
            <Layers /> All stories
            {!!allUnread && <small>{allUnread}</small>}
          </button>
          <button
            {...scopeLink('starred')}
            aria-label="Starred items"
            className={entry.starred ? 'active' : ''}
          >
            <Star /> Starred items
            {!!counts?.starredUnread && <small>{counts.starredUnread}</small>}
          </button>
          <button className={mapping ? 'active' : ''} onClick={() => visit({ page: 'News Map' })}>
            <MapIcon />
            News Map
          </button>
          {savedQueries}
          <button
            className="sidebar-tools"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(!toolsOpen)}
          >
            <Wrench /> Tools {toolsOpen ? <ChevronDown /> : <ChevronRight />}
          </button>
          {toolsOpen && (
            <>
              <button
                className={discovering ? 'active' : ''}
                onClick={() => visit({ page: 'Discover' })}
              >
                <Compass /> Discover sources
              </button>
              <button className={shared ? 'active' : ''} onClick={() => visit({ page: 'Shared links' })}>
                <Link2 />
                Shared links
              </button>
              <button className={paper ? 'active' : ''} onClick={() => visit({ page: 'Newspaper' })}>
                <Newspaper />
                Newspaper
              </button>
              {pages.map(([label, Icon]) => (
                <button
                  key={label}
                  className={place?.page === label ? 'active' : ''}
                  onClick={() => visit({ page: label })}
                >
                  <Icon />
                  {label}
                </button>
              ))}
              <button
                className={place?.page === 'Sync dashboard' ? 'active' : ''}
                onClick={() => visit({ page: 'Sync dashboard' })}
              >
                <Activity /> Sync dashboard
              </button>
              <button onClick={manageAreas}>
                <MapPin /> Manage areas
              </button>
              <button onClick={() => openRules()}>
                <ListFilter /> Rules
              </button>
            </>
          )}
          <div className="section">
            Topics
            <button title="Track topic" onClick={() => popup('topic')}>
              <Plus />
            </button>
          </div>
          {lib?.topics.map((t) => (
            <button
              className={filter.topic === t.name ? 'active' : ''}
              key={t.name}
              onClick={() => go({ topic: t.name, view: 'home' })}
            >
              <Hash />
              <span>{t.name}</span>
              <small>{t.count || ''}</small>
            </button>
          ))}
          {!lib?.topics.length && (
            <button onClick={() => popup('topic')}>
              <Plus />
              Track a topic
            </button>
          )}
          <div className="section">
            Sources
            <button title="Manage sources" onClick={() => popup('sources')}>
              <Settings2 />
            </button>
          </div>
          <div className="source-search">
            <Search />
            <input
              placeholder="Filter sources"
              aria-label="Filter sources"
              value={sourceQuery}
              onChange={(e) => findSource(e.target.value)}
            />
            {sourceQuery && (
              <button aria-label="Clear source filter" onClick={() => findSource('')}>
                <X />
              </button>
            )}
          </div>
          {sources.length > 0 && !matchingSources.length && <p>No matching sources</p>}
          {groups.map((group, i) => {
            const sources = matchingSources.filter((s) => s.shelf === group)
            const members = sources.filter((s) =>
              [s.name, s.kind, s.url, s.locale, ...s.tags]
                .join(' ')
                .toLowerCase()
                .includes(sourceQuery.toLowerCase()),
            )
            const expandedGroup = expanded.includes(group) || !!sourceQuery
            const Icon = [Newspaper, BookOpen, Clapperboard, MessagesSquare, Globe2][i]
            if (!members.length) return null
            // Searching the sidebar narrows the source list, but the group still opens the full shelf.
            const unread = counts
              ? unreadCount(group, sources, counts)
              : sources.reduce(
                  (sum, s) =>
                    sum + (s.priority >= (filter.minPriority ?? 1) ? (s.shelfUnread ?? s.unread) : 0),
                  0,
                )
            return (
              <div key={group} className="shelf">
                <div
                  className={filter.shelf === group || selected?.shelf === group ? 'selected-group' : ''}
                >
                  <button
                    {...scopeLink(group)}
                    className="group-link"
                    title={`Browse ${group} · ${unread} unread · ${sources.length} ${sources.length === 1 ? 'source' : 'sources'}`}
                  >
                    <Icon />
                    {group}
                    <small>{unread || ''}</small>
                  </button>
                  <button
                    aria-expanded={expandedGroup}
                    aria-label={'Toggle ' + group + ' sources'}
                    disabled={!!sourceQuery}
                    onClick={() => toggleGroup(group)}
                  >
                    <ChevronDown />
                  </button>
                </div>
                {expandedGroup &&
                  members.map((s) => (
                    <button
                      key={s.id}
                      {...scopeLink(s.id)}
                      className={selected?.id === s.id ? 'active' : ''}
                      title={s.name}
                    >
                      <Logo id={s.id} name={s.name} kind={s.kind} />
                      <span className={counts?.unread[s.id] ? 'gr-unread' : ''}>{s.name}</span>
                      <small>{s.error ? '!' : (counts ? counts.unread[s.id] : s.unread) || ''}</small>
                    </button>
                  ))}
              </div>
            )
          })}
          <button onClick={() => popup('follow')}>
            <Plus />
            Add source
          </button>
        </nav>
      )
    }
    return (
      <aside className={'sidebar ' + (side ? 'visible' : '')}>
        <div className="brand-row">
          <button className="brand" onClick={() => go({ view: 'all' })}>
            <img alt="" src="/mark.svg" />
            Local Rag
          </button>
          <Theme />
        </div>
        {storyNavigation()}
        <button className="settings" onClick={() => popup('settings')}>
          <Settings />
          Settings
          <span className={lib?.ai.chat ? 'online' : ''} />
        </button>
      </aside>
    )
  }
  const feedTail = page.more && (
    <div ref={tail} className="feed-tail" role="status">
      {paging === 'loading' && (
        <>
          <LoaderCircle className="spin" /> Loading stories…
        </>
      )}
      {pagingFailed && (
        <>
          Couldn’t load stories.
          <button className="outline" onClick={() => setPaging('idle')}>
            Retry
          </button>
        </>
      )}
    </div>
  )
  function content() {
    if (current)
      return (
        <div className="reading-grid">
          <div className="reader">
            <div className="toolbar">
              <button onClick={back}>
                <ArrowLeft />
                Back to {title}
              </button>
              <div className="inline">
                <button
                  className="icon"
                  aria-label="Previous story"
                  disabled={index <= 0}
                  onClick={() => open(sequence[index - 1].id)}
                >
                  <ChevronLeft />
                </button>
                <button
                  className="icon"
                  aria-label="Next story"
                  disabled={index < 0 || index >= sequence.length - 1}
                  onClick={() => open(sequence[index + 1].id)}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
            <div className="toolbar">
              <Byline
                s={{
                  ...current,
                  priority:
                    lib?.sources.find((s) => s.id === current.source)?.priority ?? current.priority,
                }}
              />
            </div>
            <h1>{current.title}</h1>
            <div className="toolbar">
              {actions(current, true)}
              <a target="_blank" rel="noreferrer" href={current.url}>
                Original
                <ArrowUpRight />
              </a>
            </div>

            {current.media && ['video', 'podcast'].includes(current.category) && (
              <Player key={'player-' + current.id} item={current} />
            )}
            {current.media && !['video', 'podcast'].includes(current.category) && (
              <a href={current.media} target="_blank" rel="noreferrer">
                <PlayCircle />
                Open media
              </a>
            )}
            {current.imageAlts && (
              <div className="post-images">
                {current.imageAlts.map((alt, i) => {
                  const src = '/image/' + current.id + (i ? '/' + i : '')
                  return (
                    <a
                      href={src}
                      key={src}
                      target="_blank"
                      rel="noreferrer"
                      title="Open full-size image"
                    >
                      <img alt={alt || 'Image ' + (i + 1)} src={src} loading={i ? 'lazy' : 'eager'} />
                    </a>
                  )
                })}
              </div>
            )}
            <button
              className="jump"
              onClick={() => document.getElementById('research')?.scrollIntoView()}
            >
              Tags &amp; AI research ↓
            </button>
            <Tldr id={current.id} key={'tldr-' + current.id} />
            <ArticleExtras item={current} nav={navigation} key={'extras-' + current.id} />
            {!current.imageAlts && <Photo s={current} key={current.id} />}
            <SocialPosts item={current} open={open} />
            {!!current.group.length && (
              <div className="inline wrap">
                Also covered by{' '}
                {current.group.map((id, i) => (
                  <button className="outline" key={id} onClick={() => open(id)}>
                    Report {i + 2}
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
            )}
            {article ? (
              <>
                {!article.extracted && current.kind !== 'Bluesky' && (
                  <p className="note">Feed excerpt · Open the original for the full story.</p>
                )}
                <div className="body">{article.text}</div>
              </>
            ) : (
              <LoaderCircle className="spin" />
            )}
          </div>
          {lib && (
            <Research
              key={current.id}
              entityPage={(name) => visit({ page: pages[2][0], name })}
              item={current}
              article={article}
              lib={lib}
              open={open}
              go={go}
              filterBy={filterBy}
              change={change}
              askQuestion={(q) => {
                prefill(q)
                talk(true)
              }}
              follow={(url) => popup('follow', url)}
              edit={(tags, keywords, negatedTags) => {
                focusStory((old) =>
                  old?.id === current.id
                    ? {
                        ...old,
                        tags,
                        negatedTags: negatedTags ?? old.negatedTags,
                        tagGroups: {
                          ...old.tagGroups,
                          keyword: keywords ?? tags.filter((t) => !old.tagGroups.source.includes(t)),
                          source: (
                            lib.sources.find((s) => s.id === old.source)?.manualTags ??
                            old.tagGroups.source
                          ).filter((t) => tags.includes(t)),
                        },
                      }
                    : old,
                )
                update()
              }}
            />
          )}
        </div>
      )
    if (story)
      return (
        <div className="reader">
          <button onClick={back}>
            <ArrowLeft />
            Back to {title}
          </button>
          {!error && <LoaderCircle className="spin" />}
        </div>
      )
    if (mapping) return null
    if (place?.page === 'Sync dashboard')
      return (
        <Suspense fallback={<LoaderCircle className="spin" />}>
          <SyncDashboard
            revision={revision}
            refreshing={refreshing}
            manage={(name) => popup('sources', name)}
            go={go}
          />
        </Suspense>
      )
    if (shared) return <SharedLinks revision={revision} />
    if (paper) return <NewspaperPage issue={issue} open={open} manage={manageAreas} />
    if (discovering)
      return (
        <>
          <div className="heading">
            <h1>Discover sources</h1>
          </div>
          <DiscoverSources nav={navigation} revision={revision} />
          <DiscoverMore nav={navigation} />
        </>
      )
    if (place && lib)
      return (
        <DeskPage
          key={feedRevision + place.page + (place.name || '') + (place.id || '')}
          place={place}
          lib={lib}
          nav={navigation}
        />
      )
    const neverMiss = filter.view === 'quiet'
    const { hideRead } = browseMode(filter)
    const needsSources = neverMiss && !lib?.sources.some((s) => s.priority === 5)
    const chronological = !!filter.source || ['all', 'media'].includes(filter.view || '')
    const order = filter.oldest ? 'oldest' : filter.latest || chronological ? 'latest' : 'rank'
    return (
      <>
        <div className="heading">
          <h1>{title}</h1>
          {briefButton}
          {home && <time>{date}</time>}
          {filter.topic && (
            <button
              className="outline"
              onClick={() => change('topic', { name: filter.topic, action: 'remove' })}
            >
              Untrack
            </button>
          )}
          {filter.query && (
            <button
              className="outline"
              onClick={() => change('topic', { name: filter.query, action: 'track' })}
            >
              <Plus />
              Track topic
            </button>
          )}
        </div>
        {selected && (
          <details className="source-options" key={selected.id}>
            <summary>Source settings &amp; tags</summary>
            <DiscoverMore nav={navigation} source={selected.id} />
            <SourceRefresh
              change={change}
              source={selected}
              key={selected.id}
              refreshing={refreshing}
              reload={update}
            />
            <div className="inline wrap sourcefilter">
              <button onClick={() => popup('sources', selected.name)}>Manage</button>
              <button onClick={() => openRules(selected.id)}>
                <ListFilter />
                Rules{selected.ruleCount ? ' (' + selected.ruleCount + ')' : ''}
              </button>
              <button onClick={() => openRules(selected.id, true)}>
                <Sparkles />
                Review rules with AI
              </button>
              <SourceGroup source={selected} change={change} />
              <Priority source={selected} key={selected.id} change={change} />
            </div>
            {!!selected.articleTags.length && (
              <div className="tagline source-topics">
                <small>From articles</small>
                {selected.articleTags.map(({ name, count }) => (
                  <button
                    key={name}
                    className="token"
                    data-tag="keyword"
                    title={'Show all matching articles from ' + selected.name}
                    onClick={() =>
                      go({ source: selected.id, view: 'all', tags: [{ type: 'keyword', value: name }] })
                    }
                  >
                    #{name} · {count}
                  </button>
                ))}
              </div>
            )}
            <TagEditor
              key={'source' + selected.id}
              target="source"
              id={selected.id}
              tags={selected.manualTags}
              negated={selected.negatedTags}
              onChange={update}
              filterBy={filterBy}
            />
          </details>
        )}
        <div className="filters">
          <div className="tabs">
            {[['', 'All'], ...Object.entries(types)].map(([key, label], i) => {
              const Icon = classIcons[i - 1]
              return (
                <button
                  key={key}
                  aria-pressed={(filter.category || '') === key}
                  className={(filter.category || '') === key ? 'chosen' : ''}
                  onClick={() =>
                    refine({
                      ...filter,
                      category: (key || undefined) as Filter['category'],
                      section: undefined,
                      area: undefined,
                    })
                  }
                >
                  {Icon && <Icon />}
                  {label}
                </button>
              )
            })}
          </div>
          <div className="sort">
            {neverMiss ? (
              <span className="fixed-priority">
                {!loading && page.fallback ? 'All priorities' : 'Priority 5 only'}
              </span>
            ) : (
              <label className={(filter.minPriority || 1) > 1 ? 'minimum active' : 'minimum'}>
                <span>
                  {(filter.minPriority || 1) > 1
                    ? 'Source ' + filter.minPriority + (filter.minPriority === 5 ? ' only' : '+')
                    : 'All source priorities'}
                  <ChevronDown />
                </span>
                <select
                  aria-label="Minimum source priority"
                  value={filter.minPriority || 1}
                  onChange={(e) => refine({ ...filter, minPriority: +e.target.value })}
                >
                  <option value="1">All source priorities</option>
                  <option value="2">2 and up</option>
                  <option value="3">3 and up</option>
                  <option value="4">4 and up</option>
                  <option value="5">5 only</option>
                </select>
              </label>
            )}
            {filter.view !== 'history' && !filter.query && (
              <label>
                <span>
                  {order === 'latest' ? 'Newest' : order === 'oldest' ? 'Oldest' : 'Top picks'}
                  <ChevronDown />
                </span>
                <select
                  aria-label="Sort stories"
                  value={order}
                  onChange={(e) =>
                    refine({
                      ...filter,
                      latest: e.target.value === 'latest',
                      oldest: e.target.value === 'oldest',
                    })
                  }
                >
                  {!chronological && <option value="rank">Top picks</option>}
                  <option value="latest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            )}
            <div className="switch" role="group" aria-label="Story layout">
              {(
                [
                  ['reader', 'Reader view', List],
                  ['full', 'Story view', LayoutList],
                  ['compact', 'Compact view', Rows3],
                  ['grid', 'Grid view', LayoutGrid],
                ] as const
              ).map(([value, name, Icon]) => {
                const chosen = value === layout
                return (
                  <button
                    key={value}
                    title={name}
                    aria-label={name}
                    aria-pressed={chosen}
                    className={chosen ? 'chosen' : ''}
                    onClick={() => switchLayout(value)}
                  >
                    <Icon />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        {lib && filter.category === 'news' && (
          <NewsFilters areas={lib.areas} filter={filter} go={refine} manage={manageAreas} />
        )}
        {filter.view !== 'history' ? (
          <StoryExplorer
            archive={filter.view === 'all'}
            saveQuery={saveQuery}
            library={lib}
            exploreAll={
              allStories && !filter.topic && !filter.thread && !filter.area
                ? undefined
                : () => go({ view: 'all', minPriority: 1 })
            }
            facets={page.facets}
            filter={filter}
            go={refine}
            loading={loading}
          />
        ) : (
          lib && (
            <>
              <LocaleFilter
                sources={lib.sources}
                value={filter.locale}
                change={(locale) =>
                  go(
                    locale
                      ? changeTag(filter, localeSelection(locale), 'include')
                      : { ...filter, locale },
                  )
                }
              />
              <TagFilter
                saveQuery={saveQuery}
                filter={filter}
                library={lib}
                tags={lib.tagCounts}
                go={refine}
              />
            </>
          )
        )}
        <ExtraFilters key={JSON.stringify(filter)} filter={filter} go={refine} />
        {showReader ? null : loading ? (
          <div className="empty">
            <LoaderCircle className="spin" />
          </div>
        ) : !stories.length ? (
          <div className="empty">
            <BookOpen size={36} />
            <h2>
              {!lib?.total
                ? 'Start your reading list'
                : allStories
                  ? 'No results'
                  : needsSources
                    ? 'Choose your must-reads'
                    : !hideRead ||
                        hasStoryFilters(filter) ||
                        filter.query ||
                        (!neverMiss && (filter.minPriority || 1) > 1)
                      ? 'No results'
                      : 'You’re caught up'}
            </h2>
            {needsSources ? (
              <>
                <p>Set a source to 5 to see every unread item here.</p>
                <button className="outline" onClick={() => popup('sources')}>
                  Manage sources
                </button>
              </>
            ) : neverMiss && lib?.quiet ? (
              <button className="outline" onClick={() => go({ view: 'quiet' })}>
                Show all {lib.quiet} unread
              </button>
            ) : allStories && lib?.total ? (
              <button className="outline" onClick={() => go({ view: 'all', minPriority: 1 })}>
                Clear all filters
              </button>
            ) : !neverMiss && (filter.minPriority || 1) > 1 ? (
              <button className="outline" onClick={() => go({ ...filter, minPriority: 1 })}>
                Show all priorities
              </button>
            ) : filter.category && lib?.total ? (
              <button
                className="outline"
                onClick={() =>
                  go({ ...filter, category: undefined, section: undefined, area: undefined })
                }
              >
                Show all types
              </button>
            ) : !lib?.total ? (
              <>
                <p>Follow a website, feed, Mastodon profile or YouTube channel.</p>
                <button className="primary" onClick={() => popup('follow')}>
                  <Plus />
                  Add source
                </button>
              </>
            ) : (
              <button className="outline" onClick={() => go({ view: 'all' })}>
                Browse all stories
              </button>
            )}
          </div>
        ) : (
          <div className={grid ? 'story-grid' : compact ? 'compact' : ''}>
            {page.fallback && (
              <div className="priority-fallback inline wrap" role="status">
                <span>No matches at priority 5. Showing matching stories from For you.</span>
                {!!lib?.quiet && (
                  <button onClick={() => go({ view: 'quiet' })}>
                    Show all {lib.quiet} in Never miss
                  </button>
                )}
              </div>
            )}
            {stories.map((s, i) => {
              const row = storyRow(s, home && !compact && !grid && i === 0 && s.image)
              return s.posts.length ? (
                <div key={s.id}>
                  {row}
                  <SocialPosts item={s} open={open} />
                </div>
              ) : (
                row
              )
            })}
          </div>
        )}
      </>
    )
  }
  return (
    <>
      {side && <div className="scrim" onClick={() => toggle(false)} />}
      {leftNav()}
      <main className={!place && !story ? 'story-list' : ''}>
        <div className="top">
          <button className="mobile icon" title="Menu" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault()
              if (query.trim().toLowerCase() === '#shared') {
                search('')
                return visit({ page: 'Shared links' })
              }
              go({ view: 'all', query: query.trim() || undefined })
            }}
          >
            <Search />
            <input
              placeholder="Search stories, topics, sources…"
              aria-label="Search stories"
              value={query}
              ref={searchRef}
              onChange={(e) => search(e.target.value)}
            />
            {query ? (
              <button type="button" onClick={() => go({ view: 'all' })}>
                <X />
              </button>
            ) : (
              <kbd title="Press / to search, ? for keyboard shortcuts">/</kbd>
            )}
          </form>
          <div className="tools">
            <SyncControls
              dashboard={() => visit({ page: 'Sync dashboard' })}
              since={latestStory}
              reload={(manual) => {
                update()
                if (!story || manual) {
                  refreshViews((n) => n + 1)
                  if (paper) issue.reload()
                }
              }}
              onRunning={spin}
            />
            <button
              className="icon add-source"
              title="Add source"
              onClick={() => popup('follow')}
              aria-label="Add source"
            >
              <Plus />
            </button>
            <button
              className="primary"
              aria-label="Ask AI"
              disabled={!!story && !current}
              onClick={() => {
                prefill('')
                talk(true)
              }}
            >
              <Sparkles />
              <span>Ask AI</span>
            </button>
          </div>
        </div>
        <div className="content">
          {error && !dialog && <p className="error">{error}</p>}
          {mapping && lib && (
            <div hidden={!!story}>
              <Suspense fallback={<LoaderCircle className="spin" />}>
                <NewsMap
                  minPriority={filter.minPriority}
                  areas={JSON.stringify([lib.areas, feedRevision])}
                  reading={current}
                  open={(id, reports) => {
                    mapOrder(reports)
                    void open(id)
                  }}
                />
              </Suspense>
            </div>
          )}
          {content()}
          {!place && (loading || !!lib?.total) && (
            <div hidden={!!story || !readerMode}>
              <ReaderList
                key={readerKey ?? JSON.stringify(filter)}
                visible={readerMode}
                title={title}
                scope={readerScope}
                sources={lib?.sources ?? []}
                counts={page.counts}
                stories={page.stories}
                loading={loading}
                enabled={readerMode && !story && !dialog && !chat && !side}
                open={open}
                select={selectStream}
                change={updateCard}
                refreshCharts={({ counts, facets }) => show((p) => ({ ...p, counts, facets }))}
                markAll={markAll}
                marking={marking}
                warn={warn}
                help={() => popup('keys')}
              />
            </div>
          )}
          {!place && !story && !loading && feedTail}
        </div>
      </main>
      <Chat
        visible={chat}
        model={lib?.ai.chatModel}
        initial={question}
        item={current}
        close={() => talk(false)}
        open={open}
        reload={update}
      />
      {dialog && (
        <Dialog
          title={
            (
              {
                keys: 'Keyboard shortcuts',
                follow: 'Add source',
                rules: 'Rules',
                sources: 'Manage sources',
                settings: 'Settings',
                topic: 'Track a topic',
                savedQuery: dialogQuery ? 'Edit saved query' : 'Save query',
                queryBrief: 'TL;DR · ' + (dialogQuery?.name ?? 'Saved query'),
                areas: 'Local news areas',
              } as Record<string, string>
            )[dialog]
          }
          close={() => popup('')}
          wide={dialog === 'sources' || dialog === 'rules' || dialog === 'queryBrief'}
        >
          {dialog === 'keys' && (
            <div className="desk">
              {Object.entries(
                readerMode && !story
                  ? readerKeys
                  : {
                      '/': 'Search',
                      'j / k': 'Next / previous story',
                      u: 'Mark unread',
                      l: 'More like this',
                      o: 'Open original',
                      Escape: 'Go back',
                      '?': 'Show shortcuts',
                    },
              ).map(([k, label]) => (
                <p key={k}>
                  <kbd>{k}</kbd> · {label}
                </p>
              ))}
            </div>
          )}
          {dialog === 'follow' && <Follow submit={change} url={url} />}
          {dialog === 'rules' && lib && (
            <Rules
              sources={lib.sources}
              initial={ruleTarget.source}
              review={ruleTarget.review}
              saved={() => {
                update()
                refreshViews((n) => n + 1)
                if (paper) issue.reload()
              }}
            />
          )}
          {dialog === 'sources' && lib && (
            <Sources
              rules={openRules}
              lib={lib}
              refreshing={refreshing}
              reload={update}
              initial={url}
              add={() => popup('follow')}
              change={change}
            />
          )}
          {dialog === 'settings' && lib && <Preferences lib={lib} reload={update} />}
          {dialog === 'areas' && lib && (
            <Areas
              lib={lib}
              changed={(removed) => {
                if (removed && removed === filter.area) {
                  const next = { ...filter, area: undefined, section: undefined }
                  setEntry(replaceEntry({ ...entry, filter: next, scroll: window.scrollY }))
                }
                update()
              }}
            />
          )}
          {dialog === 'queryBrief' && <QueryBriefing key={url} id={Number(url)} reader={!!stream} />}
          {dialog === 'savedQuery' && lib && (
            <QueryForm
              saved={dialogQuery}
              current={currentQuery}
              sources={lib.sources}
              change={change}
            />
          )}
          {dialog === 'topic' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void change('topic', {
                  name: new FormData(e.currentTarget).get('name'),
                  action: 'track',
                })
              }}
            >
              <label>
                Topic, person or organization
                <input
                  name="name"
                  placeholder="e.g. Open source software"
                  autoFocus
                  required
                  maxLength={100}
                />
              </label>
              <p>
                Local Rag uses keywords and local embeddings to find relevant stories across your
                sources.
              </p>
              <button className="primary">
                <Plus />
                Track topic
              </button>
            </form>
          )}
          {error && <p className="error">{error}</p>}
        </Dialog>
      )}
      {msg && !dialog && (
        <div className="toast" role="status">
          {msg}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
