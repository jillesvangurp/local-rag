import { z } from 'zod'
import { all, day, db, one, run } from './db.ts'
import { preference, setPref } from './editor.ts'
import { decisionModel, model } from './models.ts'
import { discover, propose, signature } from './patterns.ts'
import { choices } from './decisions.ts'
import { pending, arbitrate, maintainRules, writeReview } from './review.ts'
import {
  checks,
  matches,
  features,
  recordDecision,
  version,
  type StoredRule,
  type Example,
} from './rules.ts'
import { weight, correctVote, decide, hints, saveVotes, trust, type Votes } from './votes.ts'

const settings = () => preference('learning', { automatic: false })
const lastReview = () =>
  one<{
    started: number
    elapsed: number
    model: string
    added: number
    retired: number
    reviewed: number
    error: string
  }>('select * from rule_reviews order by id desc limit 1')
let running = false

// Import only known votes from the previous classifier. Historical requests
// have no timing or question counts and are excluded from efficiency metrics.
function importGenres() {
  const rows = all<Example & { genre_detail: string; genre_confidence: number }>(
    `
    select id,source,title,url,sections,author,audio,fingerprint,genre_detail,genre_confidence from readable s
    where genre_version=? and genre_detail<>'' and genre_confidence is not null and published>?
    and not exists(select 1 from decision_log where story=s.id and version=s.genre_version and fingerprint=s.fingerprint)
    order by published desc limit 2000`,
    version(decisionModel),
    Date.now() - 7 * day,
  )
  db.exec('begin')
  try {
    for (const s of rows) {
      const answers = { genre: { value: s.genre_detail, confidence: s.genre_confidence } }
      const votes = decide(['genre'], hints(s, ['genre']), [], answers, [])
      saveVotes(recordDecision(s, { applied: {}, rules: [] }, answers, -1, 0), votes)
    }
    db.exec('commit')
  } catch (e) {
    db.exec('rollback')
    throw e
  }
}

export async function learn(manual = false) {
  if (running || !decisionModel || (!manual && !settings().automatic)) return
  const started = Date.now()
  const key = 'discovery/' + version(decisionModel)
  const previous = preference(key, { scan: 0, review: 0 })
  const due = manual || started - previous.review >= day
  const changed = one<{ n: number }>(
    'select count(*) n from decision_log where version=? and recorded>?',
    version(decisionModel),
    previous.scan,
  )!.n
  const budget = one<{ n: number }>(
    'select count(*) n from rule_reviews where started>?',
    started - day,
  )!.n
  const review = manual || (budget < 12 && started - (lastReview()?.started ?? 0) >= 10 * 60000)
  const scan = (due && review) || changed >= 100
  if (!scan && (!review || !pending(1).length)) return
  const teacher = model,
    classifier = decisionModel
  const current = () =>
    teacher === model && classifier === decisionModel && (manual || settings().automatic)
  let added = 0,
    retired = 0,
    reviewed = 0,
    error = ''
  running = true
  try {
    if (scan) {
      if (!previous.scan) importGenres()
      const candidates = discover()
      const automatic = new Set<string>()
      for (const r of candidates) {
        if (added >= 8) break
        if (
          r.agreed === r.support &&
          r.support >= 20 &&
          r.pattern !== 'whole feed' &&
          !r.exception &&
          !r.field.startsWith('tag:')
        ) {
          added += propose(r, 'Statistics')
          automatic.add(signature(r))
        }
      }
      setPref(key, { ...previous, scan: started })
      if (due && review) {
        try {
          const result = await maintainRules(
            candidates.filter((r) => !automatic.has(signature(r))),
            current,
          )
          added += result.added
          retired = result.retired
          if (current()) setPref(key, { scan: started, review: started })
        } catch (e) {
          error = String(e).slice(0, 240)
        }
      }
    }
    if (review && current()) reviewed = await arbitrate(current)
  } catch (e) {
    error = String(e).slice(0, 240)
  } finally {
    if (review || error || added)
      run(
        `insert into rule_reviews(started,elapsed,model,added,retired,reviewed,error) values(?,?,?,?,?,?,?)`,
        started,
        Date.now() - started,
        teacher,
        added,
        retired,
        reviewed,
        error,
      )
    running = false
  }
}

