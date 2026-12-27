import { localeLabel } from './locale.ts'
import {
  tagTypes,
  lengthNames,
  sourceLanguage,
  type Tag,
  type TagType,
  type TypedTag,
} from '../server/tag-types.ts'
import { useEffect, useState } from 'react'
import { Cloud, List, Moon, Sun, Monitor, Tags, Plus, Minus, X, SlidersHorizontal } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { tool, type Filter, type Library } from './client.ts'

export const groups = ['News', 'Blogs', 'YouTube', 'Mastodon', 'Bluesky'] as const
const languageNames = new Intl.DisplayNames('en', { type: 'language' })
export function LocaleFilter({
  sources,
  value,
  change,
}: {
  sources: Library['sources']
  value?: string
  change: (locale: string | undefined) => void
}) {
  const locales = new Set(sources.map((source) => source.locale))
  if (value?.includes('-')) locales.add(value)
  const languages = new Set([...locales].map(sourceLanguage))
  if (value && !value.includes('-')) languages.add(value)
  return (
    <select
      className="locale-filter"
      aria-label="Source language or locale"
      value={value || ''}
      onChange={(e) => change(e.target.value || undefined)}
    >
      <option value="">All languages</option>
      <optgroup label="Languages">
        {[...languages].sort().map((tag) => (
          <option key={tag} value={tag}>
            {languageNames.of(tag)}
          </option>
        ))}
      </optgroup>
      <optgroup label="Source locales">
        {[...locales].sort().map((tag) => (
          <option key={tag} value={tag}>
            {localeLabel(tag)}
          </option>
        ))}
      </optgroup>
    </select>
  )
}

export function Theme() {
  const modes = ['system', 'light', 'dark']
  const [mode, set] = useState(localStorage.getItem('theme') || 'system')
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () =>
      (document.documentElement.dataset.theme =
        mode === 'system' ? (media.matches ? 'dark' : 'light') : mode)
    apply()
    localStorage.setItem('theme', mode)
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [mode])
  const Icon = mode === 'dark' ? Moon : mode === 'light' ? Sun : Monitor
  return (
    <label className="icon theme" title={'Appearance · ' + mode}>
      <Icon />
      <select aria-label="Appearance" value={mode} onChange={(e) => set(e.target.value)}>
        {modes.map((m) => (
          <option key={m} value={m}>
            {m === 'system' ? 'Match system' : m === 'dark' ? 'Dark' : 'Light'}
          </option>
        ))}
      </select>
    </label>
  )
}

export function RichText({ text, open }: { text: string; open?: (id: number) => void }) {
  const value = open ? text.replace(/\[(\d+)\](?!\()/g, '[$1](#story-$1)') : text
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null,
          a: ({ href, children }) =>
            href && /^#story-\d+$/.test(href) && open ? (
              <button className="cite" onClick={() => open(Number(href.slice(7)))}>
                [{children}]
              </button>
            ) : href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ) : (
              <>{children}</>
            ),
        }}
      >
        {value}
      </Markdown>
    </div>
  )
}

export const typeLabels = {
  keyword: 'Keywords',
  source: 'Source tags',
  publisher: 'Publishers',
  language: 'Languages',
  locale: 'Locales',
  length: 'Length',
}
// The source dropdown and older saved queries use one field for either level.
export function localeSelection(value: string): TypedTag {
  return { type: value.includes('-') ? 'locale' : 'language', value }
}
export const tagType = (tag: Tag) =>
  typeof tag === 'string'
    ? 'keyword'
    : tag.type === 'locale'
      ? localeSelection(tag.value).type
      : tag.type
const tagKey = (tag: Tag) => (typeof tag === 'string' ? '#' + tag : tagType(tag) + ':' + tag.value)
export function tagLabel(tag: Tag, sources: Library['sources'] = []) {
  if (typeof tag === 'string') return '#' + tag
  switch (tag.type) {
    case 'keyword':
      return '#' + tag.value
    case 'source':
      return '@' + tag.value
    case 'publisher':
      return sources.find((s) => String(s.id) === tag.value)?.name || 'Source ' + tag.value
    case 'language':
    case 'locale':
      return tag.value.includes('-') ? localeLabel(tag.value) : languageNames.of(tag.value) || tag.value
    case 'length':
      return lengthNames[tag.value as keyof typeof lengthNames] || tag.value
  }
}

