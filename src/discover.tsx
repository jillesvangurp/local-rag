import { localeLabel } from './locale.ts'
import { useState } from 'react'
import { ArrowUpRight, Plus } from 'lucide-react'
import type { previewFeed } from '../server/library.ts'
import type { suggestions } from '../server/rank.ts'
import { age } from './client.ts'
import { useLoad, type Nav } from './desk.tsx'

type Preview = Awaited<ReturnType<typeof previewFeed>>
type Suggestion = ReturnType<typeof suggestions>[number]

function Site({ url }: { url: string }) {
  return (
    <a className="open-site" href={url} target="_blank" rel="noopener noreferrer">
      Open site <ArrowUpRight />
    </a>
  )
}

function Headlines({ feed, compact = false }: { feed: Preview; compact?: boolean }) {
  return (
    <ul className="sample-stories">
      {feed.articles.slice(0, compact ? 3 : undefined).map((story, i) => (
        <li key={story.url}>
          <a href={story.url} target="_blank" rel="noopener noreferrer">
            {story.title} <ArrowUpRight />
          </a>
          {(!compact || !i) && (
            <>
              <small>
                {[story.author, story.published && age(story.published)].filter(Boolean).join(' · ')}
              </small>
              {story.excerpt && <p>{story.excerpt}</p>}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export function FeedPreview({ url, selector }: { url: string; selector: string }) {
  const { value, status } = useLoad<Preview>('preview_feed', { url, selector })
  if (!value) return status
  return (
    <div className="feed-preview" aria-live="polite">
      <div className="inline wrap">
        <h3>{value.name}</h3>
        <Site url={value.site} />
      </div>
      <small>
        {value.kind} {value.locale && <>· {localeLabel(value.locale)}</>}
        {value.via && ' via ' + value.via} ·{' '}
        {value.count > value.articles.length ? `Showing ${value.articles.length} of ` : ''}
        {value.count} recent {value.count === 1 ? 'story' : 'stories'}
      </small>
      {value.count ? <Headlines feed={value} /> : <p>No articles found in the last 90 days.</p>}
    </div>
  )
}

function Publication({ source, follow }: { source: Suggestion; follow: Nav['follow'] }) {
  const { value, status } = useLoad<Preview>('preview_feed', { url: source.url, unseenOnly: true })
  return (
    <div className="publication">
      <h2>{source.name}</h2>
      <small>{source.via}</small>
      {status}
      {value &&
        (value.count ? <Headlines feed={value} compact /> : <p>No new articles in the last 90 days.</p>)}
      <div className="inline wrap">
        <button className="outline" onClick={() => follow(source.url)}>
          <Plus />
          Preview &amp; add
        </button>
        <Site url={value?.site || new URL(source.url).origin} />
      </div>
    </div>
  )
}

export function DiscoverSources({ nav, revision }: { nav: Nav; revision: number }) {
  const { value, status } = useLoad<Suggestion[]>('discover_sources', {}, revision)
  const [limit, setLimit] = useState(6)
  const [linkedLimit, setLinkedLimit] = useState(6)
  if (!value) return status
  const publications = value.filter((s) => s.independent)
  const linked = value.filter((s) => !s.independent)
  return (
    <>
      {!value.length && <p>No new sources found. Try looking through references below.</p>}
      <div className="publications">
        {publications.slice(0, limit).map((source) => (
          <Publication key={source.url} source={source} follow={nav.follow} />
        ))}
      </div>
      {publications.length > limit && (
        <button className="outline load" onClick={() => setLimit(limit + 6)}>
          More publications
        </button>
      )}
      {!!linked.length && (
        <div className="recommend">
          <h3>Linked by your sources</h3>
          <div>
            {linked.slice(0, linkedLimit).map((d) => (
              <div className="linked-site" key={d.url}>
                <button onClick={() => nav.follow(d.url)}>
                  <span>
                    {d.name}
                    <small>Via {d.via}</small>
                  </span>
                  Preview
                </button>
                <a
                  className="icon"
                  aria-label={'Open ' + d.name + ' in a new tab'}
                  href={d.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ArrowUpRight />
                </a>
              </div>
            ))}
          </div>
          {linked.length > linkedLimit && (
            <button className="outline load" onClick={() => setLinkedLimit(linkedLimit + 6)}>
              More linked sites
            </button>
          )}
        </div>
      )}
    </>
  )
}
