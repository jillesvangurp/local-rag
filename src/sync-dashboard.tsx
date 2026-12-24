import { useEffect, useMemo, useState } from 'react'
import { DocumentIndex, MatchQuery, TextFieldIndex, OP } from '@tryformation/querylight-ts'
import { ChevronRight, Search, ArrowUpRight, Settings2 } from 'lucide-react'
import type { syncDashboard, syncHistoryForSource } from '../server/sync-dashboard.ts'
import { age, request, type Filter } from './client.ts'
import { duration } from './refresh.tsx'
import { Timeline, stamp } from './explorer.tsx'

type Data = ReturnType<typeof syncDashboard>
type Row = Data['rows'][number]
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const metrics = {
  arrivals: 'New stories',
  checks: 'Checks',
  failures: 'Failed checks',
  next: 'Next checks',
}
type Metric = keyof typeof metrics
const states = { scheduled: 'Scheduled', due: 'Due now', failed: 'Failed', paused: 'Paused' }
const colors = ['var(--green)', 'var(--blue)', 'var(--negative)', 'var(--amber)']
const windows = [
  [1, '1h'],
  [24, '24h'],
  [168, '7d'],
  [720, '30d'],
] as const
const stateOf = (s: Row, now: number) =>
  s.paused ? 'paused' : s.error ? 'failed' : s.due <= now ? 'due' : 'scheduled'
const periods = { fast: '≤ 15 min', hourly: '16–60 min', daily: '> 1 to 24 hours', slow: 'Over a day' }
const periodOf = (s: Row) =>
  s.minutes <= 15 ? 'fast' : s.minutes <= 60 ? 'hourly' : s.minutes <= 1440 ? 'daily' : 'slow'
const hour = 3600000
function indexRows(data: Data) {
  const state = new TextFieldIndex(),
    period = new TextFieldIndex()
  const index = new DocumentIndex({ state, period, text: new TextFieldIndex() })
  for (const s of data.rows) {
    const status = stateOf(s, data.now)
    index.index({
      id: String(s.id),
      fields: {
        text: [
          [s.name, s.host, s.group, s.kind, s.error, states[status], duration(s.minutes)].join(' '),
        ],
        state: [status],
        period: [periodOf(s)],
      },
    })
  }
  return { index, state, period }
}

