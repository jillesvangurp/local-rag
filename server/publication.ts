import { JSDOM, VirtualConsole } from 'jsdom'
import { download, type RequestPolicy } from './net.ts'

export type Publication = { published: number; precision: 'time' | 'date' | 'updated' }

// A calendar date sorts at the start of that local day. Keep its precision
// so readers never see midnight presented as an exact publication time.
function parse(value: unknown): Publication | undefined {
  if (typeof value !== 'string') return
  const raw = value.trim()
  const day = /^\d{4}-\d\d-\d\d$/.test(raw)
  if (!day && !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(raw)) return
  const published = Date.parse(day ? raw + 'T00:00:00' : raw)
  if (published > 0 && published <= Date.now()) return { published, precision: day ? 'date' : 'time' }
}

export function publicationDate(document: Document): Publication | undefined {
  for (const meta of document.querySelectorAll(
    'meta[property="article:published_time"],meta[name="article:published_time"],meta[name="datePublished"],meta[name="pubdate"]',
  )) {
    const date = parse(meta.getAttribute('content'))
    if (date) return date
  }
  // Prefer articles. Audio and video qualify only if the publisher identifies
  // this very page as their main page, never just because they're embedded.
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href
  const urls = new Set([document.URL, canonical].filter(Boolean).map((u) => u!.split('#')[0]))
  const candidates: Publication[] = []
  let media: Publication | undefined
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    let schema
    try {
      schema = JSON.parse(script.textContent || '')
    } catch {
      continue
    }
    const nodes = Array.isArray(schema)
      ? schema
      : Array.isArray(schema?.['@graph'])
        ? schema['@graph']
        : [schema]
    for (const node of nodes) {
      const types = [node?.['@type']].flat()
      const date = parse(node?.datePublished)
      if (!date) continue
      const page = node.mainEntityOfPage?.['@id'] ?? node.mainEntityOfPage
      if (types.some((type) => type === 'AudioObject' || type === 'VideoObject') && urls.has(page))
        media ??= date
      if (!types.some((type) => typeof type === 'string' && /(?:Article|BlogPosting)$/.test(type)))
        continue
      const link = node.url ?? page ?? node['@id']
      if (typeof link === 'string') {
        const target = URL.parse(link, document.URL)
        if (target && urls.has(target.href.split('#')[0])) return date
      } else candidates.push(date)
    }
  }
  if (candidates.length === 1) return candidates[0]
  const label = document.querySelector(
    'meta[itemprop="datePublished"], time[itemprop="datePublished"], time.published',
  )
  const date = parse(label?.getAttribute('content') || label?.getAttribute('datetime'))
  if (date) return date
  if (media) return media
  // Berlin.de provides a publication day and a separate last-updated day.
  const day = document
    .querySelector('.date.__published')
    ?.textContent?.trim()
    .match(/^Publication date:\s*(\d{1,2} [A-Za-z]+ \d{4})$/i)
  if (day) {
    const published = Date.parse(day[1])
    if (published > 0 && published <= Date.now()) return { published, precision: 'date' }
  }
  // Some rbb galleries only show "Stand". Use that day for ordering, but
  // keep it distinct from a confirmed first publication.
  if (/(^|\.)rbb24\.de$/.test(document.location.hostname)) {
    const time = document.querySelector('time[datetime]')
    const stamp = time?.getAttribute('datetime')?.match(/^(\d\d)\.(\d\d)\.(\d{4}) /)
    if (stamp && /Stand:/.test(time?.parentElement?.textContent ?? '')) {
      const updated = parse(stamp[3] + '-' + stamp[2] + '-' + stamp[1])
      if (updated) return { published: updated.published, precision: 'updated' }
    }
  }
}

export async function fetchPublication(url: string, policy?: RequestPolicy) {
  const page = await download(url, {}, 5, policy)
  if (!page.headers['content-type']?.includes('html')) return
  const { window } = new JSDOM(page.data.toString(), {
    url: page.url,
    virtualConsole: new VirtualConsole(),
  })
  try {
    return publicationDate(window.document)
  } finally {
    window.close()
  }
}
