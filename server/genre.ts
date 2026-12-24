import { z } from 'zod'
import type { Source, Story } from './db.ts'

// A publisher can carry several genres. Only use explicit section labels,
// never a passing mention such as "poll tracks public opinion".
const opinion =
  /^(?:opinions?|op[- ]?ed|editorials?|comment(?:ary)?|columns?|guest essay|letters to the editor|kommentar|gastbeitrag|kolumne|meinung|leitartikel|opinie|commentaar|redactioneel|ingezonden)(?:\s*[:|–—-]|$)/i
const feature =
  /^(?:blogs?|essays?|reviews?|newsletters?|how[- ]to|guides?|deals?|podcasts?|rezension|ratgeber|recensie)(?:\s*[:|–—-]|$)/i
export function sectionGenre(labels: string[]) {
  const clean = labels.map((l) => l.trim())
  if (clean.some((l) => opinion.test(l))) return 'opinion'
  if (clean.some((l) => feature.test(l))) return 'article'
  return ''
}

type Input = Pick<Story, 'url' | 'title' | 'excerpt' | 'section'>
export function explicitGenre(s: Input) {
  const { hostname, pathname } = new URL(s.url)
  const sections = pathname.split('/').filter(Boolean)
  const label = sectionGenre([
    s.title,
    s.excerpt.slice(0, 100),
    ...sections.map((p) => p.replace(/-/g, ' ')),
  ])
  if (
    s.section === 'opinion' ||
    label === 'opinion' ||
    /(?:^|\.)opinion\./.test(hostname) ||
    /\s[|–—-]\s(?:opinion|commentary|kommentar|opinie)$/i.test(s.title)
  )
    return 'opinion'
  if (
    s.section === 'article' ||
    label === 'article' ||
    /^(how to |the (?:\d+ )?best |\d+ best |my (?:take|view) on )/i.test(s.title)
  )
    return 'article'
  return ''
}

export const videoURL = (url: string) => /^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(url)

export function baseType(p: Source, url: string) {
  if (p.category !== 'auto' && p.category !== 'news') return p.category
  if (p.kind === 'YouTube' || videoURL(url)) return 'video'
  if (['Mastodon', 'Bluesky'].includes(p.kind)) return 'social'
  return ''
}

export function storyType(s: Input & { publisher: Source; genre: string; size: number }) {
  const p = s.publisher
  const fixed = baseType(p, s.url)
  if (fixed) return fixed
  const explicit = explicitGenre(s)
  if (explicit) return explicit
  if (s.genre === 'opinion') return 'opinion'
  if (p.shelf === 'Blogs' || s.genre === 'article') return 'article'
  if (s.genre === 'news' || p.category === 'news') return 'news'
  return s.size > 6200 || (s.size > 1600 && p.volume < 8) ? 'article' : 'news'
}

export const newsSections = ['world', 'technology', 'local', 'other'] as const
export const sourceSections = ['auto', 'mixed', ...newsSections] as const
export type SourceSection = (typeof sourceSections)[number]

// Identify a dedicated feed once per subscription. A general publication can
// have a technology feed and a politics feed on the same host.
const technologyPublisher =
  /(^|\.)(arstechnica\.com|theverge\.com|techcrunch\.com|engadget\.com|wired\.com|theregister\.com|zdnet\.com|heise\.de|golem\.de|tweakers\.net)$/i
export const technologySection =
  /^(tech|technology|technologie|technik|techniek|tech news|technology news)$/i
export const politicsSection = /^(politics|political|politik|politiek)$/i
export function sourceSection(s: Pick<Source, 'name' | 'url' | 'news_section'>) {
  if (s.news_section !== 'auto') return s.news_section
  const { hostname, pathname } = new URL(s.url)
  const parts = pathname.split('/').map((p) => p.replace(/\.(rss|xml|atom)$/i, '').replace(/-/g, ' '))
  if (parts.some((p) => technologySection.test(p))) return 'technology'
  if (parts.some((p) => /^(world|politics|politiek|politik|ausland|buitenland)$/i.test(p)))
    return 'world'
  if (
    technologyPublisher.test(hostname) ||
    technologySection.test(
      s.name
        .split(/\s+[|–—-]\s+/)
        .at(-1)!
        .trim(),
    ) ||
    /\b(tech|technology|technologie) news\b/i.test(s.name)
  )
    return 'technology'
  return 'mixed'
}

export const geography = z.object({
  scope: z.enum(['world', 'local', 'other']),
  places: z.array(z.string()).max(6),
  eventLocation: z.string().optional(),
})

export const shelves = ['News', 'Blogs', 'YouTube', 'Mastodon', 'Bluesky'] as const
export function shelf(s: Source) {
  if (s.shelf) return s.shelf
  if (['YouTube', 'Mastodon', 'Bluesky'].includes(s.kind)) return s.kind
  if (s.category === 'news') return 'News'
  if (s.category === 'article' || s.category === 'opinion') return 'Blogs'
  if (s.news_section !== 'auto') return 'News'
  const { hostname, pathname } = new URL(s.url)
  if (
    /(^|\.)(substack\.com|medium\.com|hnrss\.org|blogspot\.com|wordpress\.com|simonwillison\.net)$/.test(
      hostname,
    ) ||
    /^blogs?\./.test(hostname) ||
    /\/(?:blogs?|newsletter|opinion|insights)(?:\/|$)/i.test(pathname) ||
    /\b(?:blogs?|newsletter|opinion|essays?)\b/i.test(s.name)
  )
    return 'Blogs'
  if (sourceSection(s) !== 'mixed') return 'News'
  if (/news|nieuws|zeitung|nachrichten|\btimes\b|\bjournal\b/i.test(s.name + ' ' + hostname + pathname))
    return 'News'
  return s.volume >= 3 && !/\/feed\/?$/.test(pathname) ? 'News' : 'Blogs'
}
