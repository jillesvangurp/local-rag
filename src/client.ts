import type { modelSettings } from '../server/models.ts'
import type { browse, info, details, Filter } from '../server/rank.ts'
import type { health } from '../server/ai.ts'
import type { historySettings } from '../server/history.ts'
export type ModelSettings = Awaited<ReturnType<typeof modelSettings>>
export type Library = ReturnType<typeof info> & { ai: Awaited<ReturnType<typeof health>> }
export type Publisher = Library['sources'][number]
export type Page = Awaited<ReturnType<typeof browse>>
export type Card = ReturnType<typeof details>
export type Article = Card & { text: string; extracted: boolean; related: Card[] }
export type History = ReturnType<typeof historySettings>
export type { Filter }
export async function request<T>(url: string, body?: object): Promise<T> {
  const res = await fetch(
    '/api/' + url,
    body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || res.statusText)
  return data
}
export function tool<T>(name: string, args: object = {}) {
  return request<T>('tool/' + name, args)
}
export const newsSections = {
  world: 'World & politics',
  technology: 'Technology',
  local: 'Local',
  other: 'Other news',
}
export const sourceSections = {
  mixed: 'Mixed',
  technology: newsSections.technology,
  world: newsSections.world,
  local: newsSections.local,
  other: newsSections.other,
}
export const types: Record<string, string> = {
  news: 'News',
  opinion: 'Opinion',
  social: 'Social posts',
  article: 'Articles',
  video: 'Videos',
  podcast: 'Podcasts',
}
export const priorityNames = [
  'Automatic',
  'Highlights only',
  'Selective',
  'Regular',
  'High priority',
  'Never miss',
]
export const age = (time: number) => {
  const minutes = Math.floor((Date.now() - time) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + 'm ago'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago'
  if (minutes < 10080) return Math.floor(minutes / 1440) + 'd ago'
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
export function storyAge(s: Pick<Card, 'publication' | 'published'>) {
  if (s.publication === 'pending' || s.publication === 'arrival') return 'Fetched ' + age(s.published)
  if (s.publication === 'date' || s.publication === 'updated') {
    const date = new Date(s.published).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    return s.publication === 'updated' ? 'Updated ' + date : date
  }
  return age(s.published)
}
