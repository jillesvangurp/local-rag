import { defaultLocale, localeTag, sourceLocale } from './locale.ts'
import { JSDOM } from 'jsdom'
import { z } from 'zod'
import { all, follow, one, run, sources, type Source } from './db.ts'
import { areaSchema, areas, editArea, hasArea } from './areas.ts'
import { fields, mixSchema, settings, setPref } from './editor.ts'
import { sourceURL } from './feeds.ts'
import { shelf, shelves, sourceSections } from './genre.ts'
import { web } from './net.ts'
import { categories } from './rank.ts'
import { compileRules, configSchema, storedConfig } from './source-rules.ts'

const namespace = 'urn:local-rag:opml:1'
const label = z.string().trim().min(1).max(100)
const feedSettings = configSchema.extend({
  locale: sourceLocale.optional(),
  kind: z.enum(['RSS', 'Atom', 'Website', 'Mastodon', 'Bluesky', 'YouTube']),
  selector: z.string().max(250),
  shelf: z.enum([...shelves, '']),
  category: z.enum(categories),
  newsSection: z.enum(sourceSections),
  priority: z.int().min(1).max(5).nullable(),
  intervalMinutes: z.union([z.literal(0), z.int().min(5).max(43200)]),
  sharedLimit: z.int().min(-1).max(100),
  newsroom: z.string().trim().max(120).nullable(),
})
const librarySettings = z.strictObject({
  topics: z.array(label),
  areas: z.array(areaSchema.extend({ sources: z.array(z.string()) })),
  weights: z.record(label, z.int().min(-2).max(2)),
  mix: mixSchema.refine(
    (m) => Object.values(m).every((v) => v >= 0) && Object.values(m).reduce((a, b) => a + b, 0) === 100,
  ),
  rules: z.array(
    z
      .object({
        scope: z.enum(['global', 'source', 'topic']),
        name: z.string(),
        field: z.enum(fields),
        value: z.number().min(0).max(100),
      })
      .refine((r) => r.scope === 'source' || r.name.length <= 100),
  ),
})

function portableLibrary(feeds: Source[]) {
  // IDs are local to a single database. Only reference exported subscriptions.
  const urls = new Map(feeds.map((s) => [s.id, s.url]))
  const prefs = settings()
  return {
    ...prefs,
    topics: all<{ name: string }>('select name from topics order by name').map((t) => t.name),
    areas: areas().map((a) => ({ ...a, sources: a.sources.flatMap((id) => urls.get(id) ?? []) })),
    rules: prefs.rules
      .filter((r) => r.scope !== 'source' || urls.has(+r.name))
      .map((r) => (r.scope === 'source' ? { ...r, name: urls.get(+r.name)! } : r)),
  }
}

function portableSource(p: Source) {
  return {
    ...storedConfig(p),
    locale: p.locale,
    kind: p.kind,
    selector: p.selector || '',
    shelf: p.shelf,
    category: p.category,
    newsSection: p.news_section,
    priority: p.manual_priority,
    intervalMinutes: p.interval_minutes,
    sharedLimit: p.shared_limit,
    newsroom: p.newsroom_override,
  }
}

