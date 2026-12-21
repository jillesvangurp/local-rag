import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  LoaderCircle,
  Plus,
  Search,
  Sparkles,
  UserRoundPlus,
} from 'lucide-react'
import type { People, Explore } from '../server/insights.ts'
import { tool, type Card, type Article, type Library, type Filter } from './client.ts'
import { RichText, TagEditor } from './controls.tsx'
import { Priority, SourceGroup } from './panels.tsx'

export function Tldr({ id }: { id: number }) {
  const [text, set] = useState('')
  const [visible, show] = useState(false)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  async function load() {
    if (text) {
      show(!visible)
      return
    }
    wait(true)
    warn('')
    try {
      const data = await tool<{ markdown: string }>('insight', { id, part: 'tldr' })
      set(data.markdown)
      show(true)
    } catch {
      warn('TL;DR unavailable. Check the local model or open the original.')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="tldr">
      <button className="ai-trigger" disabled={busy} onClick={load} aria-expanded={visible}>
        {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
        {busy ? 'Summarizing…' : 'Qwen TL;DR'}
        {text && <ChevronDown />}
      </button>
      {visible && <RichText text={text} />}
      {error && <small className="error">{error}</small>}
    </div>
  )
}

type Props = {
  entityPage: (name: string) => void
  item: Card
  article?: Article
  lib: Library
  open: (id: number) => void
  go: (filter: Filter) => void
  change: (name: string, args: object) => Promise<void>
  follow: (url: string) => void
  askQuestion: (q: string) => void
  edit: (tags: string[]) => void
  filterBy: (tag: string, exclude: boolean) => void
}
export function Research({
  entityPage,
  item,
  article,
  lib,
  open,
  go,
  change,
  follow,
  edit,
  filterBy,
  askQuestion,
}: Props) {
  const [people, setPeople] = useState<People>()
  const [explore, setExplore] = useState<Explore>()
  const [failure, setFailure] = useState<string[]>([])
  const [retry, again] = useState(0)
  const publisher = lib.sources.find((s) => s.id === item.source)
  const ready = !!article
  useEffect(() => {
    if (!ready) return
    let active = true
    setFailure([])
    if (!people)
      void tool<People & { storyTags: string[] }>('insight', { id: item.id, part: 'people' })
        .then((data) => {
          if (active) {
            setPeople(data)
            if (data.storyTags && JSON.stringify(data.storyTags) !== JSON.stringify(item.tags))
              edit(data.storyTags)
          }
        })
        .catch(() => {
          if (active) setFailure((f) => [...f, 'people'])
        })
    if (!explore)
      void tool<Explore>('insight', { id: item.id, part: 'explore' })
        .then((data) => {
          if (active) setExplore(data)
        })
        .catch(() => {
          if (active) setFailure((f) => [...f, 'explore'])
        })
    return () => {
      active = false
    }
  }, [item.id, ready, retry])
  const search = (q: string) => go({ query: q, view: 'all', minPriority: 1 })
  function track(name: string) {
    const followed = lib.topics.some((t) => t.name.toLowerCase() === name.toLowerCase())
    return (
      <button
        className="tracking"
        title={followed ? 'Stop following ' + name : 'Follow mentions of ' + name}
        onClick={() => change('topic', { name, action: followed ? 'remove' : 'track' })}
      >
        {followed ? <Check /> : <UserRoundPlus />}
        {followed ? 'Following' : 'Follow'}
      </button>
    )
  }
  function entity(name: string, person = false) {
    return (
      <div className="entity" key={name}>
        <button
          className="entity-name"
          title={'Search library for ' + name}
          onClick={() => search(name)}
        >
          <Search />
          {name}
        </button>
        <a
          target="_blank"
          rel="noreferrer"
          title={'Look up ' + name + ' on Wikipedia'}
          href={'https://en.wikipedia.org/wiki/Special:Search?go=Go&search=' + encodeURIComponent(name)}
        >
          Wikipedia <ArrowUpRight />
        </a>
        <button className="tracking" onClick={() => entityPage(name)}>
          Explore
        </button>
        {person && track(name)}
      </div>
    )
  }
  const entities = people?.entities || item.entities
  const picks = explore?.recommendations || []
  const related = [...(article?.related || [])].sort(
    (a, b) => Number(picks.some((p) => p.id === b.id)) - Number(picks.some((p) => p.id === a.id)),
  )
  return (
    <aside className="research" id="research" aria-label="Article sidebar">
      <button className="jump" onClick={() => window.scrollTo(0, 0)}>
        Back to story ↑
      </button>
      <section>
        <h3>Story tags</h3>
        <TagEditor target="story" id={item.id} tags={item.tags} onChange={edit} filterBy={filterBy} />
        {people && (
          <div className="tagline suggested">
            {people.tags
              .filter((t) => !item.tags.includes(t))
              .map((t) => (
                <button
                  key={t}
                  title={'Add suggested tag ' + t}
                  onClick={async () => {
                    const r = await tool<{ tags: string[] }>('tag', {
                      id: item.id,
                      target: 'story',
                      action: 'add',
                      name: t,
                    })
                    edit(r.tags)
                  }}
                >
                  <Plus />
                  {t}
                </button>
              ))}
          </div>
        )}
      </section>
      {publisher && (
        <section>
          <h3>Source priority</h3>
          <button className="source-link" onClick={() => go({ source: publisher.id, view: 'queue' })}>
            {publisher.name} <ArrowUpRight />
          </button>
          <Priority source={publisher} change={change} />
          <SourceGroup source={publisher} change={change} />
        </section>
      )}
      <section className="analysis">
        <h3>
          <Sparkles />
          Qwen research
        </h3>
        {(!people || !explore) && !failure.length && (
          <p role="status">
            <LoaderCircle className="spin" />
            {!ready
              ? 'Reading article…'
              : !people
                ? 'Finding people and topics…'
                : 'Finding follow-ups…'}
          </p>
        )}
        {!!failure.length && (
          <button className="retry" onClick={() => again(retry + 1)}>
            Analysis unavailable · Retry
          </button>
        )}
        {people && !!people.people.length && (
          <>
            <h4>People to follow</h4>
            <p>Follow mentions in your library.</p>
            {people.people.map((n) => entity(n, true))}
          </>
        )}
        {!!entities.length && (
          <>
            <h4>In this story</h4>
            {entities.map((n) => entity(n))}
          </>
        )}
        {explore && (
          <>
            {!!explore.searches.length && (
              <>
                <h4>Search your library</h4>
                {explore.searches.map((q) => (
                  <button className="idea" key={q} onClick={() => search(q)}>
                    <Search />
                    {q}
                  </button>
                ))}
              </>
            )}
            {!!explore.questions.length && (
              <>
                <h4>Follow-up questions</h4>
                {explore.questions.map((q) => (
                  <button key={q} className="idea" onClick={() => askQuestion(q)}>
                    <ArrowUpRight />
                    {q}
                  </button>
                ))}
              </>
            )}
            {!!explore.links.length && (
              <>
                <h4>Sources in this article</h4>
                {explore.links.map((url) => {
                  const u = new URL(url)
                  const profile =
                    /^\/@[^/]+\/?$/.test(u.pathname) ||
                    (u.hostname === 'bsky.app' && u.pathname.startsWith('/profile/'))
                  const externalProfile =
                    /^(www\.)?(substack\.com|twitter\.com|x\.com|linkedin\.com|instagram\.com|facebook\.com)$/.test(
                      u.hostname,
                    )
                  const candidate = profile ? url : u.origin
                  return (
                    <div className="entity" key={url}>
                      <a className="entity-name" href={url} target="_blank" rel="noreferrer">
                        {u.hostname.replace(/^www\./, '')}
                        {profile ? u.pathname : ''}
                        <ArrowUpRight />
                      </a>
                      {!externalProfile && (
                        <button className="tracking" onClick={() => follow(candidate)}>
                          <Plus />
                          Add source
                        </button>
                      )}
                    </div>
                  )
                })}
              </>
            )}
          </>
        )}
      </section>
      {!!related.length && (
        <section>
          <h3>
            <BookOpen />
            Related reading
          </h3>
          {related.map((s) => (
            <button key={s.id} className="reading-link" onClick={() => open(s.id)}>
              <small>{s.name}</small>
              {s.title}
              {picks
                .filter((p) => p.id === s.id)
                .map((p) => (
                  <small className="why" key={p.reason}>
                    Qwen · {p.reason}
                  </small>
                ))}
            </button>
          ))}
        </section>
      )}
    </aside>
  )
}
