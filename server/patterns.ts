import { all, day, run } from './db.ts'
import { decisionModel } from './models.ts'
import {
  features,
  version,
  type Example,
  type Observations,
  type Rule,
  type StoredRule,
} from './rules.ts'

type Pattern = Rule & { support: number; agreed: number }
type Sample = { id: number; keys: Set<string>; title: string; value: string }
type Group = { source: number; field: string; pattern: string; name: string; examples: Sample[] }
export type Proposal = Pattern & {
  name: string
  examples: string[]
  misses: string[]
  exceptions: string[]
}

export const signature = (r: Rule) =>
  JSON.stringify([r.source, r.pattern, r.exception, r.field, r.value])

// Use raw answers, never a learned prediction. Old versions only persisted
// the winning genre and mixed publisher and machine tags together.
export function discover() {
  const examples = all<
    Example & {
      name: string
      genre_detail: string
      answers: string | null
      overrides: string
      corrections: string
    }
  >(
    `
    select s.id,s.fingerprint,s.source,s.title,s.sections,s.author,s.audio,s.url,s.genre_detail,s.overrides,p.name,l.answers,
    (select json_group_object(d.field,coalesce(d.correction,d.verdict)) from decisions d
    where d.log=l.id and (d.correction is not null or d.verdict is not null)) corrections
    from readable s join sources p on p.id=s.source
    left join decision_log l on l.id=(select max(id) from decision_log
       where story=s.id and version=s.genre_version and fingerprint=s.fingerprint)
    where s.genre_version=? and p.active=1 and s.published>?
    order by s.published desc limit 5000`,
    version(decisionModel),
    Date.now() - 30 * day,
  )
  const groups = new Map<string, Group>()
  const seen = new Set<string>()
  for (const s of examples) {
    const unique = s.source + ':' + s.fingerprint
    if (seen.has(unique)) continue
    seen.add(unique)
    const keys = features(s)
    const overrides = JSON.parse(s.overrides)
    const observations: Observations = s.answers
      ? JSON.parse(s.answers)
      : s.genre_detail
        ? { genre: { value: s.genre_detail, confidence: 0 } }
        : {}
    // Independent reviews and explicit corrections take priority over a raw vote.
    const fixes: Record<string, string> = JSON.parse(s.corrections)
    for (const [field, value] of Object.entries(fixes)) observations[field] = { value, confidence: 1 }
    for (const [field, { value }] of Object.entries(observations)) {
      if (
        field === 'priority' || // News value varies even within a single feed section.
        field.startsWith('place:') ||
        (field.startsWith('tag:') && Object.hasOwn(overrides, field.slice(4)))
      )
        continue
      const example = { id: s.id, keys, title: s.title.slice(0, 100), value }
      for (const pattern of keys) {
        const id = JSON.stringify([s.source, pattern, field])
        const group = groups.get(id) ?? {
          source: s.source,
          field,
          pattern,
          name: s.name,
          examples: [] as Sample[],
        }
        group.examples.push(example)
        groups.set(id, group)
      }
    }
  }
  const known = new Set(
    all<StoredRule>('select * from learned_rules where version=?', version(decisionModel)).map(
      signature,
    ),
  )
  const candidates = new Map<string, Proposal>()
  for (const { source, pattern, field, name, examples } of groups.values()) {
    if (examples.length < 8) continue
    const counts = new Map<string, number>()
    for (const { value } of examples) if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
    const best = [...counts].sort((a, b) => b[1] - a[1])[0]
    if (!best || best[1] < examples.length * 0.8) continue
    const value = best[0]
    const misses = examples.filter((e) => e.value !== value)
    const exceptions = [...new Set(misses.flatMap((e) => [...e.keys]))].filter(
      (k) => k !== pattern && k !== 'whole feed' && examples.filter((e) => e.keys.has(k)).length >= 3,
    )
    function offer(exception: string) {
      const rows = exception ? examples.filter((e) => !e.keys.has(exception)) : examples
      const support = rows.length
      const agreed = rows.filter((e) => e.value === value).length
      if (
        support < 8 ||
        agreed / support < 0.92 ||
        (exception && agreed / support <= best[1] / examples.length)
      )
        return
      const rule = { source, pattern, exception, field, value }
      const matchKey = field + ':' + rows.map((e) => e.id).join(',')
      const existing = candidates.get(matchKey)
      if (
        existing &&
        ((existing.exception.length === 0 && existing.pattern !== 'whole feed') || exception)
      )
        return
      candidates.set(matchKey, {
        ...rule,
        name: name.slice(0, 60),
        support,
        agreed,
        examples: rows
          .filter((e) => e.value === value)
          .slice(0, 2)
          .map((e) => e.title),
        misses: misses.slice(0, 2).map((e) => e.title + ' (' + (e.value || 'abstained') + ')'),
        exceptions: exceptions.slice(0, 4),
      })
    }
    offer('')
    for (const exception of exceptions.slice(0, 4)) offer(exception)
  }
  // Prefer specific patterns over equally predictive source-wide defaults.
  return [...candidates.values()]
    .filter((r) => !known.has(signature(r)))
    .sort(
      (a, b) =>
        b.agreed - a.agreed || Number(a.pattern === 'whole feed') - Number(b.pattern === 'whole feed'),
    )
}

// A common "no" on a high-volume feed can easily fill the entire review.
// Give each publisher a turn, starting with positive and categorical predictions.
export function reviewOptions(candidates: Proposal[]) {
  const rounds = new Map<number, number>()
  return candidates
    .map((rule) => ({ rule, negative: Number(rule.field.startsWith('tag:') && rule.value === 'no') }))
    .sort((a, b) => a.negative - b.negative)
    .map(({ rule, negative }) => {
      const round = rounds.get(rule.source) ?? 0
      rounds.set(rule.source, round + 1)
      return { rule, negative, round }
    })
    .sort((a, b) => a.round - b.round || a.negative - b.negative)
    .slice(0, 24)
    .map(({ rule }) => rule)
}

export function propose(r: Pattern, origin: string) {
  return Number(
    run(
      `insert or ignore into learned_rules(source,version,pattern,exception,field,value,origin,support,agreed,created)
    values(?,?,?,?,?,?,?,?,?,?)`,
      r.source,
      version(decisionModel),
      r.pattern,
      r.exception,
      r.field,
      r.value,
      origin,
      r.support,
      r.agreed,
      Date.now(),
    ).changes,
  )
}
