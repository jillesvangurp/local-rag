import { health, indexPending, work } from './ai.ts'
import { refresh, one } from './db.ts'
import { syncHistory } from './history.ts'

function initial() {
  return {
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

// Keep the job independent of the requesting tab and join repeated clicks.
export function startRefresh() {
  if (!status.running) {
    status = { ...initial(), started: Date.now(), running: true, phase: 'Checking sources' }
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
    const result = await refresh(undefined, true, (checked, total, added, deferred) => {
      Object.assign(job, { checked, total, added, deferred })
    })
    job.errors = result.errors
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
          job.warnings.push('Indexing incomplete. News Junky will retry.')
        }
      } else job.warnings.push('Vector search offline.')
      if (ready.chat) void work()
      else job.warnings.push('Local summaries offline.')
    }
    job.phase = 'Refresh complete'
  } catch {
    job.phase = 'Refresh interrupted'
    job.warnings.push('Please retry.')
  } finally {
    job.running = false
  }
}
