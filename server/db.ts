import { defaultLocale, detectLocale } from './locale.ts'
import { articleKey } from './story-identity.ts'
import { postAttachments, postUri } from './bluesky.ts'
import { deskSchema, learningSchema } from './schema.ts'
import { shelf, type SourceSection } from './genre.ts'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { dataDir } from './paths.ts'
import { fetchFeed, isYouTubeShort, type Entry } from './feeds.ts'
import { web, DeferredRequest } from './net.ts'
import { fetchPublication, type Publication } from './publication.ts'

export const day = 86400000
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const file = process.env.READER_DB || join(dataDir, 'daybook.sqlite')
mkdirSync(dirname(file), { recursive: true })
export const db = new DatabaseSync(file)
db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA busy_timeout=5000;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS sources(
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, url TEXT UNIQUE, site TEXT, kind TEXT, selector TEXT,
 mode TEXT, volume REAL DEFAULT 0, etag TEXT, modified TEXT, checked INTEGER DEFAULT 0,
 due INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, error TEXT DEFAULT '', active INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS stories(
 id INTEGER PRIMARY KEY AUTOINCREMENT, source INTEGER REFERENCES sources(id), url TEXT, title TEXT, excerpt TEXT,
 published INTEGER, arrived INTEGER, image TEXT, media TEXT, fingerprint TEXT,
 body TEXT DEFAULT '', links TEXT DEFAULT '[]', extracted INTEGER DEFAULT 0,
 summary TEXT DEFAULT '', tags TEXT DEFAULT '[]', entities TEXT DEFAULT '[]', quality REAL DEFAULT 0.5,
 analysis TEXT DEFAULT '', vector TEXT, encoder TEXT, seen INTEGER DEFAULT 0, saved INTEGER DEFAULT 0,
 vote INTEGER DEFAULT 0, voted INTEGER DEFAULT 0, UNIQUE(source,url));
 CREATE TABLE IF NOT EXISTS insights(story INTEGER REFERENCES stories(id) ON DELETE CASCADE,
  part TEXT, version TEXT, result TEXT, PRIMARY KEY(story,part));
 CREATE INDEX IF NOT EXISTS recent ON stories(published);
 CREATE INDEX IF NOT EXISTS arrivals ON stories(arrived);
 CREATE TABLE IF NOT EXISTS sync_log(
  source INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  recorded INTEGER NOT NULL, trigger_kind TEXT NOT NULL, outcome TEXT NOT NULL, added INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sync_time ON sync_log(recorded);
 CREATE INDEX IF NOT EXISTS sync_source ON sync_log(source,recorded);
 CREATE TABLE IF NOT EXISTS topics(name TEXT PRIMARY KEY COLLATE NOCASE, vector TEXT, encoder TEXT);
 CREATE TABLE IF NOT EXISTS history(source INTEGER, url TEXT, expires INTEGER, PRIMARY KEY(source,url));
`)
db.exec(`CREATE TABLE IF NOT EXISTS firefox(profile TEXT,updated INTEGER,error TEXT);
INSERT INTO firefox(profile,updated,error) SELECT '',0,'' WHERE NOT EXISTS (SELECT 1 FROM firefox);`)
for (const [table, fields] of Object.entries({
  firefox: ['bookmark TEXT'],
  sources: [
    "via TEXT NOT NULL DEFAULT ''",
    'shared_limit INTEGER DEFAULT -1',
    'newsroom TEXT',
    'newsroom_override TEXT',
    "shelf TEXT DEFAULT ''",
    "news_section TEXT NOT NULL DEFAULT 'auto'",
    "source_rules TEXT NOT NULL DEFAULT '[]'",
    "negated_labels TEXT NOT NULL DEFAULT '[]'",
    "labels TEXT DEFAULT '[]'",
    'succeeded INTEGER DEFAULT 0',
    'interval_minutes INTEGER NOT NULL DEFAULT 0',
    'retry_after INTEGER DEFAULT 0',
    "category TEXT DEFAULT 'auto'",
    'cutoff INTEGER DEFAULT 0',
    'manual_priority INTEGER CHECK(manual_priority between 1 and 5)',
    'hint INTEGER CHECK(hint between 1 and 4)',
    "basis TEXT DEFAULT ''",
  ],
  stories: [
    "publication TEXT NOT NULL DEFAULT 'time'",
    'audio INTEGER DEFAULT 0',
    'gallery TEXT',
    'feed_links TEXT',
    'bsky_links TEXT',
    "feed_summary TEXT NOT NULL DEFAULT ''",
    "section TEXT DEFAULT ''",
    "author TEXT DEFAULT ''",
    "sections TEXT DEFAULT ''",
    "coordinates TEXT DEFAULT ''",
    "geography TEXT DEFAULT 'null'",
    "genre TEXT DEFAULT ''",
    "genre_detail TEXT NOT NULL DEFAULT ''",
    'genre_confidence REAL',
    "read_priority TEXT NOT NULL DEFAULT ''",
    'read_confidence REAL NOT NULL DEFAULT 0',
    "genre_version TEXT DEFAULT ''",
    "overrides TEXT DEFAULT '{}'",
    'visited INTEGER DEFAULT 0',
    'ignore_visit INTEGER DEFAULT 0',
    'skipped INTEGER DEFAULT 0',
  ],
})) {
  const cols = db.prepare('pragma table_info(' + table + ')').all()
  for (const f of fields)
    if (!cols.some((c) => c.name === f.split(' ')[0]))
      db.exec('alter table ' + table + ' add column ' + f)
}
if (!db.prepare("select 1 from pragma_table_info('sources') where name='network_failure'").get()) {
  // Release existing network retries from the old day-long backoff on upgrade.
  db.exec('alter table sources add column network_failure INTEGER NOT NULL DEFAULT 0')
  db.prepare(
    `update sources set network_failure=checked, due=max(retry_after,min(due,checked+300000))
     where error like 'AbortError:%' or error like 'Error: getaddrinfo %'
       or error like 'Error: connect ENET%' or error like 'Error: connect EHOST%'
       or error like 'Error: connect ETIMEDOUT%' or error like 'Error: read ECONNRESET%'
       or error like 'Error: Client network socket disconnected%'`,
  ).run()
}
db.exec("update sources set succeeded=checked where succeeded=0 and checked>0 and error=''")
// Hide previously imported Shorts without deleting read state or bookmarks.
db.function('youtube_short', { deterministic: true }, (url, title, excerpt) =>
  Number(isYouTubeShort(String(url), String(title), String(excerpt))),
)
db.exec(`create temp view readable as select * from stories
  where case when url like '%youtu%' then not youtube_short(url,title,excerpt) else 1 end`)
db.exec(deskSchema)
db.exec(learningSchema)
export const all = <T>(q: string, ...args: SQLInputValue[]) => db.prepare(q).all(...args) as T[]
export const one = <T>(q: string, ...args: SQLInputValue[]) =>
  db.prepare(q).get(...args) as T | undefined
export const run = (q: string, ...args: SQLInputValue[]) => db.prepare(q).run(...args)
if (!one("select 1 from pragma_table_info('sources') where name='locale'")) {
  db.exec('begin immediate')
  try {
    db.exec(`alter table sources add column locale TEXT NOT NULL DEFAULT '${defaultLocale}'`)
    // An English article can appear in a Dutch feed. Use a majority across the archive.
    const votes = all<{ source: number; language: string }>(`
      select source,language from (
        select source,language,count(*) as votes,sum(count(*)) over (partition by source) as total
        from stories join assignment on assignment.story=stories.id group by source,language
      ) where votes > total/2`)
    const languages = new Map(votes.map((row) => [row.source, row.language]))
    for (const publisher of all<Source>('select * from sources')) {
      const locale = detectLocale(publisher, [], languages.get(publisher.id))
      if (locale !== defaultLocale) run('update sources set locale=? where id=?', locale, publisher.id)
    }
    db.exec('commit')
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}
export type Source = {
  locale: string
  shared_limit: number
  via: string
  newsroom: string | null
  newsroom_override: string | null
  shelf: string
  news_section: SourceSection
  source_rules: string
  negated_labels: string
  labels: string
  manual_priority: number | null
  hint: number | null
  basis: string
  category: string
  cutoff: number
  id: number
  name: string
  url: string
  site: string
  kind: string
  mode: string
  volume: number
  selector: string
  etag: string
  modified: string
  checked: number
  retry_after: number
  network_failure: number // Start of the last failed network check, or zero.
  succeeded: number
  interval_minutes: number
  due: number
  error: string
  failures: number
  active: number
}
export type Story = Omit<Entry, 'audio' | 'feedSummary' | 'guid' | 'postLinks'> & {
  gallery: string | null
  feed_summary: string
  audio: number
  genre: string
  genre_detail: string
  genre_confidence: number | null
  read_priority: string
  read_confidence: number
  genre_version: string
  coordinates: string
  geography: string
  author: string
  sections: string
  overrides: string
  visited: number
  ignore_visit: number
  skipped: number
  fingerprint: string
  id: number
  source: number
  arrived: number
  publication: Publication['precision'] | 'pending' | 'arrival'
  body: string
  links: string
  extracted: number
  summary: string
  tags: string
  entities: string
  quality: number
  analysis: string
  vector: string | null
  encoder: string | null
  seen: number
  saved: number
  vote: number
  voted: number
}
export const source = (id: number) => one<Source>('select * from sources where id=?', id)
export const story = (id: number) => one<Story>('select * from readable where id=?', id)
export const sources = () =>
  all<Source>('select * from sources where active=1 order by name collate nocase')
export function eligibleEntry(e: Entry, now: number) {
  return e.published >= now - 90 * day && !isYouTubeShort(e.url, e.title, e.excerpt)
}
export function ingest(id: number, entries: Entry[], insertOnly = false) {
  const publisher = source(id)
  const cutoff = publisher?.cutoff || 0
  let added = 0
  const now = Date.now()
  for (const e of entries) {
    if (!eligibleEntry(e, now) || one('select 1 from history where source=? and url=?', id, e.url))
      continue
    const feedLinks = e.postLinks ? JSON.stringify(e.postLinks) : null
    const fingerprint = hash(e.title + '\n' + e.excerpt)
    type Existing = Pick<Story, 'id' | 'fingerprint' | 'publication'>
    let old = one<Existing>(
      'select id,fingerprint,publication from stories where source=? and url=?',
      id,
      e.url,
    )
    if (!old && publisher && !e.undated) {
      const key = articleKey(publisher, { ...e, fingerprint })
      if (key) {
        old = all<Existing & Pick<Story, 'url' | 'excerpt' | 'media'>>(
          `select id,fingerprint,publication,url,media,excerpt from stories
           where source=? and published=? and publication='time' order by id desc`,
          id,
          e.published,
        ).find((row) => articleKey(publisher, row) === key)
        if (old && !insertOnly) run('update stories set url=? where id=?', e.url, old.id)
      }
    }
    if (old) {
      if (insertOnly) continue
      if (!e.undated && old.publication !== 'time')
        run("update stories set published=?,publication='time' where id=?", e.published, old.id)
      if (feedLinks !== null || old.fingerprint !== fingerprint)
        run(
          'update stories set feed_links=? where id=? and feed_links is not ?',
          feedLinks,
          old.id,
          feedLinks,
        )
      if (e.feedSummary !== undefined || old.fingerprint !== fingerprint)
        run(
          `update stories set feed_summary=?, genre_version='', read_priority='', read_confidence=0
           where id=? and feed_summary<>?`,
          e.feedSummary || '',
          old.id,
          e.feedSummary || '',
        )
      if (e.author !== undefined || e.sections !== undefined || e.coordinates !== undefined)
        run(
          'update stories set author=coalesce(?,author),sections=coalesce(?,sections),coordinates=coalesce(?,coordinates) where id=? and (author<>? or sections<>? or coordinates<>?)',
          e.author ?? null,
          e.sections ?? null,
          e.coordinates ?? null,
          old.id,
          e.author ?? null,
          e.sections ?? null,
          e.coordinates ?? null,
        )
      if (e.audio !== undefined)
        run(
          'update stories set audio=? where id=? and audio<>?',
          Number(e.audio),
          old.id,
          Number(e.audio),
        )
      if (e.seconds)
        run(
          'insert into media_index(story,duration) values(?,?) on conflict(story) do update set duration=excluded.duration where duration<>excluded.duration',
          old.id,
          e.seconds,
        )
      if (old.fingerprint !== fingerprint) {
        run('delete from analysis_cache where story=?', old.id)
        run('delete from source_links where story=?', old.id)
        run(
          `update stories set title=?,excerpt=?,image=?,gallery=null,bsky_links=null,media=?,section=?,genre='',genre_detail='',genre_confidence=null,genre_version='',read_priority='',read_confidence=0,geography='null',fingerprint=?,extracted=0,body='',links='[]',summary='',tags='[]',entities='[]',analysis='',quality=0.5,vector=null where id=?`,
          e.title,
          e.excerpt,
          e.image,
          e.media,
          e.section || '',
          fingerprint,
          old.id,
        )
      } else if (e.section !== undefined)
        run('update stories set section=? where id=? and section<>?', e.section, old.id, e.section)
      continue
    }
    const lookupDate =
      e.undated &&
      publisher?.kind === 'Website' &&
      new URL(e.url).hostname === new URL(publisher.url).hostname
    const inserted = run(
      `insert into stories(source,title,url,excerpt,image,media,section,published,publication,arrived,fingerprint,skipped,audio,author,sections,coordinates,feed_summary,feed_links) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      e.title,
      e.url,
      e.excerpt,
      e.image,
      e.media,
      e.section || '',
      e.undated ? now : e.published,
      lookupDate ? 'pending' : e.undated ? 'arrival' : 'time',
      now,
      fingerprint,
      e.published <= cutoff ? now : 0,
      Number(!!e.audio),
      e.author || '',
      e.sections || '',
      e.coordinates || '',
      e.feedSummary || '',
      feedLinks,
    )
    if (e.seconds)
      run('insert into media_index(story,duration) values(?,?)', inserted.lastInsertRowid, e.seconds)
    added++
  }
  return added
}

