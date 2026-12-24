import countries from 'world-countries'
import { z } from 'zod'
import { areas, regionalDesk } from './areas.ts'
import { all, day, db, run, sources, type Story } from './db.ts'
import { baseType, explicitGenre } from './genre.ts'
import { decisionModel, local } from './models.ts'
import { plan, recordDecision, version, type Observations } from './rules.ts'
import { corrections, decide, hints, saveVotes, trust } from './votes.ts'
import {
  excludedSubject,
  headlineTags,
  machineTags,
  topics,
  topicQuestion,
  priorityQuestion,
} from './editorial.ts'
import { shelf } from './tags.ts'

const genre = {
  report: 'Factual reporting of a recent event, discovery or announcement, including what people said.',
  opinion: 'The writer gives their own opinion, argues a case, criticizes or calls for change.',
  background: 'An explainer, analysis, interview, profile or human-interest story.',
  service: 'Practical advice, recommendations, reviews or instructions.',
  gossip: 'Gossip, speculation or rumors about someone’s private life.',
  humor: 'An attempt at humor, parody or satire.',
}
const category: Record<keyof typeof genre, 'news' | 'opinion' | 'article'> = {
  report: 'news',
  opinion: 'opinion',
  background: 'article',
  service: 'article',
  gossip: 'article',
  humor: 'article',
}
const scope = {
  world: 'International affairs, armed conflict, national politics or elections',
  local: 'Domestic, city or regional news affecting residents',
  other: 'No geographic focus',
}
const choice = (instructions: string, criteria: Record<string, string>) => ({
  type: 'choice',
  instructions,
  criteria,
})
const answer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('choice'), choice: z.string(), confidence: z.number().min(0).max(1) }),
  z.object({ type: z.literal('noul'), noul: z.number().min(0).max(1) }),
])
const response = z.object({ answers: z.record(z.string(), answer) })
function pick<T extends Record<string, string>>(result: z.infer<typeof answer>, criteria: T) {
  if (result?.type !== 'choice' || !Object.hasOwn(criteria, result.choice))
    throw Error('Invalid decision model response')
  return { choice: result.choice as keyof T, confidence: result.confidence }
}
// Only offer affected places actually mentioned in the feed. Keep map event
// locations separate, using feed coordinates and headline location hints.
const nations = countries.map((c) => ({
  name: c.name.common,
  aliases: [
    c.translations.deu?.common,
    c.translations.nld?.common,
    ...Object.values(c.name.native).map((v) => v.common),
  ].filter(Boolean),
}))
const words = (s: string) =>
  ' ' +
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .trim() +
  ' '

export function classificationCandidates(limit: number, archive = false) {
  return all<
    Pick<
      Story,
      | 'id'
      | 'source'
      | 'author'
      | 'overrides'
      | 'title'
      | 'excerpt'
      | 'section'
      | 'sections'
      | 'url'
      | 'genre_version'
      | 'tags'
      | 'analysis'
      | 'audio'
      | 'fingerprint'
      | 'geography'
    >
  >(
    `select id,source,author,overrides,title,substr(coalesce(nullif(feed_summary,''),excerpt),1,400) excerpt,
     section,sections,url,genre_version,tags,analysis,audio,fingerprint,geography from readable
     where genre_version<>?
       and (? or (source in (select id from sources where active=1)
       and published>? and seen=0 and visited=0 and skipped=0))
     order by (genre_version='') desc, published desc,id desc limit ?`,
    version(decisionModel),
    Number(archive),
    Date.now() - 7 * day,
    limit,
  )
}

