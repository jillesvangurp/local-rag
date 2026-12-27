import { linkedProfile } from './profiles.ts'
import { references } from './links.ts'
import { markupLinks, postLink, type PostLink } from './post-links.ts'
import { sectionGenre } from './genre.ts'
import { JSDOM } from 'jsdom'
import { Readability } from '@mozilla/readability'
import { XMLParser } from 'fast-xml-parser'
import { DeferredRequest, download, HttpError, web, type RequestPolicy } from './net.ts'

export type Entry = {
  postLinks?: PostLink[]
  section?: string
  sections?: string
  author?: string
  coordinates?: string
  seconds?: number
  audio?: boolean
  title: string
  url: string
  excerpt: string
  guid?: string
  feedSummary?: string
  image: string
  published: number
  undated?: boolean
  media: string
}
export type Feed = {
  language?: string
  name: string
  kind: string
  url: string
  site: string
  entries: Entry[]
  via?: string
}
type CheckedFeed = Feed & { etag: string; modified: string }
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const plain = (s: string) => clean(JSDOM.fragment(String(s || '')).textContent || '')
const list = (v: any): any[] => (v == null ? [] : Array.isArray(v) ? v : [v])
const val = (v: any) => String(v?.['#text'] ?? v ?? '')
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  processEntities: false,
})
function unescapeXml(v: string) {
  return v.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, code: string) => {
    if (code.startsWith('#')) {
      const n = Number(code.slice(1).replace(/^x/i, '0x'))
      return n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }
    return ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[code] || ''
  })
}
function timestamp(v: string) {
  const t = Date.parse(v)
  return t > 0 ? { published: Math.min(t, Date.now()) } : { published: Date.now(), undated: true }
}
// YouTube normally uses /shorts/ even when the creator never tags the clip.
// Watch and share URLs can also carry an explicit creator-supplied Shorts tag.
export function isYouTubeShort(url: string, title = '', excerpt = '') {
  if (!/^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(url)) return false
  const { pathname, hostname } = new URL(url)
  if (/^\/shorts\/[^/]+/i.test(pathname)) return true
  if (pathname !== '/watch' && !hostname.endsWith('youtu.be')) return false
  return /(?:^|\s)#(?:youtube|yt)?shorts\b/i.test(title + ' ' + excerpt)
}

// GeoRSS Simple and W3C Basic Geo use latitude first.
function coordinates(item: Record<string, unknown>) {
  const point = val(item['georss:point']).trim()
  const parts = point ? point.split(/\s+/) : [val(item['geo:lat']), val(item['geo:long'])]
  if (parts.length !== 2 || !parts.every((v) => v.trim() && Number.isFinite(Number(v)))) return ''
  const [lat, lng] = parts.map(Number)
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? lat + ',' + lng : ''
}

function feedText(html: string, social = false) {
  const body = JSDOM.fragment(unescapeXml(html))
  body.querySelectorAll('script,style').forEach((e) => e.remove())
  body.querySelectorAll('p,br,li,h1,h2,h3').forEach((e) => e.after(' '))
  return {
    text: clean(body.textContent || ''),
    image: body.querySelector('img')?.getAttribute('src'),
    links: social ? markupLinks(body) : undefined,
  }
}