// NULL means a lookup is pending. Revisit recent pre-link galleries once.
export async function loadPostAttachments(
  id: number,
  feed: string,
  entries: Entry[],
  get = postAttachments,
) {
  const guids = new Map(entries.map((e) => [e.url, e.guid]))
  const pending = all<Pick<Story, 'id' | 'url' | 'fingerprint'>>(
    `select id,url,fingerprint from stories where source=? and
     (gallery is null or (bsky_links is null and published>=?)) order by published desc`,
    id,
    Date.now() - 30 * day,
  )
  const posts = pending.flatMap((s) => {
    const uri = postUri(feed, s.url, guids.get(s.url))
    return uri ? [{ ...s, uri }] : []
  })
  if (!posts.length) return
  const results = await get(posts.map((s) => s.uri))
  for (const post of posts) {
    const result = results.get(post.uri)
    if (!result) continue
    run(
      'update stories set gallery=?,bsky_links=?,image=coalesce(?,image) where id=? and fingerprint=? and bsky_links is null',
      JSON.stringify(result.images),
      JSON.stringify(result.links),
      result.images[0]?.fullsize ?? null,
      post.id,
      post.fingerprint,
    )
  }
}

type FeedResult = NonNullable<Awaited<ReturnType<typeof fetchFeed>>>
// A 304 means nothing changed this time. Keep the same cadence as a full feed.
export function checkInterval(s: Source) {
  if (s.interval_minutes) return s.interval_minutes * 60000
  const news = (s.kind === 'RSS' || s.kind === 'Atom') && shelf(s) === 'News'
  if (s.volume >= 8) return (news ? 10 : 30) * 60000
  if (s.volume > 1) return (news ? 30 : 60) * 60000
  return 180 * 60000
}
// An interval edit applies from the last check, without cancelling a failure backoff.
export function setIntervalMinutes(id: number, minutes: number) {
  const s = source(id)!
  const due = s.checked + checkInterval({ ...s, interval_minutes: minutes })
  run(
    "update sources set interval_minutes=?,due=case when error='' then max(retry_after,?) else due end where id=?",
    minutes,
    due,
    id,
  )
}
async function store(id: number, f: FeedResult) {
  const now = Date.now()
  // A cached copy can add missing stories but must never replace publisher text or validators.
  const previous = f.via ? source(id) : undefined
  const times = f.entries.map((e) => e.published)
  const sample = times.sort((a, b) => b - a).slice(0, 12)
  const span = sample.length ? (Math.max(...sample) - Math.min(...sample)) / day : 0
  const volume = sample.length / Math.max(1, span)
  const added = ingest(id, f.entries, !!f.via)
  if (f.kind === 'Bluesky') await loadPostAttachments(id, f.url, f.entries)
  run(
    'update sources set volume=?,etag=?,modified=?,checked=?,succeeded=?,due=max(retry_after,?),failures=0,network_failure=0,error=?,via=? where id=?',
    volume,
    previous?.etag ?? f.etag,
    previous?.modified ?? f.modified,
    now,
    now,
    now + checkInterval({ ...source(id)!, volume }),
    '',
    f.via || '',
    id,
  )
  return added
}
export async function follow(
  input: string,
  priority?: number,
  name = '',
  selector = '',
  category = 'auto',
  fresh = false,
  newsSection?: SourceSection,
  importing?: { shelf: string; site: string },
  locale?: string,
) {
  const f = await fetchFeed(input, selector)
  if (!f) throw Error('No feed returned')
  // A redirect or discovered feed can resolve to an existing subscription.
  if (importing) {
    const existing = one<{ id: number; name: string }>(
      'select id,name from sources where active=1 and url=?',
      f.url,
    )
    if (existing) return { ...existing, added: 0, skipped: true }
  }
  const site = importing?.site || web(input) || f.url
  const id = one<{ id: number }>(
    `insert into sources(name,url,site,kind,selector,mode,locale) values(?,?,?,?,?,?,?)
 on conflict(url) do update set active=1, mode=excluded.mode, selector=excluded.selector,
 name=case when ?='' then sources.name else excluded.name end returning id`,
    (name || f.name).slice(0, importing ? 100 : 90),
    f.url,
    site,
    f.kind,
    selector,
    'auto',
    locale ?? detectLocale(f, f.entries, f.language),
    name,
  )!.id
  run(
    'update sources set locale=coalesce(?,locale),category=?,manual_priority=coalesce(?,manual_priority),news_section=coalesce(?,news_section) where id=?',
    locale ?? null,
    category,
    priority ?? null,
    newsSection ?? null,
    id,
  )
  if (importing?.shelf) run('update sources set shelf=? where id=?', importing.shelf, id)
  const added = await store(id, f)
  if (fresh) catchUp(id)
  const publisher = source(id)!
  return { id, name: publisher.name, locale: publisher.locale, added }
}
export function catchUp(id: number) {
  const now = Date.now()
  if (!source(id)) throw Error('Unknown source')
  run('update sources set cutoff=? where id=?', now, id)
  return run(
    'update stories set skipped=? where id in (select id from readable where source=? and seen=0 and visited=0 and skipped=0 and saved=0)',
    now,
    id,
  ).changes
}
const jobs = new Map<number, Promise<number | null>>()

