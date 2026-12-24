import { download, web } from './net.ts'
import { postLink, type PostLink } from './post-links.ts'

export type PostImage = { fullsize: string; thumb: string; alt: string }

export function postUri(feed: string, url: string, guid?: string) {
  const key = url.match(/^https:\/\/bsky\.app\/profile\/[^/]+\/post\/([\w.~-]+)\/?$/)?.[1]
  if (!key) return
  const did = feed.match(/^https:\/\/bsky\.app\/profile\/(did:[\w.:%-]+)\/rss/)?.[1]
  if (did) return 'at://' + did + '/app.bsky.feed.post/' + key
  const author = guid?.match(/^at:\/\/(did:[\w.:%-]+)\/app\.bsky\.feed\.post\/[\w.~-]+$/)?.[1]
  if (author && guid?.endsWith('/' + key)) return guid
}

function cdn(value: unknown) {
  const url = typeof value === 'string' && web(value)
  return url && url.startsWith('https://cdn.bsky.app/img/') ? url : ''
}

type Embed = {
  $type?: string
  media?: Embed
  images?: Partial<PostImage>[]
  external?: { uri?: string; title?: string }
}

function images(media?: Embed): PostImage[] {
  if (!Array.isArray(media?.images)) return []
  return media.images.slice(0, 4).flatMap((image) => {
    const thumb = cdn(image?.thumb)
    const fullsize = cdn(image?.fullsize) || thumb
    const alt = typeof image?.alt === 'string' ? image.alt : ''
    return fullsize ? [{ fullsize, thumb: thumb || fullsize, alt }] : []
  })
}

type Facet = { features?: { $type?: string; uri?: string }[] }
function attachments(embed?: Embed, facets?: Facet[]) {
  // Use only the author's own media and links, not a quoted post's attachments.
  const media = embed?.$type === 'app.bsky.embed.recordWithMedia#view' ? embed.media : embed
  const links = postLink(media?.external?.uri, media?.external?.title)
  if (Array.isArray(facets))
    for (const facet of facets)
      if (Array.isArray(facet?.features))
        for (const feature of facet.features)
          if (feature?.$type === 'app.bsky.richtext.facet#link') links.push(...postLink(feature.uri))
  return { images: images(media), links }
}

export async function postAttachments(uris: string[], get = download) {
  const result = new Map<string, { images: PostImage[]; links: PostLink[] }>()
  for (let i = 0; i < uris.length; i += 25) {
    const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts')
    const batch = uris.slice(i, i + 25)
    for (const uri of batch) url.searchParams.append('uris', uri)
    try {
      const { posts } = JSON.parse((await get(url.href)).data.toString())
      for (const post of posts)
        if (batch.includes(post?.uri)) result.set(post.uri, attachments(post.embed, post.record?.facets))
    } catch {
      // Keep RSS available and retry unresolved posts on the next refresh.
      break
    }
  }
  return result
}

export function gallery(json: string | null): PostImage[] {
  return json ? JSON.parse(json) : []
}
