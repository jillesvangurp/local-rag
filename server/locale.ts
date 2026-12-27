import { franc } from 'franc-min'
import langs from 'langs'
import countries from 'world-countries'
import { z } from 'zod'

export const defaultLocale = 'en-US'
const languages = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' })
const regions = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' })

// Normalize feed spellings like en_GB and keep optional scripts such as Hant.
export function localeTag(input: string) {
  const tag = input.trim().replaceAll('_', '-')
  if (!/^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i.test(tag)) return
  try {
    const locale = new Intl.Locale(tag)
    if (!locale.language || !languages.of(locale.language)) return
    if (locale.region && !regions.of(locale.region)) return
    return locale.baseName
  } catch {
    return
  }
}

export const sourceLocale = z.string().refine((value) => {
  const tag = localeTag(value)
  return tag && new Intl.Locale(tag).region
}, 'Enter a language and region, e.g. en-GB, de-DE or nl-NL.')
export const languageFilter = z
  .string()
  .regex(/^[a-z]{2,3}$/i)
  .refine((value) => !!localeTag(value))
export const localeFilter = z
  .union([sourceLocale, languageFilter])
  .describe('Source language (en) or exact source locale (en-GB).')

export function matchesLocale(locale: string, filter?: string) {
  return !filter || locale === filter || locale.startsWith(filter + '-')
}

type Sample = { title: string; excerpt: string }
type Publisher = { url: string; newsroom?: string | null; newsroom_override?: string | null }

// Decide once per subscription. Later posts in another language must not move the feed.
export function detectLocale(source: Publisher, entries: Sample[], declaration = '') {
  const url = URL.parse(source.url)
  const tag = localeTag(declaration) || localeTag(url?.searchParams.get('hl') || '')
  if (tag && new Intl.Locale(tag).region) return tag
  const text = entries
    .slice(0, 20)
    .map(({ title, excerpt }) =>
      (excerpt?.startsWith(title) ? excerpt : title + ' ' + (excerpt || '')).slice(0, 400),
    )
    .join(' ')
    .replace(/https?:\S+|[#@]\S+/g, '')
    .trim()
  const language = tag || langs.where('3', franc(text, { minLength: 60 }))?.['1'] || 'en'
  const country = source.newsroom_override || source.newsroom
  const region =
    countries.find((c) => c.name.common === country)?.cca2 ||
    (url?.hostname.endsWith('.uk') ? 'GB' : new Intl.Locale(language).maximize().region)
  return language + '-' + (region || 'ZZ')
}
