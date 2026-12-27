import { useEffect, useState, type ReactNode } from 'react'
import {
  BookMarked,
  Network,
  SlidersHorizontal,
  Sunrise,
  ChartNoAxesCombined,
  ArrowUpRight,
  LoaderCircle,
  Sparkles,
} from 'lucide-react'
import { type Card, type Library, type Filter, request, tool, age, storyAge } from './client.ts'
import { SocialProfiles } from './profiles.tsx'
import { RichText } from './controls.tsx'
import type { ReaderScope, ReaderFilter } from '../server/reader.ts'
import type * as Desk from '../server/desk.ts'
import type { importOpml } from '../server/opml.ts'
import type { healthReport, previewFeed } from '../server/library.ts'
import type { outlinks, investigate } from '../server/discover.ts'
import type { Grades } from '../server/editor.ts'
import './desk.css'
export const pages = [
  ['Morning edition', Sunrise],
  ['Developing stories', BookMarked],
  ['People & topics', Network],
  ['Interests', SlidersHorizontal],
  ['Library report', ChartNoAxesCombined],
] as const
export type Place = {
  page: string
  name?: string
  id?: number
  scope?: ReaderScope
  explore?: ReaderFilter
}
export type Nav = {
  open: (id: number) => void
  visit: (p: Place) => void
  go: (f: Filter) => void
  follow: (url: string) => void
  update: (item?: Card) => void
}
export function useLoad<T>(name: string, args: object, version: string | number = 0) {
  const [value, set] = useState<T>()
  const [error, warn] = useState('')
  const [retry, again] = useState(0)
  const key = JSON.stringify(args)
  useEffect(() => {
    let active = true
    set(undefined)
    warn('')
    if (name)
      tool<T>(name, args)
        .then((data) => {
          if (active) set(data)
        })
        .catch((e) => {
          if (active) warn(e.message)
        })
    return () => {
      active = false
    }
  }, [name, key, version, retry])
  return {
    value,
    set,
    reload: () => again((n) => n + 1),
    status: error ? (
      <button type="button" className="error" onClick={() => again((n) => n + 1)}>
        {error} · Retry
      </button>
    ) : !value && name ? (
      <p role="status" className="working">
        <LoaderCircle className="spin" />
        Loading…
      </p>
    ) : null,
  }
}
export function Task({
  run,
  children,
  look = 'outline',
}: {
  run: () => Promise<unknown>
  children: ReactNode
  look?: string
}) {
  const [loading, busy] = useState(false),
    [error, warn] = useState('')
  return (
    <>
      <button
        className={look}
        disabled={loading}
        onClick={async () => {
          busy(true)
          warn('')
          try {
            await run()
          } catch (e) {
            warn((e as Error).message)
          } finally {
            busy(false)
          }
        }}
      >
        {loading && <LoaderCircle className="spin" />}
        {children}
      </button>
      {error && <small className="error">{error}</small>}
    </>
  )
}
export function Entry({ item, nav, detail }: { item: Card; nav: Nav; detail?: string }) {
  return (
    <button className="desk-entry" onClick={() => nav.open(item.id)}>
      <small>
        {item.name} · {storyAge(item)} · {item.language.toUpperCase()} {detail && ' · ' + detail}
      </small>
      <strong>{item.title}</strong>
      {item.preview && item.preview !== item.title && <span>{item.preview.slice(0, 320)}</span>}
    </button>
  )
}
export function DeskPage({ place, nav, lib }: { place: Place; nav: Nav; lib: Library }) {
  return (
    <section className="desk">
      <h1>{place.page}</h1>
      {place.page === pages[0][0] ? (
        <Morning nav={nav} />
      ) : place.page === pages[1][0] ? (
        place.id ? (
          <Timeline id={place.id} nav={nav} />
        ) : (
          <Threads nav={nav} />
        )
      ) : place.page === pages[2][0] ? (
        <Entities name={place.name || ''} nav={nav} />
      ) : place.page === pages[3][0] ? (
        <Profile lib={lib} nav={nav} />
      ) : (
        <Report nav={nav} />
      )}
    </section>
  )
}
function Morning({ nav }: { nav: Nav }) {
  const [minutes, choose] = useState(+(localStorage.edition || 15))
  type E = Awaited<ReturnType<typeof Desk.edition>>
  const { value: e, status, set } = useLoad<E>('edition', { minutes, brief: false })
  const sections = [
    'The briefing',
    'Don’t miss',
    'Continuing stories',
    'Technology radar',
    'Against the grain',
    'Rabbit hole',
    'Watch later',
  ]
  return (
    <>
      <div className="desk-controls">
        {[5, 15, 45].map((n) => (
          <button
            key={n}
            className={'token ' + (minutes === n ? 'chosen' : '')}
            onClick={() => {
              choose(n)
              localStorage.edition = n
            }}
          >
            {n} min
          </button>
        ))}
        <Task run={async () => set(await tool<E>('rebuild_edition', { minutes }))}>
          <Sparkles /> Rebuild with AI
        </Task>
      </div>
      {status}
      {e && (
        <>
          <p className="note">
            {e.date} · {e.stories.length} picks · {e.used} min estimated including previews
          </p>
          {!e.markdown && !!e.stories.length && (
            <Task
              key={minutes}
              run={async () => set(await tool<E>('edition', { minutes, brief: true }))}
            >
              <Sparkles /> Write briefing
            </Task>
          )}
          {e.markdown && (
            <div className="briefing">
              <RichText text={e.markdown} open={nav.open} />
            </div>
          )}
          {!e.stories.length && <p>No unread stories fit this edition yet.</p>}
          {sections.map((name) => {
            const rows = e.stories.filter((r) => r.section === name)
            return rows.length ? (
              <section className="desk-block" key={name}>
                <h2>{name}</h2>
                {rows.map((r) => (
                  <div key={r.id}>
                    <Entry nav={nav} item={r.item} detail={r.format + ' · ' + r.minutes + ' min'} />
                    {r.contrast && (
                      <div className="briefing">
                        <p>{r.contrast.difference}</p>
                        {r.contrast.earlierQuote && (
                          <details>
                            <summary>Compare excerpts</summary>
                            <p>Earlier · {r.contrast.earlierQuote}</p>
                            <p>Now · {r.contrast.candidateQuote}</p>
                          </details>
                        )}
                        <button className="token" onClick={() => nav.open(r.contrast!.before)}>
                          Revisit earlier coverage
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            ) : null
          })}
        </>
      )}
    </>
  )
}
function Threads({ nav }: { nav: Nav }) {
  const [query, search] = useState(''),
    [following, toggle] = useState(false)
  const { value, status } = useLoad<ReturnType<typeof Desk.timelines>>('threads', {
    query: query || undefined,
    following,
  })
  return (
    <>
      <div className="desk-controls">
        <input
          placeholder="Find a developing story"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <button className={'token ' + (following ? 'chosen' : '')} onClick={() => toggle(!following)}>
          Following
        </button>
      </div>
      {status}
      {value?.map((g) => (
        <button
          className="desk-entry"
          key={g.thread}
          onClick={() => nav.visit({ page: pages[1][0], id: g.latest })}
        >
          <small>
            {g.state === 'follow' ? 'Following · ' : g.state === 'mute' ? 'Muted · ' : ''}
            {g.count} reports · {g.unread} new · {g.languages.join(' / ').toUpperCase()} ·{' '}
            {age(g.updated)}
          </small>
          <strong>{g.title}</strong>
          <span>{g.publishers.slice(0, 6).join(' · ')}</span>
        </button>
      ))}
      {value && !value.length && <p>Open any article to follow its coverage.</p>}
    </>
  )
}
function Timeline({ id, nav }: { id: number; nav: Nav }) {
  const { value, status, set } = useLoad<ReturnType<typeof Desk.timeline>>('timeline', { id })
  const [changes, show] = useState<Awaited<ReturnType<typeof Desk.changes>>>()
  return (
    <>
      <button className="token" onClick={() => nav.visit({ page: pages[1][0] })}>
        ← All developing stories
      </button>
      {status}
      {value && (
        <>
          <h2>{value.stories[0]?.title}</h2>
          <p className="note">
            {value.checkpoint
              ? 'Changes since ' + new Date(value.checkpoint).toLocaleString()
              : 'No earlier reading checkpoint'}
          </p>
          <div className="desk-controls">
            {(['follow', 'mute', 'caught_up'] as const).map((action) => (
              <Task
                key={action}
                run={async () => {
                  set(
                    await tool('thread_action', {
                      id,
                      action: value.state === action ? 'normal' : action,
                    }),
                  )
                  show(undefined)
                  nav.update()
                }}
              >
                {action === 'caught_up'
                  ? 'Mark caught up'
                  : action === 'follow'
                    ? value.state === action
                      ? 'Unfollow'
                      : 'Follow story'
                    : value.state === action
                      ? 'Unmute'
                      : 'Mute'}
              </Task>
            ))}
            <Task look="primary" run={async () => show(await tool('developments', { id }))}>
              <Sparkles />
              What changed?
            </Task>
          </div>
          {changes && (
            <div className="briefing">
              <RichText text={changes.markdown} open={nav.open} />
              {changes.forecasts.map((f, i) => (
                <div key={i}>
                  <b>{f.status}</b>
                  <RichText
                    text={f.prediction + ' [' + f.earlier + '] ' + f.evidence + ' [' + f.later + ']'}
                    open={nav.open}
                  />
                </div>
              ))}
            </div>
          )}
          {value.stories.map((s) => (
            <Entry item={s} nav={nav} key={s.id} detail={s.newer ? 'New since checkpoint' : ''} />
          ))}
        </>
      )}
    </>
  )
}
export function Links({ links, nav }: { links: ReturnType<typeof outlinks>; nav: Nav }) {
  return (
    <div className="desk-links">
      {links.map((l) => (
        <div key={l.url}>
          <a href={l.example} target="_blank" rel="noreferrer">
            {l.name} <ArrowUpRight />
          </a>
          <small>
            {l.kind} · {l.via} · {l.count} references
          </small>
          <button className="token" onClick={() => nav.follow(l.url)}>
            Add source
          </button>
        </div>
      ))}
    </div>
  )
}
function Entities({ name, nav }: { name: string; nav: Nav }) {
  const [draft, input] = useState(name)
  const { value: popular } = useLoad<ReturnType<typeof Desk.entities>>('entity', {})
  const { value: e, status } = useLoad<ReturnType<typeof Desk.entity>>(name ? 'entity' : '', { name })
  const { value: references } = useLoad<ReturnType<typeof outlinks>>(name ? 'references' : '', {
    query: name,
  })
  const [research, set] = useState<Awaited<ReturnType<typeof investigate>>>()
  const [mode, select] = useState('perspectives')
  function jump(n: string) {
    nav.visit({ page: pages[2][0], name: n || undefined })
  }
  return (
    <>
      <form
        className="desk-controls"
        onSubmit={(e) => {
          e.preventDefault()
          jump(draft.trim())
        }}
      >
        <input
          aria-label="Entity"
          value={draft}
          placeholder="Find a person, organization or project"
          onChange={(e) => input(e.target.value)}
        />
        <button className="outline">Explore</button>
      </form>
      {!name && (
        <div className="tagline">
          {popular?.map((x) => (
            <button key={x.name} className="token" onClick={() => jump(x.name)}>
              {x.name} · {x.count}
            </button>
          ))}
        </div>
      )}
      {status}
      {e && (
        <>
          <h2>{e.name}</h2>
          <div className="desk-controls">
            <span>
              {e.count} mentions · {e.languages.join(' / ')}
            </span>
            <a
              target="_blank"
              rel="noreferrer"
              href={
                'https://en.wikipedia.org/wiki/Special:Search?go=Go&search=' + encodeURIComponent(name)
              }
            >
              Wikipedia ↗
            </a>
            <SocialProfiles key={e.name} name={e.name} linked={e.profiles} />
            <Task
              run={async () => {
                await tool('topic', { name, action: 'track' })
                nav.update()
              }}
            >
              Track mentions
            </Task>
            <button className="token" onClick={() => jump('')}>
              All entities
            </button>
          </div>
          <div className="tagline">
            {e.related.map(([n, count]) => (
              <button className="token" key={n} onClick={() => jump(String(n))}>
                {n} · {count}
              </button>
            ))}
          </div>
          <div className="desk-controls">
            <select
              aria-label="Research mode"
              value={mode}
              onChange={(ev) => {
                select(ev.target.value)
                set(undefined)
              }}
            >
              {Object.entries({
                perspectives: 'Compare coverage',
                gaps: 'Coverage gaps',
                changes: 'What changed?',
                contradictions: 'Counterevidence in history',
                brief: 'Research brief',
              }).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
            <Task look="primary" run={async () => set(await tool('research', { mode, query: name }))}>
              <Sparkles />
              Research
            </Task>
          </div>
          {research && (
            <div className="briefing">
              <RichText text={research.markdown} open={nav.open} />
              <Links links={research.sources} nav={nav} />
            </div>
          )}
          {!!e.links.length && (
            <details>
              <summary>Referenced sites and profiles</summary>
              {e.links.map((l) => (
                <div key={l.url} className="desk-controls">
                  <a href={l.url} target="_blank" rel="noreferrer">
                    {l.profile ? 'Profile' : 'Reference'} · {new URL(l.url).hostname} ↗
                  </a>
                  <button
                    className="token"
                    onClick={() => nav.follow(l.profile ? l.url : new URL(l.url).origin)}
                  >
                    Add source
                  </button>
                </div>
              ))}
            </details>
          )}
          {!!references?.length && (
            <details>
              <summary>Publications cited in coverage</summary>
              <Links links={references.slice(0, 8)} nav={nav} />
            </details>
          )}
          <h3>Coverage over time</h3>
          {e.timeline.map((s) => (
            <Entry key={s.id} item={s} nav={nav} />
          ))}
        </>
      )}
    </>
  )
}
export const gradeNames: Record<keyof Grades, string> = {
  originality: 'Originality',
  evidence: 'Evidence',
  depth: 'Technical depth',
  promotion: 'Promotion',
  sensationalism: 'Sensationalism',
  density: 'Information density',
  accuracy: 'Headline fidelity',
  novelty: 'Novelty',
}
export const signalNames: Record<string, string> = {
  known: 'Already know this',
  poor: 'Interesting, poorly written',
  less: 'Too much of this',
  bait: 'Clickbait',
  dissent: 'Disagree, but interesting',
  mute: 'Mute topic for a week',
}
function Profile({ lib, nav }: { lib: Library; nav: Nav }) {
  const { value: p, status, reload } = useLoad<ReturnType<typeof Desk.profile>>('profile', {})
  const [scope, setScope] = useState('global')
  const [error, warn] = useState('')
  async function save(args: object) {
    warn('')
    try {
      await tool('preferences', args)
      reload()
      nav.update()
    } catch (e) {
      warn(String(e))
    }
  }
  return (
    <>
      {status}
      {error && <p className="error">{error}</p>}
      {p && (
        <>
          <h2>Discovery mix</h2>
          <p>
            Target shares for Discover → From my sources. Available stories determine the actual mix.
            Shares must add up to 100.
          </p>
          <form
            className="desk-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void save({
                mix: Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, +v])),
              })
            }}
          >
            {Object.entries(p.mix).map(([k, v]) => (
              <label key={k}>
                {
                  (
                    {
                      core: 'Familiar',
                      adjacent: 'Adjacent',
                      challenge: 'Other views',
                      surprise: 'Unfamiliar',
                    } as Record<string, string>
                  )[k]
                }{' '}
                %<input type="number" defaultValue={v} name={k} min={0} max={100} />
              </label>
            ))}
            <button className="outline">Apply mix</button>
          </form>
          <h2>Quality filters</h2>
          <p>
            Applies to For you and Discover → From my sources. Priority 5 sources bypass these
            thresholds.
          </p>
          <form
            className="desk-controls"
            onSubmit={(e) => {
              e.preventDefault()
              const d = new FormData(e.currentTarget)
              void save({
                rule: {
                  scope,
                  name: d.get('name') || '',
                  field: d.get('field'),
                  value: Number(d.get('value')),
                },
              })
            }}
          >
            <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Rule scope">
              <option value="global">Everywhere</option>
              <option value="source">Source</option>
              <option value="topic">Topic</option>
            </select>
            {scope === 'source' ? (
              <select name="name">
                {lib.sources.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : scope === 'topic' ? (
              <input required name="name" placeholder="Topic" />
            ) : null}
            <select name="field">
              {Object.entries(gradeNames).map(([k, n]) => (
                <option key={k} value={k}>
                  {['promotion', 'sensationalism'].includes(k) ? 'Max ' : 'Min '}
                  {n}
                </option>
              ))}
            </select>
            <input name="value" type="number" min={0} max={100} defaultValue={50} />
            <button className="outline">Set threshold</button>
          </form>
          {p.rules.map((r, i) => (
            <button className="token" key={i} onClick={() => save({ rule: r, remove: true })}>
              {r.scope === 'source'
                ? lib.sources.find((s) => s.id === +r.name)?.name
                : r.name || 'Everywhere'}{' '}
              · {gradeNames[r.field]} {r.value} ×
            </button>
          ))}
          <h2>What you care about</h2>
          <p>
            Based on tags from reads and feedback. Firefox visits carry less weight. Adjust any interest
            or add your own.
          </p>
          <form
            className="desk-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void save({ name: new FormData(e.currentTarget).get('name'), weight: 1 })
            }}
          >
            <input name="name" placeholder="New interest" required />
            <button className="outline">Add</button>
          </form>
          {p.terms.map((t) => (
            <div className="interest" key={t.name}>
              <details>
                <summary>
                  {t.name} · {t.name in p.weights ? 'Manual' : 'Estimated'}
                </summary>
                {t.why.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </details>
              <select
                aria-label={'Interest in ' + t.name}
                value={t.value}
                onChange={(e) => save({ name: t.name, weight: +e.target.value })}
              >
                {['Much less', 'Less', 'Neutral', 'More', 'Much more'].map((l, i) => (
                  <option value={i - 2} key={i}>
                    {l}
                  </option>
                ))}
              </select>
              {t.name in p.weights && (
                <button onClick={() => save({ name: t.name, remove: true })}>Reset</button>
              )}
            </div>
          ))}
          {!!p.signals.length && <h2>Feedback</h2>}
          {p.signals.map((s) => (
            <div className="interest" key={s.id}>
              <span>
                {signalNames[s.action]} · {s.title}
              </span>
              <Task
                run={async () => {
                  await tool('signal', { id: s.id, action: 'clear' })
                  reload()
                  nav.update()
                }}
              >
                Undo
              </Task>
            </div>
          ))}
        </>
      )}
    </>
  )
}
function Report({ nav }: { nav: Nav }) {
  const [days, range] = useState(90)
  const { value, status, reload } = useLoad<ReturnType<typeof healthReport>>('source_health', { days })
  const [issue, filter] = useState('attention')
  const [candidate, found] = useState<Awaited<ReturnType<typeof previewFeed>>>()
  const [url, input] = useState('')
  const rows = (value?.rows || [])
    .filter(
      (r) =>
        issue === 'attention' ||
        (issue === 'broken'
          ? r.error
          : issue === 'unused'
            ? r.total && !r.positive
            : issue === 'duplicates'
              ? r.duplicates.length
              : r.declining),
    )
    .sort((a, b) => b.seconds - a.seconds || b.opened - a.opened || b.total - a.total)
  return (
    <>
      <Subscriptions
        changed={() => {
          reload()
          nav.update()
        }}
      />
      <div className="desk-controls">
        <input
          type="url"
          aria-label="Article or site URL"
          placeholder="Article or site URL"
          value={url}
          onChange={(e) => {
            input(e.target.value)
            found(undefined)
          }}
        />
        <Task run={async () => found(await tool('preview_feed', { url }))}>Find feed</Task>
      </div>
      {candidate && (
        <div className="briefing">
          <b>{candidate.name}</b>
          {candidate.examples.map((t) => (
            <p key={t}>{t}</p>
          ))}
          <button className="outline" onClick={() => nav.follow(candidate.url)}>
            Add source
          </button>
        </div>
      )}
      <h2>Reading &amp; source health</h2>
      <div className="desk-controls">
        {[7, 30, 90].map((d) => (
          <button className={'token ' + (days === d ? 'chosen' : '')} key={d} onClick={() => range(d)}>
            {d} days
          </button>
        ))}
        <select aria-label="Report" value={issue} onChange={(e) => filter(e.target.value)}>
          <option value="attention">Reading time</option>
          <option value="broken">Failed feeds</option>
          <option value="unused">No positive signals</option>
          <option value="duplicates">Possible duplicates</option>
          <option value="declining">Declining engagement</option>
        </select>
      </div>
      {status}
      {value && (
        <>
          <p>
            {Math.round(value.seconds / 60)} active minutes · {value.opened} opened · {value.broken}{' '}
            failed feeds
          </p>
          <p className="note">
            Retained stories during the selected period. Positive signals include likes and reads. An
            opened link can also be a Firefox match. Active time counts visible reading sessions.
          </p>
          {!rows.length && <p>No sources match.</p>}
          {rows.map((r) => (
            <button
              className="desk-entry"
              key={r.id}
              onClick={() => nav.go({ source: r.id, view: 'all' })}
            >
              <b>
                {r.name} · {Math.round(r.seconds / 60)} min
              </b>
              <small>
                {r.opened} opened of {r.total} · {r.positive} positive · {r.unread} unread
              </small>
              <meter min={0} max={Math.max(1, ...rows.map((x) => x.seconds))} value={r.seconds} />
              {r.error && <span className="error">{r.error}</span>}
              {!!r.duplicates.length && <span>Overlaps with {r.duplicates.join(', ')}</span>}
              {r.declining && <span>Fewer positive signals in the second half</span>}
            </button>
          ))}
        </>
      )}
    </>
  )
}

