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