function History({ row, now }: { row: Row; now: number }) {
  const [events, set] = useState<ReturnType<typeof syncHistoryForSource>>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    let active = true
    request<ReturnType<typeof syncHistoryForSource>>('sync-dashboard/' + row.id)
      .then((events) => {
        if (active) {
          set(events)
          fail(false)
        }
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [row.id, now])
  return (
    <div className="check-log">
      <p>
        {row.host} · {row.kind} · {row.auto ? 'Automatic' : 'Custom'} ·{' '}
        {row.succeeded ? 'Last success ' + stamp(row.succeeded) : 'No success recorded'}
      </p>
      {row.error && <p className="error">{row.error}</p>}
      {failed
        ? 'History unavailable'
        : !events
          ? 'Loading…'
          : !events.length
            ? 'No checks logged yet.'
            : events.map((e, i) => (
                <div key={i}>
                  <time>{stamp(e.recorded)}</time>
                  <span>
                    {
                      {
                        single: 'Fetch now',
                        all: 'Refresh all',
                        due: 'Sync now',
                        scheduled: 'Background',
                      }[e.trigger]
                    }
                  </span>
                  <b className={e.outcome === 'failed' ? 'error' : ''}>
                    {e.added ? '+' + e.added + ' stories' : e.outcome}
                  </b>
                </div>
              ))}
    </div>
  )
}
type Props = {
  revision: number
  refreshing: boolean
  manage: (name: string) => void
  go: (filter: Filter) => void
}
export default function SyncDashboard({ revision, refreshing, manage, go }: Props) {
  const [hours, windowSize] = useState(24)
  const [data, load] = useState<Data>()
  const [error, warn] = useState('')
  const [query, search] = useState('')
  const [matches, match] = useState<Set<string>>()
  const [state, status] = useState('')
  const [period, interval] = useState('')
  const [metric, measure] = useState<Metric>('arrivals')
  const [selected, pick] = useState<number>()
  const [sort, order] = useState<Metric | 'checked'>('checked')
  const [expanded, expand] = useState<number>()
  const [retry, again] = useState(0)
  useEffect(() => {
    let active = true
    const fetchData = async () => {
      if (document.hidden) return
      try {
        const d = await request<Data>('sync-dashboard?hours=' + hours)
        if (active) {
          load(d)
          warn('')
        }
      } catch {
        if (active) warn('Could not load sync activity.')
      }
    }
    void fetchData()
    const timer = setInterval(fetchData, 30000)
    document.addEventListener('visibilitychange', fetchData)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', fetchData)
    }
  }, [hours, revision, refreshing, retry])
  const engine = useMemo(() => data && indexRows(data), [data])
  useEffect(() => {
    let active = true
    if (!engine || !query.trim()) {
      match(undefined)
      return
    }
    const { index } = engine
    void index
      .search(
        new MatchQuery({ field: 'text', text: query.trim(), prefixMatch: true, operation: OP.AND }),
        0,
        index.ids().size,
      )
      .then((hits) => {
        if (active) match(new Set(hits.map(([id]) => id)))
      })
    return () => {
      active = false
    }
  }, [query, engine])
  if (!data || !engine)
    return (
      <p>
        {error || 'Loading sync activity…'}
        {error && <button onClick={() => again(retry + 1)}>Retry</button>}
      </p>
    )
  const { now, step, count } = data
  const base = data.rows.filter((s) => !matches || matches.has(String(s.id)))
  const byState = (s: Row) => !state || stateOf(s, now) === state
  const byPeriod = (s: Row) => !period || periodOf(s) === period
  const ids = (rows: Row[]) => new Set(rows.map((s) => String(s.id)))
  const health = engine.state.termsAggregation(4, ids(base.filter(byPeriod)))
  const rates = engine.period.termsAggregation(4, ids(base.filter(byState)))
  const total = sum(Object.values(health))
  let angle = 0
  const slices = Object.keys(states).map((key, i) => {
    const from = angle
    angle += (360 * (health[key] || 0)) / (total || 1)
    return colors[i] + ' ' + from + 'deg ' + angle + 'deg'
  })
  const rows = base.filter(byState).filter(byPeriod)
  const next = metric === 'next'
  const start = next ? now : data.start
  const at = (s: Row, i: number) =>
    next ? Number(Math.floor(Math.max(0, s.due - now) / step) === i) : s[metric][i]
  const bars = Array.from({ length: count }, (_, i) => sum(rows.map((s) => at(s, i))))
  const filtered = rows.filter((s) => selected === undefined || at(s, selected))
  const value = (r: Row, key: Exclude<Metric, 'next'>) =>
    selected !== undefined && !next ? r[key][selected] : sum(r[key])
  const score = (r: Row) => (sort === 'next' ? -r.due : sort === 'checked' ? r.checked : value(r, sort))
  filtered.sort((a, b) => score(b) - score(a))
  function clear() {
    status('')
    interval('')
    search('')
    pick(undefined)
  }
  const group = (Object.keys(metrics) as Metric[]).map((k) => ({
    key: k,
    value:
      k === 'next'
        ? rows.filter((s) => s.due < now + hours * hour).length
        : sum(rows.map((s) => sum(s[k]))),
  }))
  return (
    <section className="sync-dash">
      <div className="heading">
        <h1>Sync dashboard</h1>
        <div className="segments">
          {windows.map(([h, label]) => (
            <button
              key={h}
              aria-pressed={hours === h}
              onClick={() => {
                windowSize(h)
                pick(undefined)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="dash-tools">
        <label>
          <Search />
          <input
            type="search"
            aria-label="Search sync activity"
            placeholder="Find a source, host, group or error"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              pick(undefined)
            }}
          />
        </label>
        <small>
          {rows.length} of {data.rows.length} sources · {stamp(now)}
        </small>
        {(state || period || query || selected !== undefined) && (
          <button className="clear" onClick={clear}>
            Reset
          </button>
        )}
      </div>
      <div className="dash-totals">
        {group.map(({ key, value }) => (
          <button
            key={key}
            aria-pressed={metric === key}
            onClick={() => {
              measure(key)
              pick(undefined)
              order(key)
            }}
          >
            <span>{metrics[key]}</span>
            <b>{value.toLocaleString()}</b>
          </button>
        ))}
      </div>
      <div className="dash-charts">
        <div className="activity-chart">
          <div className="chart-head">
            <h3>{metrics[metric]}</h3>
            <small>
              {next ? 'Upcoming' : 'Past'} {windows.find(([h]) => h === hours)?.[1]} ·{' '}
              {duration(step / 60000)} bins
            </small>
          </div>
          <Timeline
            start={start}
            end={start + count * step}
            step={step}
            values={bars}
            unit={metrics[metric].toLowerCase()}
            selected={selected}
            select={(i) => pick(selected === i ? undefined : i)}
          />
          <small>
            {next
              ? 'One scheduled check per feed. Overdue feeds appear first.'
              : metric === 'arrivals'
                ? 'Retained stories by arrival time. Select a bar to see its sources.'
                : 'Logged since tracking began. ' +
                  sum(rows.map((s) => s.deferred)) +
                  ' deferred checks excluded.'}
          </small>
        </div>
        <div className="health-chart">
          <h3>Current status</h3>
          <div className="ring-row">
            <div
              className="donut"
              style={{ background: total ? 'conic-gradient(' + slices.join(',') + ')' : 'var(--rule)' }}
            >
              <b>{total}</b>
            </div>
            <div>
              {Object.entries(states).map(([key, label], i) => (
                <button
                  key={key}
                  aria-pressed={state === key}
                  onClick={() => {
                    status(state === key ? '' : key)
                    pick(undefined)
                  }}
                >
                  <i style={{ background: colors[i] }} />
                  {label}
                  <b>{health[key] || 0}</b>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="rates-chart">
          <h3>Check frequency</h3>
          {Object.entries(periods).map(([key, label]) => (
            <button
              key={key}
              aria-pressed={period === key}
              onClick={() => {
                interval(period === key ? '' : key)
                pick(undefined)
              }}
            >
              {label}
              <b>{rates[key] || 0}</b>
              <i
                style={{ width: (100 * (rates[key] || 0)) / Math.max(1, ...Object.values(rates)) + '%' }}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="chart-head">
        <h3>{filtered.length} sources</h3>
        {selected !== undefined && (
          <button className="token" onClick={() => pick(undefined)}>
            {stamp(start + selected * step)} ×
          </button>
        )}
        <select
          aria-label="Sort sources"
          value={sort}
          onChange={(e) => order(e.target.value as typeof sort)}
        >
          <option value="checked">Recently checked</option>
          <option value="next">Next due</option>
          <option value="arrivals">Most new stories</option>
          <option value="checks">Most checks</option>
          <option value="failures">Most failures</option>
        </select>
      </div>
      {!filtered.length && <p>No matching sources.</p>}
      <div className="source-line column-head">
        <span>Source</span>
        <span>Frequency</span>
        <span>Last check</span>
        <span>Next due</span>
        <span>{metric === 'failures' || sort === 'failures' ? 'Failed' : 'Checks'}</span>
        <span>New</span>
      </div>
      {filtered.map((s) => (
        <div key={s.id}>
          <button
            className="source-line"
            aria-expanded={expanded === s.id}
            onClick={() => expand(expanded === s.id ? undefined : s.id)}
          >
            <span>
              <ChevronRight />
              <i
                style={{ background: colors[Object.keys(states).indexOf(stateOf(s, now))] }}
                title={states[stateOf(s, now)]}
              />
              {s.name}
            </span>
            <span>{duration(s.minutes)}</span>
            <span title={s.checked ? stamp(s.checked) : ''}>{s.checked ? age(s.checked) : 'Never'}</span>
            <span>{s.due <= now ? 'Due now' : stamp(s.due)}</span>
            <span>{value(s, metric === 'failures' || sort === 'failures' ? 'failures' : 'checks')}</span>
            <b>+{value(s, 'arrivals')}</b>
          </button>
          {expanded === s.id && (
            <div className="source-detail">
              <div className="inline wrap">
                <button className="token" onClick={() => manage(s.name)}>
                  <Settings2 />
                  Manage source
                </button>
                <button className="token" onClick={() => go({ source: s.id, view: 'all' })}>
                  Open stories <ArrowUpRight />
                </button>
              </div>
              <History row={s} now={now} />
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
