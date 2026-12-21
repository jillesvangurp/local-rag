import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  Plus,
  Sparkles,
  X,
  Trash2,
  LoaderCircle,
  AtSign,
  Cloud,
  Play,
} from 'lucide-react'
import { request, tool, modes, types, type Library, type History, type Card, age } from './client.ts'

export function Logo({ id, name, kind }: { id: number; name: string; kind: string }) {
  const [failed, set] = useState(false)
  const badge =
    kind === 'Mastodon' ? (
      <AtSign />
    ) : kind === 'Bluesky' ? (
      <Cloud fill="white" />
    ) : kind === 'YouTube' ? (
      <Play fill="white" />
    ) : null
  if (badge)
    return (
      <span title={kind} className={'monogram platform ' + kind}>
        {badge}
      </span>
    )
  return failed ? (
    <span
      className="monogram"
      style={{ background: ['#133864', '#b05432', '#805338', '#365866', '#265346'][id % 5] }}
    >
      {name[0]}
    </span>
  ) : (
    <img className="logo" loading="lazy" src={'/icon/' + id} alt="" onError={() => set(true)} />
  )
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: React.ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
function Options({ items }: { items: Record<string, string> }) {
  return (
    <>
      {Object.entries(items).map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </>
  )
}
export function Follow({
  url = '',
  submit,
}: {
  url?: string
  submit: (name: string, args: object) => Promise<void>
}) {
  const [busy, set] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        set(true)
        try {
          await submit('follow', { ...Object.fromEntries(fd), fresh: fd.has('fresh') })
        } finally {
          set(false)
        }
      }}
    >
      <label>
        Website, feed or profile
        <input
          required
          autoFocus
          name="url"
          defaultValue={url}
          placeholder="example.com or @name@server"
        />
      </label>
      <p>
        Paste a site, RSS or Atom feed, Mastodon or Bluesky profile, YouTube channel or playlist. For
        sites without a feed, Daybook follows article links.
      </p>
      <div className="pair">
        <label>
          Priority
          <select name="mode">
            <Options items={modes} />
          </select>
        </label>
        <label>
          Content
          <select name="category">
            <Options items={{ auto: 'Detect type', ...types }} />
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" name="fresh" />
        Start with future posts only
      </label>
      <details>
        <summary>Custom link selector</summary>
        <label>
          CSS selector for article links
          <input name="selector" placeholder="main article h2 a" />
        </label>
      </details>
      <button className="primary" disabled={busy}>
        {busy ? <LoaderCircle className="spin" /> : <Plus />}
        {busy ? 'Finding stories…' : 'Follow source'}
      </button>
    </form>
  )
}
export function Sources({
  lib,
  change,
  add,
  initial,
}: {
  lib: Library
  initial: string
  change: (name: string, args: object) => Promise<void>
  add: () => void
}) {
  const [query, filter] = useState(initial)
  const matches = lib.sources.filter((s) =>
    (s.name + ' ' + s.kind + ' ' + s.url).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <p>
        Never miss keeps occasional authors in a separate inbox. High volume limits how often a publisher
        appears in For you.
      </p>
      <div className="inline">
        <input
          aria-label="Filter subscriptions"
          placeholder="Filter by source, platform or URL"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        <button className="outline" onClick={add}>
          <Plus />
          Add source
        </button>
      </div>
      <small>
        {matches.length} of {lib.sources.length} subscriptions
      </small>
      <div className="sources">
        {matches.map((s) => (
          <div key={s.id}>
            <div className="sourceName">
              <Logo id={s.id} name={s.name} kind={s.kind} />
              <span>
                {s.name}
                <small>
                  {s.kind} · {s.unread} unread · {s.checked ? age(s.checked) : 'Pending'}
                </small>
              </span>
            </div>
            <select
              aria-label={'Priority for ' + s.name}
              value={s.mode}
              onChange={(e) => change('edit_source', { id: s.id, mode: e.target.value })}
            >
              <Options items={modes} />
            </select>
            <select
              aria-label={'Type for ' + s.name}
              value={s.category}
              onChange={(e) => change('edit_source', { id: s.id, category: e.target.value })}
            >
              <Options items={{ auto: 'Detect type', ...types }} />
            </select>
            <button
              className="icon"
              title="Unfollow"
              onClick={() => {
                if (confirm('Unfollow ' + s.name + '? Saved stories will remain.'))
                  void change('edit_source', { id: s.id, action: 'unfollow' })
              }}
            >
              <Trash2 />
            </button>
            {s.error && <p className="error">{s.error}</p>}
          </div>
        ))}
      </div>
    </>
  )
}
export function Settings({ lib, reload }: { lib: Library; reload: () => void }) {
  const [h, set] = useState<History>()
  const [error, setError] = useState('')
  function sync(body?: object) {
    request<History>('firefox', body)
      .then((data) => {
        set(data)
        if (body) reload()
      })
      .catch((e) => setError(e.message))
  }
  useEffect(() => {
    sync()
  }, [])
  return (
    <div className="prefs">
      <h3>Local models</h3>
      <p>
        {lib.ai.model} · {lib.ai.chat ? 'Ready' : 'Offline'} · {lib.analyzed} stories analyzed
        <br />
        {lib.ai.encoder} · {lib.embedded} of {lib.total} indexed
      </p>
      {lib.ai.error && <p className="error">{lib.ai.error}</p>}
      <h3>Firefox history</h3>
      <p>
        Hide links you’ve already visited. Daybook keeps only a match flag on each story. Your history
        stays on this device.
      </p>
      {h?.profiles.length ? (
        <label>
          Read a local profile every 15 minutes
          <select value={h.profile} onChange={(e) => sync({ profile: e.target.value })}>
            <option value="">Off</option>
            {h.profiles.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      ) : document.documentElement.dataset.firefoxMatches !== undefined ? (
        <p>
          Temporary add-on active. Reload Daybook to check again. Remove the add-on in Firefox to stop
          matching.
        </p>
      ) : (
        <p>
          No accessible profile. In Firefox, open <code>about:debugging</code> → This Firefox → Load
          Temporary Add-on and select <code>firefox/manifest.json</code> in this project. Reload Daybook
          in Firefox to check for matches.
        </p>
      )}
      <p>
        {h?.matches || 0} stories matched {h?.updated ? ' · Checked ' + age(h.updated) : ''}
      </p>
      <div className="inline">
        {h?.profile && (
          <button className="outline" onClick={() => sync({})}>
            Check now
          </button>
        )}
        <button className="outline" onClick={() => sync({ clear: true, profile: '' })}>
          Turn off profile & clear matches
        </button>
      </div>
      {(h?.error || error) && <p className="error">{h?.error || error}</p>}
      <h3>Reading history</h3>
      <p>
        News leaves For you after 4 days and social posts after 2. Never miss stays in your inbox. Read
        and skipped stories expire after 30 days, others after 90. Rated stories last at least 180 days.
        Saved stories stay until you unsave them.
      </p>
      <h3>Connect another assistant</h3>
      <p>Local MCP endpoint</p>
      <code>{location.origin}/mcp</code>
    </div>
  )
}

type Message = {
  role: 'user' | 'assistant'
  content: string
  proposal?: { name: string; args: Record<string, unknown> }
  used?: string[]
}
export function Chat({
  item,
  close,
  open,
  reload,
}: {
  item?: Card
  close: () => void
  open: (id: number) => void
  reload: () => void
}) {
  const [messages, set] = useState<Message[]>([])
  const [text, input] = useState('')
  const [busy, wait] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)
  useEffect(() => {
    bottom.current?.scrollIntoView()
  }, [messages, busy])
  async function send(content: string) {
    if (!content.trim() || busy) return
    const next: Message[] = [...messages, { role: 'user', content }]
    input('')
    set(next)
    wait(true)
    try {
      const res = await request<{ text: string; used: string[]; proposal?: Message['proposal'] }>(
        'chat',
        { id: item?.id, messages: next.slice(-12).map(({ role, content }) => ({ role, content })) },
      )
      set([...next, { role: 'assistant', content: res.text, proposal: res.proposal, used: res.used }])
    } catch {
      set([
        ...next,
        {
          role: 'assistant',
          content:
            'Qwen could not complete this request. Check the local model in Settings or try a shorter question.',
        },
      ])
    } finally {
      wait(false)
    }
  }
  async function approve(m: Message, apply: boolean) {
    wait(true)
    let result = 'Cancelled.'
    try {
      if (apply) {
        const r = await tool<{ name?: string }>(m.proposal!.name, m.proposal!.args)
        result = 'Updated your library' + (r?.name ? ' · ' + r.name : '')
        reload()
      }
    } catch (e) {
      result = String(e)
    } finally {
      wait(false)
    }
    set(messages.map((x) => (m === x ? { role: 'assistant', content: result } : x)))
  }
  return (
    <div className="shade" onClick={close}>
      <aside className="chat" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>
            <Sparkles /> Ask Qwen
          </h2>
          <button className="icon" aria-label="Close chat" onClick={close}>
            <X />
          </button>
        </header>
        {item && <strong className="context">{item.title}</strong>}
        <div className="thread">
          {!messages.length && (
            <div className="prompts">
              <h2>{item ? 'Dig into this story' : 'What’s on your mind?'}</h2>
              {(item
                ? [
                    'What’s the main argument?',
                    'Show me other coverage of this topic',
                    'Save this story',
                  ]
                : [
                    'What should I read today?',
                    'Which stories cover my topics?',
                    'Suggest a new source to follow',
                  ]
              ).map((q) => (
                <button key={q} onClick={() => send(q)}>
                  {q}
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          )}
          {messages.map((m, i) => (
            <div className={'msg ' + m.role} key={i}>
              {!!m.used?.length && <small>Used {m.used.join(', ')}</small>}
              {m.content.split(/(\[\d+\])/).map((part, k) =>
                /^\[\d+\]$/.test(part) ? (
                  <button className="cite" key={k} onClick={() => open(Number(part.slice(1, -1)))}>
                    {part}
                  </button>
                ) : (
                  part
                ),
              )}
              {m.proposal && (
                <div className="proposal">
                  <strong>{m.proposal.name.replaceAll('_', ' ')}</strong>
                  {Object.entries(m.proposal.args).map(([k, v]) => (
                    <div key={k}>
                      {k} · {String(v)}
                    </div>
                  ))}
                  <div className="inline">
                    <button className="primary" disabled={busy} onClick={() => approve(m, true)}>
                      <Check />
                      Apply
                    </button>
                    <button disabled={busy} onClick={() => approve(m, false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {busy && (
            <p>
              <LoaderCircle className="spin" /> Working locally…
            </p>
          )}
          <div ref={bottom} />
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void send(text)
          }}
        >
          <input
            placeholder="Ask about your reading…"
            aria-label="Message"
            autoFocus
            value={text}
            onChange={(e) => input(e.target.value)}
          />
          <button className="primary" aria-label="Send" disabled={busy || !text.trim()}>
            <ArrowUp />
          </button>
        </form>
        <small>Local Qwen · Check important details against the source</small>
      </aside>
    </div>
  )
}
