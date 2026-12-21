import { Areas, NewsFilters, NewspaperPage, SocialPosts, useNewspaper } from './news.tsx'
import { Offline, syncOffline } from './offline.tsx'
import { DeskPage, pages, ExtraFilters, DiscoverMore, type Nav, type Place } from './desk.tsx'
import { ArticleExtras, Player, clock } from './article.tsx'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  MapPin,
  Map as MapIcon,
  Sparkles,
  Search,
  Plus,
  Menu,
  Newspaper,
  Compass,
  Star,
  Bookmark,
  History,
  Settings2,
  Settings,
  Check,
  SkipForward,
  ArrowLeft,
  ArrowUpRight,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Rows3,
  LayoutList,
  Inbox,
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
import { groups, Theme, TagFilter, TagEditor, changeTag } from './controls.tsx'
import { Research, Tldr } from './research.tsx'
import {
  type Filter,
  type Card,
  type Library,
  type Page,
  type Article,
  tool,
  types,
  newsSections,
  age,
} from './client.ts'
import { RefreshAll, SourceRefresh } from './refresh.tsx'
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
const NewsMap = lazy(() => import('./news-map.tsx'))
const nav = [
  ['all', 'All stories', Layers],
  ['home', 'For you', Newspaper],
  ['quiet', 'Never miss', Star],
  ['queue', 'Reading queue', Inbox],
  ['discover', 'Discover', Compass],
  ['saved', 'Saved', Bookmark],
  ['history', 'History', History],
  ['skipped', 'Skipped', SkipForward],
] as const
const classIcons = [Globe2, PenLine, MessagesSquare, ScrollText, Clapperboard, Headphones]
const date = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
type Suggestion = { name: string; url: string; via: string; independent?: boolean }
function Photo({ s }: { s: Card }) {
  const [failed, bad] = useState(false)
  if (!s.image || failed) return null
  return (
    <div className="photo">
      <img alt="" src={'/image/' + s.id} loading="lazy" onError={() => bad(true)} />
      {s.media && <PlayCircle />}
    </div>
  )
}
function Byline({ s }: { s: Card }) {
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
      <time title={new Date(s.published).toLocaleString()}>{age(s.published)}</time>
      {s.visited && <span>· Firefox</span>}
      {s.skipped && <span>· Skipped</span>}
      {s.read && !s.visited && <Check size={14} />}
    </div>
  )
}
async function firstPage(filter: Filter) {
  const page = await tool<Page>('browse', filter)
  if (page.stories.length || filter.view !== 'quiet') return page
  // Leave the unfiltered inbox empty when the reader has caught up.
  const filtered =
    filter.category ||
    filter.tags?.length ||
    filter.excludeTags?.length ||
    filter.language ||
    filter.minSeconds ||
    filter.maxSeconds ||
    filter.minScores ||
    filter.maxScores ||
    filter.resume ||
    filter.annotated
  if (!filtered) return page
  const fallback: Filter = { ...filter, view: 'home', minPriority: 1 }
  const broader = await tool<Page>('browse', fallback)
  return broader.stories.length ? { ...broader, fallback } : page
}

