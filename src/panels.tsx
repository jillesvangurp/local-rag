import { localeLabel } from './locale.ts'
import { Learning } from './learning.tsx'
import { FeedPreview } from './discover.tsx'
import { LocaleFilter, RichText, groups } from './controls.tsx'
import { SourceRefresh } from './refresh.tsx'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  type ModelSettings,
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
  const [address, setAddress] = useState(url)
  const [selector, setSelector] = useState('')
  const [preview, showPreview] = useState(!!url)
  function previewOnEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      showPreview(!!address.trim())
    }
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        set(true)
        try {
          await submit('follow', {
            ...Object.fromEntries(fd),
            locale: fd.get('locale') || undefined,
            priority: Number(fd.get('priority')) || undefined,
            fresh: fd.has('fresh'),
          })
        } finally {
          set(false)
        }
      }}
    >
      <div className="preview-address inline">
        <label>
          Website, feed or profile
          <input
            required
            autoFocus={!url}
            name="url"
            value={address}
            maxLength={2048}
            onChange={(e) => {
              setAddress(e.target.value)
              showPreview(false)
            }}
            onKeyDown={previewOnEnter}
            placeholder="example.com or @name@server"
          />
        </label>
        <button
          type="button"
          className="outline"
          disabled={!address.trim() || busy}
          onClick={() => showPreview(!preview)}
        >
          {preview ? 'Hide preview' : 'Preview'}
        </button>
      </div>
      {preview ? (
        <FeedPreview url={address.trim()} selector={selector} />
      ) : (
        <p>
          Paste a site, RSS or Atom feed, Mastodon or Bluesky profile, YouTube channel or playlist. For
          sites without a feed, Local Rag follows article links.
        </p>
      )}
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
      <label>
        Source locale
        <input name="locale" placeholder="Automatic (e.g. en-US)" maxLength={12} />
      </label>
      <label className="check">
        <input type="checkbox" name="fresh" />
        Start with future posts only
      </label>
      <details>
        <summary>Custom link selector</summary>
        <label>
          CSS selector for article links
          <input
            name="selector"
            placeholder="main article h2 a"
            maxLength={250}
            value={selector}
            onChange={(e) => {
              setSelector(e.target.value)
              showPreview(false)
            }}
            onKeyDown={previewOnEnter}
          />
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
      <label className="source-group">
        Locale
        <select
          className="shelf-choice"
          aria-label={'Locale for ' + source.name}
          value={source.locale}
          onChange={(e) => {
            const locale =
              e.target.value || prompt('Enter a locale such as fr-CA', source.locale)?.trim()
            if (locale && locale !== source.locale) void change('edit_source', { id: source.id, locale })
          }}
        >
          {[...new Set(['en-US', 'en-GB', 'nl-NL', 'de-DE', source.locale])].map((tag) => (
            <option value={tag} key={tag}>
              {localeLabel(tag)}
            </option>
          ))}
          <option value="">Other…</option>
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
  rules,
  lib,
  reload,
  refreshing,
  change,
  add,
  initial,
}: {
  lib: Library
  model?: string
  rules: (id: number) => void
  initial: string
  reload: () => void
  refreshing: boolean
  change: (name: string, args: object) => Promise<void>
  add: () => void
}) {
  const [query, filter] = useState(initial)
  const [level, setLevel] = useState(0)
  const [group, setGroup] = useState('')
  const [locale, setLocale] = useState<string>()
  const matches = lib.sources.filter(
    (s) =>
      (!locale || s.locale === locale || s.locale.startsWith(locale + '-')) &&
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
        <LocaleFilter sources={lib.sources} value={locale} change={setLocale} />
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
                <span className="tagline story-tags">
                  {s.manualTags.map((t) => (
                    <span className="token" data-tag="source" key={'@' + t}>
                      @{t}
                    </span>
                  ))}
                  {s.negatedTags.map((t) => (
                    <span className="token negative" data-tag="source" key={'-' + t}>
                      −@{t}
                    </span>
                  ))}
                  {s.articleTags.slice(0, 4).map(({ name }) => (
                    <span className="token" data-tag="keyword" key={name}>
                      #{name}
                    </span>
                  ))}
                </span>
                <SourceGroup source={s} change={change} />
                <button className="rule-back" onClick={() => rules(s.id)}>
                  Rules{s.ruleCount ? ' (' + s.ruleCount + ')' : ''}
                </button>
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
                if (confirm('Unfollow ' + s.name + '?'))
                  void change('edit_source', { id: s.id, action: 'unfollow' })
              }}
            >
              <Trash2 />
            </button>
            <SourceRefresh compact change={change} source={s} refreshing={refreshing} reload={reload} />
            {s.error && <p className="error">{s.error}</p>}
          </div>
        ))}
      </div>
    </>
  )
}
const modelRoles = [
  ['chatModel', 'Chat and tools'],
  ['model', 'Summaries and analysis'],
  ['decisionModel', 'Classification and tags'],
  ['encoder', 'Search embeddings'],
] as const
function LocalModels({ lib, reload }: { lib: Library; reload: () => void }) {
  const [data, setData] = useState<ModelSettings>()
  const [choice, choose] = useState<ModelSettings['selected']>(lib.ai)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [saved, setSaved] = useState(false)
  async function load(save = false) {
    setBusy(true)
    fail('')
    setSaved(false)
    try {
      const result = await request<ModelSettings>('models', save ? choice : undefined)
      setData(result)
      choose(result.selected)
      setSaved(save)
      reload()
    } catch (e) {
      fail(
        save && e instanceof Error
          ? e.message
          : 'Feeds and keyword search work without AI. To use local models, start Ollama and click Refresh list.',
      )
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  const dirty = modelRoles.some(([role]) => choice[role] !== data?.selected[role])
  return (
    <div className="model-settings">
      <h3>Local models</h3>
      {modelRoles.map(([role, label]) => {
        const options =
          data?.options.filter((m) =>
            role === 'encoder' ? m.embedding : role === 'decisionModel' ? m.decision : m.completion,
          ) || []
        const current = options.find(
          (m) => m.name === choice[role] || m.name === choice[role] + ':latest',
        )
        return (
          <label key={role}>
            {label}
            <select
              aria-label={label}
              disabled={busy || (!options.length && role !== 'decisionModel')}
              value={current?.name || choice[role]}
              onChange={(e) => {
                choose({ ...choice, [role]: e.target.value })
                setSaved(false)
              }}
            >
              {role === 'decisionModel' && <option value="">Off · Feed rules only</option>}
              {!current && choice[role] && (
                <option disabled value={choice[role]}>
                  {choice[role]}
                  {data ? ' · Unavailable' : ''}
                </option>
              )}
              {options.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} · {(m.size / 1e9).toFixed(1)} GB on disk
                </option>
              ))}
            </select>
          </label>
        )
      })}
      <p>
        Chat, TL;DR and research run on request. Generated answers are in English. Configure background
        reviews under Learning.
      </p>
      <small>
        {lib.ai.chat ? 'Chat ready' : 'Chat offline'} ·{' '}
        {lib.ai.decisions ? 'Classifier ready' : 'Feed rules only'} · {lib.embedded} of {lib.total}{' '}
        indexed
      </small>
      {data && choice.encoder !== data.selected.encoder && (
        <p>
          Changing embeddings rebuilds the search index in the background. Keyword search stays
          available.
        </p>
      )}
      {choice.chatModel !== choice.model && (
        <p>
          Ollama may keep both models in memory. Choose the same one for chat and analysis to save RAM.
        </p>
      )}
      <div className="inline">
        <button className="primary" disabled={busy || !data || !dirty} onClick={() => load(true)}>
          Save models
        </button>
        <button className="outline" disabled={busy} onClick={() => load()}>
          Refresh list
        </button>
        {saved && <small role="status">Saved</small>}
      </div>
      <small>
        Install another model with <code>ollama pull &lt;model&gt;</code>, then refresh the list.
      </small>
      {(error || lib.ai.error) && <p className="error">{error || lib.ai.error}</p>}
    </div>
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
      <LocalModels lib={lib} reload={reload} />
      <Learning key={lib.ai.decisionModel + lib.ai.model} />
      <h3>Firefox history</h3>
      <p>
        Hide links you’ve already visited. Local Rag keeps only a match flag on each story. Your history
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
          To choose a folder, run <code>&quot;./Local Rag.command&quot; firefox:build</code> in the
          extracted ZIP folder or <code>npm run firefox:build</code> in a source checkout. Then reopen
          Settings.
        </p>
      ) : (
        h &&
        !h.profiles.length && (
          <p>
            No accessible profile. Set <code>READER_FIREFOX_PROFILES</code> to the directory containing
            your Firefox profiles and restart Local Rag.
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
        News leaves For you after 4 days and social posts after 2. Never miss keeps unread stories. Read
        stories expire after 30 days, others after 90. Ratings extend retention to at least 180 days.
        Stories with personal notes stay while the note is attached.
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
  visible,
  model,
  initial,
  item,
  close,
  open,
  reload,
}: {
  visible: boolean
  model?: string
  initial: string
  item?: Card
  close: () => void
  open: (id: number) => void
  reload: () => void
}) {
  const [messages, set] = useState<Message[]>([])
  const [text, input] = useState('')
  const [busy, wait] = useState(false)
  const composer = useRef<HTMLInputElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (visible && initial) input(initial)
  }, [visible, initial])
  useEffect(() => {
    bottom.current?.scrollIntoView()
  }, [visible, messages, busy])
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
            'The assistant could not complete this request. Check the local model in Settings or try a shorter question.',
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
  // Keep the thread, draft and pending requests alive while the drawer is closed.
  if (!visible) return null
  return (
    <div className="shade" onClick={close}>
      <aside className="chat" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>
            <Sparkles /> Ask AI
          </h2>
          <button
            className="clear"
            disabled={busy || (!messages.length && !text)}
            onClick={() => {
              set([])
              input('')
              composer.current?.focus()
            }}
          >
            <Plus /> New chat
          </button>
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
                ? ['What’s the main argument?', 'Show me other coverage of this topic']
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
            ref={composer}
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
        <small>{model || 'Local AI'} · Check important details against the source</small>
      </aside>
    </div>
  )
}
