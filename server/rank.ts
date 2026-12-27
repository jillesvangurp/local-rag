import { resolvePublication } from './publication-range.ts'
import type { ReaderFilter, ReaderScope } from './reader.ts'
import { sourceLanguage, tagName, type Tag, type TagGroups } from './tag-types.ts'
import { charactersPerMinute, countTags, lengthTag, tagMatcher } from './tags.ts'
import { localeTag, matchesLocale } from './locale.ts'
import { distinctArticles } from './story-identity.ts'
import { browseMode } from './browse-mode.ts'
import { buckets, readPriority, type Bucket } from './editorial.ts'
import { gallery } from './bluesky.ts'
import {
  preference,
  organize,
  settings,
  estimate,
  pass,
  words,
  overlap,
  type Grades,
  type Assignment,
  type Assessment,
} from './editor.ts'
import { areas, newsClassifier } from './areas.ts'
import { sourceSection, storyType, type newsSections } from './genre.ts'
import { compileRules, storedConfig } from './source-rules.ts'
import { shelf, normalize, sharedTag, isShared } from './tags.ts'
import {
  Analyzer,
  DateFieldIndex,
  KeywordTokenizer,
  NumericFieldIndex,
  cosineSimilarity,
  TextFieldIndex,
  RankingAlgorithm,
  DocumentIndex,
  MultiMatchQuery,
  VectorFieldIndex,
  createSeededRandom,
} from '@tryformation/querylight-ts'
import { checkInterval, availableAt, all, one, day, type Story, type Source } from './db.ts'
import { classify, evidence } from './priority.ts'
import { embedQuery, encoder } from './ai.ts'

type Topic = { name: string; vector: string | null; encoder: string }
type Item = Story & {
  coverage: ReturnType<ReturnType<typeof newsClassifier>> | null
  v: number[]
  publisher: Source & ReturnType<typeof classify>
  size: number
  type: string
  a: Assignment
  grades: Grades
  assessment: Assessment
  assessed: boolean
  rawTags: string
  tagGroups: TagGroups
  negatedTags: string[]
  ruleRead: boolean
  readPriority: Bucket
  signal: string
  duration: number
  position: number
  note: string
  reports: number
  affinity: number
  muted: boolean
  known: boolean
}
export const views = ['home', 'all', 'quiet', 'history', 'discover', 'media'] as const
export type Filter = {
  aggregate?: boolean
  publishedHours?: number
  publicationRange?: ReaderFilter['publicationRange']
  readPriority?: Bucket
  minReadPriority?: Bucket
  hideRead?: boolean
  view?: (typeof views)[number]
  tags?: Tag[]
  excludeTags?: Tag[]
  shelf?: string
  locale?: string
  language?: string
  since?: number
  before?: number
  minSeconds?: number
  maxSeconds?: number
  thread?: number
  annotated?: boolean
  minScores?: Partial<Grades>
  maxScores?: Partial<Grades>
  resume?: boolean
  minPriority?: number
  category?: string
  section?: (typeof newsSections)[number] | 'nonlocal' | 'general'
  area?: string
  oldest?: boolean
  source?: number
  topic?: string
  query?: string
  unread?: boolean
  latest?: boolean
  limit?: number
  offset?: number
}
export type QueryState =
  { mode: 'browse'; filter: Filter } | { mode: 'reader'; scope: ReaderScope; filter: ReaderFilter }
const vec = (s: { vector: string | null; encoder: string | null }) =>
  s.vector && s.encoder === encoder ? (JSON.parse(s.vector) as number[]) : []
const similarity = (a: number[], b: number[]) =>
  a.length && a.length === b.length ? cosineSimilarity(a, b) : 0