function xml(s: string) {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;')
    .replaceAll('\t', '&#9;')
}
export function opml(extended = false) {
  const feeds = sources().filter((s) => s.kind !== 'Clip')
  const ns = extended ? ` xmlns:lr="${namespace}"` : ''
  const library = extended
    ? `<lr:library>${xml(JSON.stringify(portableLibrary(feeds)))}</lr:library>`
    : ''
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<opml version="2.0"${ns}><head><title>Local Rag</title>${library}</head><body>`,
    ...feeds.map((p) => {
      const extra = extended ? ` lr:settings="${xml(JSON.stringify(portableSource(p)))}"` : ''
      return `<outline type="rss" text="${xml(p.name)}" xmlUrl="${xml(p.url)}" htmlUrl="${xml(p.site)}" category="${xml(shelf(p))}"${extra}/>`
    }),
    '</body></opml>',
  ].join('\n')
}

function group(node: Element) {
  const names = [node.getAttribute('category')]
  for (let parent = node.parentElement; parent?.localName === 'outline'; parent = parent.parentElement)
    names.push(parent.getAttribute('text') || parent.getAttribute('title'))
  for (const name of names) {
    const match = shelves.find((s) => s.toLowerCase() === name?.trim().toLowerCase())
    if (match) return match
  }
  return ''
}

type Subscription = {
  url: string
  site: string
  name: string
  shelf: string
  settings?: z.infer<typeof feedSettings>
}

export function parseOpml(input: string, extended = false) {
  if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw Error('Unsupported OPML document type or entity')
  // Repair legacy @_ attribute prefixes only if the input isn't valid XML.
  const parse = (xml: string) => new JSDOM(xml.trim(), { contentType: 'application/xml' })
  let dom: JSDOM
  try {
    dom = parse(input)
  } catch (error) {
    if (!input.includes('@_')) throw error
    dom = parse(input.replace(/\s@_(\w+)=/g, ' $1='))
  }
  try {
    const root = dom.window.document.documentElement
    const body = root.querySelector(':scope > body')
    if (root.localName !== 'opml' || !body) throw Error('Expected an OPML document with a body')
    const metadata = root.querySelector(':scope > head')?.getElementsByTagNameNS(namespace, 'library')[0]
    const library =
      extended && metadata ? librarySettings.parse(JSON.parse(metadata.textContent!)) : undefined
    const feeds = new Map<string, Subscription>()
    const errors: string[] = []
    let duplicates = 0
    let withSettings = 0
    for (const node of body.getElementsByTagName('outline')) {
      const raw =
        node.getAttribute('xmlUrl') ?? node.getAttribute('xmlurl') ?? node.getAttribute('xmlURL')
      if (raw === null) continue
      const address = web(raw.trim())
      if (!address) {
        errors.push('Invalid feed URL: ' + raw.slice(0, 120))
        continue
      }
      const url = extended && node.hasAttributeNS(namespace, 'settings') ? address : sourceURL(address)
      if (feeds.has(url)) {
        duplicates++
        continue
      }
      const extra = node.getAttributeNS(namespace, 'settings')
      if (extra !== null) withSettings++
      const feed: Subscription = {
        url,
        site: web(node.getAttribute('htmlUrl') || ''),
        name: (node.getAttribute('text') || node.getAttribute('title') || '').slice(0, 100),
        shelf: group(node),
      }
      if (extended && extra !== null) {
        const saved = feedSettings.parse(JSON.parse(extra))
        feed.settings = { ...saved, ...compileRules(saved).config }
      }
      feeds.set(url, feed)
    }
    if (!feeds.size && !errors.length && !metadata) throw Error('No feed URLs found in this OPML file')
    return {
      feeds: [...feeds.values()],
      errors,
      duplicates,
      library,
      withSettings,
      hasSettings: !!metadata || withSettings > 0,
    }
  } finally {
    dom.window.close()
  }
}

function mergeLibrary(
  library: z.infer<typeof librarySettings>,
  ids: Map<string, number>,
  errors: string[],
) {
  for (const name of library.topics) run('insert or ignore into topics(name) values(?)', name)
  for (const a of library.areas) {
    if (hasArea(a.name)) continue
    try {
      editArea({ ...a, action: 'add', sources: a.sources.flatMap((url) => ids.get(url) ?? []) })
    } catch (e) {
      errors.push(a.name + ' — ' + (e as Error).message)
    }
  }
  const prefs = settings()
  if (!one("select 1 from preferences where key='mix'")) setPref('mix', library.mix)
  setPref('weights', { ...library.weights, ...prefs.weights })
  for (const rule of library.rules) {
    if (rule.scope === 'source') {
      const id = ids.get(rule.name)
      if (!id) continue
      rule.name = String(id)
    }
    if (
      !prefs.rules.some((r) => r.scope === rule.scope && r.name === rule.name && r.field === rule.field)
    )
      prefs.rules.push(rule)
  }
  setPref('rules', prefs.rules)
}

export async function importOpml(input: string, { extended = false, fresh = false } = {}) {
  const { feeds, errors, duplicates, library } = parseOpml(input, extended)
  const known = sources()
  const ids = new Map(known.map((s) => [s.url, s.id]))
  const sites = new Set(known.map((s) => s.site))
  let imported = 0,
    skipped = duplicates,
    queued = 0
  for (const feed of feeds) {
    const { url, site, name, settings: s } = feed
    if (ids.has(url) || (!s && sites.has(url))) {
      skipped++
      continue
    }
    try {
      if (s) {
        // A Local Rag export already has the resolved URL and source type.
        // Leave it due for sync even if the publisher is currently offline.
        const row = one<{ id: number }>(
          `insert into sources
          (url,site,name,kind,mode,selector,shelf,category,news_section,manual_priority,
          interval_minutes,shared_limit,newsroom_override,labels,negated_labels,source_rules,cutoff,locale)
          values(?,?,?,?,'auto',?,?,?,?,?,?,?,?,?,?,?,?,?) on conflict(url) do nothing returning id`,
          url,
          site || url,
          name || new URL(url).hostname,
          s.kind,
          s.selector,
          s.shelf,
          s.category,
          s.newsSection,
          s.priority,
          s.intervalMinutes,
          s.sharedLimit,
          s.newsroom,
          JSON.stringify(s.defaultTags),
          JSON.stringify(s.negatedTags),
          JSON.stringify(s.rules),
          fresh ? Date.now() : 0,
          localeTag(s.locale || '') ?? defaultLocale,
        )
        if (!row) {
          skipped++
          continue
        }
        ids.set(url, row.id)
        queued++
      } else {
        const result = await follow(url, undefined, name, '', 'auto', fresh, undefined, feed)
        if ('skipped' in result) {
          skipped++
          continue
        }
        ids.set(url, result.id)
      }
      imported++
    } catch (e) {
      errors.push((name || url) + ' — ' + (e as Error).message)
    }
  }
  if (library) mergeLibrary(library, ids, errors)
  return { imported, skipped, queued, errors }
}