export function availableAt(s: Source) {
  if (s.kind !== 'Mastodon') return s.retry_after
  return Math.max(s.retry_after, s.error ? s.due : s.checked + 5 * 60000)
}

function pauseInstance(host: string, until: number) {
  for (const s of sources()) {
    if (new URL(s.url).hostname === host)
      run(
        'update sources set retry_after=max(retry_after,?),due=max(due,?) where id=?',
        until,
        until,
        s.id,
      )
  }
}

// Keep article lookups out of feed refresh and reuse its hostname limits.
// A later feed timestamp wins even if it arrives during the request.
let checkingDates = false
export async function fillPublicationDates(fetchDate = fetchPublication) {
  if (checkingDates) return
  checkingDates = true
  try {
    const rows = all<Pick<Story, 'id' | 'url' | 'arrived'>>(
      `select s.id,s.url,s.arrived from stories s join sources p on p.id=s.source
       where s.publication='pending' and p.active=1 and p.kind='Website' and p.retry_after<=?
       order by s.arrived desc,s.id limit 12`,
      Date.now(),
    )
    await Promise.all(
      rows.map(async (row) => {
        let date
        try {
          date = await fetchDate(row.url, { pause: pauseInstance })
        } catch (error) {
          if (error instanceof DeferredRequest) return
          // Keep the first-seen time explicitly labelled if the page is unavailable.
        }
        run(
          `update stories set published=?,publication=?
           where id=? and url=? and publication='pending'`,
          date?.published ?? row.arrived,
          date?.precision ?? 'arrival',
          row.id,
          row.url,
        )
      }),
    )
  } finally {
    checkingDates = false
  }
}

