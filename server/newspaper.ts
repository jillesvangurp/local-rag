import { day } from './db.ts'
import { browse, current } from './rank.ts'

// Rank within sections so a high-volume world feed cannot crowd a small local
// beat out of the candidate list. Keep the publisher's original headline.
export async function newspaper(minPriority = 1) {
  const { localAreas } = current()
  const generated = Date.now()
  const since = generated - 4 * day
  const [news, tech, articles, ...local] = await Promise.all([
    browse({ section: 'general', since, minPriority, limit: 40 }),
    browse({ section: 'technology', since, minPriority, limit: 20 }),
    browse({ category: 'article', since: generated - 7 * day, minPriority, limit: 12 }),
    ...localAreas.map((a) => browse({ area: a.name, since, minPriority, limit: 16 })),
  ])
  type Headline = (typeof news.stories)[number]
  const used = new Set<number>()
  const take = (rows: Headline[], limit: number) => {
    const selected: Headline[] = []
    for (const story of rows) {
      if (used.has(story.thread)) continue
      used.add(story.thread)
      selected.push(story)
      if (selected.length === limit) break
    }
    return selected
  }
  const general = news.stories
  const front = take(general, Math.min(10, Math.ceil(general.length * 0.6)))
  const page2 = take(articles.stories, 9)
  const sections = localAreas.map(({ name }) => ({ name, stories: [] as Headline[] }))
  // Rotate through areas so overlapping beats get a chance at a lead each.
  for (let i = 0; i < 8; i++)
    for (const [j, section] of sections.entries()) section.stories.push(...take(local[j].stories, 1))
  const technology = take(tech.stories, 12)
  const world = take(
    general.filter((s) => s.coverage?.section === 'world'),
    12,
  )
  const other = take(
    general.filter((s) => s.coverage?.section === 'other'),
    18,
  )
  return { generated, front, page2, local: sections, world, technology, other }
}
