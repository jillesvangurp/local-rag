import type { Filter } from './rank.ts'

type Range = NonNullable<Filter['publicationRange']>

// Use the same clock for the query, histogram and slider handles.
export function publicationBounds(range: Range, now: number) {
  return {
    from: range.fromAgoMs === undefined ? range.from : now - range.fromAgoMs,
    until: range.untilAgoMs === undefined ? range.until : now - range.untilAgoMs,
  }
}

export function rollingRange({ from, until }: Range, now: number) {
  return {
    fromAgoMs: from === undefined ? undefined : now - from,
    untilAgoMs: until === undefined ? undefined : now - until,
  }
}

// A histogram bar fixes the chart dates. Once the slider narrows that bar,
// save the effective interval so the original zoom cannot pin the query.
export function savedPublication<T extends Filter>(filter: T, now: number): T {
  const { publicationRange, since, before } = filter
  if (!publicationRange) return filter
  if (
    publicationRange.from === undefined &&
    publicationRange.until === undefined &&
    since === undefined &&
    before === undefined
  )
    return filter
  const { from, until } = publicationBounds(publicationRange, now)
  return {
    ...filter,
    since: undefined,
    before: undefined,
    publicationRange: rollingRange(
      {
        from: from !== undefined && since !== undefined ? Math.max(from, since) : (from ?? since),
        until: until !== undefined && before !== undefined ? Math.min(until, before) : (until ?? before),
      },
      now,
    ),
  }
}

export function resolvePublication<T extends Filter>(filter: T, now: number): T {
  const { publishedHours, publicationRange } = filter
  if (publishedHours)
    filter = { ...filter, since: now - publishedHours * 3600000, publishedHours: undefined }
  if (publicationRange)
    filter = { ...filter, publicationRange: publicationBounds(publicationRange, now) }
  return filter
}
