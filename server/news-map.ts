import { day, run, source } from './db.ts'
import { current } from './rank.ts'
import { isShared } from './tags.ts'
import { locate, resolver, type Location } from './locations.ts'

export function setNewsroom(id: number, place: string | null) {
  if (!source(id)) throw Error('Unknown source')
  if (place && !locate(place))
    throw Error('Unknown or ambiguous place. Try a city and country in English.')
  run('update sources set newsroom_override=? where id=?', place, id)
  return { id, place }
}

export function newsMap(minPriority = 1) {
  const { items, publishers, localAreas } = current()
  const { followed, resolve, fromTitle } = resolver(localAreas)
  const generated = Date.now()
  const newsrooms = [...publishers.values()]
    .filter((p) => p.active && p.shelf === 'News')
    .map((p) => {
      const manual = p.newsroom_override !== null
      const name = p.newsroom_override ?? p.newsroom ?? ''
      const point = locate(name)
      return {
        id: p.id,
        name: p.name,
        manual,
        location: name,
        point: manual || point?.level === 'country' ? point : undefined,
      }
    })
  const bases = new Map(newsrooms.map((p) => [p.id, p]))
  const stories = items
    .filter(
      (s) =>
        s.type === 'news' &&
        !isShared(s) &&
        s.publisher.active &&
        !s.skipped &&
        !s.muted &&
        s.vote >= 0 &&
        s.publisher.priority >= minPriority &&
        s.published > generated - 7 * day &&
        s.published <= generated,
    )
    .map((s) => {
      const geo = JSON.parse(s.geography) as { eventLocation?: string } | null
      const base = bases.get(s.source)
      let event: Location | undefined
      let via = 'Feed coordinates'
      if (s.coordinates) {
        const [lat, lng] = s.coordinates.split(',').map(Number)
        event = { name: lat.toFixed(3) + ', ' + lng.toFixed(3), lat, lng, level: 'point' }
      } else {
        via = 'AI estimate'
        if (geo?.eventLocation) event = resolve(geo.eventLocation)
        if (!event && geo?.eventLocation !== '') {
          via = 'Headline estimate'
          event = fromTitle(s.title)
        }
      }
      const affected = new Map<string, Location>()
      for (const n of s.coverage?.places ?? []) {
        const point = resolve(n)
        if (point) affected.set(point.name, point)
      }
      return {
        id: s.id,
        title: s.title,
        source: s.source,
        name: s.publisher.name,
        published: s.published,
        publication: s.publication,
        read: !!(s.seen || s.visited),
        tags: JSON.parse(s.tags) as string[],
        event: event ? [event] : [],
        affected: [...affected.values()],
        publisher: base?.point ? [base.point] : [],
        via: {
          event: via,
          affected: 'AI estimate',
          publisher: base?.manual ? 'Manual location' : 'AI estimate',
        },
      }
    })
  return { generated, stories, followed, newsrooms }
}