export function parseFeed(xml: string, url: string): Feed {
  if (/<!ENTITY/i.test(xml)) throw Error('Unsupported XML entities')
  const root = parser.parse(xml)
  const c = root.rss?.channel || root.feed || root['rdf:RDF']?.channel
  if (!c) throw Error('No RSS or Atom channel found')
  const youtube = url.includes('youtube.com/feeds/')
  const mastodon = /\/@[^/]+\.rss/.test(url)
  const kind = url.startsWith('https://bsky.app/profile/')
    ? 'Bluesky'
    : youtube
      ? 'YouTube'
      : mastodon
        ? 'Mastodon'
        : root.feed
          ? 'Atom'
          : 'RSS'
  const entries: Entry[] = []
  for (const item of list(c.item || c.entry || root['rdf:RDF']?.item).slice(0, 100)) {
    if (!item) continue
    const link = list(item.link).find((l) => !l['@rel'] || l['@rel'] === 'alternate')
    const raw = unescapeXml(val(link?.['@href'] || link || item.guid))
    if (!raw) continue
    const href = web(raw, url)
    if (!href || href === url || isYouTubeShort(href)) continue
    const media = item['media:group'] || item
    const summary = val(item.summary) || val(item.description) || val(media['media:description'])
    const content = val(item['content:encoded']) || val(item.content)
    const social = kind === 'Mastodon' || kind === 'Bluesky'
    const body = feedText(content || summary, social)
    const short = content && summary && content !== summary ? feedText(summary, social) : undefined
    const excerpt = (body.text || short?.text || '').slice(0, 12000)
    const feedSummary = short?.text && short.text !== excerpt ? short.text.slice(0, 1400) : ''
    const title =
      plain(unescapeXml(val(item.title))) ||
      excerpt.slice(0, 108) ||
      (kind === 'Bluesky' ? 'Media post' : '')
    if (!title || isYouTubeShort(href, title, excerpt)) continue
    const attachments = [
      ...list(media['media:content']),
      ...list(item.enclosure),
      ...list(item.link).filter((l) => l['@rel'] === 'enclosure'),
    ]
    const av = attachments.find((a) => /^(audio|video)/.test(a['@type'] || a['@medium']))
    const img = [...list(media['media:thumbnail']), ...attachments].find(
      (a) => a?.['@url'] && (/image/.test(a['@type']) || !a['@type']),
    )
    const src = img?.['@url'] || body.image || short?.image
    const sections = list(item.category).map((v) => unescapeXml(val(v?.['@term'] || v)))
    const author = list(item.author || item['dc:creator'])[0]
    entries.push({
      seconds:
        val(item['itunes:duration'] || av?.['@duration'])
          .split(':')
          .reduce((n, t) => n * 60 + Number(t || 0), 0) || 0,
      audio: !!av && /^audio/.test(av['@type'] || av['@medium']),
      section: sectionGenre(sections),
      sections: sections.join('\n').slice(0, 500),
      coordinates: coordinates(item),
      author: plain(unescapeXml(val(author?.name || author))).slice(0, 150),
      title: title.slice(0, 400),
      url: href,
      excerpt,
      ...(social && { postLinks: [...body.links!, ...(short?.links || [])] }),
      ...(kind === 'Bluesky' && { guid: val(item.guid) }),
      feedSummary,
      image: src ? web(unescapeXml(src), href) : '',
      media: youtube ? href : av ? web(unescapeXml(av['@url'] || av['@href']), href) : '',
      ...timestamp(val(item.published || item.pubDate || item['dc:date'] || item.updated)),
    })
  }
  const home = list(c.link).find((l) => !l['@rel'] || l['@rel'] === 'alternate')
  const site = web(unescapeXml(val(home?.['@href'] || home)), url)
  const fallback = new URL(url)
  if (mastodon) fallback.pathname = fallback.pathname.replace(/\.rss$/, '')
  if (kind === 'Bluesky') fallback.pathname = fallback.pathname.replace(/\/rss$/, '')
  return {
    kind,
    language: val(c.language || c['@xml:lang'] || c['dc:language'] || root.rss?.['@xml:lang']),
    name: plain(unescapeXml(val(c.title))) || new URL(url).hostname,
    url,
    entries,
    site:
      site && site !== url
        ? site
        : mastodon || kind === 'Bluesky'
          ? fallback.origin + fallback.pathname
          : fallback.origin,
  }
}

export function htmlFeed(document: Document, url: string, selector?: string): Feed {
  const entries: Entry[] = []
  const seen = new Set<string>()
  const preferred = document.querySelectorAll(
    selector || 'article a, h1 a, h2 a, h3 a, h4 a, a:has(h2), a:has(h3), main a, a[class*="title"]',
  )
  const links = preferred.length || selector ? preferred : document.querySelectorAll('a[href]')
  for (const el of links) {
    const a = el.matches('a') ? el : el.querySelector('a')
    if (!a || a.closest('nav,footer,aside') || !a.getAttribute('href')) continue
    const href = web(a.getAttribute('href')!, url)
    const title = clean((a.querySelector('h2,h3') || a).textContent || '')
    if (
      !href ||
      href === url ||
      seen.has(href) ||
      title.length < (selector ? 3 : 14) ||
      (!selector && new URL(href).hostname !== new URL(url).hostname)
    )
      continue
    const parent = a.closest('article') || a
    const img = parent.querySelector('img')?.getAttribute('src')
    seen.add(href)
    entries.push({
      title: title.slice(0, 400),
      url: href,
      excerpt: clean(parent.querySelector('p')?.textContent || ''),
      image: img ? web(img, href) : '',
      media: '',
      ...timestamp(parent.querySelector('time')?.getAttribute('datetime') || ''),
    })
    if (entries.length >= 60) break
  }
  if (!entries.length)
    throw Error('No articles found. Try a feed, section URL or CSS selector for article links.')
  return {
    language: document.documentElement.lang,
    name: document.title || new URL(url).hostname,
    url,
    site: url,
    kind: 'Website',
    entries,
  }
}