export function DiscoverMore({ nav, source }: { nav: Nav; source?: number }) {
  const [query, search] = useState(''),
    [language, lang] = useState('')
  const { value, status } = useLoad<ReturnType<typeof outlinks>>('references', {
    source,
    query: query || undefined,
    language: language || undefined,
  })
  return (
    <details className="desk extra">
      <summary>{source ? 'Who does this source read?' : 'Find publications through references'}</summary>
      <form
        className="desk-controls"
        onSubmit={(e) => {
          e.preventDefault()
          search(String(new FormData(e.currentTarget).get('q')))
        }}
      >
        <input name="q" placeholder="Subject or author" />
        <select value={language} onChange={(e) => lang(e.target.value)}>
          <option value="">All languages</option>
          <option value="en">English</option>
          <option value="nl">Dutch</option>
          <option value="de">German</option>
          <option value="fr">French</option>
        </select>
        <button className="outline">Find references</button>
      </form>
      {status}
      {value && <Links links={value} nav={nav} />}
      {!value?.length && !status && (
        <p>No matching references yet. Scan an article to add references.</p>
      )}
    </details>
  )
}
export function ExtraFilters({ filter, go }: { filter: Filter; go: Nav['go'] }) {
  const [field, select] = useState<keyof Grades>(
    (Object.keys(filter.minScores || filter.maxScores || {})[0] || 'evidence') as keyof Grades,
  )
  const [minimum, setMinimum] = useState((filter.minSeconds || 0) / 60)
  const active =
    filter.language ||
    filter.minSeconds ||
    filter.maxSeconds ||
    filter.minScores ||
    filter.maxScores ||
    filter.resume ||
    filter.annotated
  return (
    <details className="desk advanced" open={active ? true : undefined}>
      <summary>Article language, media, quality &amp; notes{active ? ' · active' : ''}</summary>
      <form
        className="desk-controls"
        onSubmit={(e) => {
          e.preventDefault()
          const d = new FormData(e.currentTarget)
          const threshold = String(d.get('quality'))
          const score = threshold ? { [field]: Number(threshold) } : undefined
          const low = ['promotion', 'sensationalism'].includes(field)
          go({
            ...filter,
            language: String(d.get('language')) || undefined,
            minSeconds: Number(d.get('min')) * 60 || undefined,
            maxSeconds: Number(d.get('max')) * 60 || undefined,
            resume: !!d.get('resume'),
            annotated: !!d.get('annotated'),
            minScores: low ? undefined : score,
            maxScores: low ? score : undefined,
          })
        }}
      >
        <select name="language" aria-label="Detected article language" defaultValue={filter.language}>
          <option value="">Any article language</option>
          {['en', 'de', 'nl', 'fr', 'it', 'es', 'pt', 'pl', 'ru', 'uk', 'zh', 'ja', 'und'].map((k) => (
            <option value={k} key={k}>
              {k === 'und' ? 'Unknown' : new Intl.DisplayNames(['en'], { type: 'language' }).of(k)}
            </option>
          ))}
        </select>
        <label>
          Min media minutes
          <input
            type="number"
            name="min"
            min={0}
            defaultValue={minimum || ''}
            onChange={(e) => setMinimum(+e.target.value)}
          />
        </label>
        <label>
          Max media minutes
          <input
            type="number"
            name="max"
            min={Math.max(1, minimum)}
            defaultValue={(filter.maxSeconds || 0) / 60 || ''}
          />
        </label>
        <select
          aria-label="Score dimension"
          value={field}
          onChange={(e) => select(e.target.value as keyof Grades)}
        >
          {Object.entries(gradeNames).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label>
          {['promotion', 'sensationalism'].includes(field) ? 'At most' : 'At least'}
          <input
            type="number"
            min={0}
            max={100}
            placeholder="0–100"
            name="quality"
            defaultValue={Object.values(filter.minScores || filter.maxScores || {})[0]}
          />
        </label>
        <label>
          <input type="checkbox" name="resume" defaultChecked={filter.resume} /> Media in progress
        </label>
        <label>
          <input type="checkbox" name="annotated" defaultChecked={filter.annotated} /> With notes
        </label>
        <button className="outline">Apply</button>
        {active && (
          <button
            type="button"
            className="token"
            onClick={() =>
              go({
                ...filter,
                language: undefined,
                minSeconds: undefined,
                maxSeconds: undefined,
                resume: undefined,
                annotated: undefined,
                minScores: undefined,
                maxScores: undefined,
              })
            }
          >
            Reset these filters
          </button>
        )}
      </form>
      <p className="note">
        Duration uses known video and podcast lengths. Quality scores range from 0 to 100 and include
        estimates.
      </p>
    </details>
  )
}

function Subscriptions({ changed }: { changed: () => void }) {
  type Preview = { count: number; invalid: number; duplicates: number; hasSettings: boolean }
  const [file, setFile] = useState<{ input: string; preview: Preview }>()
  const [extended, include] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, warn] = useState('')
  const [result, done] = useState<Awaited<ReturnType<typeof importOpml>>>()
  const [open, show] = useState(false)
  async function select(file?: File) {
    setFile(undefined)
    done(undefined)
    include(false)
    warn('')
    if (!file) return
    setBusy('Reading OPML…')
    try {
      if (file.size > 8 * 1024 * 1024) throw Error('Choose an OPML file up to 8 MB.')
      const input = await file.text()
      const preview = await request<Preview>('import.opml', { input, preview: true })
      setFile({ input, preview })
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  async function submit() {
    if (!file) return
    setBusy('Importing subscriptions… Large lists can take several minutes.')
    warn('')
    try {
      const result = await request<Awaited<ReturnType<typeof importOpml>>>('import.opml', {
        input: file.input,
        extended,
        fresh,
      })
      done(result)
      setFile(undefined)
      show(false)
      changed()
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return (
    <>
      <div className="desk-controls">
        <button
          className="outline"
          aria-expanded={open}
          disabled={!!busy}
          onClick={() => {
            show(!open)
            done(undefined)
            setFile(undefined)
            warn('')
          }}
        >
          Import OPML
        </button>
        <a className="outline" href="/api/export.opml">
          Export OPML
        </a>
        <a className="outline" href="/api/export.opml?settings=1">
          Export with rules &amp; settings
        </a>
      </div>
      <p className="note">
        The extended OPML includes source rules, tags, priorities, quality filters, interests and local
        areas. Keep it private.
      </p>
      {open && (
        <div className="briefing">
          <input
            type="file"
            aria-label="OPML file"
            accept=".opml,.xml,text/xml,application/xml,text/x-opml"
            disabled={!!busy}
            onChange={(e) => void select(e.target.files?.[0])}
          />
          {file && (
            <>
              <p>
                {file.preview.count} unique feeds · {file.preview.duplicates} duplicates ·{' '}
                {file.preview.invalid} invalid URLs. Existing subscriptions stay unchanged.
              </p>
              <div className="desk-controls">
                <label>
                  <input
                    type="checkbox"
                    checked={fresh}
                    disabled={!!busy}
                    onChange={(e) => setFresh(e.target.checked)}
                  />
                  Start with future posts only
                </label>
                {file.preview.hasSettings && (
                  <label>
                    <input
                      type="checkbox"
                      checked={extended}
                      disabled={!!busy}
                      onChange={(e) => include(e.target.checked)}
                    />
                    Import Local Rag rules &amp; settings
                  </label>
                )}
              </div>
              {extended && (
                <p className="note">
                  Only use settings from a trusted file. Rules can mark stories read. Existing
                  preferences take precedence.
                </p>
              )}
              <button
                className="primary"
                disabled={!!busy || (!file.preview.count && !extended)}
                onClick={submit}
              >
                Import subscriptions
              </button>
            </>
          )}
          {busy && <p role="status">{busy}</p>}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      )}
      {result && (
        <div role="status">
          Imported {result.imported} · Skipped {result.skipped} · Errors {result.errors.length}
          {result.queued > 0 && <p>{result.queued} sources will fetch stories on the next sync.</p>}
          {!!result.errors.length && (
            <details>
              <summary>Import details</summary>
              {result.errors.map((error, i) => (
                <p key={i}>{error}</p>
              ))}
            </details>
          )}
        </div>
      )}
    </>
  )
}