export function changeTag(filter: Filter, tag: Tag, mode: 'include' | 'exclude' | 'remove'): Filter {
  const different = (t: Tag) => tagKey(t) !== tagKey(tag)
  const tags = (filter.tags || []).filter(different)
  const excludeTags = (filter.excludeTags || []).filter(different)
  const next = { ...filter, tags, excludeTags }
  if (typeof tag !== 'string' && (tag.type === 'locale' || tag.type === 'language')) {
    if (mode === 'include') {
      next.locale = tag.value
      // An explicit region re-enables its language. A language can still exclude one region.
      next.excludeTags = excludeTags.filter(
        (t) =>
          typeof t === 'string' || tagType(t) !== 'language' || t.value !== sourceLanguage(tag.value),
      )
    } else if (
      filter.locale === tag.value ||
      (mode === 'exclude' && filter.locale && sourceLanguage(filter.locale) === tag.value)
    ) {
      next.locale = undefined
    }
  } else if (mode === 'include') tags.push(tag)
  if (mode === 'exclude') excludeTags.push(tag)
  return next
}

const alphabetical = new Intl.Collator('en', {
  sensitivity: 'base',
  numeric: true,
  ignorePunctuation: true,
})

// Keep the current view's counts and ordering. The library supplies missing
// choices, including subscriptions that have no retained stories yet.
function availableTags(counts: Library['tagCounts'], library: Library) {
  const options = new Map(counts.map((tag) => [tagKey(tag), tag]))
  function include(tag: TypedTag) {
    const key = tagKey(tag)
    if (!options.has(key)) options.set(key, { ...tag, count: 0 })
  }
  library.tagCounts.forEach(include)
  for (const source of library.sources) {
    include({ type: 'publisher', value: String(source.id) })
    include({ type: 'locale', value: source.locale })
    include({ type: 'language', value: sourceLanguage(source.locale) })
    for (const value of source.manualTags) include({ type: 'source', value })
  }
  return [...options.values()]
}

