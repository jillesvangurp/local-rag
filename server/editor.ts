import { franc } from 'franc-min'
import langs from 'langs'
import { z } from 'zod'
import { cosineSimilarity, type VectorFieldIndex } from '@tryformation/querylight-ts'
import { db, day, all, one, run, story } from './db.ts'
import { generate } from './generate.ts'
import { ensureBody } from './ai.ts'

export const fields = [
  'originality',
  'evidence',
  'depth',
  'promotion',
  'sensationalism',
  'density',
  'accuracy',
  'novelty',
] as const
export type Grades = Record<(typeof fields)[number], number>
export const signals = ['known', 'poor', 'less', 'bait', 'dissent', 'mute', 'clear'] as const
export const mixSchema = z.object({
  core: z.number(),
  adjacent: z.number(),
  challenge: z.number(),
  surprise: z.number(),
})
export const defaultMix = { core: 60, adjacent: 20, challenge: 10, surprise: 10 }
export function preference<T>(key: string, fallback: T): T {
  const item = one<{ value: string }>('select value from preferences where key=?', key)
  return item ? JSON.parse(item.value) : fallback
}
export function setPref(key: string, value: unknown) {
  run('insert or replace into preferences(key,value) values(?,?)', key, JSON.stringify(value))
}
export type Rule = {
  scope: 'global' | 'topic' | 'source'
  name: string
  field: keyof Grades
  value: number
}
export const down = (name: string) => ['promotion', 'sensationalism'].includes(name)
export const pass = (grades: Grades, rule: Rule) =>
  down(rule.field) ? grades[rule.field] <= rule.value : grades[rule.field] >= rule.value
export function language(text: string) {
  const sample = text.replace(/https?:\S+|[#@]\S+/g, '').slice(0, 440)
  const code = franc(sample, { minLength: 18 })
  return langs.where('3', code)?.['1'] || 'und'
}
export const words = (s: string) =>
  new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !stop.has(w)))
