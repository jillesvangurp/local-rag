import { useState } from 'react'
import { ArrowUpRight, Check, Settings2, X } from 'lucide-react'
import type { sharedLinks } from '../server/shared.ts'
import { age, tool } from './client.ts'
import { useLoad } from './desk.tsx'
import './shared.css'

type Page = ReturnType<typeof sharedLinks>
const size = 40

export function SharedLinks({ revision }: { revision: number }) {
  const [days, period] = useState(7)
  const [multiple, together] = useState(false)
  const [source, filter] = useState<number>()
  const [offset, page] = useState(0)
  const [managing, manage] = useState(false)
  const [query, search] = useState('')
  const [saving, busy] = useState(false)
  const [error, warn] = useState('')
  const args = { days, multiple, source, offset, limit: size }
  const { value, status, set } = useLoad<Page>('shared_links', args, revision)
  const accounts = value?.accounts || []
  const selected = accounts.find((a) => a.id === source)
  function show(offset: number) {
    page(offset)
    window.scrollTo(0, 0)
  }
  async function change(id: number, dailyLimit: number) {
    busy(true)
    warn('')
    try {
      await tool('set_shared_limit', { id, dailyLimit })
      if (offset) page(0)
      else set(await tool<Page>('shared_links', args))
    } catch (e) {
      warn((e as Error).message)
    } finally {
      busy(false)
    }
  }
  return (
    <section className="desk shared">
      <h1>Shared links</h1>
      <p>Links from people you follow on Mastodon and Bluesky. Open a name to see the original post.</p>
      <div className="desk-controls">
        <select
          aria-label="Shared links period"
          value={days}
          disabled={saving}
          onChange={(e) => {
            period(+e.target.value)
            page(0)
          }}
        >
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
        <button
          className={'token ' + (multiple ? 'chosen' : '')}
          aria-pressed={multiple}
          disabled={saving}
          onClick={() => {
            together(!multiple)
            page(0)
          }}
        >
          {multiple && <Check />} Multiple accounts
        </button>
        <button className="outline" aria-expanded={managing} onClick={() => manage(!managing)}>
          <Settings2 /> Manage accounts
        </button>
        {selected && (
          <button
            className="token chosen"
            disabled={saving}
            onClick={() => {
              filter(undefined)
              page(0)
            }}
          >
            {selected.name} · {selected.kind} <X />
          </button>
        )}
      </div>
      {managing && (
        <div className="shared-settings">
          <p>
            Choose how many new links each account can add per day. Counts show distinct links in this
            period, before limits. Select a name to see just that account’s links.
          </p>
          <input
            type="search"
            aria-label="Find account"
            placeholder="Find account or platform…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="shared-accounts">
            {accounts
              .filter((a) =>
                [a.name, a.site, a.kind].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
              )
              .sort((a, b) => b.count - a.count)
              .map((a) => (
                <div key={a.id}>
                  <button
                    title={'Show links from ' + a.site}
                    disabled={saving}
                    onClick={() => {
                      filter(a.id)
                      manage(false)
                      page(0)
                    }}
                  >
                    <b>{a.name}</b>
                    <small>
                      {a.kind} · {a.count} {a.count === 1 ? 'link' : 'links'}
                    </small>
                  </button>
                  <select
                    aria-label={'Link limit for ' + a.name + ' on ' + a.kind}
                    value={a.dailyLimit}
                    disabled={saving}
                    onChange={(e) => change(a.id, +e.target.value)}
                  >
                    <option value="-1">All links</option>
                    {[...new Set([1, 3, 5, 10, a.dailyLimit])]
                      .filter((n) => n > 0)
                      .sort((a, b) => a - b)
                      .map((n) => (
                        <option value={n} key={n}>
                          {n} per day
                        </option>
                      ))}
                    <option value="0">Muted</option>
                  </select>
                </div>
              ))}
          </div>
        </div>
      )}
      {status}
      {value && (
        <>
          {!accounts.length ? (
            <p>Use Add source to follow a Mastodon or Bluesky profile.</p>
          ) : !value.total ? (
            <p>No shared links match. Try a longer period or check your account settings.</p>
          ) : (
            <p className="note">
              {value.total} {value.total === 1 ? 'link' : 'links'} · Newest first
            </p>
          )}
          {value.links.map((item) => {
            const url = new URL(item.url)
            const domain = url.hostname.replace(/^www\./, '')
            const destination = domain + url.pathname.replace(/\/$/, '') + url.search
            return (
              <article className="shared-link" key={item.url}>
                <small>
                  <span>{item.title || !item.excerpt ? domain : destination}</span>·{' '}
                  {age(item.published)} · #{item.tags[0]}
                </small>
                <a href={item.url} title={item.url} target="_blank" rel="noreferrer">
                  <strong>{item.title || item.excerpt || destination}</strong>
                  <ArrowUpRight />
                </a>
                {item.title && item.excerpt && item.excerpt !== item.title && <p>{item.excerpt}</p>}
                <div className="shared-by">
                  {item.sources.map((a) => (
                    <a
                      href={a.post}
                      target="_blank"
                      rel="noreferrer"
                      key={a.id}
                      title={'Open post · ' + age(a.published)}
                    >
                      {a.name} · {a.kind}
                    </a>
                  ))}
                </div>
              </article>
            )
          })}
          <div className="desk-controls">
            {offset > 0 && (
              <button className="outline" disabled={saving} onClick={() => show(offset - size)}>
                Newer links
              </button>
            )}
            {offset + size < value.total && (
              <button className="outline" disabled={saving} onClick={() => show(offset + size)}>
                Older links
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
