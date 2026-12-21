import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { all, one, run, db } from './db.ts'
import { web } from './net.ts'

const helper = fileURLToPath(
  new URL('../data/Daybook Firefox.app/Contents/MacOS/DaybookFirefox', import.meta.url),
)
const picker = '@macOS'
const root =
  process.env.READER_FIREFOX_PROFILES ||
  (process.platform === 'darwin'
    ? join(homedir(), 'Library/Application Support/Firefox/Profiles')
    : process.platform === 'win32'
      ? join(process.env.APPDATA || '', 'Mozilla/Firefox/Profiles')
      : join(homedir(), '.mozilla/firefox'))
function profiles() {
  try {
    if (!existsSync(root)) return []
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'places.sqlite')))
      .map((d) => d.name)
  } catch {
    return []
  }
}
export function historySettings() {
  return {
    profiles: profiles(),
    macOS: process.platform === 'darwin',
    canChoose: process.platform === 'darwin' && existsSync(helper),
    picker,
    ...one<{ profile: string; updated: number; error: string }>(
      'select profile,updated,error from firefox',
    ),
    matches: one<{ n: number }>('select count(*) n from readable where visited=1')!.n,
  }
}
// Only keep the intersection in memory. Never return other visited URLs, titles, or timestamps.
export function matchHistory(file: string, urls: Map<string, number[]>) {
  const reader = new DatabaseSync(file, { readOnly: true })
  const ids = new Set<number>()
  try {
    reader.exec('pragma query_only=ON; pragma busy_timeout=1000')
    for (const row of reader
      .prepare('select url from moz_places where last_visit_date is not null and hidden=0')
      .iterate()) {
      const key = String(row.url)
      const matching = urls.get(key) ?? (/[?#]/.test(key) ? urls.get(web(key)) : undefined)
      for (const id of matching || []) ids.add(id)
    }
  } finally {
    reader.close()
  }
  return ids
}
const errors: Record<string, string> = {
  permission: 'Select the Firefox profile folder again to grant read access.',
  missing:
    'Choose the profile folder containing places.sqlite. Find it in Firefox under about:profiles.',
  busy: 'Firefox is busy. News Agent will retry on the next check.',
  database: 'Cannot read places.sqlite. Check the profile and try again.',
}

type Result = { ids: number[]; bookmark?: string; error?: string }
function macMatches(candidates: Map<string, number[]>, bookmark?: string) {
  return new Promise<Result>((resolve, reject) => {
    const child = execFile(
      helper,
      bookmark ? [] : ['choose'],
      {
        timeout: bookmark ? 45000 : 240000,
        maxBuffer: 8 * 1024 * 1024,
      },
      (err, output) => {
        if (!err) {
          try {
            const result = JSON.parse(output)
            if (Array.isArray(result.ids)) return resolve(result)
          } catch {
            /* Do not log helper output. */
          }
        }
        reject(Error('Firefox helper unavailable. Run npm run firefox:build and retry.'))
      },
    )
    child.stdin!.on('error', () => {}) // execFile handles a failed launch
    child.stdin!.end(JSON.stringify({ candidates: Object.fromEntries(candidates), bookmark }))
  })
}

let checking = false
export async function syncHistory(profile?: string, clear = false) {
  if (checking) throw Error('A Firefox check is already running.')
  const settings = historySettings()
  const name = profile ?? settings.profile
  if (profile && !(profile === picker ? settings.canChoose : settings.profiles.includes(profile)))
    throw Error('Unknown Firefox profile')
  if (clear) run('update stories set visited=0 where visited=1')
  if (clear || !name) {
    run("update firefox set profile='',bookmark=null,error='',updated=0")
    return historySettings()
  }
  checking = true
  try {
    const candidates = new Map<string, number[]>()
    for (const s of all<{ url: string; id: number }>(
      'select id,url from readable where seen=0 and skipped=0 and visited=0 and ignore_visit=0 and source in (select id from sources where active=1)',
    )) {
      const key = web(s.url)
      if (key) candidates.set(key, [...(candidates.get(key) || []), s.id])
    }
    let ids: Iterable<number>
    let bookmark: string | null = null
    if (name === picker) {
      // Only a deliberate UI request can open a folder picker.
      const saved =
        profile === undefined
          ? one<{ bookmark: string }>('select bookmark from firefox')?.bookmark
          : undefined
      if (profile === undefined && !saved) throw Error(errors.permission)
      const result = await macMatches(candidates, saved)
      if (result.error === 'cancelled') return historySettings()
      if (result.error) throw Error(errors[result.error] || errors.database)
      bookmark = result.bookmark ?? saved ?? null
      if (!bookmark) throw Error(errors.permission)
      ids = result.ids
    } else {
      if (!settings.profiles.includes(name)) throw Error('Firefox profile unavailable')
      ids = matchHistory(join(root, name, 'places.sqlite'), candidates)
    }
    const mark = db.prepare(
      'update stories set visited=1 where id=? and seen=0 and skipped=0 and ignore_visit=0',
    )
    db.exec('begin')
    try {
      for (const id of ids) mark.run(id)
      run("update firefox set profile=?,bookmark=?,updated=?,error=''", name, bookmark, Date.now())
      db.exec('commit')
    } catch (e) {
      db.exec('rollback')
      throw e
    }
  } catch (e) {
    const message =
      e instanceof Error &&
      (Object.values(errors).includes(e.message) || e.message.startsWith('Firefox helper unavailable'))
        ? e.message
        : errors.database
    if (profile !== undefined) throw Error(message)
    run('update firefox set error=?', message)
  } finally {
    checking = false
  }
  return historySettings()
}
