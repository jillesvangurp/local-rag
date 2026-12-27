// Plain strings still match either origin, including saved filters and old clients.
export const tagTypes = ['keyword', 'source', 'publisher', 'language', 'locale', 'length'] as const
export type TagType = (typeof tagTypes)[number]
export type TypedTag = { type: TagType; value: string }
export type Tag = string | TypedTag
export type TagGroups = Record<TagType, string[]>
export const lengthNames = { long: 'Long form', short: 'Short form', unknown: 'Length unknown' }

export function sourceLanguage(locale: string) {
  return locale.split('-')[0]
}

export function tagName(tag: Tag) {
  return typeof tag === 'string' ? tag : tag.value
}
