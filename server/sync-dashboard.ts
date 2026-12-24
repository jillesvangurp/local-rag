import { all, sources, checkInterval, availableAt } from './db.ts'
import { shelf } from './genre.ts'

export function syncHistoryForSource(id: number) {
  return all<{ recorded: number; trigger: string; outcome: string; added: number }>(
    'select recorded, trigger_kind as trigger, outcome, added from sync_log where source=? order by recorded desc limit 20',
    id,
  )
}

export function syncDashboard(hours: number, now = Date.now()) {
  const count = hours === 1 ? 30 : hours === 24 ? 48 : hours === 168 ? 42 : 30
  const start = now - hours * 3600000
  const step = (now - start) / count
  const empty = () => Array<number>(count).fill(0)
  const rows = sources()
    .filter((s) => s.kind !== 'Clip')
    .map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      host: new URL(s.url).hostname,
      group: shelf(s),
      checked: s.checked,
      succeeded: s.succeeded,
      due: Math.max(s.due, availableAt(s)),
      error: s.error,
      paused: s.retry_after > now,
      minutes: checkInterval(s) / 60000,
      auto: !s.interval_minutes,
      checks: empty(),
      arrivals: empty(),
      failures: empty(),
      deferred: 0,
    }))
  const byId = new Map(rows.map((s) => [s.id, s]))
  // Existing article timestamps give us real arrival history even before check logging began.
  for (const r of all<{ source: number; bucket: number; n: number }>(
    `select source, cast((arrived-?)/? as integer) bucket, count(*) n from readable
     where arrived>? and arrived<=? group by source,bucket`,
    start + 1,
    step,
    start,
    now,
  )) {
    const row = byId.get(r.source)
    if (row) row.arrivals[r.bucket] = r.n
  }
  for (const r of all<{
    source: number
    bucket: number
    checks: number
    failures: number
    deferred: number
  }>(
    `select source, cast((recorded-?)/? as integer) bucket,
     count(*) filter(where outcome<>'deferred') checks,
     count(*) filter(where outcome='failed') failures,
     count(*) filter(where outcome='deferred') deferred
     from sync_log where recorded>? and recorded<=? group by source,bucket`,
    start + 1,
    step,
    start,
    now,
  )) {
    const row = byId.get(r.source)
    if (!row) continue
    row.checks[r.bucket] = r.checks
    row.failures[r.bucket] = r.failures
    row.deferred += r.deferred
  }
  return { rows, start, step, count, now }
}