const stop = new Set(
  'the this for with from that how you your and was are after new about but says will een het van voor die met der den dem und die das auf ist sich von ein mit nach wie als'.split(
    ' ',
  ),
)
export function overlap(a: Set<string>, b: Set<string>) {
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return shared / Math.max(1, Math.sqrt(a.size * b.size))
}
export type Assignment = {
  thread: number
  language: string
  version: string
  redundant: number
  state: string
  checkpoint: number
  story: number
}
type Input = {
  id: number
  url: string
  published: number
  title: string
  excerpt: string
  v: number[]
  fingerprint: string
  source: number
}
export function organize(rows: Input[], index: VectorFieldIndex | null, encoder: string) {
  const assigned = new Map(
    all<Assignment>(
      'select a.*,t.state,t.checkpoint from assignment a join threads t on t.id=a.thread',
    ).map((a) => [a.story, a]),
  )
  const missing = rows.filter(
    (s) => assigned.get(s.id)?.version !== s.fingerprint + (s.v.length ? encoder : ''),
  )
  if (!missing.length) return assigned
  const lookup = new Map(rows.map((s) => [s.id, s]))
  const tokens = new Map(rows.map((s) => [s.id, words(s.title)]))
  const byURL = new Map<string, number>(),
    byWord = new Map<string, number[]>()
  function record(s: Input) {
    byURL.set(s.url, s.id)
    for (const w of tokens.get(s.id)!) {
      const ids = byWord.get(w) || []
      ids.push(s.id)
      byWord.set(w, ids)
    }
  }
  for (const s of rows) if (assigned.has(s.id)) record(s)
  const insert = db.prepare('insert into threads(title) values(?)')
  const save = db.prepare(
    'insert or replace into assignment(story,thread,language,version,redundant) values(?,?,?,?,?)',
  )
  db.exec('begin immediate')
  try {
    for (const s of missing.reverse()) {
      const old = assigned.get(s.id)
      const keys = tokens.get(s.id)!
      const candidates = new Set<number>()
      if (byURL.has(s.url)) candidates.add(byURL.get(s.url)!)
      for (const w of keys) for (const id of (byWord.get(w) || []).slice(-16)) candidates.add(id)
      if (index && s.v.length)
        for (const [id] of index.query(s.v, 12)) if (assigned.has(+id)) candidates.add(+id)
      let best = 0,
        match: Assignment | undefined,
        repeat = 0
      for (const id of candidates) {
        if (id === s.id) continue
        const t = lookup.get(id)!
        const same = s.url === t.url
        if (
          !same &&
          /youtube\.com|youtu\.be/.test(s.url + t.url) &&
          (s.source === t.source || /episode|part \d+|#\d+/i.test(s.title))
        )
          continue
        const a = assigned.get(id)!
        if (!same && Math.abs(t.published - s.published) > (a.state === 'follow' ? 90 : 14) * day)
          continue
        const lexical = overlap(keys, tokens.get(id)!)
        const cos = s.v.length && t.v.length ? cosineSimilarity(s.v, t.v) : 0
        const high = encoder.startsWith('qwen') ? 0.84 : 0.74
        if (
          !same &&
          !(lexical > 0.78 && keys.size >= 4) &&
          !(cos > high || (cos > high - 0.14 && lexical > 0.28))
        )
          continue
        const strength = same ? 2 : cos + lexical * 0.25
        if (strength > best) {
          best = strength
          match = a
          repeat = Number(same || lexical > 0.9 || cos > 0.94)
        }
      }
      // Keep followed/muted threads stable across reindexing.
      const anchor =
        old &&
        (old.state !== 'normal' || old.checkpoint || (old.version.startsWith(s.fingerprint) && !match))
          ? old
          : match
      const thread = anchor?.thread ?? Number(insert.run(s.title).lastInsertRowid)
      const lang = language(s.title + ' ' + s.excerpt)
      const version = s.fingerprint + (s.v.length ? encoder : '')
      save.run(s.id, thread, lang, version, repeat)
      assigned.set(s.id, {
        thread,
        story: s.id,
        language: lang,
        version,
        redundant: repeat,
        state: anchor?.state || 'normal',
        checkpoint: anchor?.checkpoint || 0,
      })
      record(s)
    }
    db.exec(
      "delete from threads where id not in(select thread from assignment) and state='normal';commit",
    )
  } catch (e) {
    db.exec('rollback')
    throw e
  }
  return assigned
}

const n = z.number().int().min(0).max(100)
export const rubric = z.object({
  originality: n,
  evidence: n,
  depth: n,
  promotion: n,
  sensationalism: n,
  density: n,
  accuracy: n,
  why: z.string(),
})
export type Assessment = z.infer<typeof rubric>
export async function assess(id: number) {
  const item = story(id)
  if (!item) throw Error('Unknown story')
  await ensureBody(item)
  const s = story(id)!
  return generate(
    id,
    'rubric',
    rubric,
    'Score each property independently from 0 to 100. Originality = first-hand reporting or original work. Evidence = citations, measurements or attributed records vs speculation. Depth = technical detail. Promotion = advertising intent. Sensationalism = hype or curiosity gap. Density = useful detail per word. Accuracy = headline fidelity to the supplied text, not factual verification. 50 for uncertain fields. Give a brief rationale in why. Judge substance independently of viewpoint. A description cannot establish video contents.',
    {
      title: s.title,
      text: (s.body || s.excerpt).slice(0, 7400),
      scope: s.body ? 'extracted text' : 'feed only',
    },
  )
}
export function estimate(s: {
  title: string
  excerpt: string
  quality: number
  size: number
  links: string
}): Assessment {
  const text = s.title + ' ' + s.excerpt
  const hype =
    /(!{2}|you won.t believe|shocking|insane|mind.?blow|secret to|this one trick|unglaublich|verbazingwekkend)/i.test(
      text,
    )
  const promo =
    /\b(sponsored|discount|coupon|promo code|affiliate|sparen sie|korting|% off|deals?)\b/i.test(text)
  const references = JSON.parse(s.links).length
  return {
    originality: Math.round(s.quality * 100),
    evidence: Math.min(
      85,
      40 + references * 5 + (/\d+%|according to|study|onderzoek|studie/i.test(text) ? 14 : 0),
    ),
    depth: s.size > 4000 ? 65 : 45,
    promotion: promo ? 86 : 25,
    sensationalism: hype ? 88 : 25,
    density: Math.round(s.quality * 100),
    accuracy: 50,
    why: 'Initial estimate from feed text and references. Uncertain values start near 50.',
  }
}
export const signalNames: Record<string, string> = {
  known: 'Already know this',
  poor: 'Interesting, poorly written',
  less: 'Too much of this',
  bait: 'Clickbait',
  dissent: 'Disagree, but interesting',
  mute: 'Mute topic for a week',
}
export function feedback(id: number, action: (typeof signals)[number]) {
  if (!story(id)) throw Error('Unknown story')
  if (action === 'clear') run('delete from signals where story=?', id)
  else run('insert or replace into signals values(?,?,?)', id, action, Date.now())
  return { id, action }
}
export function settings() {
  return {
    mix: preference('mix', defaultMix),
    rules: preference<Rule[]>('rules', []),
    weights: preference<Record<string, number>>('weights', {}),
  }
}
