import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  ListFilter,
  LoaderCircle,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { getRules, reviewRules } from '../server/rule-tools.ts'
import type { RuleConfig, SourceRule } from '../server/source-rules.ts'
import { tool, type Publisher } from './client.ts'
import { Logo } from './panels.tsx'
import './rules.css'

type Report = ReturnType<typeof getRules>
type Review = Awaited<ReturnType<typeof reviewRules>>
export type OpenRules = (source?: number, review?: boolean) => void
const fields = {
  title: 'Title',
  excerpt: 'Feed excerpt',
  author: 'Author',
  url: 'URL',
  section: 'Section',
  tag: 'Tag',
  all: 'All stories',
}
const blank: SourceRule = {
  name: '',
  enabled: true,
  field: 'title',
  regex: false,
  pattern: '',
  addTags: [],
  removeTags: [],
  priority: null,
  markRead: false,
}

export function Rules({
  sources,
  initial,
  review,
  saved,
}: {
  sources: Publisher[]
  initial?: number
  review: boolean
  saved: () => void
}) {
  const [target, select] = useState({ id: initial, review })
  const { id } = target
  const [query, search] = useState('')
  if (id)
    return (
      <Editor
        key={id}
        source={id}
        autoReview={target.review}
        back={() => select({ id: undefined, review: false })}
        saved={saved}
      />
    )
  const list = sources
    .filter((s) =>
      [s.name, s.url, s.kind, ...s.manualTags]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.ruleCount - a.ruleCount || b.manualTags.length - a.manualTags.length)
  return (
    <div className="rule-list">
      <input
        autoFocus
        type="search"
        aria-label="Find source rules"
        placeholder="Find a source by name, URL or default tag"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <p>
        {list.length} {list.length === 1 ? 'source' : 'sources'} · Choose a source to edit its default
        tags and rules.
      </p>
      {list.map((s) => (
        <button key={s.id} onClick={() => select({ id: s.id, review: false })}>
          <Logo id={s.id} name={s.name} kind={s.kind} />
          <span>
            {s.name}
            <small>{s.manualTags.map((t) => '#' + t).join(' · ') || s.url}</small>
          </span>
          <small>
            {s.ruleCount || 'No'} {s.ruleCount === 1 ? 'rule' : 'rules'}
          </small>
          <ChevronRight />
        </button>
      ))}
    </div>
  )
}

function Tags({
  label,
  values,
  change,
}: {
  label: string
  values: string[]
  change: (tags: string[]) => void
}) {
  // Keep the trailing comma while typing. The draft always contains an array.
  const [text, set] = useState(values.join(', '))
  const parse = (input: string) =>
    input
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  const value = JSON.stringify(parse(text)) === JSON.stringify(values) ? text : values.join(', ')
  return (
    <label>
      {label}
      <input
        value={value}
        placeholder="Comma-separated tags"
        onChange={(e) => {
          set(e.target.value)
          change(parse(e.target.value))
        }}
      />
    </label>
  )
}