export function TagFilter({
  aggregate = false,
  saveQuery,
  filter,
  go,
  tags: counts,
  library,
}: {
  filter: Filter
  go: (f: Filter) => void
  saveQuery?: () => void
  tags: Library['tagCounts']
  library: Library
  aggregate?: boolean
}) {
  const [expanded, toggle] = useState(false)
  const [query, search] = useState('')
  const [more, expand] = useState<TagType>()
  const [cloud, setCloud] = useState(() => localStorage.getItem('tagView') === 'cloud')
  const sources = library.sources
  const tags = expanded ? availableTags(counts, library) : counts
  const fixed = filter.view === 'quiet'
  const [level, setLevel] = useState(filter.minPriority || 1)
  useEffect(() => setLevel(filter.minPriority || 1), [filter.minPriority])
  const active: Tag[] = [...(filter.tags || []), ...(filter.excludeTags || [])]
  if (filter.locale) active.push(localeSelection(filter.locale))
  const selected = new Set(active.map(tagKey))
  const negative = /^[-−!]/.test(query.trim())
  const raw = query.trim().replace(/^[-−!]?\s*/, '')
  const prefix = raw.startsWith('@') ? 'source' : raw.startsWith('#') ? 'keyword' : undefined
  const term = raw
    .replace(/^[#@]*/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
  const matches = tags.filter(
    (t) =>
      (!prefix || prefix === t.type) &&
      !selected.has(tagKey(t)) &&
      (!term ||
        tagLabel(t, sources).toLowerCase().includes(term) ||
        (t.type === 'language' && t.value === term)),
  )
  // Each type is already sorted by frequency. Alternate so popular keywords
  // can't displace every source tag, even on screens with just two shortcuts.
  const hints: Library['tagCounts'] = []
  if (!expanded) {
    const keywords = matches.filter((t) => t.type === 'keyword')
    const labels = matches.filter((t) => t.type === 'source')
    const limit = aggregate ? 8 : 4
    for (let i = 0; i < limit && hints.length < limit; i++) {
      if (keywords[i]) hints.push(keywords[i])
      if (labels[i] && hints.length < limit) hints.push(labels[i])
    }
  }
  function add(tag: Tag, negate = false) {
    if (!tag) return
    const input = typeof tag === 'string' ? tag : { type: tag.type, value: tag.value }
    go(changeTag(filter, input, negate ? 'exclude' : 'include'))
    search('')
  }
  // Keep the scale stable when searching, even with counts spanning several orders of magnitude.
  const peak = cloud && expanded ? tags.reduce((n, t) => Math.max(n, t.count), 2) : 2
  function option(t: Library['tagCounts'][number]) {
    const name = tagLabel(t, sources)
    return (
      <div
        key={tagKey(t)}
        className={cloud ? 'cloud-tag' : 'token'}
        data-tag={t.type}
        style={cloud ? { fontSize: 13 + (17 * Math.log1p(t.count)) / Math.log1p(peak) } : undefined}
      >
        <button onClick={() => add(t, negative)}>
          {name} <small>{t.count}</small>
        </button>
        <button
          title={'Exclude ' + name}
          aria-label={'Exclude ' + (t.type === 'keyword' || t.type === 'source' ? t.value : name)}
          onClick={() => add(t, true)}
        >
          <Minus />
        </button>
      </div>
    )
  }
  function submit(negate: boolean) {
    if (!term || term.length > 64) return
    if (prefix) return add({ type: prefix, value: term }, negate)
    const exact = tags.filter(
      (t) => t.value.toLowerCase() === term || tagLabel(t, sources).toLowerCase() === term,
    )
    if (exact.length === 1) add(exact[0], negate)
    else add(term, negate)
  }
  return (
    <div className="facets">
      <div className="tagline">
        <button
          className="filter-toggle"
          aria-expanded={expanded}
          onClick={() => {
            toggle(!expanded)
            search('')
          }}
        >
          <SlidersHorizontal />
          {aggregate ? 'Tags' : 'Filters'}
        </button>
        {active.map((t) => {
          const excluded = filter.excludeTags?.includes(t)
          const label = tagLabel(t, sources)
          const action = (excluded ? 'Include ' : 'Exclude ') + label
          return (
            <div
              key={tagKey(t)}
              data-tag={tagType(t)}
              className={'token chosen ' + (excluded ? 'negative' : '')}
            >
              <button
                title={action}
                aria-label={action}
                onClick={() => go(changeTag(filter, t, excluded ? 'include' : 'exclude'))}
              >
                {excluded ? <Minus /> : <Plus />}
                {label}
              </button>
              <button
                aria-label={'Clear filter ' + label}
                onClick={() => go(changeTag(filter, t, 'remove'))}
              >
                <X />
              </button>
            </div>
          )
        })}
        {!expanded &&
          hints.map((t) => (
            <button
              key={tagKey(t)}
              className="token hint"
              data-tag={t.type}
              title={typeLabels[t.type]}
              onClick={() => add(t)}
            >
              {tagLabel(t)} {aggregate && <small>{t.count}</small>}
            </button>
          ))}
        {saveQuery && (
          <button className="clear" onClick={saveQuery}>
            Save query
          </button>
        )}
        {active.length > 0 && (
          <button
            className="clear"
            onClick={() => go({ ...filter, locale: undefined, tags: [], excludeTags: [] })}
          >
            Clear tags
          </button>
        )}
      </div>
      {expanded && (
        <div className="filter-body">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit(negative)
            }}
          >
            <Tags />
            <input
              aria-label="Filter by tag"
              maxLength={65}
              placeholder="Find a tag, @source tag or −tag"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button
              className="token chosen"
              type="button"
              disabled={!term}
              onClick={() => submit(false)}
            >
              Include
            </button>
            <button
              type="button"
              className="token negative"
              disabled={!term}
              onClick={() => submit(true)}
            >
              Exclude
            </button>
          </form>
          {!fixed && !aggregate && (
            <label>
              Minimum source priority <b>{level}</b>
              <input
                aria-label="Minimum source priority slider"
                type="range"
                min="1"
                max="5"
                value={level}
                onChange={(e) => setLevel(+e.target.value)}
                onPointerUp={(e) => go({ ...filter, minPriority: +e.currentTarget.value })}
                onKeyUp={(e) => go({ ...filter, minPriority: +e.currentTarget.value })}
              />
            </label>
          )}
          <div className="tagline tag-tools">
            <button
              className="tag-view"
              onClick={() => {
                setCloud(!cloud)
                localStorage.setItem('tagView', cloud ? 'groups' : 'cloud')
              }}
            >
              {cloud ? (
                <>
                  <List />
                  Grouped tags
                </>
              ) : (
                <>
                  <Cloud />
                  Tag cloud
                </>
              )}
            </button>
            <small>
              {aggregate && 'Counts reflect this view. '}Select tags to match all. Click a selected tag
              to reverse it, or × to clear it.
            </small>
          </div>
          {cloud ? (
            <div className="tagline tag-cloud" role="group" aria-label="Tag cloud">
              {matches
                .map((t) => ({
                  tag: t,
                  name:
                    t.type === 'publisher' || t.type === 'length' || t.type === 'language'
                      ? tagLabel(t, sources)
                      : t.value,
                }))
                .sort((a, b) => alphabetical.compare(a.name, b.name))
                .map(({ tag }) => option(tag))}
              {!matches.length && <small>No matching tags</small>}
            </div>
          ) : (
            tagTypes.map((type) => {
              const group = matches.filter((t) => t.type === type)
              if (!group.length) return null
              const limit = prefix || term ? group.length : type === 'publisher' ? 6 : 10
              return (
                <div
                  className="tagline tag-options"
                  role="group"
                  aria-label={typeLabels[type]}
                  key={type}
                >
                  <b>{typeLabels[type]}</b>
                  {group.slice(0, more === type ? undefined : limit).map(option)}
                  {group.length > limit && (
                    <button className="clear" onClick={() => expand(more === type ? undefined : type)}>
                      {more === type ? 'Less' : '+' + (group.length - limit) + ' more'}
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

export function TagEditor({
  id,
  target,
  tags,
  negated = [],
  onChange,
  filterBy,
}: {
  id: number
  target: 'story' | 'source'
  tags: string[]
  negated?: string[]
  onChange: (tags: string[], keywords?: string[], negated?: string[]) => void
  filterBy?: (tag: Tag, exclude: boolean) => void
}) {
  const [tag, input] = useState('')
  const [busy, set] = useState(false)
  const [error, warn] = useState('')
  const type = target === 'source' ? 'source' : 'keyword'
  async function edit(name: string, action: 'add' | 'remove' | 'negate') {
    name = name
      .trim()
      .replace(/^[-−!]\s*/, '')
      .replace(target === 'source' ? /^@/ : /^#/, '')
    if (!name || busy) return
    set(true)
    warn('')
    try {
      const r = await tool<{ tags: string[]; keywords?: string[]; negatedTags: string[] }>('tag', {
        id,
        target,
        name,
        action,
      })
      onChange(r.tags, r.keywords, r.negatedTags)
      input('')
    } catch (e) {
      warn(String(e))
    } finally {
      set(false)
    }
  }
  return (
    <div className="tag-editor">
      <div className="tagline">
        {[...tags, ...negated].map((value) => {
          const denied = negated.includes(value)
          const t = { type, value } as const
          return (
            <div data-tag={type} className={'token' + (denied ? ' negative' : '')} key={value}>
              {filterBy && !denied ? (
                <button title={'Show stories tagged ' + value} onClick={() => filterBy(t, false)}>
                  {tagLabel(t)}
                </button>
              ) : (
                <span>
                  {denied && '−'}
                  {tagLabel(t)}
                </span>
              )}
              <button
                disabled={busy}
                title={denied ? 'Make positive' : 'Negate tag'}
                aria-label={(denied ? 'Make positive ' : 'Negate tag ') + value}
                onClick={() => edit(value, denied ? 'add' : 'negate')}
              >
                {denied ? <Plus /> : <Minus />}
              </button>
              <button
                disabled={busy}
                aria-label={'Remove tag ' + value}
                onClick={() => edit(value, 'remove')}
              >
                <X />
              </button>
            </div>
          )
        })}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void edit(tag, /^[-−!]/.test(tag.trim()) ? 'negate' : 'add')
        }}
      >
        <input
          maxLength={64}
          aria-label={'Add ' + target + ' tag'}
          placeholder={'Add ' + target + ' tag…'}
          value={tag}
          onChange={(e) => input(e.target.value)}
        />
        <button type="submit" className="icon" aria-label="Add tag" disabled={busy || !tag.trim()}>
          <Plus />
        </button>
        <button
          type="button"
          className="icon"
          title="Negate tag"
          aria-label={'Negate ' + target + ' tag'}
          disabled={busy || !tag.trim()}
          onClick={() => edit(tag, 'negate')}
        >
          <Minus />
        </button>
      </form>
      {error && <small className="error">{error}</small>}
    </div>
  )
}
