import { canonical, headlineTags, topics } from './editorial.ts'
import { politicsSection } from './genre.ts'
import { all, run } from './db.ts'
import { decisionModel } from './models.ts'
import { version, type Example, type Observations, type StoredRule } from './rules.ts'

export type Votes = Record<string, string>
export type Decision = {
  field: string
  votes: Votes
  chosen: string
  disputed: boolean
  correction?: string
}
const kindOf = (field: string) => field.split(':')[0]

// These are weak signals. Explicit publisher labels are handled earlier.
export function hints(s: Example, fields: string[], regional = false) {
  const votes: Record<string, Votes> = {}
  function vote(field: string, method: string, value: string) {
    if (fields.includes(field)) (votes[field] ??= {})[method] = value
  }
  const sections = s.sections.split('\n')
  const section = sections[0].trim().toLowerCase()
  const path = new URL(s.url).pathname.toLowerCase().split('/').slice(1, -1)
  for (const [method, label] of [
    ['RSS', section],
    ['URL', path[0]],
  ]) {
    const subject = canonical(label || '')
    if (subject && Object.hasOwn(topics, subject)) vote('topic', method, subject)
    if (/^(world|ausland|buitenland)$/.test(label) || (!regional && politicsSection.test(label)))
      vote('scope', method, 'world')
    if (/^(analysis|analyse|interview|explainer|hintergrund|achtergrond)$/.test(label))
      vote('genre', method, 'background')
    if (/^(news|breaking-news|nieuws|nachrichten)$/.test(label)) vote('genre', method, 'report')
  }
  if (/^(analysis|analyse|explainer|interview|achtergrond|hintergrund)\s*[:|–—]/i.test(s.title))
    vote('genre', 'Headline', 'background')
  if (/^(live|breaking|eilmeldung|snelnieuws)\s*[:|–—]/i.test(s.title))
    vote('genre', 'Headline', 'report')
  if (/\b(ceasefire|elections?|parliament|war|krieg|bundestag|oorlog|verkiezingen)\b/i.test(s.title))
    vote('scope', 'Headline', 'world')
  // A feed-wide negative must still be checked when a headline uses an
  // abbreviation (KI, AI) or a later RSS category names the tracked subject.
  const labels = new Set(sections.map(canonical))
  const headline = new Set<string>(headlineTags(s.title))
  if (/\b(energie|electricity|strom|clean power|solar power|wind power|windenergie)\b/i.test(s.title))
    headline.add('energy')
  if (/\b(eu|europa|european|europese|europäische[nrs]?)\b/i.test(s.title)) headline.add('europe')
  const words = ' ' + s.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' '
  for (const field of fields) {
    if (!field.startsWith('tag:')) continue
    const tag = field.slice(4)
    if (labels.has(tag)) vote(field, 'RSS', 'yes')
    if (headline.has(tag) || words.includes(' ' + tag + ' ')) vote(field, 'Topic text', 'yes')
  }
  return votes
}

type Score = {
  kind: string
  method: string
  reviewed: number
  agreed: number
  edits: number
  confirmed: number
}
export function trust() {
  return all<Score>(
    `select d.kind, j.key method,
    count(d.verdict) filter(where d.correction is null) reviewed, total(j.value=d.verdict) filter(where d.correction is null) agreed,
    count(d.correction) edits, total(j.value=d.correction) confirmed
    from decisions d join decision_log l on d.log=l.id, json_each(d.votes) j
    where l.version=? and (d.verdict is not null or d.correction is not null)
    group by d.kind,j.key`,
    version(decisionModel),
  )
}
export function weight(scores: Score[], field: string, method: string) {
  const row = scores.find((s) => s.kind === kindOf(field) && s.method === method)
  // Shrink small samples toward the method's starting weight. Corrections
  // replace the review on that example and count more than a model vote.
  const prior = method === 'Classifier' ? 0.8 : method.startsWith('Rule ') ? 0.75 : 0.6
  return row
    ? (prior * 10 + row.agreed + row.confirmed * 3) / (10 + row.reviewed + row.edits * 3)
    : prior
}

export function decide(
  fields: string[],
  signals: Record<string, Votes>,
  rules: StoredRule[],
  answers: Observations,
  scores: Score[],
) {
  return fields.map((field) => {
    const votes: Votes = { ...signals[field] }
    for (const rule of rules)
      if (rule.state === 'active' && rule.field === field) votes['Rule ' + rule.id] = rule.value
    if (answers[field]?.value) votes.Classifier = answers[field].value
    // Repeated correlated signals must not outvote a better method.
    const options = new Map<string, number>()
    for (const [method, value] of Object.entries(votes))
      options.set(value, Math.max(options.get(value) ?? 0, weight(scores, field, method)))
    const best = [...options].sort((a, b) => b[1] - a[1])[0]
    const chosen =
      best &&
      (votes.Classifier ||
        Object.keys(votes).some((k) => k.startsWith('Rule ')) ||
        (Object.keys(votes).length >= 2 && options.size === 1))
        ? best[0]
        : ''
    return { field, votes, chosen, disputed: options.size > 1 }
  })
}
export function saveVotes(log: number | bigint, decisions: Decision[]) {
  for (const d of decisions)
    run(
      'insert into decisions(log,field,kind,votes,chosen,disputed,correction) values(?,?,?,?,?,?,?)',
      log,
      d.field,
      kindOf(d.field),
      JSON.stringify(d.votes),
      d.chosen,
      Number(d.disputed),
      d.correction ?? null,
    )
}

export function corrections(s: Pick<Example, 'id' | 'fingerprint'>): Votes {
  return Object.fromEntries(
    all<{ field: string; correction: string }>(
      `select d.field,d.correction from decisions d join decision_log l on l.id=d.log
    where l.story=? and l.fingerprint=? and d.correction is not null order by l.id`,
      s.id,
      s.fingerprint,
    ).map((r) => [r.field, r.correction]),
  )
}

export function correctVote(log: number, field: string, value: string) {
  run('update decisions set correction=?,chosen=? where log=? and field=?', value, value, log, field)
  run(
    `update learned_rules set state='suspended' where state='active' and field=? and value<>?
    and 'Rule '||id in (select j.key from decisions d,json_each(d.votes) j where d.log=? and d.field=?)`,
    field,
    value,
    log,
    field,
  )
}