function App() {
  const [offline, disconnected] = useState(false)
  const [place, locate] = useState<Place | undefined>(() =>
    location.hash.startsWith('#clip=')
      ? { page: pages[4][0] }
      : location.hash === '#news-map'
        ? { page: 'News Map' }
        : undefined,
  )
  const tail = useRef<HTMLDivElement>(null)
  const [lib, library] = useState<Library>()
  const [filter, apply] = useState<Filter>({
    view: 'home',
    minPriority: Number(localStorage.getItem('minimum')) || 1,
  })
  const [page, show] = useState<Page & { offset: number; fallback?: Filter }>({
    stories: [],
    more: false,
    offset: 0,
  })
  const [suggestions, suggest] = useState<Suggestion[]>([])
  const [query, search] = useState('')
  const [newCount, setNewCount] = useState(0)
  const [loading, busy] = useState(true)
  const [paging, setPaging] = useState<'idle' | 'loading' | 'error'>('idle')
  const [msg, toast] = useState('')
  const [error, warn] = useState('')
  const [question, prefill] = useState('')
  const [chat, talk] = useState(false)
  const [dialog, modal] = useState('')
  const [url, setUrl] = useState('')
  const [expanded, expand] = useState<string[]>([])
  const [sourceQuery, findSource] = useState('')
  const [side, toggle] = useState(false)
  const [current, focusStory] = useState<Card>()
  const [article, read] = useState<Article>()
  const [refreshing, spin] = useState(false)
  const [compact, layout] = useState(localStorage.getItem('view') === 'compact')
  const [revision, reload] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const listPosition = useRef(0)
  const restore = useRef(false)
  const selected = lib?.sources.find((s) => s.id === filter.source)
  const home = filter.view === 'home' && !filter.topic && !filter.source && !filter.query
  const paper = place?.page === 'Newspaper'
  const mapping = place?.page === 'News Map'
  const [mapStories, mapOrder] = useState<{ id: number }[]>([])
  const manageAreas = () => popup('areas')
  const title =
    place?.page ||
    (filter.query
      ? 'Search results'
      : filter.area ||
        filter.topic ||
        selected?.name ||
        filter.shelf ||
        nav.find(([v]) => v === filter.view)?.[1] ||
        'Stories')
  const issue = useNewspaper(paper, filter.minPriority, lib?.areas)
  const sequence = mapping ? mapStories : paper ? issue.stories : page.stories
  const index = sequence.findIndex((s) => s.id === current?.id)
  const update = () => reload((r) => r + 1)
  function reset() {
    read(undefined)
    focusStory(undefined)
    warn('')
  }
  function visit(p: Place) {
    if (p.page === 'News Map') history.replaceState(null, '', '#news-map')
    else if (location.hash === '#news-map') history.replaceState(null, '', location.pathname)
    reset()
    locate(p)
    toggle(false)
    modal('')
    window.scrollTo(0, 0)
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
  function go(f: Filter) {
    locate(undefined)
    if (location.hash.startsWith('#clip=') || location.hash === '#news-map')
      history.replaceState(null, '', location.pathname)
    restore.current = false
    reset()
    const minimum = f.minPriority ?? filter.minPriority ?? 1
    localStorage.setItem('minimum', String(minimum))
    apply({ ...f, minPriority: minimum })
    search(f.query || '')
    toggle(false)
    window.scrollTo(0, 0)
  }
  function filterBy(tag: string, exclude = false) {
    const base = current
      ? { view: 'all' as const, tags: filter.tags, excludeTags: filter.excludeTags, minPriority: 1 }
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
    Promise.all([
      tool<Library>('library', { limit: 5000 }),
      firstPage(filter),
      filter.view === 'discover' ? tool<Suggestion[]>('discover_sources') : [],
    ])
      .then(([l, p, d]) => {
        if (active) {
          library(l)
          setNewCount(0)
          if (
            filter.view === 'home' &&
            !filter.latest &&
            !filter.oldest &&
            !filter.source &&
            !filter.topic &&
            !filter.query
          ) {
            const idx = p.stories.slice(0, 4).findIndex((s) => s.image)
            if (idx > 0) p.stories.unshift(...p.stories.splice(idx, 1))
          }
          show({ ...p, offset: p.stories.length })
          suggest(d)
        }
      })
      .catch((e) => {
        if (active) {
          show({ stories: [], more: false, offset: 0 })
          if (e instanceof TypeError && !lib) disconnected(true)
          else warn(e.message)
        }
      })
      .finally(() => {
        if (active) busy(false)
      })
    return () => {
      active = false
    }
  }, [filter, revision])
  const pagingFailed = paging === 'error'
  useEffect(() => {
    if (place || current || loading || pagingFailed || !page.more || !tail.current) return
    let active = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!active || !entry.isIntersecting) return
        observer.disconnect()
        setPaging('loading')
        tool<Page>('browse', { ...(page.fallback ?? filter), offset: page.offset })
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
  }, [filter, revision, place, current, loading, pagingFailed, page.more, page.offset, page.fallback])
  useEffect(() => {
    if (!lib) return
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const fresh = await tool<Library>('library', { limit: 5000 }).catch(() => undefined)
      if (fresh) setNewCount(Math.max(0, fresh.total - lib.total))
    }
    const timer = setInterval(check, 60000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [lib?.total])
  useEffect(() => {
    document.addEventListener('daybook-history', update)
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (chat) talk(false)
        else if (!dialog) {
          if (side) toggle(false)
          else if (current) back()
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
      if (place) return
      if (current && e.key === 'x') {
        const next = sequence[index + 1]
        void act(current, 'skip', true).then(() => (next ? open(next.id) : back()))
        return
      }
      if (current && e.key === 'u') void act(current, 'unread')
      if (current && e.key === 'l') void act(current, 'like', true)
      if (current && e.key === 'o') window.open(current.url, '_blank', 'noopener,noreferrer')
      if (e.key === 'j' && sequence[index + 1]) open(sequence[index + 1].id)
      if (e.key === 'k' && index > 0) open(sequence[index - 1].id)
      if (e.key === 's' && current) void act(current, current.saved ? 'unsave' : 'save')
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
    if (!current) return
    let active = true
    tool<Article>('article', { id: current.id })
      .then((a) => {
        if (active) {
          read(a)
          focusStory((old) =>
            old?.id === a.id ? { ...old, preview: a.preview, minutes: a.minutes } : old,
          )
        }
      })
      .catch((e) => {
        if (active) warn(e.message)
      })
    return () => {
      active = false
    }
  }, [current?.id])
  async function change(name: string, args: object) {
    try {
      warn('')
      const res = await tool<{ name?: string; added?: number; errors?: string[] }>(name, args)
      if (dialog !== 'sources') modal('')
      if (name === 'follow') {
        toast('Following ' + res.name + ' · ' + res.added + ' stories')
        go({ view: 'home' })
      } else toast('Library updated')
      if (name === 'topic' && filter.topic) go({ view: 'home' })
      if (paper && name === 'edit_source' && ('newsSection' in args || 'shelf' in args)) issue.reload()
      update()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function act(s: Card, action: string, stay = false) {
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
      show((p) => ({ ...p, stories: p.stories.map(refreshCard) }))
      if (
        action === 'skip' ||
        action === 'dislike' ||
        action === 'unread' ||
        (action === 'read' && !stay) ||
        (action === 'unsave' && filter.view === 'saved')
      ) {
        if (!stay) reset()
        update()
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
              save: 'Saved for later',
              unsave: 'Removed from saved',
              skip: 'Moved to Skipped',
              neutral: 'Preference removed',
            } as Record<string, string>
          )[action],
        )
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function open(id: number) {
    if (!current) listPosition.current = window.scrollY
    talk(false)
    warn('')
    try {
      const s =
        (!mapping && (paper ? issue.stories : page.stories).find((s) => s.id === id)) ||
        article?.related.find((s) => s.id === id) ||
        (await tool<Card>('article', { id, preview: true }))
      if (id !== current?.id) read(undefined)
      focusStory(s)
      window.scrollTo(0, 0)
      if (!s.read) void act(s, 'read', true)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  function back() {
    restore.current = true
    reset()
    update()
  }
  useEffect(() => {
    if (!loading && restore.current && !current) {
      window.scrollTo(0, listPosition.current)
      // A story opened deep in the feed can need several pages to restore its position.
      restore.current = page.more && window.scrollY + 1 < listPosition.current
    }
  }, [loading, page])
  function actions(s: Card, detail = false) {
    return (
      <div className="actions">
        <button
          title={s.saved ? 'Remove bookmark' : 'Save for later'}
          className={'icon ' + (s.saved ? 'on' : '')}
          onClick={() => act(s, s.saved ? 'unsave' : 'save')}
        >
          <Bookmark fill={s.saved ? 'currentColor' : 'none'} />
        </button>
        <button
          title={s.read || s.skipped ? 'Mark unread' : 'Mark read'}
          className="icon"
          onClick={() => act(s, s.read || s.skipped ? 'unread' : 'read')}
        >
          <CheckCheck />
        </button>
        {!s.skipped && (
          <button
            title="Skip without affecting recommendations"
            className="icon"
            onClick={() => act(s, 'skip')}
          >
            <SkipForward />
          </button>
        )}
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
            Ask Qwen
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
          {!compact && <Photo s={s} />}
          <div className="copy">
            <Byline s={s} />
            <h2>{s.title}</h2>
            {!compact && s.preview !== s.title && (
              <p>
                {s.category === 'social' && s.preview.startsWith(s.title)
                  ? s.preview.slice(s.title.length)
                  : s.preview}
              </p>
            )}
            {!!s.tags.length && (
              <div className="tagline story-tags">
                {s.tags.slice(0, compact ? 2 : 4).map((t) => (
                  <button
                    key={t}
                    className="token"
                    onKeyDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      filterBy(t)
                    }}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            )}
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
                {s.coverage?.section === 'local' && (
                  <span
                    className="location"
                    title={s.coverage.via === 'source' ? 'Based on linked publisher' : 'Based on story'}
                  >
                    {s.coverage.areas.join(' · ')}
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
    return (
      <aside className={'sidebar ' + (side ? 'visible' : '')}>
        <div className="brand-row">
          <button className="brand" onClick={() => go({ view: 'home' })}>
            <img alt="" src="/mark.svg" />
            News Agent
          </button>
          <Theme />
        </div>
        <nav>
          {nav.map(([key, label, Icon]) => (
            <button
              key={key}
              className={
                !place &&
                filter.view === key &&
                !filter.area &&
                !filter.shelf &&
                !filter.source &&
                !filter.topic &&
                !filter.query
                  ? 'active'
                  : ''
              }
              onClick={() => go({ view: key })}
            >
              <Icon />
              {label}
              {key === 'quiet' && !!lib?.quiet && <small>{lib.quiet}</small>}
              {key === 'saved' && !!lib?.saved && <small>{lib.saved}</small>}
            </button>
          ))}
          <div className="section">Explore</div>
          <button className={paper ? 'active' : ''} onClick={() => visit({ page: 'Newspaper' })}>
            <Newspaper />
            Newspaper
          </button>
          <button className={mapping ? 'active' : ''} onClick={() => visit({ page: 'News Map' })}>
            <MapIcon />
            News Map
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
          <div className="section">
            Local news
            <button title="Manage areas" onClick={manageAreas}>
              <Plus />
            </button>
          </div>
          {lib?.areas.map(({ name }) => (
            <button
              key={name}
              className={!place && filter.area === name ? 'active' : ''}
              onClick={() => go({ view: 'home', category: 'news', section: 'local', area: name })}
            >
              <MapPin />
              <span>{name}</span>
            </button>
          ))}
          {!lib?.areas.length && (
            <button onClick={manageAreas}>
              <MapPin />
              Add an area
            </button>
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
          {groups.map((group, i) => {
            const members =
              lib?.sources.filter(
                (s) =>
                  s.shelf === group &&
                  [s.name, s.kind, s.url, ...s.tags]
                    .join(' ')
                    .toLowerCase()
                    .includes(sourceQuery.toLowerCase()),
              ) || []
            const expandedGroup = expanded.includes(group) || !!sourceQuery
            const Icon = [Newspaper, BookOpen, Clapperboard, MessagesSquare, Globe2][i]
            if (!members.length) return null
            return (
              <div key={group} className="shelf">
                <div
                  className={filter.shelf === group || selected?.shelf === group ? 'selected-group' : ''}
                >
                  <button
                    className="group-link"
                    title={'Browse ' + group}
                    onClick={() =>
                      go({
                        shelf: group,
                        view: 'queue',
                        category: group === 'News' ? 'news' : undefined,
                      })
                    }
                  >
                    <Icon />
                    {group}
                    <small>{members.length}</small>
                  </button>
                  <button
                    aria-expanded={expandedGroup}
                    aria-label={'Toggle ' + group + ' sources'}
                    onClick={() =>
                      expand(expandedGroup ? expanded.filter((g) => g !== group) : [...expanded, group])
                    }
                  >
                    <ChevronDown />
                  </button>
                </div>
                {expandedGroup &&
                  members.map((s) => (
                    <button
                      key={s.id}
                      className={selected?.id === s.id ? 'active' : ''}
                      onClick={() => go({ source: s.id, view: 'queue' })}
                      title={s.name}
                    >
                      <Logo id={s.id} name={s.name} kind={s.kind} />
                      <span>{s.name}</span>
                      <small>{s.error ? '!' : s.unread || ''}</small>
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
        <button className="settings" onClick={() => popup('settings')}>
          <Settings />
          Settings
          <span className={lib?.ai.chat ? 'online' : ''} />
        </button>
      </aside>
    )
  }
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
            <button
              className="jump"
              onClick={() => document.getElementById('research')?.scrollIntoView()}
            >
              Tags &amp; Qwen research ↓
            </button>
            <Tldr id={current.id} key={'tldr-' + current.id} />
            <ArticleExtras item={current} nav={navigation} key={'extras-' + current.id} />
            <Photo s={current} key={current.id} />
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
                {!article.extracted && (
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
              edit={(tags) => {
                focusStory((old) => (old?.id === current.id ? { ...old, tags } : old))
                update()
              }}
            />
          )}
        </div>
      )
    if (mapping) return null
    if (paper) return <NewspaperPage issue={issue} open={open} manage={manageAreas} />
    if (place && lib)
      return (
        <DeskPage
          key={place.page + (place.name || '') + (place.id || '')}
          place={place}
          lib={lib}
          nav={navigation}
        />
      )
    const neverMiss = filter.view === 'quiet'
    const needsSources = neverMiss && !lib?.sources.some((s) => s.priority === 5)
    const order = filter.latest
      ? 'latest'
      : filter.oldest || filter.view === 'queue'
        ? 'oldest'
        : ['saved', 'all'].includes(filter.view || '')
          ? 'latest'
          : 'rank'
    return (
      <>
        <div className="heading">
          <h1>{title}</h1>
          {home && <time>{date}</time>}
          {filter.topic && (
            <button
              className="outline"
              onClick={() => change('topic', { name: filter.topic, action: 'remove' })}
            >
              Untrack
            </button>
          )}
          {selected && (
            <button
              className="outline"
              onClick={() => {
                if (confirm('Skip all unread stories from ' + selected.name + '?'))
                  void change('edit_source', { id: selected.id, action: 'catch_up' })
              }}
            >
              <CheckCheck />
              Catch up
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
        {filter.view === 'saved' && (
          <div className="desk-controls">
            <button
              className="outline"
              onClick={async () => {
                try {
                  toast('Saved for offline reading · ' + (await syncOffline()) + ' articles')
                } catch (e) {
                  warn(String(e))
                }
              }}
            >
              Sync offline copy
            </button>
            <small>Stores saved text, notes and available images in this browser.</small>
          </div>
        )}
        {(selected || filter.view === 'discover') && (
          <DiscoverMore nav={navigation} source={selected?.id} />
        )}
        {filter.view === 'discover' && suggestions.length > 0 && (
          <div className="recommend">
            <h3>New sources to explore</h3>
            <div>
              {suggestions.slice(0, 6).map((d) => (
                <button key={d.name} onClick={() => popup('follow', d.url)}>
                  <span>
                    {d.name}
                    <small>
                      {d.independent ? '' : 'Via '}
                      {d.via}
                    </small>
                  </span>
                  <Plus />
                </button>
              ))}
            </div>
          </div>
        )}
        {selected && (
          <SourceRefresh source={selected} key={selected.id} refreshing={refreshing} reload={update} />
        )}
        {selected && (
          <div className="inline wrap sourcefilter">
            <button
              className={filter.view === 'queue' ? 'tag' : ''}
              onClick={() => go({ view: 'queue', source: selected.id })}
            >
              Up next
            </button>
            <button
              className={filter.view === 'all' ? 'tag' : ''}
              onClick={() => go({ view: 'all', source: selected.id })}
            >
              All posts
            </button>
            <button onClick={() => popup('sources', selected.name)}>Manage</button>
            <SourceGroup source={selected} change={change} />
            <Priority source={selected} key={selected.id} change={change} />
          </div>
        )}
        {!!selected?.articleTags.length && (
          <div className="tagline source-topics">
            <small>From articles</small>
            {selected.articleTags.map(({ name, count }) => (
              <button
                key={name}
                className="token"
                title={'Show all matching articles from ' + selected.name}
                onClick={() => go({ source: selected.id, view: 'all', tags: [name] })}
              >
                #{name} · {count}
              </button>
            ))}
          </div>
        )}
        {selected && (
          <TagEditor
            key={'source' + selected.id}
            target="source"
            id={selected.id}
            tags={selected.manualTags}
            onChange={update}
            filterBy={filterBy}
          />
        )}
        {newCount > 0 && (
          <button className="outline load" onClick={update}>
            <RefreshCw />
            {newCount} new stories
          </button>
        )}
        <div className="filters">
          <div className="tabs">
            {[['', 'All'], ...Object.entries(types)].map(([key, label], i) => {
              const Icon = classIcons[i - 1]
              return (
                <button
                  key={key}
                  className={(filter.category || '') === key ? 'chosen' : ''}
                  onClick={() =>
                    go({ ...filter, category: key || undefined, section: undefined, area: undefined })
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
                  {filter.minPriority === 5
                    ? '5 only'
                    : (filter.minPriority || 1) > 1
                      ? 'Priority ' + filter.minPriority + '+'
                      : 'All priorities'}
                  <ChevronDown />
                </span>
                <select
                  aria-label="Minimum priority"
                  value={filter.minPriority || 1}
                  onChange={(e) => go({ ...filter, minPriority: +e.target.value })}
                >
                  <option value="1">All priorities</option>
                  <option value="2">2 and up</option>
                  <option value="3">3 and up</option>
                  <option value="4">4 and up</option>
                  <option value="5">5 only</option>
                </select>
              </label>
            )}
            {!['history', 'skipped'].includes(filter.view || '') && !filter.query && (
              <label>
                <span>
                  {order === 'latest' ||
                  (order === 'rank' && ['saved', 'all'].includes(filter.view || ''))
                    ? 'Newest'
                    : order === 'oldest'
                      ? 'Oldest'
                      : 'Top picks'}
                  <ChevronDown />
                </span>
                <select
                  aria-label="Sort stories"
                  value={order}
                  onChange={(e) =>
                    go({
                      ...filter,
                      latest: e.target.value === 'latest',
                      oldest: e.target.value === 'oldest',
                    })
                  }
                >
                  {!['queue', 'all', 'saved'].includes(filter.view || '') && (
                    <option value="rank">Top picks</option>
                  )}
                  <option value="latest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            )}
            <div className="switch">
              <button
                title="Story view"
                className={!compact ? 'chosen' : ''}
                onClick={() => {
                  layout(false)
                  localStorage.setItem('view', 'full')
                }}
              >
                <LayoutList />
              </button>
              <button
                title="Compact view"
                className={compact ? 'chosen' : ''}
                onClick={() => {
                  layout(true)
                  localStorage.setItem('view', 'compact')
                }}
              >
                <Rows3 />
              </button>
            </div>
          </div>
        </div>
        {lib && filter.category === 'news' && (
          <NewsFilters areas={lib.areas} filter={filter} go={go} manage={manageAreas} />
        )}
        {lib && <TagFilter filter={filter} tags={lib.tags} go={go} />}
        <ExtraFilters key={JSON.stringify(filter)} filter={filter} go={go} />
        {loading ? (
          <div className="empty">
            <LoaderCircle className="spin" />
          </div>
        ) : !page.stories.length ? (
          <div className="empty">
            <BookOpen size={36} />
            <h2>
              {!lib?.total
                ? 'Start your reading list'
                : needsSources
                  ? 'Choose your must-reads'
                  : filter.category ||
                      filter.tags?.length ||
                      filter.excludeTags?.length ||
                      filter.query ||
                      (filter.minPriority || 1) > 1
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
          <div className={compact ? 'compact' : ''}>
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
            {page.stories.map((s, i) => {
              const row = storyRow(s, home && !compact && i === 0 && s.image)
              return s.posts.length ? (
                <div key={s.id}>
                  {row}
                  <SocialPosts item={s} open={open} />
                </div>
              ) : (
                row
              )
            })}
            {page.more && (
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
            )}
          </div>
        )}
      </>
    )
  }
  if (offline) return <Offline />
  return (
    <>
      {side && <div className="scrim" onClick={() => toggle(false)} />}
      {leftNav()}
      <main>
        <div className="top">
          <button className="mobile icon" title="Menu" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault()
              go(query.trim() ? { query: query.trim(), view: 'all' } : { view: 'home' })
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
              <button type="button" onClick={() => go({ view: 'home' })}>
                <X />
              </button>
            ) : (
              <kbd title="Press / to search, ? for keyboard shortcuts">/</kbd>
            )}
          </form>
          <div className="tools">
            <RefreshAll reload={update} onRunning={spin} />
            <button className="outline" onClick={() => popup('follow')} aria-label="Add source">
              <Plus />
              <span>Add source</span>
            </button>
            <button
              className="primary"
              aria-label="Ask Qwen"
              onClick={() => {
                prefill('')
                talk(true)
              }}
            >
              <Sparkles />
              <span>Ask Qwen</span>
            </button>
          </div>
        </div>
        <div className="content">
          {error && !dialog && <p className="error">{error}</p>}
          {mapping && lib && (
            <div hidden={!!current}>
              <Suspense fallback={<LoaderCircle className="spin" />}>
                <NewsMap
                  minPriority={filter.minPriority}
                  areas={JSON.stringify(lib.areas)}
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
        </div>
      </main>
      {chat && (
        <Chat initial={question} item={current} close={() => talk(false)} open={open} reload={update} />
      )}
      {dialog && (
        <Dialog
          title={
            (
              {
                keys: 'Keyboard shortcuts',
                follow: 'Add source',
                sources: 'Manage sources',
                settings: 'Settings',
                topic: 'Track a topic',
                areas: 'Local news areas',
              } as Record<string, string>
            )[dialog]
          }
          close={() => popup('')}
          wide={dialog === 'sources'}
        >
          {dialog === 'keys' && (
            <div className="desk">
              {Object.entries({
                '/': 'Search',
                'j / k': 'Next / previous story',
                x: 'Skip and advance',
                s: 'Save or unsave',
                u: 'Mark unread',
                l: 'More like this',
                o: 'Open original',
                Escape: 'Go back',
                '?': 'Show shortcuts',
              }).map(([k, label]) => (
                <p key={k}>
                  <kbd>{k}</kbd> · {label}
                </p>
              ))}
            </div>
          )}
          {dialog === 'follow' && <Follow submit={change} url={url} />}
          {dialog === 'sources' && lib && (
            <Sources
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
                if (removed && removed === filter.area)
                  apply({ ...filter, area: undefined, section: undefined })
                update()
              }}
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
                News Agent uses keywords and local embeddings to find relevant stories across your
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
