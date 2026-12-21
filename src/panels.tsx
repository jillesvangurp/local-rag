import { RichText, groups } from './controls.tsx'
import { SourceRefresh } from './refresh.tsx'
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
import {
  request,
  tool,
  priorityNames,
  sourceSections,
  type Publisher,
  types,
  type Library,
  type History,
  type Card,
  age,
} from './client.ts'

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
  const [category, setCategory] = useState('auto')
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        set(true)
        try {
          await submit('follow', {
            ...Object.fromEntries(fd),
            priority: Number(fd.get('priority')) || undefined,
            fresh: fd.has('fresh'),
          })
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
        sites without a feed, News Agent follows article links.
      </p>
      <div className="pair">
        <label>
          Priority
          <select name="priority">
            {priorityNames.map((name, i) => (
              <option value={i} key={i}>
                {i ? i + ' · ' : ''}
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Content
          <select name="category" onChange={(e) => setCategory(e.target.value)}>
            <Options items={{ auto: 'Detect type', ...types }} />
          </select>
        </label>
      </div>
      {category === 'news' && (
        <label>
          News section
          <select name="newsSection">
            <Options items={{ auto: 'Automatic', ...sourceSections }} />
          </select>
        </label>
      )}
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
export function SourceGroup({
  source,
  change,
}: {
  source: Publisher
  change: (name: string, args: object) => Promise<void>
}) {
  return (
    <>
      <label className="source-group">
        Group
        <select
          className="shelf-choice"
          aria-label={'Source group for ' + source.name}
          value={source.assignedShelf}
          onChange={(e) => change('edit_source', { id: source.id, shelf: e.target.value })}
        >
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
          <option value="">{source.assignedShelf ? 'Automatic' : 'Auto · ' + source.shelf}</option>
        </select>
      </label>
      {source.shelf === 'News' && (
        <label className="source-group">
          Section
          <select
            className="shelf-choice news-choice"
            aria-label={'News section for ' + source.name}
            value={source.assignedNewsSection}
            onChange={(e) => change('edit_source', { id: source.id, newsSection: e.target.value })}
          >
            <option value="auto">
              {source.assignedNewsSection === 'auto'
                ? 'Auto · ' + sourceSections[source.newsSection]
                : 'Automatic'}
            </option>
            <Options items={sourceSections} />
          </select>
        </label>
      )}
    </>
  )
}

export function Priority({
  source,
  change,
}: {
  source: Publisher
  change: (name: string, args: object) => Promise<void>
}) {
  const [value, setValue] = useState(source.priority)
  const pending = useRef<number | undefined>(undefined)
  useEffect(() => {
    setValue(source.priority)
  }, [source.id, source.priority])
  const commit = () => {
    const priority = pending.current
    pending.current = undefined
    if (priority !== undefined && priority !== source.priority)
      void change('edit_source', { id: source.id, priority })
  }
  return (
    <div className="level" title={source.explanation}>
      <div>
        <b>{value}</b> {priorityNames[value]}
        {source.manual ? (
          <button
            title={'Reset to automatic (' + source.autoPriority + ')'}
            onClick={() => change('edit_source', { id: source.id, action: 'automatic' })}
          >
            Reset
          </button>
        ) : (
          <small>Auto</small>
        )}
      </div>
      <input
        aria-label={'Priority for ' + source.name}
        aria-valuetext={value + ' · ' + priorityNames[value]}
        type="range"
        min="1"
        max="5"
        step="1"
        value={value}
        onChange={(e) => {
          pending.current = +e.target.value
          setValue(+e.target.value)
        }}
        onPointerUp={commit}
        onBlur={commit}
        onKeyUp={commit}
      />
    </div>
  )
}
export function Sources({
  lib,
  reload,
  refreshing,
  change,
  add,
  initial,
}: {
  lib: Library
  initial: string
  reload: () => void
  refreshing: boolean
  change: (name: string, args: object) => Promise<void>
  add: () => void
}) {
  const [query, filter] = useState(initial)
  const [level, setLevel] = useState(0)
  const [group, setGroup] = useState('')
  const matches = lib.sources.filter(
    (s) =>
      (!group || s.shelf === group) &&
      (!level || s.priority === level) &&
      [s.name, s.kind, s.url, ...s.tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <p>
        For you shows up to 1, 3, 7 or 15 picks per source at levels 1–4. Only you can set 5 to keep
        every unread item in Never miss. Reset restores the estimate.
      </p>
      <div className="inline">
        <input
          aria-label="Filter subscriptions"
          placeholder="Filter by source, tag, platform or URL"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        <select
          className="level-filter"
          aria-label="Filter by priority"
          value={level}
          onChange={(e) => setLevel(+e.target.value)}
        >
          <option value="0">All priorities</option>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n} · {lib.sources.filter((s) => s.priority === n).length} sources
            </option>
          ))}
        </select>
        <button className="outline" onClick={add}>
          <Plus />
          Add source
        </button>
      </div>
      <div className="group-tabs">
        {['', ...groups].map((g) => (
          <button
            key={g}
            className={'token ' + (group === g ? 'chosen' : '')}
            onClick={() => setGroup(g)}
          >
            {g || 'All sources'}
          </button>
        ))}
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
                  {s.kind} · {s.unread} unread
                </small>
                <small>{s.explanation}</small>
                {!!s.tags.length && (
                  <small>
                    {s.tags
                      .slice(0, 4)
                      .map((t) => '#' + t)
                      .join(' · ')}
                  </small>
                )}
                <SourceGroup source={s} change={change} />
              </span>
            </div>
            <Priority key={s.id} source={s} change={change} />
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
            <SourceRefresh compact source={s} refreshing={refreshing} reload={reload} />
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
  const [checking, setChecking] = useState(false)
  function sync(body?: object) {
    setError('')
    setChecking(true)
    request<History>('firefox', body)
      .then((data) => {
        set(data)
        if (body) reload()
      })
      .catch((e) => setError(e.message))
      .finally(() => setChecking(false))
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
        Hide links you’ve already visited. News Agent keeps only a match flag on each story. Your history
        stays on this device.
      </p>
      {h && h.profile === h.picker && <p>Selected Firefox folder · Checking every 15 minutes</p>}
      {h && h.profiles.length > 0 && h.profile !== h.picker && (
        <label>
          Read a local profile every 15 minutes
          <select
            disabled={checking}
            value={h.profile}
            onChange={(e) => sync({ profile: e.target.value })}
          >
            <option value="">Off</option>
            {h.profiles.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      )}
      {h?.canChoose ? (
        <>
          {(!h.profile || h.error) && (
            <p>
              In Firefox, open <code>about:profiles</code> and find the active profile’s Root Directory.
              Choose that folder to allow read-only checks every 15 minutes.
            </p>
          )}
          <button disabled={checking} className="outline" onClick={() => sync({ profile: h.picker })}>
            {h.profile === h.picker ? 'Change Firefox folder' : 'Choose Firefox folder…'}
          </button>
        </>
      ) : h?.macOS && !h.profiles.length ? (
        <p>
          Run <code>npm run firefox:build</code> in the project and reopen Settings to choose a profile
          folder.
        </p>
      ) : (
        h &&
        !h.profiles.length && (
          <p>
            No accessible profile. Set <code>READER_FIREFOX_PROFILES</code> to the directory containing
            your Firefox profiles and restart News Agent.
          </p>
        )
      )}
      {!h?.profile && document.documentElement.dataset.firefoxMatches !== undefined && (
        <p>Temporary add-on active. Remove it in Firefox to stop checking on reload.</p>
      )}
      <p>
        {h?.matches || 0} {h?.matches === 1 ? 'story' : 'stories'} matched{' '}
        {checking ? ' · Checking…' : h?.updated ? ' · Checked ' + age(h.updated) : ''}
      </p>
      <div className="inline">
        {h?.profile && (
          <>
            <button disabled={checking} className="outline" onClick={() => sync({})}>
              Check now
            </button>
            <button disabled={checking} className="outline" onClick={() => sync({ profile: '' })}>
              Turn off
            </button>
          </>
        )}
        <button
          disabled={checking}
          className="outline"
          onClick={() => sync({ clear: true, profile: '' })}
        >
          {h?.profile ? 'Turn off & clear matches' : 'Clear matches'}
        </button>
      </div>
      {(error || h?.error) && <p className="error">{error || h?.error}</p>}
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
  initial,
  item,
  close,
  open,
  reload,
}: {
  initial: string
  item?: Card
  close: () => void
  open: (id: number) => void
  reload: () => void
}) {
  const [messages, set] = useState<Message[]>([])
  const [text, input] = useState(initial)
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
              {m.role === 'assistant' ? <RichText text={m.content} open={open} /> : m.content}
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
