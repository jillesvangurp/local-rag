import { web } from './net.ts'

export type PostLink = { url: string; title: string }

export function postLink(value: unknown, title?: unknown): PostLink[] {
  const url = typeof value === 'string' && web(value)
  if (!url || url.length > 4096) return []
  const { hostname, pathname } = new URL(url)
  if (
    hostname === 'bsky.app' ||
    hostname === 'cdn.bsky.app' ||
    /^\/@[^/]+(?:\/\d+)?\/?$/.test(pathname) ||
    /^\/users\/[^/]+\/statuses\/\d+/.test(pathname)
  )
    return []
  const label = typeof title === 'string' ? title.trim().replace(/\s+/g, ' ').slice(0, 250) : ''
  return [{ url, title: /^(https?:\/\/|www\.)/i.test(label) ? '' : label }]
}

export function textLinks(text: string) {
  return Array.from(text.matchAll(/https?:\/\/[^\s<>"“”‘’\[\]]+/gi)).flatMap(([raw]) => {
    let url = raw.replace(/[.,!?:;'。，]+$/u, '')
    if (url.endsWith('…') || raw.endsWith('...')) return []
    if (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1)
    return postLink(url)
  })
}

// Read actual anchor destinations before the feed gets flattened. Mastodon
// abbreviates visible URLs and inserts extra spans inside the anchors.
export function markupLinks(body: DocumentFragment) {
  const links: PostLink[] = []
  for (const a of body.querySelectorAll('a[href]')) {
    if (!a.matches('.mention,.hashtag,[rel~="tag"]'))
      links.push(...postLink(a.getAttribute('href'), a.textContent))
    a.replaceWith(' ')
  }
  return [...links, ...textLinks(body.textContent || '')].slice(0, 50)
}

// Keep the originally shared, cleaned URL for navigation. Only the grouping
// key ignores protocol, www, query order and a trailing slash.
export function linkKey(url: string) {
  const u = new URL(url)
  const host = u.hostname.replace(/^www\./, '')
  if (host === 'youtu.be' || (host === 'youtube.com' && u.pathname === '/watch')) {
    const video = host === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v')
    if (video && /^[\w-]+$/.test(video)) return 'youtube.com/watch?v=' + video
  }
  if (host.endsWith('.substack.com') && u.pathname.startsWith('/p/')) {
    u.searchParams.delete('r')
    u.searchParams.delete('showWelcomeOnShare')
  }
  u.searchParams.sort()
  return host + u.pathname.replace(/\/$/, '') + u.search
}
