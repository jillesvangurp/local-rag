import { all, day, run } from './db.ts'
import { isYouTubeShort } from './feeds.ts'
import { linkKey, textLinks, type PostLink } from './post-links.ts'
import { sharedTag } from './tags.ts'

type Account = { id: number; name: string; kind: string; site: string; dailyLimit: number }
type Post = {
  source: number
  url: string
  published: number
  excerpt: string
  feed_links: string | null
  bsky_links: string | null
}
type Share = Pick<Account, 'id' | 'name' | 'kind'> & { post: string; published: number }
type Row = PostLink & { published: number; excerpt: string; sources: Share[]; tags: string[] }

const profiles = "active=1 and kind in ('Mastodon','Bluesky')"
export function setSharedLimit({ id, dailyLimit }: { id: number; dailyLimit: number }) {
  if (!run('update sources set shared_limit=? where id=? and ' + profiles, dailyLimit, id).changes)
    throw Error('Choose a followed Mastodon or Bluesky account')
  return { id, dailyLimit }
}

function destinations(post: Post) {
  const links: PostLink[] = post.bsky_links ? JSON.parse(post.bsky_links) : []
  // Older imports stored only the visible caption.
  links.push(...(post.feed_links ? JSON.parse(post.feed_links) : textLinks(post.excerpt)))
  const distinct = new Map<string, PostLink>()
  for (const link of links) {
    if (link.url === post.url || isYouTubeShort(link.url)) continue
    const key = linkKey(link.url)
    if (!distinct.get(key)?.title) distinct.set(key, link)
  }
  return distinct
}

export function sharedLinks({
  days = 7,
  source,
  multiple = false,
  offset = 0,
  limit = 50,
}: {
  days?: number
  source?: number
  multiple?: boolean
  offset?: number
  limit?: number
} = {}) {
  const accounts = all<Account>(
    'select id,name,kind,site,shared_limit dailyLimit from sources where ' +
      profiles +
      ' order by name collate nocase,id',
  ).map((a) => ({ ...a, count: 0 }))
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const now = Date.now()
  const posts = all<Post>(
    `select source,url,published,excerpt,feed_links,bsky_links from readable
     where published between ? and ? and source in (select id from sources where ${profiles})
     order by published desc,id desc`,
    now - days * day,
    now,
  )
  const groups = new Map<string, Row>()
  const seen = new Map<number, Set<string>>()
  const budgets = new Map<string, number>()
  for (const post of posts) {
    const account = byId.get(post.source)!
    const { id, name, kind, dailyLimit } = account
    const keys = seen.get(id) ?? new Set<string>()
    seen.set(id, keys)
    const date = id + '/' + new Date(post.published).toDateString()
    for (const [key, link] of destinations(post)) {
      if (keys.has(key)) continue
      keys.add(key)
      account.count++
      if (!dailyLimit) continue
      const used = budgets.get(date) || 0
      budgets.set(date, used + 1)
      // A capped account still gets credit when another account surfaces
      // the same link. Its over-budget shares cannot bump the link.
      const row: Row = groups.get(key) ?? {
        ...link,
        published: 0,
        excerpt: '',
        tags: [sharedTag],
        sources: [],
      }
      if (!row.title && link.title) row.title = link.title
      row.sources.push({ id, name, kind, post: post.url, published: post.published })
      if (!row.published && (dailyLimit < 0 || used < dailyLimit)) {
        row.published = post.published
        row.url = link.url
        row.excerpt = post.excerpt
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 320)
      }
      groups.set(key, row)
    }
  }
  const rows = [...groups.values()]
    .filter(
      (row) =>
        row.published &&
        (!multiple || row.sources.length > 1) &&
        (!source || row.sources.some((a) => a.id === source)),
    )
    .sort((a, b) => b.published - a.published)
  return { accounts, total: rows.length, links: rows.slice(offset, offset + limit) }
}