export function sourceURL(input: string) {
  const handle = input.match(/^@([^@/]+)@([^/]+)$/)
  if (/^[a-z][a-z0-9+.-]*:/i.test(input) && !/^https?:/i.test(input))
    throw Error('Use an HTTP or HTTPS website')
  const url = web(
    handle
      ? 'https://' + handle[2] + '/@' + handle[1]
      : /^https?:/i.test(input)
        ? input
        : 'https://' + input,
  )
  if (!url) throw Error('Enter a website URL or @name@server')
  const u = new URL(url)
  if (u.hostname === 'bsky.app' && /^\/profile\/[^/]+\/?$/.test(u.pathname))
    return u.origin + u.pathname.replace(/\/$/, '') + '/rss'
  if (/(^|\.)youtube\.com$/.test(u.hostname)) {
    const id = u.pathname.match(/^\/channel\/([\w-]+)/)?.[1]
    if (id) return 'https://www.youtube.com/feeds/videos.xml?channel_id=' + id
    if (u.pathname === '/playlist' && u.searchParams.has('list'))
      return (
        'https://www.youtube.com/feeds/videos.xml?playlist_id=' +
        encodeURIComponent(u.searchParams.get('list')!)
      )
  } else if (/^\/@[\w-]+\/?$/.test(u.pathname)) return u.origin + u.pathname.replace(/\/$/, '') + '.rss'
  return url
}

