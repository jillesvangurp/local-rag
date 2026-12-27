import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  CheckCircle2,
  RefreshCw,
  X,
  AlertCircle,
  CloudDownload,
  Activity,
  ChevronDown,
  RotateCw,
} from 'lucide-react'
import type { SyncStatus } from '../server/refresh.ts'
import { age, request, tool, type Publisher } from './client.ts'

const added = (n: number) => n + (n === 1 ? ' new story' : ' new stories')
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const intervals = [5, 10, 15, 30, 60, 180, 360, 720, 1440, 10080, 43200]
export function duration(minutes: number) {
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : minutes / 1440 + ' days'
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : minutes / 60 + ' hours'
  return minutes + ' min'
}
export function SourceRefresh({
  change,
  source,
  reload,
  compact = false,
  refreshing,
}: {
  change: (name: string, args: object) => Promise<void>
  source: Publisher
  reload: () => void
  compact?: boolean
  refreshing: boolean
}) {
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(Date.now)
  const waiting = source.available > now
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(1, Math.min(86400000, source.available - Date.now())),
    )
    return () => clearTimeout(timer)
  }, [source.available, waiting, now])
  const [message, setMessage] = useState('')
  async function fetchNow() {
    setPending(true)
    setMessage('')
    try {
      const result = await tool<{ added: number; errors: string[]; deferred?: number }>('refresh', {
        id: source.id,
      })
      if (result.deferred) setMessage('Check deferred')
      else if (!result.errors.length) setMessage(added(result.added))
      reload()
    } catch {
      setMessage('Could not reach Local Rag')
    } finally {
      setPending(false)
    }
  }
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 6000)
    return () => clearTimeout(timer)
  }, [message])
  if (source.kind === 'Clip') return null
  const last = source.succeeded
    ? 'Refreshed ' + stamp.format(source.succeeded)
    : 'No successful check recorded'
  return (
    <div className={'source-refresh' + (compact ? ' compact-check' : '')}>
      <label className="source-group">
        Check every
        <select
          className="shelf-choice"
          aria-label={'Update frequency for ' + source.name}
          value={source.intervalMinutes}
          onChange={(e) =>
            change('edit_source', { id: source.id, intervalMinutes: Number(e.target.value) })
          }
        >
          <option value="0">Auto · {duration(source.effectiveMinutes)}</option>
          {[...new Set([...intervals, source.intervalMinutes])].filter(Boolean).map((minutes) => (
            <option value={minutes} key={minutes}>
              {duration(minutes)}
            </option>
          ))}
        </select>
      </label>
      <span title={source.due ? 'Next scheduled check · ' + stamp.format(source.due) : ''}>
        {source.error && source.checked ? (
          <span className="error">Failed {stamp.format(source.checked)} · </span>
        ) : null}
        {last}
        {source.via && ' via ' + source.via}
      </span>
      <button
        className="fetch-one"
        disabled={pending || refreshing || waiting}
        onClick={fetchNow}
        aria-label={'Fetch now for ' + source.name + ' (' + source.kind + ')'}
      >
        <RefreshCw className={pending ? 'spin' : ''} />
        {pending ? 'Fetching…' : waiting ? 'Available ' + stamp.format(source.available) : 'Fetch now'}
      </button>
      {message && <span role="status">{message}</span>}
      {!compact && source.error && <span className="error">{source.error}</span>}
    </div>
  )
}

