import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { all, one, run, db } from './db.ts'
import { web } from './net.ts'

const root =
  process.platform === 'darwin'
    ? join(homedir(), 'Library/Application Support/Firefox/Profiles')
    : process.platform === 'win32'
      ? join(process.env.APPDATA || '', 'Mozilla/Firefox/Profiles')
      : join(homedir(), '.mozilla/firefox')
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
    ...one<{ profile: string; updated: number; error: string }>('select * from firefox'),
    matches: one<{ n: number }>('select count(*) n from stories where visited=1')!.n,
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
export function syncHistory(profile?: string, clear = false) {
  const settings = historySettings()
  if (clear) run('update stories set visited=0 where visited=1')
  if (profile !== undefined) {
    if (profile && !settings.profiles.includes(profile)) throw Error('Unknown Firefox profile')
    run("update firefox set profile=?,error='',updated=0", profile)
  }
  const name = profile ?? settings.profile
  if (!name || clear) return historySettings()
  try {
    if (!settings.profiles.includes(name)) throw Error('Firefox profile unavailable')
    const candidates = new Map<string, number[]>()
    for (const s of all<{ url: string; id: number }>(
      'select id,url from stories where seen=0 and skipped=0 and visited=0 and ignore_visit=0',
    )) {
      const key = web(s.url)
      candidates.set(key, [...(candidates.get(key) || []), s.id])
    }
    if (candidates.size) {
      const ids = matchHistory(join(root, name, 'places.sqlite'), candidates)
      const mark = db.prepare('update stories set visited=1 where id=?')
      db.exec('begin')
      try {
        for (const id of ids) mark.run(id)
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    }
    run("update firefox set updated=?,error=''", Date.now())
  } catch {
    run("update firefox set error='Firefox database unavailable. Close Firefox and retry.'")
  }
  return historySettings()
}
