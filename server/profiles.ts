import { download, web } from './net.ts'

export type SocialProfile = {
  network: 'Bluesky' | 'Mastodon'
  handle: string
  url: string
}

const domain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i

function profile(network: SocialProfile['network'], value: string): SocialProfile | undefined {
  const account = value.replace(/^@/, '').toLowerCase()
  if (network === 'Bluesky') {
    if (!domain.test(account)) return
    return { network, handle: '@' + account, url: 'https://bsky.app/profile/' + account }
  }
  const match = account.match(/^([\w]+)@([^@]+)$/)
  if (!match || !domain.test(match[2]) || /\.(localhost|local|internal)$/.test(match[2])) return
  return { network, handle: '@' + account, url: 'https://' + match[2] + '/@' + match[1] }
}

export function linkedProfile(input: string, label = '') {
  const url = web(input)
  if (!url) return
  const { hostname, pathname } = new URL(url)
  if (hostname === 'bsky.app') {
    const actor = pathname.match(/^\/profile\/([^/]+)(?:\/post\/[\w.~-]+)?\/?$/)?.[1]
    if (actor) return profile('Bluesky', actor)
  }
  // An /@name path alone could also be YouTube, Medium or a newsletter.
  if (
    !/\bon mastodon$/i.test(label) &&
    !/^(?:mastodon[.-]|mstdn[.-]|social\.)|^(?:fosstodon\.org|hachyderm\.io|infosec\.exchange|mamot\.fr)$/.test(
      hostname,
    )
  )
    return
  const user = pathname.match(/^\/@(\w+)(?:\/\d+)?\/?$/)?.[1]
  if (user) return profile('Mastodon', user + '@' + hostname)
}

function unambiguous(profiles: (SocialProfile | undefined)[]) {
  const distinct = new Map<string, SocialProfile>()
  for (const p of profiles) if (p) distinct.set(p.url, p)
  return [...distinct.values()].filter((p, _, all) =>
    all.every((q) => q === p || q.network !== p.network),
  )
}

export function articleProfiles(name: string, links: { label: string; url: string }[], text: string) {
  const matches: (SocialProfile | undefined)[] = []
  const key = name.toLowerCase()
  for (const { label, url } of links) {
    const account = linkedProfile(url, label)
    if (!account) continue
    if ([key, key + ' on ' + account.network.toLowerCase()].includes(label.toLowerCase()))
      matches.push(account)
  }
  // Require the complete name immediately before an explicit account. A bare
  // @username or a link elsewhere in the story doesn't establish identity.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    '(?<![\\p{L}\\p{N}])' + escaped + '\\s*\\(\\s*(?:(Bluesky|Mastodon)\\s*:?\\s*)?(@[\\w.@-]+)\\s*\\)',
    'giu',
  )
  for (const [, service, handle] of text.matchAll(pattern)) {
    const network = service?.toLowerCase()
    if (network === 'mastodon' || (!network && handle.slice(1).includes('@')))
      matches.push(profile('Mastodon', handle))
    else if (network === 'bluesky' || /\.bsky\.social$/i.test(handle))
      matches.push(profile('Bluesky', handle))
  }
  return unambiguous(matches)
}

type Binding = {
  person: { value: string }
  description?: { value: string }
  bluesky?: { value: string }
  mastodon?: { value: string }
}

export async function findProfiles(name: string, get = download) {
  // Keep people without accounts in the result to detect namesakes. Exclude
  // deprecated statements and handles with an end date.
  const url = new URL('https://query.wikidata.org/sparql')
  url.searchParams.set('format', 'json')
  url.searchParams.set(
    'query',
    `SELECT ?person ?description ?bluesky ?mastodon WHERE {
    { SELECT DISTINCT ?person WHERE {
      ?person rdfs:label ${JSON.stringify(name)}@en ; wdt:P31 wd:Q5 .
    } LIMIT 2 }
    OPTIONAL { ?person schema:description ?description FILTER(lang(?description)="en") }
    OPTIONAL { ?person p:P12361 ?bs . ?bs a wikibase:BestRank ; ps:P12361 ?bluesky .
               FILTER NOT EXISTS { ?bs pq:P582 ?end } }
    OPTIONAL { ?person p:P4033 ?ms . ?ms a wikibase:BestRank ; ps:P4033 ?mastodon .
               FILTER NOT EXISTS { ?ms pq:P582 ?end } }
  }`,
  )
  const response = await get(url.href, { Accept: 'application/sparql-results+json' }, 0)
  const rows: Binding[] = JSON.parse(response.data.toString()).results.bindings
  if (new Set(rows.map((row) => row.person.value)).size !== 1) return { profiles: [] }
  const profiles = unambiguous(
    rows.flatMap((row) => [
      profile('Bluesky', row.bluesky?.value || ''),
      profile('Mastodon', row.mastodon?.value || ''),
    ]),
  )
  return { profiles, description: rows[0].description?.value }
}
