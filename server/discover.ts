import { z } from 'zod'
import { current, browse, details } from './rank.ts'
import { all, run, story, day } from './db.ts'
import { download, web } from './net.ts'
import { ensureBody } from './ai.ts'
import { generate } from './generate.ts'
import { domain, ignore, collectLinks } from './links.ts'
export { collectLinks } from './links.ts'
export async function scan(id: number) {
  const s = story(id)
  if (!s || s.media) throw Error('Choose a public article')
  const page = await download(s.url)
  const links = collectLinks(page.data.toString(), page.url)
  for (const l of links)
    run('insert or replace into source_links values(?,?,?,?)', id, l.url, l.label, l.kind)
  return links
}
export function outlinks(o: { id?: number; source?: number; query?: string; language?: string } = {}) {
  const { items, publishers } = current()
  const known = new Set(
    [...publishers.values()].filter((p) => p.active).flatMap((p) => [domain(p.url), domain(p.site)]),
  )
  const extra = all<{ story: number; url: string; kind: string; label: string }>(
    'select * from source_links',
  )
  const edges = new Map<
    string,
    {
      name: string
      url: string
      via: string
      kind: string
      count: number
      score: number
      example: string
      title: string
      language: string
    }
  >()
  const generic = new Set(
    'the for find from people analysts analyst independent looking sources articles who about coverage covering news'.split(
      ' ',
    ),
  )
  const terms =
    o.query
      ?.toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => !generic.has(t) && (t.length >= 3 || ['ai', 'ev', 'eu'].includes(t))) || []
  const byStory = new Map<number, typeof extra>()
  for (const entry of extra) {
    const list = byStory.get(entry.story) || []
    list.push(entry)
    byStory.set(entry.story, list)
  }
  for (const s of items) {
    if (
      !s.publisher.active ||
      (o.id && s.id !== o.id) ||
      (o.source && s.source !== o.source) ||
      (o.language && o.language !== s.a.language) ||
      s.vote < 0
    )
      continue
    const cited = byStory.get(s.id) || []
    const direct = [
      ...JSON.parse(s.links),
      ...Array.from(s.excerpt.matchAll(/https?:\/\/[^\s<>"\]]+/g), (m) => web(m[0])),
    ]
    if (s.publisher.url.includes('hnrss.org')) direct.push(s.url)
    const used = new Set<string>()
    for (const link of [
      ...cited,
      ...direct.filter(Boolean).map((url) => ({
        url,
        label: domain(url),
        kind: s.type === 'social' ? 'Shared link' : 'Citation',
      })),
    ]) {
      const name = domain(link.url)
      if (
        !name.includes('.') ||
        name.length > 65 ||
        used.has(name) ||
        known.has(name) ||
        ignore.test(name) ||
        name === domain(s.publisher.url)
      )
        continue
      if (
        /(^|\.)(patreon\.com|substackcdn\.com|bit\.ly|ko-fi\.com|linktr\.ee|ts\.la|amzn\.to|youtu\.be|buymeacoffee\.com|paypal\.me|tiktok\.com|tinyurl\.com|amazon\.\w+|t\.me|kotl\.in)$/.test(
          name,
        )
      )
        continue
      if (
        /(?:referral|affiliate|\/click[-/]|\/redirect[/?]|adservice|doubleclick|clickserve|linksynergy|[?&](?:ref|coupon|discount|aff)=|^https?:\/\/share\.|\.(?:jpg|jpeg|png|pdf|svg|webp)(?:\?|$))/i.test(
          link.url,
        )
      )
        continue
      used.add(name)
      const content = (
        s.title +
        ' ' +
        name +
        ' ' +
        link.label +
        ' ' +
        s.tags +
        ' ' +
        s.excerpt.slice(0, 320)
      ).toLowerCase()
      const tokens = new Set(content.split(/[^\p{L}\p{N}]+/u))
      if (
        tokens.has('ev') ||
        tokens.has('evs') ||
        content.includes('electric car') ||
        content.includes('electric vehicle')
      ) {
        for (const t of ['ev', 'electric', 'vehicles', 'cars']) tokens.add(t)
      }
      for (const [a, b] of [
        ['chinese', 'china'],
        ['europe', 'european'],
        ['german', 'germany'],
        ['dutch', 'netherlands'],
      ])
        if (tokens.has(a) || tokens.has(b)) {
          tokens.add(a)
          tokens.add(b)
        }
      const hit = terms.filter((t) => tokens.has(t)).length
      if (terms.length && hit < Math.min(terms.length, terms.length >= 3 ? 2 : 1)) continue
      const directMatch = terms.some((t) => name.split(/[.-]/).includes(t))
      if (
        s.type === 'video' &&
        link.kind === 'Citation' &&
        !directMatch &&
        !s.publisher.name
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .includes(name.split('.')[0].replace(/-/g, ''))
      )
        continue
      const record = edges.get(name) || {
        name,
        url: new URL(link.url).origin,
        via: s.publisher.name,
        kind: link.kind,
        count: 0,
        score: 0,
        example: link.url,
        title: link.label,
        language: s.a.language,
      }
      record.count++
      record.score +=
        s.publisher.priority + (s.vote > 0 ? 3 : 0) + hit * 5 + (s.saved ? 2 : 0) + (directMatch ? 6 : 0)
      edges.set(name, record)
    }
  }
  return [...edges.values()].sort((a, b) => b.score - a.score).slice(0, 40)
}
export async function original(id: number) {
  const s = story(id)
  if (!s) throw Error('Unknown story')
  await ensureBody(s)
  const row = story(id)!
  const links = (JSON.parse(row.links) as string[])
    .filter((l) => domain(l) !== domain(row.url))
    .slice(0, 22)
  const same = current()
    .items.filter((t) => t.a.thread === details(id).thread && t.id !== id)
    .sort((a, b) => a.published - b.published)
  const list = [...new Set([...links, ...same.map((t) => t.url)])]
  if (!list.length)
    return { links: [], message: 'No original source was linked or found in this thread.' }
  const result = await generate(
    id,
    'original',
    z.object({ ids: z.array(z.number().int()), message: z.string() }),
    'Identify the most plausible primary sources (paper, documentation, public filing or firsthand account) from the supplied URL list. Return zero-based IDs only. Explain uncertainty and return [] when none apply.',
    {
      title: s.title,
      text: row.body.slice(0, 2400) || s.excerpt,
      links: list.map((l, i) => [i, l.slice(0, 220)]),
    },
  )
  return {
    message: result.message,
    links: [...new Set(result.ids.map((i) => list[i]).filter(Boolean))].slice(0, 5),
  }
}
export async function investigate(
  query: string,
  mode: 'brief' | 'changes' | 'contradictions' | 'gaps' | 'perspectives',
  days = 30,
) {
  const history = mode === 'contradictions'
  const results = await browse({
    view: history ? 'history' : 'all',
    query,
    since: history ? undefined : Date.now() - day * days,
    limit: 40,
  })
  const allHits = results.stories
  if (!allHits.length)
    return { markdown: 'No matching coverage in this period.', stories: [], sources: [] }
  const chosen = [
    ...new Set([
      ...allHits.slice(0, 10),
      ...allHits.filter((s) => s.language !== allHits[0].language).slice(0, 4),
      ...allHits.sort((a, b) => a.published - b.published).slice(0, 3),
    ]),
  ]
  const evidence = chosen.slice(0, history ? 10 : 17).map((s) => ({
    id: s.id,
    title: s.title,
    date: new Date(s.published).toISOString().slice(0, 10),
    source: s.name,
    read: s.read,
    language: s.language,
    excerpt: (history ? story(s.id)?.body || s.preview : s.preview).slice(0, history ? 800 : 330),
  }))
  if (history) {
    const excerpts = evidence.filter(
      (e) =>
        e.excerpt.length >= 45 &&
        !/(?:\d+ points (?:and|\|) \d+ comments|Comments URL:|Points:\s*\d+\s*# Comments:)/i.test(
          e.excerpt,
        ),
    )
    const none = 'I found no direct counterevidence in the available excerpts from your reading history.'
    if (!excerpts.length) return { markdown: none, stories: [], sources: [] }
    const answer = await generate(
      chosen[0].id,
      'counterevidence',
      z.object({
        findings: z
          .array(z.object({ id: z.number().int(), quote: z.string(), reason: z.string() }))
          .max(4),
      }),
      'Look for direct counterevidence to the claim. Return only concrete findings in the supplied excerpts that conflict with it. Never return findings that support the claim or state they do not contradict it. Unrelated material, popularity and absence of evidence do not qualify. Copy only the specific phrase that contradicts the claim, at most 180 characters verbatim from the excerpt in its original language, use its exact numeric story ID and give a one-sentence reason. If none conflict return an empty array.',
      { query, excerpts },
    )
    const findings = answer.findings.flatMap((f) => {
      const row = excerpts.find((s) => s.id === f.id)
      if (!row || f.quote.length > 180 || f.quote.trim().length < 15 || !row.excerpt.includes(f.quote))
        return []
      if (
        /https?:|comments url:|points:\s*\d+/i.test(f.quote) ||
        /(?:not|n't|no) (?:direct(?:ly)? )?(?:contradict|challenge|counter|evidence|refute)|irrelevant|unrelated|insufficient evidence/i.test(
          f.reason,
        )
      )
        return []
      return [
        {
          row,
          line:
            '- **' +
            row.source +
            '** · “' +
            f.quote +
            '” [' +
            row.id +
            '] ' +
            f.reason.replace(/\[\d+\]/g, ''),
        },
      ]
    })
    return {
      markdown: findings.length
        ? '### Possible counterexamples\n\n' + findings.map((f) => f.line).join('\n')
        : none,
      stories: findings.map(({ row }) => ({
        id: row.id,
        title: row.title,
        name: row.source,
        language: row.language,
      })),
      sources: [],
    }
  }
  const response = await generate(
    chosen[0].id,
    'research-' + mode,
    z.object({
      findings: z.array(z.object({ id: z.number().int(), point: z.string() })).max(6),
      limitation: z.string(),
    }),
    'Use only the supplied reading evidence. Answer in up to six short findings. Each finding must give the exact numeric story ID that supports it and one concise sentence without citation markup. Use an empty list if no relevant sources exist. State a brief limitation separately. State uncertainty and separate missing evidence from disagreement. Do not equate opposing views with equal evidential weight. ' +
      {
        brief: 'Summarize what matters and what was missed.',
        changes:
          'Contrast the oldest reporting with recent developments. Highlight changes since items marked read.',
        contradictions:
          'Look for genuine counterevidence to this claim among previously opened articles. Say when none exists.',
        gaps: 'Identify coverage gaps and questions for original research.',
        perspectives:
          'Compare reporting across languages, countries and publishers. Attribute differences, never infer nationality from language alone.',
      }[mode],
    { query, evidence },
    1500,
  )
  const bullets = response.findings.flatMap((f) => {
    const row = evidence.find((e) => e.id === f.id)
    if (!row) return []
    const point = f.point.replace(/\[\d+\]/g, '')
    return ['- **' + row.source + '** · ' + point + ' [' + row.id + ']']
  })
  const markdown = bullets.length ? bullets.join('\n') : 'No supported findings in the selected reports.'
  return {
    markdown:
      markdown + (response.limitation ? '\n\n' + response.limitation.replace(/\[\d+\]/g, '') : ''),
    stories: chosen.map(({ id, title, name, language }) => ({ id, title, name, language })),
    sources: outlinks({ query }).slice(0, 8),
  }
}