const networkCodes = new Set([
  'ENETDOWN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ABORT_ERR',
])
function connectivityError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  // downloadOnce uses AbortSignal.timeout, which Node reports as AbortError.
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    networkCodes.has((error as NodeJS.ErrnoException).code ?? '') ||
    connectivityError(error.cause)
  )
}

// A null result means we reused a recent check or respected a server pause.
async function update(s: Source, probe: boolean, started: number, failedHosts: Set<string>) {
  if (availableAt(s) > Date.now()) return null
  const host = URL.parse(s.url)?.hostname ?? s.url
  try {
    const headers: Record<string, string> = {}
    if (s.etag) headers['If-None-Match'] = s.etag
    if (s.modified) headers['If-Modified-Since'] = s.modified
    const f = await fetchFeed(s.url, s.selector, headers, false, {
      mastodon: s.kind === 'Mastodon',
      pause: pauseInstance,
      // The hotspot may disappear while requests wait in the per-host queue.
      defer: () => failedHosts.has(host) || (failedHosts.size >= 3 && networkOffline()),
    })
    if (f) return await store(s.id, f)
    if (s.kind === 'Bluesky') await loadPostAttachments(s.id, s.url, [])
    const now = Date.now()
    run(
      "update sources set checked=?,succeeded=?,due=max(retry_after,?),failures=0,network_failure=0,error='',via='' where id=?",
      now,
      now,
      now + checkInterval(source(s.id)!),
      s.id,
    )
  } catch (error) {
    if (error instanceof DeferredRequest) return null
    // A publisher error after an outage starts its own backoff, and vice versa.
    const network = connectivityError(error)
    if (probe && network) return null
    if (network) failedHosts.add(host)
    const previous = network === !!s.network_failure ? s.failures : 0
    const delay = network ? Math.min(5, 2 ** previous) * 60000 : Math.min(day, 900000 * 2 ** previous)
    const now = Date.now()
    run(
      'update sources set checked=?,due=max(retry_after,?),error=?,network_failure=?,failures=? where id=?',
      now,
      now + delay,
      String(error).slice(0, 200),
      network ? started : 0,
      previous + 1,
      s.id,
    )
  }
  return 0
}

