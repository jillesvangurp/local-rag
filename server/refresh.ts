import { health, indexPending, work } from './ai.ts'
import { networkOffline, refresh, one } from './db.ts'
import { syncHistory } from './history.ts'

type Mode = 'scheduled' | 'due' | 'all'
function initial(mode: Mode = 'scheduled') {
  return {
    mode,
    finished: 0,
    running: false,
    started: 0,
    phase: '',
    checked: 0,
    total: 0,
    added: 0,
    deferred: 0,
    errors: [] as string[],
    warnings: [] as string[],
  }
}
export type RefreshStatus = ReturnType<typeof initial>
let status = initial()
let task: Promise<void>
export const refreshStatus = () => status

// Only count inserts newer than the visible list. Pruning old stories must not
// hide an arrival, and polling should never have to rebuild the ranked library.
export function syncStatus(since?: number) {
  const schedule = one<{
    lastCheck: number
    lastSuccess: number
    failedCount: number
    dueCount: number
    nextCheck: number
  }>(
    `select coalesce(max(checked),0) lastCheck, coalesce(max(succeeded),0) lastSuccess,
     count(*) filter(where error<>'') failedCount, count(*) filter(where due<=?) dueCount,
     coalesce(min(due),0) nextCheck from sources where active=1 and kind<>'Clip'`,
    Date.now(),
  )!
  const arrivals =
    since === undefined
      ? 0
      : one<{ n: number }>(
          'select count(*) n from readable r join sources s on s.id=r.source where r.id>? and s.active=1',
          since,
        )!.n
  return { ...status, ...schedule, offline: networkOffline(), arrivals, since }
}
export type SyncStatus = ReturnType<typeof syncStatus>

export async function scheduledRefresh() {
  if (
    status.running ||
    (!one("select 1 from sources where active=1 and kind<>'Clip' and due<=? limit 1", Date.now()) &&
      !networkOffline())
  )
    return
  startRefresh('scheduled')
  await task
}

// Keep the job independent of the requesting tab and join repeated clicks.
export function startRefresh(mode: Mode = 'all') {
  // A full request can extend a due-only check. refresh() shares in-flight feed requests.
  if (!status.running || (mode === 'all' && status.mode !== 'all')) {
    status = { ...initial(mode), started: Date.now(), running: true, phase: 'Checking sources' }
    task = runRefresh(status)
  }
  return status
}

export async function refreshAll() {
  const job = startRefresh()
  await task
  if (job.phase === 'Refresh interrupted') throw Error(job.phase)
  return { added: job.added, errors: job.errors, deferred: job.deferred }
}

async function runRefresh(job: RefreshStatus) {
  try {
    const result = await refresh(
      undefined,
      job.mode === 'all',
      (checked, total, added, deferred) => {
        Object.assign(job, { checked, total, added, deferred })
      },
      job.mode,
    )
    job.errors = result.errors
    if (networkOffline()) {
      job.phase = 'Waiting for network'
      return
    }
    if (job.mode !== 'all') {
      job.phase = job.total ? 'Sync complete' : 'No sources due'
      if (job.mode === 'due' && job.total && !process.env.READER_NO_WORKERS) void work()
      return
    }
    if (one("select 1 from firefox where profile<>''")) {
      job.phase = 'Checking Firefox visits'
      try {
        if ((await syncHistory()).error) job.warnings.push('Firefox check failed. See Settings.')
      } catch {
        job.warnings.push('Firefox check unavailable. See Settings.')
      }
    }
    if (!process.env.READER_NO_WORKERS) {
      job.phase = 'Indexing stories'
      const ready = await health()
      if (ready.vectors) {
        try {
          await indexPending()
        } catch {
          job.warnings.push('Indexing incomplete. Local Rag will retry.')
        }
      } else job.warnings.push('Vector search offline.')
      void work()
    }
    job.phase = 'Refresh complete'
  } catch {
    job.phase = 'Refresh interrupted'
    job.warnings.push('Please retry.')
  } finally {
    job.finished = Date.now()
    job.running = false
  }
}