// Only the explicit archive command revisits read, skipped and older items.
// Cached results are keyed by the exact text submitted to the current model.
export type Archive = Map<string, z.infer<typeof response>>
export async function classifyHeadlines(limit = 32, archive?: Archive) {
  const model = decisionModel
  if (!model) return 0
  const rows = classificationCandidates(limit, !!archive)
  if (!rows.length) return 0
  const publishers = new Map(sources().map((p) => [p.id, p]))
  // Bound the number of questions even for large libraries. The regular
  // vector index continues to match every tracked topic.
  const tracked = archive
    ? []
    : machineTags(
        all<{ name: string }>('select name from topics order by rowid desc limit 6').map((t) => t.name),
        6,
      )
  const followed = areas()
  const names = [...followed, ...nations].map((a) => ({
    name: a.name,
    terms: [a.name, ...a.aliases].map(words),
  }))
  const scores = trust()
  let count = 0
  for (const s of rows) {
    if (model !== decisionModel) break
    const publisher = publishers.get(s.source)!
    const news = !archive && !s.audio && shelf(publisher) === 'News' && !baseType(publisher, s.url)
    const state = [s.title.slice(0, 400), s.excerpt].join('\n').trim()
    const questions: Record<string, object> = {
      topic: topicQuestion,
    }
    tracked.forEach((name, i) => {
      questions['tag' + i] = {
        type: 'noul',
        instructions: 'Is "' + name + '" a central subject of this story?',
      }
    })
    const reportPossible = news && !explicitGenre(s)
    if (reportPossible) questions.genre = choice('Which best describes this article?', genre)
    const places = new Set<string>()
    if (reportPossible && s.geography === 'null') {
      questions.scope = choice('Choose the geographic scope of the report.', scope)
      const text = words(state)
      for (const a of names) {
        if (a.terms.some((term) => term.length > 3 && text.includes(term))) places.add(a.name)
        if (places.size === 4) break
      }
      Array.from(places).forEach((name, i) => {
        questions['place' + i] = {
          type: 'noul',
          instructions: 'Are residents of ' + name + ' directly affected by this event?',
        }
      })
    }
    const fields: Record<string, string> = {}
    tracked.forEach((name, i) => {
      fields['tag' + i] = 'tag:' + name
    })
    Array.from(places).forEach((name, i) => {
      fields['place' + i] = 'place:' + name
    })
    const keyOf = (key: string) => fields[key] ?? key
    const manual = corrections(s)
    const edits = JSON.parse(s.overrides)
    for (const name of tracked) {
      if (Object.hasOwn(edits, name)) manual['tag:' + name] = edits[name] ? 'yes' : 'no'
    }
    const keys = Object.keys(questions)
      .map(keyOf)
      .filter((k) => !manual[k])
    const signals = hints(
      s,
      keys,
      reportPossible && regionalDesk(followed, s.source, publisher.news_section),
    )
    const resolution = plan(s, keys, signals)
    const { applied } = resolution
    const pending = Object.fromEntries(
      Object.entries(questions).filter(([key]) => !manual[keyOf(key)] && !applied[keyOf(key)]),
    )
    // Never learn newsworthiness from a publisher pattern. Skip this question
    // when an explicit or learned subject already rules out a recommendation.
    const blocked =
      excludedSubject(manual.topic || applied.topic?.value || '') ||
      (manual.genre || applied.genre?.value) === 'gossip'
    if (!blocked) pending.priority = priorityQuestion
    const asked = Object.keys(pending).length
    const start = performance.now()
    const cacheKey = model + '\n' + state
    const cached = archive?.get(cacheKey)
    const answers = asked
      ? response.parse(
          cached ??
            (await local('systemone', { model, state, questions: pending, keep_alive: '1m' }, 15000)),
        ).answers
      : {}
    const elapsed = asked ? Math.round(performance.now() - start) : 0
    if (model !== decisionModel) break
    const observations: Observations = {}
    for (const key of Object.keys(pending)) {
      const answer = answers[key]
      if (answer?.type === 'noul' && fields[key]) {
        observations[keyOf(key)] = { value: answer.noul >= 0.8 ? 'yes' : 'no', confidence: answer.noul }
      } else if (!fields[key]) {
        const criteria =
          key === 'priority' ? priorityQuestion.criteria : choices[key as keyof typeof choices]
        const selected = pick(answer, criteria)
        observations[key] = {
          value:
            key === 'genre' || key === 'priority' || selected.confidence >= 0.45
              ? String(selected.choice)
              : '',
          confidence: selected.confidence,
        }
      }
    }
    if (archive && !cached && answers.topic && answers.priority) archive.set(cacheKey, { answers })
    const automatic = decide(keys, signals, resolution.rules, observations, scores)
    const decisions = Object.keys(questions)
      .map(keyOf)
      .map((field) =>
        manual[field]
          ? { field, votes: {}, disputed: false, chosen: manual[field], correction: manual[field] }
          : automatic.find((d) => d.field === field)!,
      )
    const values = Object.fromEntries(decisions.map((d) => [d.field, d.chosen]))
    const { type, detail, geography, tags } = materialize(s, values)
    const priority = observations.priority ?? { value: '', confidence: 0 }
    // Preserve recognized refinements from deeper analysis and previous
    // tracked topic matches during migration. Edits live in overrides.
    const extra = archive || s.analysis ? machineTags(JSON.parse(s.tags)) : []
    const combined = machineTags([
      ...JSON.parse(tags),
      ...extra.filter((t) => !Object.hasOwn(topics, t) || (!values.topic && !manual.topic)),
    ])
    db.exec('begin')
    try {
      const result = run(
        `update stories set ${archive ? '' : 'genre=?, genre_detail=?, genre_confidence=?, geography=?,'}
       genre_version=?, tags=?, read_priority=?, read_confidence=?
       where id=? and fingerprint=? and genre_version=? and tags=? and substr(coalesce(nullif(feed_summary,''),excerpt),1,400)=?
       and (? or (seen=0 and visited=0 and skipped=0)) and sections=? and section=? and author=? and audio=? and overrides=?`,
        ...(archive
          ? []
          : [
              type,
              detail,
              detail && observations.genre?.value === detail ? observations.genre.confidence : null,
              geography,
            ]),
        version(model),
        JSON.stringify(combined),
        priority.value,
        priority.confidence,
        s.id,
        s.fingerprint,
        s.genre_version,
        s.tags,
        s.excerpt,
        Number(!!archive),
        s.sections,
        s.section ?? '',
        s.author,
        s.audio,
        s.overrides,
      )
      if (result.changes) {
        const log = recordDecision(s, resolution, observations, cached ? -1 : asked, elapsed)
        saveVotes(log, decisions)
        // The archive pass only replaces subject and reading priority. Keep
        // earlier votes available for inspection and correction on this text.
        if (archive)
          run(
            `insert into decisions(log,field,kind,votes,chosen,disputed,reviewer,verdict,correction)
          select ?,field,kind,votes,chosen,disputed,reviewer,verdict,correction from decisions
          where log=(select max(id) from decision_log where story=? and fingerprint=? and version=?)
          and kind in ('genre','scope','place','tag')`,
            log,
            s.id,
            s.fingerprint,
            s.genre_version,
          )
      }
      db.exec('commit')
      count += Number(result.changes)
    } catch (e) {
      db.exec('rollback')
      throw e
    }
  }
  return count
}

export const choices = { genre, topic: topics, scope }
export function materialize(
  s: Pick<Story, 'sections' | 'geography' | 'title'>,
  values: Record<string, string>,
) {
  const tags = new Set<string>()
  if (values.topic && values.topic !== 'other') tags.add(values.topic)
  const places: string[] = []
  for (const [field, value] of Object.entries(values)) {
    if (value !== 'yes') continue
    if (field.startsWith('tag:') && tags.size < 4) tags.add(field.slice(4))
    if (field.startsWith('place:')) places.push(field.slice(6))
  }
  for (const tag of headlineTags(s.title)) {
    if (values['tag:' + tag] !== 'no') tags.add(tag)
  }
  // A corrected main topic must supersede a conflicting publisher section.
  for (const label of machineTags(s.sections.split('\n'))) {
    if ((!values.topic || !Object.hasOwn(topics, label)) && values['tag:' + label] !== 'no')
      tags.add(label)
  }
  const geography = values.scope ? JSON.stringify({ scope: values.scope, places }) : s.geography
  const detail = values.genre as keyof typeof genre | undefined
  return {
    type: detail ? category[detail] : '',
    detail: detail ?? '',
    geography,
    tags: JSON.stringify(machineTags([...tags])),
  }
}
