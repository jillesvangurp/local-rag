import { all, one, run, type Story } from './db.ts'
import { decisionModel } from './models.ts'

export const version = (model: string) => 'decision/' + model + '/3'
export type Example = Pick<
  Story,
  'source' | 'id' | 'url' | 'title' | 'sections' | 'author' | 'fingerprint' | 'audio'
>
export type Rule = {
  source: number
  pattern: string
  exception: string
  field: string
  value: string
}
export type StoredRule = Rule & {
  id: number
  state: 'shadow' | 'active' | 'suspended' | 'disabled' | 'retired'
  origin: string
  support: number
  agreed: number
  created: number
}
export type Observations = Record<string, { value: string; confidence: number }>
export type Applied = Record<string, { value: string; rule: number }>

// Patterns are equality tests on a fixed vocabulary. No interpreted expressions.
export function features(s: Example) {
  const values = new Set(['whole feed'])
  const add = (kind: string, value: string) => {
    const key = value.trim().toLowerCase()
    if (key && key.length <= 80) values.add(kind + ' ' + key)
  }
  const path = new URL(s.url).pathname.split('/').slice(1, -1)
  for (let n = 1; n <= Math.min(path.length, 2); n++) {
    const prefix = path.slice(0, n).join('/')
    if (/^\d+$/.test(path[n - 1])) continue
    if (/^[\p{L}\p{M}][\p{L}\p{M}\d_/-]*$/u.test(prefix)) add('path', '/' + prefix + '/')
  }
  for (const section of s.sections.split('\n').slice(0, 6)) add('category', section)
  if (s.author) add('author', s.author)
  const prefix = s.title.match(/^([^:|–—]{2,36})\s*[:|–—]/u)
  if (prefix) add('title starts with', prefix[1])
  if (s.audio) values.add('audio')
  return values
}

export function matches(rule: Rule, keys: Set<string>) {
  return keys.has(rule.pattern) && !keys.has(rule.exception)
}

export function rulesFor(source: number) {
  return all<StoredRule>(
    `select * from learned_rules where source=? and version=?
    and state in ('active','shadow') order by id`,
    source,
    version(decisionModel),
  )
}

// Only pass fields that are still open after explicit source and story choices.
// Keep a stable sample of complete requests for independent comparisons.
export function plan(
  s: Example,
  fields: string[],
  signals: Record<string, Record<string, string>>,
  audit = parseInt(s.fingerprint.slice(0, 8), 16) % 20 === 0,
) {
  const keys = features(s)
  const rules = rulesFor(s.source).filter((r) => fields.includes(r.field) && matches(r, keys))
  const applied: Applied = {}
  if (!audit)
    for (const field of fields) {
      const active = rules.filter((r) => r.field === field && r.state === 'active')
      if (
        active.length &&
        active.every((r) => r.value === active[0].value) &&
        Object.values(signals[field] ?? {}).every((v) => v === active[0].value)
      ) {
        applied[field] = { value: active[0].value, rule: active[0].id }
      }
    }
  return { applied, rules }
}

export function checks(id: number, value: string, audit: boolean) {
  return one<{ tested: number; correct: number; days: number }>(
    `select count(*) tested,
    count(case when actual=? then 1 end) correct, count(distinct recorded/86400000) days
    from (select actual,recorded from rule_checks where rule=? and audit=? order by recorded desc limit 100)`,
    value,
    id,
    Number(audit),
  )!
}

export function recordDecision(
  s: Example,
  result: ReturnType<typeof plan>,
  answers: Observations,
  asked: number,
  elapsed: number,
) {
  const now = Date.now()
  const log = run(
    `insert into decision_log(story,fingerprint,version,recorded,asked,skipped,elapsed,answers,applied)
      values(?,?,?,?,?,?,?,?,?)`,
    s.id,
    s.fingerprint,
    version(decisionModel),
    now,
    asked,
    Object.keys(result.applied).length,
    elapsed,
    JSON.stringify(answers),
    JSON.stringify(result.applied),
  )
  for (const rule of result.rules) {
    const answer = answers[rule.field]
    // Never use a rule's own output as validation. A changed story or a
    // previously classified duplicate must not count as a fresh observation.
    if (
      !answer ||
      !run(
        `insert or ignore into rule_checks(rule,story,fingerprint,recorded,actual,audit)
      select ?,?,?,?,?,? where not exists(
        select 1 from decision_log where version=? and recorded<=? and (story=? or fingerprint=?))`,
        rule.id,
        s.id,
        s.fingerprint,
        now,
        answer.value,
        Number(rule.state === 'active'),
        version(decisionModel),
        rule.created,
        s.id,
        s.fingerprint,
      ).changes
    )
      continue
    const active = rule.state === 'active'
    const { tested, correct, days } = checks(rule.id, rule.value, active)
    const promote = !active && tested >= 50 && days >= 2 && correct / tested >= 0.98
    const suspend = active ? correct / tested < 0.98 : tested >= 20 && correct / tested < 0.9
    if (promote || suspend)
      run(
        'update learned_rules set state=? where id=? and state=?',
        promote ? 'active' : 'suspended',
        rule.id,
        rule.state,
      )
  }
  return log.lastInsertRowid
}
