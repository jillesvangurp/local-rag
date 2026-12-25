import { useEffect, useState } from 'react'
import { Moon, Sun, Monitor, Tags, Plus, Minus, X, SlidersHorizontal } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { tool, type Filter, type Library } from './client.ts'

export const groups = ['News', 'Blogs', 'YouTube', 'Mastodon', 'Bluesky'] as const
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

export function changeTag(filter: Filter, tag: string, mode: 'include' | 'exclude' | 'remove'): Filter {
  const tags = (filter.tags || []).filter((t) => t !== tag)
  const excludeTags = (filter.excludeTags || []).filter((t) => t !== tag)
  if (mode === 'include') tags.push(tag)
  if (mode === 'exclude') excludeTags.push(tag)
  return { ...filter, tags, excludeTags }
}
export function TagFilter({
  aggregate = false,
  filter,
  go,
  tags,
}: {
  filter: Filter
  go: (f: Filter) => void
  tags: Library['tags']
  aggregate?: boolean
}) {
  const [expanded, toggle] = useState(false)
  const [query, search] = useState('')
  const fixed = filter.view === 'quiet'
  const [level, setLevel] = useState(filter.minPriority || 1)
  useEffect(() => setLevel(filter.minPriority || 1), [filter.minPriority])
  const active = [...(filter.tags || []), ...(filter.excludeTags || [])]
  const term = query.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase()
  const matches = tags
    .filter((t) => !active.includes(t.name) && t.name.includes(term))
    .slice(0, expanded ? 18 : aggregate ? 8 : 4)
  function add(tag: string, negative = false) {
    if (!tag) return
    go(changeTag(filter, tag, negative ? 'exclude' : 'include'))
    search('')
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
        {active.map((t) => (
          <button
            key={t}
            className={'token chosen ' + (filter.excludeTags?.includes(t) ? 'negative' : '')}
            onClick={() => go(changeTag(filter, t, 'remove'))}
          >
            {filter.excludeTags?.includes(t) ? '−' : '#'}
            {t}
            <X />
          </button>
        ))}
        {!expanded &&
          matches.map((t) => (
            <button key={t.name} className="token hint" onClick={() => add(t.name)}>
              #{t.name} {aggregate && <small>{t.count}</small>}
            </button>
          ))}
        {active.length > 0 && (
          <button className="clear" onClick={() => go({ ...filter, tags: [], excludeTags: [] })}>
            Clear tags
          </button>
        )}
      </div>
      {expanded && (
        <div className="filter-body">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              add(term)
            }}
          >
            <Tags />
            <input
              aria-label="Filter by tag"
              maxLength={64}
              placeholder="Find or enter a tag"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button className="token chosen" type="submit" disabled={!term}>
              Include
            </button>
            <button
              type="button"
              className="token negative"
              disabled={!term}
              onClick={() => add(term, true)}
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
          <div className="tagline">
            <small>Match all included tags. Use − to exclude a tag.</small>
            {matches.map((t) => (
              <div key={t.name} className="token">
                <button onClick={() => add(t.name)}>
                  {t.name} <small>{t.count}</small>
                </button>
                <button aria-label={'Exclude ' + t.name} onClick={() => add(t.name, true)}>
                  <Minus />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function TagEditor({
  id,
  target,
  tags,
  onChange,
  filterBy,
}: {
  id: number
  target: 'story' | 'source'
  tags: string[]
  onChange: (tags: string[]) => void
  filterBy?: (tag: string, exclude: boolean) => void
}) {
  const [tag, input] = useState('')
  const [busy, set] = useState(false)
  const [error, warn] = useState('')
  async function edit(name: string, action: 'add' | 'remove') {
    if (!name.trim() || busy) return
    set(true)
    warn('')
    try {
      const r = await tool<{ tags: string[] }>('tag', { id, target, name, action })
      onChange(r.tags)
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
        {tags.map((t) => (
          <div className="token" key={t}>
            {filterBy ? (
              <>
                <button title={'Show stories tagged ' + t} onClick={() => filterBy(t, false)}>
                  #{t}
                </button>
                <button title={'Exclude ' + t} onClick={() => filterBy(t, true)}>
                  <Minus />
                </button>
              </>
            ) : (
              <span>#{t}</span>
            )}
            <button disabled={busy} aria-label={'Remove tag ' + t} onClick={() => edit(t, 'remove')}>
              <X />
            </button>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void edit(tag, 'add')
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
      </form>
      {error && <small className="error">{error}</small>}
    </div>
  )
}
