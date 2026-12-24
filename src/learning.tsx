import { useEffect, useState } from 'react'
import { request, age } from './client.ts'
import type { learningStatus, explain, examples } from '../server/learning.ts'

type Status = ReturnType<typeof learningStatus>
const seconds = (ms: number) => (ms / 1000).toFixed(1) + 's'
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(':', ' · ')

function Matches({ id }: { id: number }) {
  const [rows, set] = useState<ReturnType<typeof examples>>()
  const [error, warn] = useState('')
  useEffect(() => {
    request<ReturnType<typeof examples>>('learning/rule/' + id)
      .then(set)
      .catch((e) => warn(e.message))
  }, [id])
  return (
    <>
      {error && <small className="error">{error}</small>}
      {rows?.map((row, i) => (
        <a href={row.url} key={i} target="_blank" rel="noreferrer">
          {row.title} · {row.actual === null ? 'Pattern match' : row.actual || 'Uncertain'}
        </a>
      ))}
    </>
  )
}
export function Learning() {
  const [data, set] = useState<Status>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [filter, search] = useState('')
  const [show, expand] = useState<number>()
  async function load(body?: object) {
    wait(true)
    warn('')
    try {
      set(await request<Status>('learning', body))
    } catch (e) {
      set(data)
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    if (!data?.running) return
    const timer = setTimeout(() => void load(), 3000)
    return () => clearTimeout(timer)
  }, [data])
  const disabled = busy || data?.running
  const t = data?.totals
  return (
    <section className="learning">
      <h3>Learning</h3>
      {error && <p className="error">{error}</p>}
      {data && t && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={data.automatic}
              disabled={busy}
              onChange={(e) => {
                set({ ...data, automatic: e.target.checked })
                void load({ action: 'schedule', automatic: e.target.checked })
              }}
            />{' '}
            Review automatically when idle
          </label>
          <p>
            {data.classifier ? (
              <>
                Use {data.model} to resolve disagreements and review new rules daily. Active rules still
                run when automatic review is off.
              </>
            ) : (
              'Choose a classifier to start learning.'
            )}
          </p>
          <div className="learning-grid">
            <div>
              <strong>{t.stories}</strong>Classified
            </div>
            <div>
              <strong>{t.skipped}</strong>Questions saved
            </div>
            <div>
              <strong>{t.avoided}</strong>Calls saved
            </div>
          </div>
          <small>
            Last 7 days · {t.partial} partial requests · {seconds(t.elapsed)} classifying ·{' '}
            {seconds(data.reviews.elapsed)} reviewing
          </small>
          <div className="inline">
            <button
              className="outline"
              disabled={disabled || !data.classifier}
              onClick={() => load({ action: 'review' })}
            >
              {disabled ? 'Checking…' : 'Review now'}
            </button>
            <button className="outline" disabled={disabled} onClick={() => load()}>
              Refresh
            </button>
            <small>{data.pending > 1000 ? '1000+' : data.pending} pending</small>
          </div>
          {data.last && (
            <small role="status">
              {age(data.last.started)} · {data.last.reviewed} disagreements reviewed · {data.last.added}{' '}
              rules added · {data.last.retired} retired
            </small>
          )}
          {data.last?.error && <p className="error">{data.last.error}</p>}
          <details>
            <summary>Method reliability · {data.reviews.reviewed} reviews this week</summary>
            <p>
              Weights guide decisions while review is pending. The counts show agreement on reviewed
              cases. A reader correction replaces the model review and carries triple weight.
            </p>
            {data.scores.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Method</th>
                    <th>Review</th>
                    <th>Reader</th>
                    <th>Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {data.scores.map((s) => (
                    <tr key={s.method + s.kind}>
                      <td>
                        {label(s.kind)} · {s.method}
                      </td>
                      <td>
                        {s.agreed}/{s.reviewed}
                      </td>
                      <td>
                        {s.confirmed}/{s.edits}
                      </td>
                      <td>{s.weight.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <small>Scores appear after the first review or correction.</small>
            )}
          </details>
          <details>
            <summary>
              Rules · {data.rules.filter((r) => r.state === 'active').length} active ·{' '}
              {data.rules.filter((r) => r.state === 'shadow').length} testing
            </summary>
            <p>
              Shadow rules run alongside the classifier. Automatic activation requires 98% agreement
              across at least 50 new stories on two or more days. Changes apply to future decisions.
            </p>
            <input
              aria-label="Filter learned rules"
              placeholder="Filter by source, rule or status"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            {data.rules
              .filter((r) =>
                [r.name, r.pattern, r.field, r.value, r.state]
                  .join(' ')
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((r) => (
                <details
                  key={r.id}
                  onToggle={(e) => {
                    if (e.currentTarget.open) expand(r.id)
                  }}
                >
                  <summary>
                    {r.name} · {r.field} → {r.value} · {r.state}
                  </summary>
                  <div className="rule-evidence">
                    <strong>
                      Rule {r.id} · {r.pattern}
                      {r.exception && ' except ' + r.exception}
                    </strong>
                    <small>
                      {r.origin} · {r.agreed}/{r.support} historical matches
                    </small>
                    <small>
                      {r.validation.correct}/{r.validation.tested} shadow checks · {r.audit.correct}/
                      {r.audit.tested} audits
                    </small>
                    {r.id === show && <Matches id={r.id} />}
                    <div className="inline">
                      {r.state === 'shadow' && (
                        <button
                          className="outline"
                          disabled={disabled}
                          onClick={() => load({ action: 'activate', id: r.id })}
                        >
                          Activate early
                        </button>
                      )}
                      {r.state !== 'disabled' && (
                        <button
                          className="outline"
                          disabled={disabled}
                          onClick={() => load({ action: 'disable', id: r.id })}
                        >
                          Disable
                        </button>
                      )}
                      {['disabled', 'suspended'].includes(r.state) && (
                        <button
                          className="outline"
                          disabled={disabled}
                          onClick={() => load({ action: 'retest', id: r.id })}
                        >
                          Restart testing
                        </button>
                      )}
                    </div>
                  </div>
                </details>
              ))}
          </details>
        </>
      )}
    </section>
  )
}

export function DecisionDetails({ id, update }: { id: number; update: () => void }) {
  const [rows, set] = useState<ReturnType<typeof explain>>()
  const [error, warn] = useState('')
  async function load(cmd?: object) {
    try {
      warn('')
      set(
        await request<ReturnType<typeof explain>>(
          cmd ? 'learning/correct' : 'learning/story/' + id,
          cmd,
        ),
      )
      if (cmd) update()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <details
      className="learning"
      onToggle={(e) => {
        if (e.currentTarget.open) void load()
      }}
    >
      <summary>How this was classified</summary>
      {error && <small className="error">{error}</small>}
      {rows?.length === 0 && <p>No recorded decisions for this story.</p>}
      {rows?.map((r) => (
        <div key={r.field} className="rule-evidence">
          <strong>
            {label(r.field)} · {r.chosen || 'Uncertain'}
          </strong>
          <small>
            {Object.entries(r.votes)
              .map(([m, v]) => m + ' → ' + v)
              .join(' · ')}
          </small>
          {r.reviewer && (
            <small>
              {r.reviewer} → {r.verdict || 'Uncertain'}
            </small>
          )}
          {r.correction ? (
            <small>Reader choice</small>
          ) : (
            !!r.disputed && !r.reviewer && <small>Methods disagree</small>
          )}
          {!!r.options.length && (
            <select
              aria-label={'Correct ' + r.field}
              value=""
              onChange={(e) => load({ id, log: r.log, field: r.field, value: e.target.value })}
            >
              <option value="" disabled>
                Set {r.field}…
              </option>
              {r.options.map((o) => (
                <option key={o} value={o}>
                  {label(o)}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
    </details>
  )
}
