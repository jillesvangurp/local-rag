import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, RefreshCw, X, AlertCircle } from 'lucide-react'
import type { RefreshStatus } from '../server/refresh.ts'
import { request, tool, type Publisher } from './client.ts'

const added = (n: number) => n + (n === 1 ? ' new story' : ' new stories')
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
export function SourceRefresh({
  source,
  reload,
  compact = false,
  refreshing,
}: {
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
      setMessage('Could not reach News Agent')
    } finally {
      setPending(false)
    }
  }
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 6000)
    return () => clearTimeout(timer)
  }, [message])
  const last = source.succeeded
    ? 'Refreshed ' + stamp.format(source.succeeded)
    : 'No successful check recorded'
  return (
    <div className={'source-refresh' + (compact ? ' compact-check' : '')}>
      <span title={source.due ? 'Next scheduled check · ' + stamp.format(source.due) : ''}>
        {source.error && source.checked ? (
          <span className="error">Failed {stamp.format(source.checked)} · </span>
        ) : null}
        {last}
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

export function RefreshAll({
  reload,
  onRunning,
}: {
  reload: () => void
  onRunning: (running: boolean) => void
}) {
  const [job, setJob] = useState<RefreshStatus>()
  const [visible, show] = useState(false)
  const [problem, setProblem] = useState('')
  const [starting, start] = useState(false)
  const previous = useRef<RefreshStatus | undefined>(undefined)
  const version = useRef(0)
  const running = !!job?.running
  async function check(begin = false) {
    const seq = ++version.current
    if (begin) {
      start(true)
      setJob(undefined)
      show(true)
      setProblem('')
    }
    try {
      const next = await request<RefreshStatus>('refresh', begin ? {} : undefined)
      if (seq !== version.current) return
      const old = previous.current
      previous.current = next
      if (
        next.running ||
        old?.running ||
        begin ||
        (old && next.started && next.started !== old.started)
      ) {
        setProblem('')
        setJob(next)
        onRunning(next.running)
        if (next.running && next.started !== old?.started) show(true)
        if (!next.running) {
          if (!next.started) setProblem('Refresh interrupted. Try again.')
          reload()
        }
      }
    } catch {
      if (seq === version.current && (begin || previous.current?.running))
        setProblem(
          begin ? 'Could not start refresh. Try again.' : 'Could not reach News Agent. Retrying…',
        )
    } finally {
      if (begin) start(false)
    }
  }
  useEffect(() => {
    void check()
    return () => {
      ++version.current
    }
  }, [])
  useEffect(() => {
    if (starting) return
    const poll = () => {
      if (document.visibilityState === 'visible') void check()
    }
    const timer = setInterval(poll, running ? 1000 : 10000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [running, starting, problem])
  const issues = job && (job.errors.length > 0 || job.warnings.length > 0)
  return (
    <>
      <button
        className="outline refresh-all"
        aria-label={running ? 'Show refresh progress' : 'Refresh all'}
        disabled={starting}
        title={running ? 'Show refresh progress' : 'Check every active source now'}
        onClick={() => (running ? show(true) : void check(true))}
      >
        <RefreshCw className={running || starting ? 'spin' : ''} />
        <span>{running ? job.checked + ' / ' + job.total : 'Refresh all'}</span>
      </button>
      {visible && (
        <section className="refresh-panel" aria-label="Refresh progress">
          <div className="refresh-title">
            {problem || issues ? (
              <AlertCircle />
            ) : running || starting ? (
              <RefreshCw className="spin" />
            ) : (
              <CheckCircle2 />
            )}
            <strong role="status">{starting ? 'Starting refresh…' : problem || job?.phase}</strong>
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
              <p>
                {job.checked} of {job.total} sources · {added(job.added)}
              </p>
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
            </>
          )}
        </section>
      )}
    </>
  )
}
