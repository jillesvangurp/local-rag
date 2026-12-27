import { RE2JS } from 're2js'
import { z } from 'zod'
import type { Source, Story } from './db.ts'
import { buckets, machineTags, type Bucket } from './editorial.ts'

export const normalize = (s: string) =>
  s.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase()

const tags = z.array(z.string().trim().min(1).max(64)).max(16)
export const ruleSchema = z.strictObject({
  name: z.string().trim().min(1, 'Enter a rule name').max(80),
  enabled: z.boolean().default(true),
  field: z.enum(['title', 'url', 'author', 'excerpt', 'section', 'tag', 'all']),
  regex: z.boolean().default(false),
  pattern: z
    .string()
    .max(256)
    .default('')
    .describe(
      'Required unless field is all. Case-insensitive substring or RE2 expression without / delimiters.',
    ),
  addTags: tags.default([]),
  removeTags: tags.default([]),
  priority: z
    .enum(buckets)
    .nullable()
    .default(null)
    .describe('Override story reading priority. Null leaves the prior choice intact.'),
  markRead: z.boolean().default(false),
})
export const configSchema = z.strictObject({
  defaultTags: z.array(tags.element),
  negatedTags: z.array(tags.element).default([]),
  rules: z.array(ruleSchema).max(50),
})
export type SourceRule = z.infer<typeof ruleSchema>
export type RuleConfig = z.infer<typeof configSchema>

export function storedConfig(
  row: Pick<Source, 'labels' | 'negated_labels' | 'source_rules'>,
): RuleConfig {
  return {
    defaultTags: JSON.parse(row.labels),
    negatedTags: JSON.parse(row.negated_labels),
    rules: JSON.parse(row.source_rules),
  }
}

function cleanTags(values: string[]) {
  const clean = new Set(values.map(normalize))
  if (clean.has('')) throw Error('Enter a tag name after #')
  return [...clean]
}

function matcher(rule: SourceRule) {
  if (rule.field === 'all') return () => true
  if (!rule.pattern.trim()) throw Error('Enter a pattern or select All stories')
  if (rule.regex) {
    const re = RE2JS.compile(rule.pattern, RE2JS.CASE_INSENSITIVE)
    return (value: string) => re.test(value)
  }
  const literal = rule.pattern.toLowerCase()
  return (value: string) => value.toLowerCase().includes(literal)
}

type Input = Pick<
  Story,
  | 'title'
  | 'url'
  | 'author'
  | 'excerpt'
  | 'feed_summary'
  | 'sections'
  | 'section'
  | 'overrides'
  | 'ignore_visit'
>

function matchesField(
  s: Input,
  tags: Set<string>,
  field: SourceRule['field'],
  test: (value: string) => boolean,
) {
  switch (field) {
    case 'all':
      return true
    case 'tag':
      return [...tags].some(test)
    case 'section':
      return [s.section, ...s.sections.split('\n')].some((value) => !!value && test(value))
    case 'excerpt':
      return test((s.feed_summary || s.excerpt).slice(0, 700))
    default:
      return test(s[field])
  }
}

// Compile once per subscription. The same projection powers previews and the
// library, so a later classifier result cannot overwrite a user's rules.
export function compileRules(config: RuleConfig) {
  const defaults = cleanTags(config.defaultTags)
  const negatedTags = cleanTags(config.negatedTags)
  if (defaults.some((name) => negatedTags.includes(name)))
    throw Error('A source tag cannot be both added and negated')
  const compiled = config.rules.map((r, i) => {
    try {
      const addTags = cleanTags(r.addTags)
      const removeTags = cleanTags(r.removeTags)
      if (!addTags.length && !removeTags.length && !r.priority && !r.markRead)
        throw Error('Choose at least one action')
      if (addTags.some((tag) => removeTags.includes(tag)))
        throw Error('Cannot add and remove the same tag')
      const rule = { ...r, addTags, removeTags }
      return { rule, test: matcher(rule) }
    } catch (e) {
      throw Error('Rule ' + (i + 1) + ' (' + r.name + ') — ' + (e as Error).message)
    }
  })
  function apply(s: Input, rawTags: string) {
    const own = new Set(machineTags(JSON.parse(rawTags)))
    const tags = new Set([...defaults, ...own])
    const matches: number[] = []
    let priority: Bucket | null = null
    let markRead = false
    function edit(name: string, add: boolean) {
      if (add) {
        own.add(name)
        tags.add(name)
      } else {
        own.delete(name)
        tags.delete(name)
      }
    }
    for (const [i, { rule, test }] of compiled.entries()) {
      if (!rule.enabled) continue
      if (!matchesField(s, tags, rule.field, test)) continue
      matches.push(i + 1)
      for (const tag of rule.removeTags) edit(tag, false)
      for (const tag of rule.addTags) edit(tag, true)
      priority = rule.priority ?? priority
      markRead ||= rule.markRead
    }
    // Source exclusions suppress automatic labels, but explicit story edits still win.
    for (const name of negatedTags) edit(name, false)
    const negated: string[] = []
    for (const [name, allowed] of Object.entries(JSON.parse(s.overrides))) {
      if (allowed === null) negated.push(name)
      edit(name, !!allowed)
    }
    // An explicit Mark unread clears seen and sets ignore_visit. Never turn
    // automatic reads into positive engagement or overwrite that choice.
    return { tags: [...tags], own, negated, matches, priority, ruleRead: markRead && !s.ignore_visit }
  }
  return {
    apply,
    config: { defaultTags: defaults, negatedTags, rules: compiled.map(({ rule }) => rule) },
  }
}
