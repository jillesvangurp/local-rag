import { useState } from 'react'
import { Check, MapPin, Pencil, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import type { Area, suggestAreas } from '../server/areas.ts'
import type { newspaper } from '../server/newspaper.ts'
import { newsSections, storyAge, tool, type Card, type Filter, type Library } from './client.ts'
import { Task, useLoad, type Nav } from './desk.tsx'
import './news.css'

export function Areas({ lib, changed }: { lib: Library; changed: (removed?: string) => void }) {
  const [draft, set] = useState<Area>({ name: '', aliases: [], sources: [] })
  const [aliases, setAliases] = useState('')
  const [search, find] = useState('')
  const [error, warn] = useState('')
  const [saving, busy] = useState(false)
  const [suggestions, suggest] = useState<Awaited<ReturnType<typeof suggestAreas>>>()
  const [editing, edit] = useState(false)
  const news = lib.sources.filter(
    (s) =>
      (s.shelf === 'News' && ['mixed', 'local'].includes(s.newsSection)) || draft.sources.includes(s.id),
  )
  function select(a: Area = { name: '', aliases: [], sources: [] }) {
    set(a)
    edit(lib.areas.includes(a))
    setAliases(a.aliases.join(', '))
    find('')
    warn('')
  }
  return (
    <div className="areas">
      <p>Follow a city, region or country. Each gets its own section in your newspaper.</p>
      {lib.areas.map((a) => (
        <div className="area-row" key={a.name}>
          <button onClick={() => select(a)} aria-label={'Edit ' + a.name}>
            <Pencil />
            {a.name}
          </button>
          <small>{a.sources.length} linked</small>
          <Task
            look="icon"
            run={async () => {
              await tool('area', { action: 'remove', name: a.name })
              if (draft.name === a.name) select()
              changed(a.name)
            }}
          >
            <X aria-label={'Remove ' + a.name} />
          </Task>
        </div>
      ))}
      {lib.ai.analysis ? (
        <Task
          run={async () =>
            suggest(await tool<Awaited<ReturnType<typeof suggestAreas>>>('suggest_areas'))
          }
        >
          <Sparkles />
          Suggest areas with AI
        </Task>
      ) : (
        <p>The reading model is offline. You can add areas manually.</p>
      )}
      {suggestions?.length === 0 && (
        <p>No new areas suggested from your publishers and recent coverage.</p>
      )}
      {suggestions
        ?.filter((a) => !lib.areas.some((n) => n.name === a.name))
        .map((a) => (
          <button key={a.name} className="area-suggestion" onClick={() => select(a)}>
            <b>
              <Plus />
              {a.name}
            </b>{' '}
            {a.reason}
          </button>
        ))}
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          busy(true)
          try {
            await tool('area', {
              action: editing ? 'edit' : 'add',
              name: draft.name,
              aliases: aliases
                .split(',')
                .map((a) => a.trim())
                .filter(Boolean),
              sources: draft.sources.filter((id) => lib.sources.some((s) => s.id === id)),
            })
            select()
            changed()
          } catch (err) {
            warn((err as Error).message)
          } finally {
            busy(false)
          }
        }}
      >
        <label>
          Area name
          <input
            required
            readOnly={editing}
            maxLength={100}
            value={draft.name}
            onChange={(e) => set({ ...draft, name: e.target.value })}
            placeholder="City, region or country"
          />
        </label>
        <label>
          Other names <small> · comma separated</small>
          <input
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="Local spellings, translations or abbreviations"
          />
        </label>
        {!!news.length && (
          <details open={draft.sources.length > 0 || undefined}>
            <summary>Linked news sources ({draft.sources.length})</summary>
            <p>
              Local feeds send all reporting here. Mixed feeds use the link when the location is unclear.
            </p>
            {news.length > 8 && (
              <input
                aria-label="Find news sources"
                placeholder="Find news sources"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
            )}
            <div className="area-sources">
              {news
                .filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
                .map((s) => (
                  <label key={s.id}>
                    <input
                      type="checkbox"
                      checked={draft.sources.includes(s.id)}
                      onChange={(e) =>
                        set({
                          ...draft,
                          sources: e.target.checked
                            ? [...draft.sources, s.id]
                            : draft.sources.filter((id) => id !== s.id),
                        })
                      }
                    />
                    {s.name}
                    {s.newsSection === 'local'
                      ? ' · Local'
                      : s.newsSection !== 'mixed' && ' · Section takes priority'}
                  </label>
                ))}
            </div>
          </details>
        )}
        {error && <p className="error">{error}</p>}
        <div className="inline">
          <button className="primary" disabled={saving}>
            {editing ? 'Save changes' : 'Add area'}
          </button>
          {draft.name && (
            <button type="button" onClick={() => select()}>
              Clear
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

export function NewsFilters({
  areas,
  filter,
  go,
  manage,
}: {
  areas: Area[]
  filter: Filter
  go: Nav['go']
  manage: () => void
}) {
  const sections = [
    ['', 'All news'],
    ['world', newsSections.world],
    ['technology', newsSections.technology],
    ['local', newsSections.local],
    ['other', newsSections.other],
  ] as const
  return (
    <div className="news-filters">
      {sections.map(([key, label]) => (
        <button
          key={key}
          aria-pressed={(filter.section || '') === key && !filter.area}
          onClick={() => go({ ...filter, section: key || undefined, area: undefined })}
        >
          {label}
        </button>
      ))}
      {areas.map(({ name }) => (
        <button
          key={name}
          aria-pressed={filter.area === name}
          onClick={() => go({ ...filter, section: 'local', area: name })}
        >
          {name}
        </button>
      ))}
      <button onClick={manage}>
        <MapPin />
        Manage areas
      </button>
    </div>
  )
}

export function useNewspaper(active: boolean, minPriority: number | undefined, areas?: Area[]) {
  const request = useLoad<Awaited<ReturnType<typeof newspaper>>>(
    active && areas ? 'newspaper' : '',
    { minPriority },
    JSON.stringify(areas),
  )
  const paper = request.value
  const stories = paper
    ? [
        ...paper.front,
        ...paper.page2,
        ...paper.local.flatMap((a) => a.stories),
        ...paper.world,
        ...paper.technology,
        ...paper.other,
      ]
    : []
  return { ...request, stories, minPriority }
}
export function NewspaperPage({
  issue,
  open,
  manage,
}: {
  issue: ReturnType<typeof useNewspaper>
  open: Nav['open']
  manage: () => void
}) {
  const { value: paper, status, reload, minPriority } = issue
  if (!paper) return status
  const date = new Date(paper.generated)
  const [lead, ...front] = paper.front
  const sections = [
    { name: 'Front page', stories: front },
    { name: 'Page 2 · Articles', stories: paper.page2 },
    ...paper.local,
    ...(paper.world.length ? [{ name: newsSections.world, stories: paper.world }] : []),
    { name: newsSections.technology, stories: paper.technology },
    { name: newsSections.other, stories: paper.other },
  ]
  function headline(s: Card, banner = false) {
    return (
      <button
        key={s.id}
        className={(banner ? 'banner' : 'headline') + (s.read ? ' was-read' : '')}
        onClick={() => open(s.id)}
      >
        {banner && s.image && (
          <img alt="" src={'/image/' + s.id} onError={(e) => (e.currentTarget.hidden = true)} />
        )}
        <strong>{s.title}</strong>
        <small>
          {s.name} · {storyAge(s)}
          {s.coverage && s.coverage.section !== 'local' && ' · ' + newsSections[s.coverage.section]}
        </small>
      </button>
    )
  }
  return (
    <div className="newspaper">
      <div className="dateline">
        <time>
          {date.toLocaleDateString('en-GB', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}{' '}
          · {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time>
        <button onClick={manage}>
          <MapPin />
          Manage areas
        </button>
        <button onClick={reload}>
          <RefreshCw />
          Regenerate
        </button>
      </div>
      <h1>Local Rag</h1>
      <div className="paper-index">
        {sections.map((s, i) => (
          <button key={i} onClick={() => document.getElementById('paper-' + i)?.scrollIntoView()}>
            {s.name}
          </button>
        ))}
      </div>
      {sections.map(({ name, stories }, i) => (
        <section id={'paper-' + i} key={i}>
          {i > 0 && (
            <h2>
              {i >= 2 && i < 2 + paper.local.length && <span>Local / </span>}
              {name}
            </h2>
          )}
          {!i && lead && headline(lead, true)}
          {stories.length ? (
            <div className="headlines">{stories.map((s) => headline(s))}</div>
          ) : (
            (i > 0 || !lead) && (
              <p>
                No unread {i === 1 ? 'articles' : 'headlines'} for this section
                {(minPriority || 1) > 1 ? ' at the selected priority' : ''}.
              </p>
            )
          )}
        </section>
      ))}
    </div>
  )
}

export function SocialPosts({ item, open }: { item: Card; open: Nav['open'] }) {
  if (!item.posts.length) return null
  const images = item.posts.reduce((sum, p) => sum + p.imageCount, item.imageAlts?.length || 0)
  return (
    <details className="social-posts">
      <summary>
        {item.posts.length + 1} posts ·{' '}
        {images > 0 && (images === 1 ? '1 image · ' : images + ' images · ')}
        {new Date(item.published).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </summary>
      {item.posts.map((s) => (
        <button key={s.id} className={s.read ? 'read' : undefined} onClick={() => open(s.id)}>
          <time>
            {new Date(s.published).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </time>
          {s.imageCount > 0 && (
            <img
              src={'/image/' + s.id + '/thumb'}
              alt=""
              loading="lazy"
              onError={(e) => (e.currentTarget.hidden = true)}
            />
          )}
          {s.read && <Check aria-label="Read" />}
          <span>{s.title}</span>
        </button>
      ))}
    </details>
  )
}