export function SyncControls({
  dashboard,
  since,
  reload,
  onRunning,
}: {
  dashboard: () => void
  since?: number
  reload: (manual: boolean) => void
  onRunning: (running: boolean) => void
}) {
  const [job, setJob] = useState<SyncStatus>()
  const [visible, show] = useState(false)
  const [problem, setProblem] = useState('')
  const [starting, start] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const version = useRef(0)
  const running = !!job?.running
  const arrivals = job?.since === since ? job?.arrivals || 0 : 0
  const last = job?.lastSuccess || 0
  const issues = job && (job.failedCount > 0 || job.errors.length > 0 || job.warnings.length > 0)
  const label = problem
    ? 'Server offline'
    : job?.offline
      ? 'Waiting for network'
      : last
        ? 'Last sync ' + age(last).toLowerCase()
        : 'No sync yet'
  async function check(mode?: 'due' | 'all' | 'reconnect') {
    const manual = mode === 'due' || mode === 'all'
    const seq = ++version.current
    if (manual) {
      start(true)
      show(true)
      setProblem('')
    }
    try {
      const next = await request<SyncStatus>(
        !mode && since !== undefined ? 'refresh?since=' + since : 'refresh',
        mode ? { mode, since } : undefined,
      )
      if (seq !== version.current) return
      setProblem('')
      setJob(next)
      onRunning(next.running)
      // Background sync never interrupts the reading position or opens a panel.
      if (next.running && next.mode !== 'scheduled' && next.started !== job?.started) show(true)
      if (!next.running && next.mode === 'all' && (manual || job?.running)) reload(false)
    } catch {
      if (seq === version.current)
        setProblem(manual ? 'Could not start sync. Try again.' : 'Could not reach Local Rag. Retrying…')
    } finally {
      if (manual) start(false)
    }
  }
  const poll = useEffectEvent(() => {
    if (!starting && document.visibilityState === 'visible') void check()
  })
  const reconnect = useEffectEvent(() => {
    if (!starting) void check('reconnect')
  })
  useEffect(() => {
    if (since !== undefined) poll()
    return () => {
      ++version.current
    }
  }, [since])
  useEffect(() => {
    const timer = setInterval(poll, running ? 1000 : 10000)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', reconnect)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', reconnect)
    }
  }, [running])
  useEffect(() => {
    if (!visible) return
    function outside(e: PointerEvent) {
      if (!container.current?.contains(e.target as Node)) show(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      show(false)
      toggle.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [visible])
  return (
    <div className="sync-controls" ref={container}>
      <button
        className="reload-stories"
        disabled={!arrivals}
        aria-label={arrivals ? 'Reload · ' + added(arrivals) : 'Reload stories'}
        title={arrivals ? added(arrivals) + ' in your library' : 'No new stories'}
        onClick={() => {
          show(false)
          reload(true)
        }}
      >
        <RotateCw />
        <span>{arrivals ? arrivals + ' new' : 'Reload'}</span>
      </button>
      <div className="sync-group">
        <button
          className="sync-now"
          aria-label={running ? 'Show refresh progress' : 'Sync now'}
          disabled={starting}
          title={running ? 'Show refresh progress' : 'Check only sources due now'}
          onClick={() => (running ? show(true) : void check('due'))}
        >
          {running || starting ? <RefreshCw className="spin" /> : <CloudDownload />}
          <span>
            {running ? 'Syncing ' + job.checked + ' / ' + job.total : 'Sync now'}
            <small className={issues || problem ? 'error' : ''}>
              {issues && !problem ? '⚠ ' : ''}
              {label}
            </small>
          </span>
        </button>
        <button
          className="sync-menu"
          ref={toggle}
          title="Sync status and options"
          aria-label="Sync status and options"
          aria-expanded={visible}
          onClick={() => show(!visible)}
        >
          <ChevronDown />
        </button>
      </div>
      {visible && (
        <section className="refresh-panel" aria-label="Sync status">
          <div className="refresh-title">
            {problem || issues ? (
              <AlertCircle />
            ) : running || starting ? (
              <RefreshCw className="spin" />
            ) : (
              <CheckCircle2 />
            )}
            <strong role="status">
              {starting ? 'Starting sync…' : problem || job?.phase || 'Sync status'}
            </strong>
            <button
              className="icon"
              aria-label={running ? 'Hide refresh progress' : 'Dismiss refresh'}
              onClick={() => show(false)}
            >
              <X />
            </button>
          </div>
          {!starting && job && (
            <>
              {running && (
                <progress aria-label="Sources processed" max={job.total || 1} value={job.checked} />
              )}
              {!!last && <p>Last successful check · {stamp.format(last)}</p>}
              {job.failedCount > 0 && (
                <p className="error">
                  {job.failedCount} {job.failedCount === 1 ? 'source' : 'sources'} waiting to retry
                </p>
              )}
              {!!job.total && (
                <p>
                  {job.checked} of {job.total} sources · {added(job.added)}
                </p>
              )}
              {!!job.deferred && <p>{job.deferred} deferred · recently checked or waiting to retry</p>}
              {!!job.errors.length && (
                <details>
                  <summary>
                    {job.errors.length} {job.errors.length === 1 ? 'source failed' : 'sources failed'}
                  </summary>
                  {job.errors.map((error, i) => (
                    <p key={i}>{error}</p>
                  ))}
                </details>
              )}
              {job.warnings.map((w) => (
                <p className="error" key={w}>
                  {w}
                </p>
              ))}
              {!running && job.offline && (
                <p>Checking the connection every 30 seconds. Sync will resume automatically.</p>
              )}
              {!running && !job.offline && (
                <p>
                  {job.dueCount
                    ? job.dueCount + ' due now'
                    : job.nextCheck
                      ? 'Next check · ' + stamp.format(job.nextCheck)
                      : 'No feeds scheduled'}
                </p>
              )}
            </>
          )}
          <button
            className="sync-report"
            onClick={() => {
              show(false)
              dashboard()
            }}
          >
            <Activity />
            Sync dashboard
          </button>
          <button
            className="refresh-all"
            disabled={starting || running}
            onClick={() => void check('all')}
          >
            <RefreshCw /> Refresh all
          </button>
        </section>
      )}
    </div>
  )
}