export function learningStatus() {
  const since = Date.now() - 7 * day
  const rules = all<StoredRule & { name: string }>(
    `select r.*,p.name from learned_rules r
    join sources p on p.id=r.source where r.version=? and p.active=1 and state<>'retired'
    order by r.state,p.name,r.id`,
    version(decisionModel),
  ).map((r) => ({ ...r, validation: checks(r.id, r.value, false), audit: checks(r.id, r.value, true) }))
  const scores = trust()
  return {
    ...settings(),
    running,
    model,
    classifier: decisionModel,
    rules,
    last: lastReview(),
    scores: scores.map((s) => ({ ...s, weight: weight(scores, s.kind, s.method) })),
    pending: pending(1001).length,
    totals: one<{
      stories: number
      avoided: number
      partial: number
      skipped: number
      asked: number
      elapsed: number
    }>(
      `select count(*) stories,total(asked=0) avoided,total(asked>0 and skipped>0) partial,total(skipped) skipped,total(asked) asked,total(elapsed) elapsed
       from decision_log where recorded>? and asked>=0`,
      since,
    )!,
    reviews: one<{ elapsed: number; reviewed: number }>(
      'select total(elapsed) elapsed,total(reviewed) reviewed from rule_reviews where started>?',
      since,
    )!,
  }
}

export function examples(id: number) {
  const rule = one<StoredRule>(
    'select * from learned_rules where id=? and version=?',
    id,
    version(decisionModel),
  )
  if (!rule) return []
  const rows = all<Example & { actual: string | null }>(
    `select s.id,s.fingerprint,s.source,s.title,s.sections,s.author,s.audio,s.url,c.actual
    from readable s left join rule_checks c on c.rule=? and c.story=s.id and c.fingerprint=s.fingerprint
    where s.source=? and s.genre_version=? order by c.recorded desc,s.published desc limit 400`,
    id,
    rule.source,
    version(decisionModel),
  )
  return rows
    .filter((s) => matches(rule, features(s)))
    .slice(0, 6)
    .map(({ title, url, actual }) => ({ title, url, actual }))
}

export function explain(story: number) {
  return all<{
    log: number
    field: string
    chosen: string
    votes: string
    reviewer: string | null
    verdict: string | null
    correction: string | null
    disputed: number
  }>(
    `select d.* from decisions d join decision_log l on d.log=l.id join stories s on l.story=s.id
     where l.id=(select max(id) from decision_log where story=?) and s.fingerprint=l.fingerprint and l.version=s.genre_version order by d.rowid`,
    story,
  ).map((row) => ({
    ...row,
    votes: JSON.parse(row.votes) as Votes,
    options:
      row.field === 'genre' || row.field === 'topic' || row.field === 'scope'
        ? Object.keys(choices[row.field])
        : [],
  }))
}

export function correct(input: unknown) {
  const cmd = z
    .strictObject({
      id: z.number().int().positive(),
      log: z.number().int().positive(),
      field: z.enum(['genre', 'topic', 'scope']),
      value: z.string(),
    })
    .parse(input)
  const d = explain(cmd.id).find((d) => d.log === cmd.log && d.field === cmd.field)
  if (!d?.options.includes(cmd.value)) throw Error('Refresh this story before correcting it.')
  db.exec('begin')
  try {
    writeReview(cmd.log, cmd.id, cmd.field, cmd.value)
    correctVote(cmd.log, cmd.field, cmd.value)
    db.exec('commit')
  } catch (e) {
    db.exec('rollback')
    throw e
  }
  return explain(cmd.id)
}

export async function changeLearning(input: unknown) {
  const cmd = z
    .discriminatedUnion('action', [
      z.strictObject({ action: z.literal('schedule'), automatic: z.boolean() }),
      z.strictObject({ action: z.literal('review') }),
      z.strictObject({
        action: z.enum(['disable', 'retest', 'activate']),
        id: z.number().int().positive(),
      }),
    ])
    .parse(input)
  if (cmd.action === 'schedule') setPref('learning', { automatic: cmd.automatic })
  else if (cmd.action === 'review') {
    if (!decisionModel) throw Error('Choose a classifier to review decisions.')
    await learn(true)
  } else {
    const rule = one<StoredRule>(
      'select * from learned_rules where id=? and version=?',
      cmd.id,
      version(decisionModel),
    )
    if (!rule) throw Error('Unknown rule')
    if (cmd.action === 'activate' && rule.state !== 'shadow')
      throw Error('Test this rule before activating it.')
    if (cmd.action === 'retest') {
      run('delete from rule_checks where rule=?', rule.id)
      run("update learned_rules set created=?,state='shadow' where id=?", Date.now(), rule.id)
    } else
      run(
        'update learned_rules set state=? where id=?',
        cmd.action === 'disable' ? 'disabled' : 'active',
        rule.id,
      )
  }
  return learningStatus()
}