const hostname = (url: string) => new URL(url).hostname.replace(/^www\./, '')
function library() {
  const stored = all<
    Story & { size: number; fullText: number }
  >(`select id,source,url,title,substr(excerpt,1,700) excerpt,feed_summary,published,publication,arrived,image,gallery,media,audio,fingerprint,section,sections,author,coordinates,geography,genre,genre_detail,read_priority,read_confidence,summary,tags,overrides,entities,quality,
 vector,encoder,ignore_visit,seen,visited,skipped,saved,vote,voted,links,max(length(body),length(excerpt)) as size,length(body)>0 as fullText from readable order by published desc,id desc`)
  const sources = all<Source>('select * from sources')
  const notes = new Map(
    all<{ story: number; note: string }>('select story,note from annotations').map((n) => [
      n.story,
      n.note,
    ]),
  )
  const { rows, aliases } = distinctArticles(stored, new Map(sources.map((s) => [s.id, s])), notes)
  const stats = evidence(rows)
  const publishers = new Map(
    sources.map((s) => [
      s.id,
      {
        ...s,
        assignedShelf: s.shelf,
        shelf: shelf(s),
        newsSection: sourceSection(s),
        ...classify(s, stats.get(s.id)),
      },
    ]),
  )
  const localAreas = areas()
  const coverage = newsClassifier(localAreas)
  const countsBySource = new Map<number, Map<string, number>>()
  const rules = new Map(sources.map((p) => [p.id, compileRules(storedConfig(p))]))
  const base = rows.map((s) => {
    const publisher = publishers.get(s.source)!
    const type = s.audio ? 'podcast' : storyType({ ...s, publisher })
    // Count article tags and rule edits once, excluding inherited defaults.
    const ruleSet = rules.get(s.source)!
    const { own, tags, negated, priority, ruleRead } = ruleSet.apply(s, s.tags)
    const counts = countsBySource.get(s.source) ?? new Map<string, number>()
    for (const tag of own) counts.set(tag, (counts.get(tag) || 0) + 1)
    countsBySource.set(s.source, counts)
    return {
      ...s,
      rawTags: s.tags,
      keywords: [...own],
      negatedTags: negated,
      sourceTags: ruleSet.config.defaultTags.filter((name) => tags.includes(name)),
      ruleRead,
      rulePriority: priority,
      tags: JSON.stringify(tags),
      v: vec(s),
      publisher,
      type,
      coverage: type === 'news' ? coverage(s, publisher.newsSection, publisher.news_section) : null,
    }
  })
  const articleTags = new Map(
    [...countsBySource].map(([id, counts]) => [
      id,
      [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({ name, count })),
    ]),
  )
  const topics = all<Topic>('select * from topics order by name').map((t) => ({
    name: t.name,
    v: vec(t),
  }))
  const indexed = base.filter((s) => s.v.length)
  const index = indexed.length
    ? new VectorFieldIndex({
        numHashTables: 6,
        dimensions: indexed[0].v.length,
        random: createSeededRandom(42),
      })
    : null
  for (const s of indexed) index!.insert(String(s.id), [s.v])
  const assigned = organize(base, index, encoder)
  const prefs = settings()
  const signals = all<{ story: number; action: string; created: number }>(
    "select * from signals where action not in ('less','mute') or created>? order by created desc",
    Date.now() - day * 7,
  )
  const labels = new Map(signals.map((f) => [f.story, f.action]))
  const lookup = new Map(base.map((s) => [s.id, s]))
  const active = signals.slice(0, 200).flatMap((f) => {
    const row = lookup.get(f.story)
    return row ? [{ ...f, row }] : []
  })
  const grades = new Map(
    all<{ story: number; value: string }>(
      "select story,value from analysis_cache where kind='rubric'",
    ).map((a) => [a.story, JSON.parse(a.value) as Assessment]),
  )
  const media = new Map(
    all<{ story: number; duration: number; position: number }>(
      'select story,duration,position from media_index',
    ).map((m) => [m.story, m]),
  )
  const counts = new Map<number, number>()
  const read = new Map<number, typeof base>()
  const history = base
    .filter((s) => s.seen || s.visited || labels.get(s.id) === 'known')
    .sort((a, b) => (b.seen || b.published) - (a.seen || a.published))
  for (const s of base)
    if (s.publisher.active) {
      const t = assigned.get(s.id)!.thread
      counts.set(t, (counts.get(t) || 0) + 1)
      if (s.seen || s.visited || labels.get(s.id) === 'known') {
        const list = read.get(t) || []
        list.push(s)
        read.set(t, list)
      }
    }
  const inferred = new Map<string, number>()
  for (const s of base) {
    const action = labels.get(s.id)
    if (!s.seen && !s.visited && !s.vote && !action) continue
    for (const tag of JSON.parse(s.tags))
      inferred.set(
        tag,
        (inferred.get(tag) || 0) +
          s.vote * 3 +
          (action === 'dissent' || action === 'poor'
            ? 2
            : action === 'less' || action === 'bait'
              ? -2
              : 0) +
          (s.seen ? 1 : s.visited ? 0.2 : 0),
      )
  }
  const interested = Object.entries(prefs.weights).filter(([, n]) => n !== 0)
  const recent = history.slice(0, 12)
  const items: Item[] = base.map((s) => {
    const a = assigned.get(s.id)!
    const assessment = grades.get(s.id) || estimate(s)
    const { why, ...values } = assessment
    const same = read.get(a.thread) || []
    let novelty = 1,
      known = false
    for (const r of same) {
      if (r.id === s.id) continue
      const diff =
        r.url === s.url ? 0 : 1 - Math.max(overlap(words(s.title), words(r.title)), similarity(s.v, r.v))
      const figures = (text: string) => text.match(/\d+(?:[.,]\d+)?%?/g)?.join('|') || ''
      const update = s.published > r.published && figures(s.title) !== figures(r.title)
      if (!update && (diff < 0.12 || (a.redundant && r.published <= s.published))) known = true
      novelty = Math.min(novelty, diff * 1.65)
    }
    for (const r of recent)
      if (r.id !== s.id && r.v.length && s.v.length)
        novelty = Math.min(novelty, 1 - Math.max(0, similarity(s.v, r.v) - 0.38) * 1.45)
    let affinity = 0,
      muted = a.state === 'mute'
    const topicText = (s.title + ' ' + s.tags + ' ' + s.entities + ' ' + s.excerpt).toLowerCase()
    for (const tag of JSON.parse(s.tags))
      if (!(tag in prefs.weights))
        affinity += Math.max(-2, Math.min(2, Math.round((inferred.get(tag) || 0) / 2))) * 0.14
    for (const [term, n] of interested) if (topicText.includes(term.toLowerCase())) affinity += n * 0.45
    for (const f of active) {
      const sameTopic =
        assigned.get(f.story)?.thread === a.thread ||
        similarity(s.v, f.row.v) > 0.68 ||
        overlap(words(s.title), words(f.row.title)) > 0.52
      if (f.action === 'poor') {
        if (s.source === f.row.source) affinity -= 0.45
        else if (sameTopic) affinity += 0.3
      }
      if (f.action === 'bait' && (s.source === f.row.source || assessment.sensationalism >= 70))
        affinity -= 0.5
      if (sameTopic && f.action === 'dissent') affinity += 0.45
      if (sameTopic && f.action === 'less') affinity -= 0.95
      if (sameTopic && f.action === 'mute') muted = true
      if (sameTopic && f.action === 'known' && similarity(s.v, f.row.v) > 0.82) known = true
    }
    const m = media.get(s.id)
    return {
      ...s,
      a,
      assessment,
      assessed: grades.has(s.id),
      grades: { ...values, novelty: Math.max(0, Math.round(novelty * 100)) },
      signal: labels.get(s.id) || '',
      readPriority:
        s.rulePriority ?? readPriority(s, s.publisher.priority, assessment, labels.get(s.id) || ''),
      tagGroups: {
        keyword: s.keywords,
        source: s.sourceTags,
        publisher: [String(s.source)],
        language: [sourceLanguage(s.publisher.locale)],
        locale: [s.publisher.locale],
        length: [lengthTag(s.type, s.size, !!s.fullText || !!s.feed_summary, m?.duration || 0)],
      },
      duration: m?.duration || 0,
      position: m?.position || 0,
      note: notes.get(s.id) || '',
      reports: counts.get(a.thread) || 1,
      affinity: Math.min(1, Math.max(-2, affinity)),
      muted,
      known,
    }
  })
  // The sync cursor tracks physical inserts even when an older row wins.
  const latestStory = stored.reduce(
    (latest, s) => (publishers.get(s.source)!.active ? Math.max(latest, s.id) : latest),
    0,
  )
  return { items, topics, publishers, index, prefs, localAreas, articleTags, aliases, latestStory }
}
let cache: ReturnType<typeof library> | undefined
let revision = ''
export function current() {
  const signature = () =>
    JSON.stringify(one('select total_changes() as n')) +
    JSON.stringify(one('pragma data_version')) +
    Math.floor(Date.now() / 60000)
  if (!cache || signature() !== revision) {
    cache = library()
    revision = signature()
  }
  return cache
}
function match(s: Item, t: { name: string; v: number[] }) {
  return (
    (s.title + ' ' + s.tags + ' ' + s.entities + ' ' + s.excerpt)
      .toLowerCase()
      .includes(t.name.toLowerCase()) ||
    similarity(s.v, t.v) >= (encoder.startsWith('qwen') ? 0.56 : 0.38)
  )
}
export const categories = ['auto', 'news', 'opinion', 'social', 'article', 'video', 'podcast'] as const
export function isRead(s: Item) {
  return !!(s.seen || s.visited || s.ruleRead)
}
export function done(s: Item) {
  return isRead(s) || s.skipped
}
export function expired(s: Item) {
  if (
    s.publisher.priority === 5 ||
    (s.publisher.priority === 4 &&
      s.publisher.volume <= 1 &&
      ['Atom', 'RSS', 'Website'].includes(s.publisher.kind))
  )
    return false
  // Keep short posts from fast-moving digests on their original short shelf life.
  const brief =
    s.type === 'article' &&
    s.publisher.category !== 'article' &&
    (s.publisher.mode === 'digest' || s.publisher.volume >= 3) &&
    s.size <= 6200
  const days: Record<string, number> = {
    news: 4,
    opinion: 4,
    social: 2,
    article: brief ? 4 : 90,
    video: 90,
    podcast: 90,
  }
  return Date.now() - s.published > day * days[s.type]
}
type Post = Pick<Story, 'id' | 'title' | 'published'> & {
  read: boolean
  imageCount: number
}
export function card(s: Item, reason = '', group: number[] = [], posts: Post[] = []) {
  const images = gallery(s.gallery)
  return {
    id: s.id,
    thread: s.a.thread,
    reports: s.reports,
    state: s.a.state,
    language: s.a.language,
    locale: s.publisher.locale,
    grades: s.grades,
    assessed: s.assessed,
    why: s.assessment.why,
    signal: s.signal,
    duration: s.duration,
    position: s.position,
    note: s.note,
    source: s.source,
    name: s.publisher.name,
    priority: s.publisher.priority,
    readPriority: s.readPriority,
    kind: s.publisher.kind,
    site: s.publisher.site,
    title: s.title,
    url: s.url,
    image: !!s.image,
    imageAlts: images.length ? images.map((i) => i.alt) : undefined,
    preview: (s.feed_summary || s.excerpt || s.summary).slice(0, 480),
    ai: !s.feed_summary && !s.excerpt && !!s.summary,
    media: s.media,
    published: s.published,
    publication: s.publication,
    arrived: s.arrived,
    read: isRead(s),
    visited: !!s.visited,
    unread: !done(s),
    category: s.type,
    coverage: s.coverage,
    author: s.author,
    posts,
    vote: s.vote,
    tags: JSON.parse(s.tags) as string[],
    tagGroups: s.tagGroups,
    negatedTags: s.negatedTags,
    entities: JSON.parse(s.entities) as string[],
    reason,
    group,
    minutes: Math.max(1, Math.ceil((s.size || s.excerpt.length) / charactersPerMinute)),
  }
}
export function savedQueries(id?: number) {
  return all<{ id: number; name: string; state: string }>(
    'select id, name, state from saved_queries where ? is null or id=? order by name',
    id ?? null,
    id ?? null,
  ).map(({ id, name, state }) => ({ id, name, state: JSON.parse(state) as QueryState }))
}
export function info() {
  const { items, topics, publishers, localAreas, articleTags, latestStory } = current()
  const active = items.filter((s) => s.publisher.active)
  const unread = active.filter((s) => !done(s) && !expired(s) && !isShared(s))
  const bySource = new Map<number, { unread: number; shelfUnread: number }>()
  for (const s of unread) {
    const counts = bySource.get(s.source) ?? { unread: 0, shelfUnread: 0 }
    counts.unread++
    // The News group opens on reporting, while a publisher opens on all its posts.
    if (s.publisher.shelf !== 'News' || s.type === 'news') counts.shelfUnread++
    bySource.set(s.source, counts)
  }
  return {
    areas: localAreas,
    savedQueries: savedQueries(),
    tagCounts: countTags(active),
    tags: [
      ...active.reduce((m, s) => {
        for (const tag of JSON.parse(s.tags)) m.set(tag, (m.get(tag) || 0) + 1)
        return m
      }, new Map<string, number>()),
    ]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count })),
    sources: [...publishers.values()]
      .filter((p) => p.active)
      .map((p) => ({
        id: p.id,
        name: p.name,
        locale: p.locale,
        site: p.site,
        url: p.url,
        shelf: p.shelf,
        assignedShelf: p.assignedShelf,
        newsSection: p.newsSection,
        assignedNewsSection: p.news_section,
        tags: [
          ...new Set<string>([
            ...(articleTags.get(p.id) ?? []).map((t) => t.name),
            ...JSON.parse(p.labels),
          ]),
        ],
        articleTags: articleTags.get(p.id) ?? [],
        ruleCount: JSON.parse(p.source_rules).length as number,
        manualTags: JSON.parse(p.labels) as string[],
        negatedTags: JSON.parse(p.negated_labels) as string[],
        category: p.category,
        priority: p.priority,
        autoPriority: p.autoPriority,
        manual: p.manual,
        explanation: p.explanation,
        kind: p.kind,
        error: p.error,
        checked: p.checked,
        succeeded: p.succeeded,
        via: p.via,
        due: p.due,
        intervalMinutes: p.interval_minutes,
        effectiveMinutes: checkInterval(p) / 60000,
        available: availableAt(p),
        ...(bySource.get(p.id) ?? { unread: 0, shelfUnread: 0 }),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    topics: topics.map((t) => ({ name: t.name, count: unread.filter((s) => match(s, t)).length })),
    quiet: unread.filter((s) => s.publisher.priority === 5).length,
    unread: unread.length,
    total: active.length,
    latestStory,
    embedded: active.filter((s) => s.v.length).length,
    analyzed: active.filter((s) => s.summary).length,
  }
}
async function search(query: string, items: Item[]) {
  const { index } = current()
  const scores = new Map<number, number>()
  const field = () => new TextFieldIndex(undefined, undefined, RankingAlgorithm.BM25)
  const text = new DocumentIndex({ headline: field(), content: field() })
  for (const s of items)
    text.index({
      id: String(s.id),
      fields: {
        headline: [s.title],
        content: [
          [s.publisher.name, s.tags, s.entities, s.note, s.summary, s.feed_summary, s.excerpt].join(' '),
        ],
      },
    })
  const hits = await text.search(
    new MultiMatchQuery({
      fields: ['headline', 'content'],
      text: query,
      fieldBoosts: { headline: 2 },
      prefixMatch: true,
    }),
    0,
    200,
  )
  hits.forEach(([id], i) => {
    scores.set(+id, 1 / (i + 6))
  })
  if (index) {
    const v = await embedQuery(query).catch(() => [])
    if (v.length)
      index
        .rerank(
          v,
          items.filter((s) => s.v.length).map((s) => String(s.id)),
          100,
        )
        .forEach(([id, score], i) => {
          if (score > 0.32) scores.set(+id, (scores.get(+id) || 0) + 1 / (i + 8))
        })
  }
  return scores
}
export function details(id: number) {
  const { items, aliases } = current()
  const lead = aliases.get(id) ?? id
  const s = items.find((i) => i.id === lead)
  if (!s) throw Error('Unknown story')
  return card(s)
}
export function related(id: number) {
  const { items, index } = current()
  const item = items.find((i) => i.id === id)
  if (!item?.v.length || !index) return []
  const pool = items.filter((i) => i.publisher.active && i.url !== item.url)
  const hits = index.rerank(
    item.v,
    pool.filter((i) => i.v.length).map((i) => String(i.id)),
    30,
  )
  const order = hits
    .filter(([, score]) => score > 0.28)
    .map(([key, score]) => {
      const s = pool.find((i) => i.id === +key)!
      return { s, score: score + (s.source === item.source ? 0 : 0.13) }
    })
    .sort((a, b) => b.score - a.score)
  return order
    .slice(0, 6)
    .map(({ s }) => card(s, s.source !== item.source ? 'Another source' : 'Related'))
}
// Compare the news of the last hour first. Give slower sections enough
// time to accumulate meaningful choices, especially infrequent authors.
function publicationWindows(category?: string) {
  switch (category) {
    case 'article':
    case 'podcast':
    case 'video':
      return [24, 72, 168, 720, Infinity]
    case 'opinion':
      return [6, 12, 24, 48, 96, Infinity]
    default:
      return [1, 3, 6, 12, 24, 48, 96, Infinity]
  }
}
export function explorePredicates(f: Filter, excludeShared = false) {
  const locale = f.locale && localeTag(f.locale)
  const positive = f.tags?.map(tagMatcher) || []
  const negative = f.excludeTags?.map(tagMatcher) || []
  if (excludeShared && !f.tags?.some((tag) => normalize(tagName(tag)) === sharedTag))
    negative.push(tagMatcher(sharedTag))
  const maxTier = buckets.indexOf(f.minReadPriority ?? 'avoid')
  const matchesPriority = (s: Item) =>
    (!f.readPriority || s.readPriority === f.readPriority) && buckets.indexOf(s.readPriority) <= maxTier
  const { from, until } = f.publicationRange ?? {}
  const matchesTime = (s: Item) =>
    (from === undefined || s.published >= from) && (until === undefined || s.published < until)
  function matchesBase(s: Item) {
    if (!matchesLocale(s.publisher.locale, locale)) return false
    if ((f.since && s.published < f.since) || (f.before && s.published >= f.before)) return false
    if (!positive.every((test) => test(s.tagGroups)) || negative.some((test) => test(s.tagGroups)))
      return false
    return true
  }
  return { matchesBase, matchesTime, matchesPriority }
}

export function aggregateStories(
  items: Item[],
  filter: Filter,
  now: number,
  timelineItems = items,
  priorityItems = items,
) {
  const tags = new TextFieldIndex(new Analyzer([], new KeywordTokenizer(), []))
  const published = new DateFieldIndex()
  const priority = new NumericFieldIndex()
  const reading = new TextFieldIndex()
  const distribution = priorityItems === items ? reading : new TextFieldIndex()
  // Each slider keeps its full distribution while the other filters narrow it.
  for (const s of timelineItems) published.indexValue(String(s.id), String(s.published))
  if (distribution !== reading)
    for (const s of priorityItems) distribution.indexValue(String(s.id), s.readPriority)
  for (const s of items) {
    const id = String(s.id)
    reading.indexValue(id, s.readPriority)
    priority.indexValue(id, String(s.publisher.priority))
    for (const tag of JSON.parse(s.tags)) tags.indexValue(id, tag)
  }
  const end = filter.before ?? Math.max(now, published.max() ?? 0) + 1
  const start = Math.min(
    filter.since ?? Math.min(end - day, published.min() ?? end),
    filter.publicationRange?.from ?? end,
    (filter.publicationRange?.until ?? end) - 1,
  )
  const step = Math.max(1, Math.ceil((end - start) / 32))
  const ranges = Array.from(
    { length: Math.min(32, Math.max(0, Math.ceil((end - start) / step))) },
    (_, i) => ({
      from: start + i * step,
      to: Math.min(end, start + (i + 1) * step),
    }),
  )
  return {
    total: items.length,
    tagCounts: countTags(items),
    tags: Object.entries(tags.termsAggregation(100)).map(([name, count]) => ({ name, count })),
    reading: reading.termsAggregation(4),
    readingDistribution: distribution.termsAggregation(4),
    priorities: priority.histogram(1).map(({ key, docCount }) => ({ level: key, count: docCount })),
    now,
    start,
    step,
    end,
    timeline: published.rangeAggregation(ranges).map((r) => r.docCount),
  }
}

export async function browse(f: Filter = {}) {
  const now = Date.now()
  f = resolvePublication(f, now)
  const { items, topics, prefs } = current()
  const { view = 'home', limit = 30, offset = 0 } = f
  const feedback = items
    .filter((s) => s.vote)
    .sort((a, b) => b.voted - a.voted)
    .slice(0, 80)
  const recent = items
    .filter((s) => s.seen || s.visited)
    .sort((a, b) => (b.seen || b.published) - (a.seen || a.published))
    .slice(0, 20)
  const topic = topics.find((t) => t.name === f.topic) ?? { name: f.topic || '', v: [] }
  const { matchesBase, matchesTime, matchesPriority } = explorePredicates(
    f,
    !f.source && view !== 'history',
  )
  const { feed, currentOnly, hideRead } = browseMode(f)
  const mix = feed && !f.oldest && !f.latest
  const chronological = f.latest || f.source || ['all', 'media'].includes(view)
  const recommend = feed && view !== 'quiet' && !f.thread && !f.topic && !f.tags?.length
  const chart = f.aggregate && !offset && !f.query
  const priorityItems: Item[] | undefined =
    chart && (f.minReadPriority || f.readPriority) ? [] : undefined
  const timelineItems: Item[] | undefined = chart && f.publicationRange ? [] : undefined
  const pool = items.filter((s) => {
    // Filter before grouping, publisher budgets and pagination, including
    // high-priority publishers. Explicit lookups stay complete.
    if (recommend && s.readPriority === 'avoid') return false
    if (f.thread && s.a.thread !== f.thread) return false
    if (f.language && s.a.language !== f.language) return false
    if (f.annotated && !s.note) return false
    if (!matchesBase(s)) return false
    if (
      (f.minSeconds && s.duration < f.minSeconds) ||
      (f.maxSeconds && (!s.duration || s.duration > f.maxSeconds))
    )
      return false
    if (f.resume && (!s.position || (s.duration && s.position >= s.duration - 5))) return false
    for (const [field, value] of Object.entries(f.minScores || {}))
      if (s.grades[field as keyof Grades] < value) return false
    for (const [field, value] of Object.entries(f.maxScores || {}))
      if (s.grades[field as keyof Grades] > value) return false
    if (!f.source && !f.query && ['home', 'discover'].includes(view) && s.publisher.priority !== 5) {
      if (s.muted || s.known || s.signal === 'known' || s.published <= s.a.checkpoint) return false
      for (const r of prefs.rules)
        if (
          (r.scope === 'global' ||
            (r.scope === 'source' && String(s.source) === r.name) ||
            (r.scope === 'topic' && match(s, { name: r.name, v: [] }))) &&
          !pass(s.grades, r)
        )
          return false
    }
    if (f.shelf && f.shelf !== s.publisher.shelf) return false
    if (!s.publisher.active && !(view === 'all' && f.annotated)) return false
    if (s.publisher.priority < (f.minPriority ?? 1)) return false
    if (f.category && s.type !== f.category) return false
    if (hideRead && isRead(s)) return false
    if (f.section === 'general') {
      if (s.coverage?.section !== 'world' && s.coverage?.section !== 'other') return false
    } else if (f.section === 'nonlocal') {
      if (!s.coverage || s.coverage.section === 'local') return false
    } else if (f.section && s.coverage?.section !== f.section) return false
    if (f.area && !s.coverage?.areas.includes(f.area)) return false
    if (currentOnly && (s.skipped || expired(s))) return false
    if ((f.source && s.source !== f.source) || (f.topic && !match(s, topic))) return false
    if (
      (view === 'quiet' && s.publisher.priority !== 5) ||
      (view === 'media' && !s.media) ||
      (view === 'history' && !s.seen && !s.visited)
    )
      return false
    if (
      ['home', 'discover'].includes(view) &&
      !f.query &&
      !f.resume &&
      !f.source &&
      !f.topic &&
      s.vote < 0 &&
      s.publisher.priority < 5
    )
      return false
    const inTime = matchesTime(s)
    if (inTime) priorityItems?.push(s)
    if (!matchesPriority(s)) return false
    timelineItems?.push(s)
    return inTime
  })
  const results = f.query && pool.length ? await search(f.query, pool) : null
  // Rank before publisher limits and grouping so yesterday's leads cannot
  // use up a source's slots at the expense of this morning's reporting.
  const windows = mix && view !== 'discover' ? publicationWindows(f.category) : null
  let ranked = pool
    .filter((s) => !results || results.has(s.id))
    .map((s) => {
      const level = s.publisher.priority
      const interest = topics.find((t) => match(s, t))
      const affinity = feedback.reduce(
        (sum, b) =>
          sum +
          b.vote *
            ((b.source === s.source ? 0.04 : 0) +
              Math.max(0, similarity(b.v, s.v) - (encoder.startsWith('qwen') ? 0.44 : 0.25))),
        0,
      )
      const ageHours = (Math.max(0, now - s.published) * 24) / day
      const fresh = 1 / (1 + ageHours / (windows?.[0] ?? 24))
      const period = windows ? windows.findIndex((hours) => ageHours < hours) : 0
      // A routine update shouldn't displace a lead from the preceding window.
      const tier = mix ? buckets.indexOf(s.readPriority) : 0
      // An undated listing pulled just now isn't evidence of breaking news.
      // Keep it browsable after dated stories, including during date lookup.
      const undated = s.publication === 'pending' || s.publication === 'arrival'
      const rank =
        undated && !results && view !== 'history' ? Number.MAX_SAFE_INTEGER : period * 2 + tier
      const novelty =
        view !== 'discover' ? 0 : 1 - Math.max(0, ...recent.map((b) => similarity(b.v, s.v)))
      const g = s.grades
      let score =
        fresh +
        s.quality * 0.68 +
        (s.seen ? -2 : 0) +
        s.affinity +
        (s.a.state === 'follow' ? 0.7 : 0) +
        (g.evidence +
          g.originality +
          g.depth +
          g.accuracy +
          g.density +
          g.novelty -
          2 * g.promotion -
          2 * g.sensationalism) /
          500
      let reason =
        interest?.name ||
        (level === 5 ? 'Never miss' : affinity > 0.15 ? 'Based on your feedback' : 'Recent')
      if (view === 'discover') {
        score += novelty * 1.7 - (interest ? 0.45 : 0)
        reason = 'Outside your usual reads'
      } else
        score += (interest ? 0.55 : 0) + Math.min(0.65, Math.max(-0.65, affinity)) + (level - 3) * 0.32
      if (view === 'history') score = s.seen || s.published
      else if (f.oldest && !f.latest) score = -s.published
      else if (chronological) score = s.published
      if (results) score = results.get(s.id)!
      return { s, rank, tier, score, reason, group: [] as number[], posts: [] as Post[] }
    })
    .sort((a, b) => a.rank - b.rank || a.tier - b.tier || b.score - a.score)
  // Aggregate every matching post before social grouping and pagination.
  const facets =
    f.aggregate && !offset
      ? aggregateStories(
          ranked.map((r) => r.s),
          f,
          now,
          timelineItems,
          priorityItems,
        )
      : undefined
  // The first result in the requested ordering represents that account's day.
  // Profile feeds identify one account, custom social feeds may have many authors.
  const days = new Map<string, (typeof ranked)[number]>()
  ranked = ranked.filter((row) => {
    const { s } = row
    if (s.type !== 'social') return true
    const author = ['Bluesky', 'Mastodon'].includes(s.publisher.kind) ? '' : s.author.toLowerCase()
    const key = s.source + '/' + new Date(s.published).toLocaleDateString('sv-SE') + '/' + author
    const lead = days.get(key)
    if (!lead) {
      days.set(key, row)
      return true
    }
    lead.posts.push({
      id: s.id,
      imageCount: gallery(s.gallery).length,
      title: s.title,
      published: s.published,
      read: isRead(s),
    })
    return false
  })
  // Only visible cards spend a publisher slot. A report grouped under
  // another source should leave room for that publisher's own next story.
  const limited = view === 'home' && !f.source && !f.query && !f.topic
  const used = new Map<number, number>()
  const leads: typeof ranked = []
  for (const row of ranked) {
    const { s } = row
    const capped = limited && s.publisher.priority !== 5
    const n = used.get(s.source) || 0
    if (capped && n >= [0, 1, 3, 7, 15][s.publisher.priority]) continue
    // Group near-duplicates across publishers. Keep all protected posts individually accessible.
    if (mix && view !== 'quiet' && s.publisher.priority !== 5 && s.type !== 'social') {
      const lead = leads
        .slice(-120)
        .find(
          (h) =>
            h.s.type !== 'social' &&
            (h.s.a.thread === s.a.thread ||
              h.s.url === s.url ||
              (h.s.type !== 'video' &&
                s.type !== 'video' &&
                h.s.source !== s.source &&
                similarity(h.s.v, s.v) > (encoder.startsWith('qwen') ? 0.84 : 0.69))),
        )
      if (lead) {
        lead.group.push(s.id)
        continue
      }
    }
    if (capped) used.set(s.source, n + 1)
    leads.push(row)
  }
  const ordered: typeof ranked = []
  if (mix) {
    const counts = new Map<number, number>()
    while (leads.length && (view === 'discover' || ordered.length < offset + limit + 1)) {
      let best = 0,
        high = -Infinity
      for (const [i, row] of leads.entries()) {
        if (row.rank !== leads[0].rank || row.tier !== leads[0].tier || row.score < high) break
        const n = counts.get(row.s.source) || 0
        const adjusted = row.score - n * (1.3 - row.s.publisher.priority * 0.2)
        if (adjusted > high) {
          high = adjusted
          best = i
        }
      }
      const [pick] = leads.splice(best, 1)
      counts.set(pick.s.source, 1 + (counts.get(pick.s.source) || 0))
      ordered.push(pick)
    }
  } else ordered.push(...leads)
  if (mix && view === 'discover') {
    const contrasts = preference<{ id: number; difference: string }[]>(
      'contrasts-' + new Date().toLocaleDateString('sv-SE'),
      [],
    )
    const buckets = {
      core: [] as typeof ordered,
      adjacent: [] as typeof ordered,
      challenge: [] as typeof ordered,
      surprise: [] as typeof ordered,
    }
    const assigned = { core: 0, adjacent: 0, challenge: 0, surprise: 0 }
    const keys = Object.keys(buckets) as (keyof typeof buckets)[]
    const labels = {
      core: 'Established interests',
      adjacent: 'Related interests',
      challenge: 'Another perspective',
      surprise: 'Unfamiliar territory',
    }
    for (const row of ordered) {
      const s = row.s
      const familiar = topics.some((t) => match(s, t)) || s.affinity > 0.1 || s.publisher.priority >= 4
      const key = contrasts.some((c) => c.id === s.id)
        ? 'challenge'
        : familiar
          ? 'core'
          : s.grades.novelty < 85
            ? 'adjacent'
            : 'surprise'
      row.reason = labels[key]
      buckets[key].push(row)
    }
    ordered.length = 0
    while (true) {
      const next = keys
        .filter((k) => buckets[k].length && prefs.mix[k] > 0)
        .sort(
          (a, b) =>
            prefs.mix[b] * (ordered.length + 1) -
            assigned[b] * 100 -
            (prefs.mix[a] * (ordered.length + 1) - assigned[a] * 100),
        )[0]
      if (!next) break
      ordered.push(buckets[next].shift()!)
      assigned[next]++
    }
  }
  return {
    ...(facets && { facets }),
    stories: ordered.slice(offset, offset + limit).map((r) => card(r.s, r.reason, r.group, r.posts)),
    more: ordered.length > offset + limit,
  }
}
export function suggestions() {
  const { items, publishers } = current()
  const known = new Set([...publishers.values()].flatMap((p) => [hostname(p.site), hostname(p.url)]))
  for (const p of publishers.values()) {
    const counts = new Map<string, number>()
    for (const s of items)
      if (s.source === p.id) counts.set(hostname(s.url), 1 + (counts.get(hostname(s.url)) || 0))
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    for (const [name, n] of counts) if (n > total / 2) known.add(name)
  }
  for (const s of items)
    if (
      !s.publisher.url.includes('hnrss.org') &&
      hostname(s.url)
        .split('.')
        .some((part) => part.length >= 3 && hostname(s.publisher.url).split('.').includes(part))
    )
      known.add(hostname(s.url))
  const domains = new Map<string, { url: string; name: string; via: string; count: number }>()
  for (const s of items) {
    if (!s.publisher.active || s.vote < 0) continue
    const seen = new Set<string>()
    for (const link of [s.url, ...JSON.parse(s.links)]) {
      const name = hostname(link)
      if (seen.has(name)) continue
      seen.add(name)
      if (
        known.has(name) ||
        /^(substack\.com|substackcdn\.com|google\.com|news\.ycombinator\.com|t\.co|x\.com|twitter\.com|youtu\.be|youtube\.com|instagram\.com|facebook\.com|linkedin\.com|en\.wikipedia\.org|bsky\.app)$/.test(
          name,
        )
      )
        continue
      const d = domains.get(name) || { name, url: new URL(link).origin, via: s.publisher.name, count: 0 }
      d.count++
      domains.set(name, d)
    }
  }
  // Include outside publications independent of links, topics and votes.
  const outside = [
    ['Global Voices', 'https://globalvoices.org/feed/', 'Local reporting worldwide'],
    ['Quanta Magazine', 'https://www.quantamagazine.org/feed/', 'Mathematics and science'],
    ['Mongabay', 'https://news.mongabay.com/feed/', 'Conservation and ecology'],
    ['Rest of World', 'https://restofworld.org/feed/latest/', 'Technology around the world'],
    ['Smithsonian', 'https://www.smithsonianmag.com/rss/latest_articles/', 'History and culture'],
    ['Low-tech Magazine', 'https://solar.lowtechmagazine.com/posts/index.xml', 'Alternative technology'],
    ['Aeon', 'https://aeon.co/feed.rss', 'Essays on philosophy and culture'],
    ['Our World in Data', 'https://ourworldindata.org/atom.xml', 'Global trends in charts'],
    ['JSTOR Daily', 'https://daily.jstor.org/feed/', 'Research behind everyday life'],
    ['Carbon Brief', 'https://www.carbonbrief.org/feed/', 'Climate science and policy'],
    ['Atlas Obscura', 'https://www.atlasobscura.com/feeds/latest', 'Places and travel'],
    ['Schneier on Security', 'https://www.schneier.com/feed/atom/', 'Security and society'],
    ['The Public Domain Review', 'https://publicdomainreview.org/rss.xml', 'Art and archival finds'],
    ['The Conversation', 'https://theconversation.com/global/articles.atom', 'Analysis by researchers'],
    ['Noema', 'https://www.noemamag.com/feed/', 'Ideas and society'],
    ['CleanTechnica', 'https://cleantechnica.com/feed/', 'Energy and transportation'],
  ]
    .filter(([, url]) => !known.has(hostname(url)))
    .map(([name, url, via]) => ({ name, url, via, count: 0, independent: true }))
  const offset = Math.floor(Date.now() / day) % Math.max(1, outside.length)
  const picks = [...outside.slice(offset), ...outside.slice(0, offset)]
  const linked = [...domains.values()]
    .filter((d) => !outside.some((p) => hostname(p.url) === d.name))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map((d) => ({ ...d, independent: false }))
  return [...picks.slice(0, 3), ...linked.slice(0, 3), ...picks.slice(3), ...linked.slice(3)]
}