function Condition({ rule: r, edit }: { rule: SourceRule; edit: (patch: Partial<SourceRule>) => void }) {
  return (
    <div className="rule-form">
      <label>
        Rule name
        <input
          value={r.name}
          maxLength={80}
          placeholder="e.g. Match reports"
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <div className="rule-line">
        <label>
          Match
          <select
            value={r.field}
            onChange={(e) => edit({ field: e.target.value as SourceRule['field'] })}
          >
            {Object.entries(fields).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {r.field !== 'all' && (
          <>
            <label>
              Condition
              <select
                value={r.regex ? 'regex' : 'literal'}
                onChange={(e) => edit({ regex: e.target.value === 'regex' })}
              >
                <option value="literal">Contains</option>
                <option value="regex">Regex</option>
              </select>
            </label>
            <label className="rule-pattern">
              Pattern
              <input
                maxLength={256}
                placeholder={r.regex ? '^(Sports|Football)' : 'Football'}
                value={r.pattern}
                onChange={(e) => edit({ pattern: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
      {r.field !== 'all' && (
        <small>
          Case insensitive{r.regex ? ' · RE2 syntax without / delimiters' : ''}
          {r.field === 'excerpt' ? ' · First 700 characters' : ''}
        </small>
      )}
      <div className="rule-line">
        <Tags label="Add tags" values={r.addTags} change={(addTags) => edit({ addTags })} />
        <Tags label="Remove tags" values={r.removeTags} change={(removeTags) => edit({ removeTags })} />
      </div>
      <div className="rule-line">
        <label>
          Reading priority
          <select
            value={r.priority ?? ''}
            onChange={(e) => edit({ priority: (e.target.value || null) as SourceRule['priority'] })}
          >
            <option value="">Unchanged</option>
            <option value="lead">Lead</option>
            <option value="read">Read</option>
            <option value="skim">Skim</option>
            <option value="avoid">Avoid</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={r.markRead}
            onChange={(e) => edit({ markRead: e.target.checked })}
          />{' '}
          Mark as read
        </label>
      </div>
    </div>
  )
}

function Impact({ report: r }: { report: Report }) {
  return (
    <details className="rule-impact">
      <summary>
        {r.matched} of {r.total} stories match · {r.changed} changed · {r.newlyRead} newly read
        {r.newlyUnread ? ' · ' + r.newlyUnread + ' newly unread' : ''}
      </summary>
      {r.examples.map((s) => {
        const describe = (state: typeof s.after) =>
          [
            state.priority + ' priority',
            state.read ? 'read' : 'unread',
            ...state.tags.map((t) => '#' + t),
          ].join(' · ')
        return (
          <div key={s.id}>
            <strong>{s.title}</strong>
            <small>{s.matches.length ? 'Matched ' + s.matches.join(', ') : 'No rule matched'}</small>
            {s.different && <small>Before · {describe(s.before)}</small>}
            <small>
              {s.different ? 'After · ' : ''}
              {describe(s.after)}
            </small>
          </div>
        )
      })}
    </details>
  )
}

function Editor({
  source,
  autoReview,
  back,
  saved,
}: {
  source: number
  autoReview: boolean
  back: () => void
  saved: () => void
}) {
  const [base, setBase] = useState<Report>()
  const [draft, setDraft] = useState<RuleConfig>()
  const [report, show] = useState<Report>()
  const [undo, setUndo] = useState<RuleConfig>()
  const [reason, explain] = useState('')
  const [guidance, instruct] = useState('')
  const [busy, working] = useState('Loading rules')
  const [error, warn] = useState('')
  const [open, expand] = useState<number>()
  const [notice, notify] = useState('')
  function change(config: RuleConfig) {
    setDraft(config)
    show(undefined)
    warn('')
    notify('')
  }
  async function run(action: 'load' | 'preview' | 'review' | 'save') {
    working(
      {
        load: 'Loading rules',
        preview: 'Checking matches',
        review: 'Reviewing with AI',
        save: 'Saving rules',
      }[action],
    )
    warn('')
    notify('')
    try {
      if (action === 'review') {
        const response = await tool<Review>('review_source_rules', { source, config: draft, guidance })
        if (response.revision !== base?.revision)
          throw Error('Source rules changed. Reload before reviewing.')
        setUndo(draft ?? base?.config)
        explain(response.reason)
        setDraft(response.config)
        expand(undefined)
        show(response)
      } else if (action === 'preview') {
        show(await tool<Report>('preview_source_rules', { source, config: draft }))
        requestAnimationFrame(() =>
          document.querySelector('.rule-impact')?.scrollIntoView({ block: 'center' }),
        )
      } else {
        const response =
          action === 'load'
            ? await tool<Report>('get_source_rules', { source })
            : await tool<Report>('set_source_rules', { source, config: draft, revision: base!.revision })
        setBase(response)
        setDraft(response.config)
        show(response)
        setUndo(undefined)
        explain('')
        if (action === 'save') {
          saved()
          notify('Rules saved')
        }
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      working('')
    }
  }
  useEffect(() => {
    void run('load')
  }, [source])
  useEffect(() => {
    if (base && autoReview) void run('review')
  }, [!!base])
  const dirty = JSON.stringify(draft) !== JSON.stringify(base?.config)
  function replace(rules: SourceRule[], index?: number) {
    change({ ...draft!, rules })
    expand(index)
  }
  return (
    <div className="rule-editor">
      <button
        className="rule-back"
        onClick={() => {
          if (!dirty || confirm('Discard unsaved rule changes?')) back()
        }}
      >
        <ArrowLeft />
        All sources
      </button>
      {draft && base && (
        <>
          <h3>{base.name}</h3>
          <fieldset disabled={!!busy}>
            <div className="rule-review">
              <input
                aria-label="Review guidance"
                placeholder="Optional instructions for the AI"
                value={guidance}
                maxLength={800}
                onChange={(e) => instruct(e.target.value)}
              />
              <button className="outline" onClick={() => run('review')}>
                <Sparkles />
                Review rules with AI
              </button>
            </div>
            {reason && (
              <div className="rule-advice">
                <strong>AI review · Proposal only</strong>
                <p>{reason}</p>
                <button
                  onClick={() => {
                    change(undo!)
                    setUndo(undefined)
                    explain('')
                    expand(undefined)
                  }}
                >
                  Undo AI changes
                </button>
              </div>
            )}
            <Tags
              label="Default tags"
              values={draft.defaultTags}
              change={(defaultTags) => change({ ...draft, defaultTags })}
            />
            <Tags
              label="Negated tags"
              values={draft.negatedTags}
              change={(negatedTags) => change({ ...draft, negatedTags })}
            />
            <p>
              Defaults apply before rules run, from top to bottom. Negated tags are suppressed after
              rules. Manual story edits take precedence.
            </p>
            {draft.rules.map((r, i) => {
              const rules = [...draft.rules]
              function move(to: number) {
                rules.splice(i, 1)
                rules.splice(to, 0, r)
                replace(rules, to)
              }
              function edit(patch: Partial<SourceRule>) {
                rules[i] = { ...r, ...patch }
                replace(rules, open)
              }
              const summary = [
                r.field === 'all'
                  ? 'All stories'
                  : fields[r.field] + (r.regex ? ' matches ' : ' contains ') + r.pattern,
                ...r.addTags.map((t) => '+#' + t),
                ...r.removeTags.map((t) => '−#' + t),
                r.priority,
                r.markRead ? 'Mark read' : '',
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <div className="rule-row" key={i}>
                  <div className="rule-head">
                    <input
                      aria-label={'Enable rule ' + (i + 1)}
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) => edit({ enabled: e.target.checked })}
                    />
                    <button
                      aria-expanded={open === i}
                      onClick={() => expand(open === i ? undefined : i)}
                    >
                      <span>
                        {i + 1}. {r.name || 'New rule'}
                        {!r.enabled ? ' · Off' : ''}
                        {undo && JSON.stringify(undo.rules[i]) !== JSON.stringify(r) ? ' · Edited' : ''}
                        <small>{summary}</small>
                      </span>
                      {report && (
                        <small>
                          {report.counts[i]} {report.counts[i] === 1 ? 'match' : 'matches'}
                        </small>
                      )}
                    </button>
                    <button aria-label="Move up" disabled={!i} onClick={() => move(i - 1)}>
                      <ArrowUp />
                    </button>
                    <button
                      aria-label="Move down"
                      disabled={i === rules.length - 1}
                      onClick={() => move(i + 1)}
                    >
                      <ArrowDown />
                    </button>
                    <button
                      aria-label="Delete rule"
                      onClick={() => replace(rules.filter((_, n) => n !== i))}
                    >
                      <Trash2 />
                    </button>
                  </div>
                  {open === i && <Condition rule={r} edit={edit} />}
                </div>
              )
            })}
            <button
              className="outline"
              disabled={draft.rules.length >= 50}
              onClick={() => replace([...draft.rules, blank], draft.rules.length)}
            >
              <Plus />
              Add rule
            </button>
            {report && <Impact report={report} />}
          </fieldset>
        </>
      )}
      <div className="rule-footer">
        {error && (
          <div role="alert">
            {error} <button onClick={() => run('load')}>Reload saved rules</button>
          </div>
        )}
        {busy && (
          <span role="status">
            <LoaderCircle className="spin" />
            {busy}…
          </span>
        )}
        {notice && <span role="status">{notice}</span>}
        {base && (
          <div className="inline wrap">
            <small>{dirty ? 'Unsaved · ' : ''}Applies to existing and future stories</small>
            <button className="outline" disabled={!!busy} onClick={() => run('preview')}>
              <ListFilter />
              Preview
            </button>
            <button className="primary" disabled={!!busy || !dirty} onClick={() => run('save')}>
              Save rules
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