const duitslandFeed = 'https://duitslandnieuws.nl/feed/'
// Feedly indexes the current publication under its original HTTP identifier.
// Both downloads use HTTPS. Never forward a subscriber's headers to the cache.
const duitslandStream = 'feed/http://duitslandnieuws.nl/feed/'
const duitslandPost = /^https:\/\/duitslandnieuws\.nl\/blog\/\d{4}\/\d{2}\/\d{2}\/[^/?#]+\/?$/

async function cachedDuitslandnieuws(policy?: RequestPolicy): Promise<CheckedFeed> {
  const url = new URL('https://cloud.feedly.com/v3/streams/contents')
  url.searchParams.set('streamId', duitslandStream)
  url.searchParams.set('count', '10')
  const stream = JSON.parse((await download(url.href, {}, 5, policy)).data.toString())
  if (stream.id !== duitslandStream || !Array.isArray(stream.items)) throw Error('Unexpected stream')
  const entries: Entry[] = []
  for (const item of stream.items.slice(0, 10)) {
    const href = web(item?.alternate?.[0]?.href)
    if (
      !duitslandPost.test(href) ||
      item.origin?.streamId !== duitslandStream ||
      !Number.isSafeInteger(item.published) ||
      item.published <= 0 ||
      item.published > Date.now()
    )
      continue
    const title = plain(item.title)
    const summary = feedText(item.summary?.content || '')
    const body = feedText(item.content?.content || '')
    const excerpt = body.text || summary.text
    if (!title || !excerpt) continue
    entries.push({
      title: title.slice(0, 400),
      url: href,
      published: item.published,
      author: plain(item.author).slice(0, 150),
      excerpt: excerpt.slice(0, 12000),
      feedSummary: excerpt !== summary.text ? summary.text.slice(0, 1400) : '',
      image: web(body.image || item.visual?.url || ''),
      media: '',
    })
  }
  if (!entries.length) throw Error('No cached Duitslandnieuws articles')
  return {
    kind: 'RSS',
    name: 'Duitslandnieuws',
    url: duitslandFeed,
    site: 'https://duitslandnieuws.nl/',
    entries,
    via: 'Feedly cache',
    etag: '',
    modified: '',
  }
}

async function duitslandnieuws(
  headers: Record<string, string>,
  policy?: RequestPolicy,
): Promise<CheckedFeed | null> {
  try {
    const page = await download(duitslandFeed, headers, 5, policy)
    if (page.status === 304) return null
    const feed = parseFeed(page.data.toString(), duitslandFeed)
    // The domain has also served unrelated product feeds and HTML error pages.
    const entries = feed.entries.filter((e) => duitslandPost.test(e.url) && !e.undated)
    if (!entries.length) throw Error('No dated Duitslandnieuws articles')
    return {
      ...feed,
      entries,
      etag: page.headers.etag || '',
      modified: page.headers['last-modified'] || '',
    }
  } catch (error) {
    if (
      error instanceof DeferredRequest ||
      (error instanceof HttpError && ![500, 502, 504].includes(error.status))
    )
      throw error
    try {
      return await cachedDuitslandnieuws(policy)
    } catch (fallback) {
      throw Error(
        (error instanceof Error ? error.message : String(error)) + ' · Feedly cache unavailable',
        { cause: fallback },
      )
    }
  }
}

export async function fetchFeed(
  input: string,
  selector = '',
  headers: Record<string, string> = {},
  discover = true,
  policy?: RequestPolicy,
): Promise<CheckedFeed | null> {
  const address = sourceURL(input)
  if (
    !selector &&
    (address === duitslandFeed ||
      (discover && /^https?:\/\/(?:www\.)?duitslandnieuws\.nl\/(?:feed\/?)?$/.test(address)))
  )
    return duitslandnieuws(headers, policy)
  const page = await download(address, headers, 5, policy)
  const { url, data } = page
  const meta = { etag: page.headers.etag || '', modified: page.headers['last-modified'] || '' }
  if (page.status === 304) return null
  const text = data.toString()
  if (/^\/api\/v1\/accounts\/\d+\/statuses$/.test(new URL(url).pathname)) {
    const statuses = JSON.parse(text)
    if (!Array.isArray(statuses)) throw Error('Missing public statuses')
    const entries: Entry[] = []
    for (const status of statuses) {
      const item = status.reblog || status
      const href = web(item.url || item.uri)
      const body = JSDOM.fragment(item.content || '')
      const excerpt = clean(body.textContent || '')
      const attachment = item.media_attachments?.[0]
      const title = item.spoiler_text || excerpt.slice(0, 108) || attachment?.description || 'Media post'
      if (href)
        entries.push({
          title,
          url: href,
          excerpt,
          postLinks: [...postLink(item.card?.url, item.card?.title), ...markupLinks(body)],
          ...timestamp(status.created_at),
          image: web(attachment?.preview_url || ''),
          media: web(attachment?.url || ''),
        })
    }
    return {
      ...meta,
      url,
      entries,
      name: statuses[0]?.account?.acct || new URL(url).hostname,
      site: web(statuses[0]?.account?.url) || new URL(url).origin,
      kind: 'Mastodon',
    }
  }
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 1800))) return { ...parseFeed(text, url), ...meta }
  const document = new JSDOM(text, { url }).window.document
  if (!selector && discover) {
    const channel = text.match(/"channelId"\s*:\s*"(UC[\w-]+)"/)?.[1]
    const feed = document
      .querySelector('link[rel~="alternate"][type*="rss"],link[rel~="alternate"][type*="atom"]')
      ?.getAttribute('href')
    const next = feed
      ? web(feed, url)
      : channel && new URL(url).hostname.endsWith('youtube.com')
        ? sourceURL('youtube.com/channel/' + channel)
        : ''
    if (next && next !== url) {
      try {
        const found: (Feed & typeof meta) | null = await fetchFeed(next, '', {}, false)
        if (found) return found
      } catch {
        /* Broken alternate. Follow the HTML instead. */
      }
    }
  }
  return { ...htmlFeed(document, url, selector), ...meta }
}

export async function extract(input: string) {
  const { data, url } = await download(input)
  const document = new JSDOM(data.toString(), { url }).window.document
  const image = document
    .querySelector('meta[property="og:image"],meta[name="twitter:image"]')
    ?.getAttribute('content')
  const citations = references(document, url).filter(
    (l) => l.kind !== 'Reference' || linkedProfile(l.url, l.label),
  )
  const parsed = new Readability(document, { maxElemsToParse: 50000 }).parse()
  if (!parsed) throw Error('No readable text')
  const fragment = JSDOM.fragment(parsed.content || '')
  const links = [
    ...new Set(
      [...fragment.querySelectorAll('a[href]')]
        .map((a) => web(a.getAttribute('href')!, url))
        .filter(Boolean),
    ),
  ].slice(0, 24)
  const paragraphs = [...fragment.querySelectorAll('p,h2,h3,li,pre,blockquote:not(:has(p))')]
    .map((e) => clean(e.textContent || ''))
    .filter(Boolean)
  const body = paragraphs.length ? paragraphs.join('\n\n') : clean(parsed.textContent || '')
  return {
    citations,
    title: parsed.title || '',
    body: body.slice(0, 65000),
    image: image ? web(image, url) : '',
    links,
  }
}