// Compare the start of the batch to the last success. Three slow failures
// finishing after a healthy response in the same batch don't prove an outage.
export function networkOffline() {
  const failed = all<{ url: string }>(
    `select url from sources where active=1 and kind<>'Clip'
     and network_failure > (select coalesce(max(succeeded),0) from sources where active=1 and kind<>'Clip')`,
  )
  return new Set(failed.map((s) => new URL(s.url).hostname)).size >= 3
}

// Rotate by host, including other due subscriptions. A few permanently broken
// feeds must not keep the rest of the library offline.
let lastProbe = ''
function connectionProbe(force: boolean) {
  const hosts = new Map<string, Source>()
  const now = Date.now()
  for (const s of sources()) {
    if (s.kind === 'Clip' || availableAt(s) > now || (!force && !s.network_failure && s.due > now))
      continue
    const host = new URL(s.url).hostname
    if (!hosts.has(host)) hosts.set(host, s)
  }
  const names = [...hosts.keys()].sort()
  lastProbe = names.find((name) => name > lastProbe) ?? names[0] ?? ''
  return hosts.get(lastProbe)
}

export async function refresh(
  id?: number,
  force = false,
  report?: (checked: number, total: number, added: number, deferred: number) => void,
  trigger = id ? 'single' : force ? 'all' : 'scheduled',
) {
  const started = Date.now()
  const offline = networkOffline()
  const queue = () =>
    sources().filter((s) => s.kind !== 'Clip' && (!id || id === s.id) && (force || s.due <= Date.now()))
  let pending = queue()
  const attempted = new Set<number>()
  const failedHosts = new Set<string>()
  let total = pending.length
  const deferred = new Set<number>()
  let checked = 0
  let added = 0
  async function check(s: Source, probe = false) {
    attempted.add(s.id)
    const key = s.id
    if (!jobs.has(key))
      jobs.set(
        key,
        update(s, probe, started, failedHosts)
          .then((count) => {
            const latest = source(key)
            const outcome =
              count === null
                ? 'deferred'
                : latest?.error
                  ? 'failed'
                  : latest?.via || (count ? 'added' : 'unchanged')
            run('insert into sync_log values(?,?,?,?,?)', key, Date.now(), trigger, outcome, count ?? 0)
            return count
          })
          .finally(() => jobs.delete(key)),
      )
    const count = await jobs.get(key)!
    if (count === null) deferred.add(key)
    else added += count
    report?.(++checked, total, added, deferred.size)
  }

  // During an outage check one feed per tick without recording another
  // source failure if the connection is still down.
  if (offline && !id) {
    const probe = connectionProbe(force)
    pending = probe ? [probe] : []
    total = pending.length
  }
  report?.(checked, total, added, 0)
  if (offline) {
    if (pending.length) await check(pending[0], true)
    if (!networkOffline()) {
      run(
        `update sources set due=max(retry_after,?) where active=1 and kind<>'Clip' and network_failure>0`,
        Date.now(),
      )
      pending = queue()
      total = checked + pending.filter((s) => !attempted.has(s.id)).length
    }
  } else if (pending.length > 3) {
    // Check distinct hosts first so a disconnected hotspot doesn't turn the
    // entire subscription list into failed requests.
    const probes = new Map<string, Source>()
    for (const s of pending) {
      if (availableAt(s) <= Date.now()) probes.set(URL.parse(s.url)?.hostname ?? s.url, s)
      if (probes.size === 3) break
    }
    if (probes.size === 3) await Promise.all([...probes.values()].map((s) => check(s)))
  }
  if (networkOffline()) report?.(checked, checked, added, deferred.size)
  else await Promise.all(pending.filter((s) => !attempted.has(s.id)).map((s) => check(s)))
  return {
    added,
    ...(deferred.size ? { deferred: deferred.size } : {}),
    errors: sources()
      .filter((s) => s.error && !deferred.has(s.id) && attempted.has(s.id))
      .map((s) => s.name + ' (' + s.kind + ') · ' + s.error),
  }
}
export function prune(now = Date.now()) {
  run('delete from history where expires<?', now)
  run('delete from sync_log where recorded<?', now - 30 * day)
  // Preserve legacy bookmarks and keep notes with their article until cleared.
  const disposable = 'saved=0 and id not in (select story from annotations)'
  run(
    `update stories set body='',links='[]' where ${disposable} and arrived<? and body!=''`,
    now - 30 * day,
  )
  const expired =
    disposable +
    ' and (seen>0 or visited=1 or skipped>0 or source not in (select id from sources where manual_priority=5 and active=1)) and (arrived<? or ((seen>0 or visited=1 or skipped>0) and arrived<?)) and voted<?'
  const cutoffs = [now - 90 * day, now - 30 * day, now - 180 * day]
  run(
    'insert or replace into history select source,url,? from stories where ' + expired,
    now + 90 * day,
    ...cutoffs,
  )
  run('delete from stories where ' + expired, ...cutoffs)
}
