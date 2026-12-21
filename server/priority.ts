import type { Source, Story } from './db.ts'

type Evidence = { sample: number; opened: number; positive: number; negative: number }

// Consider at most the latest 60 published items per source. Skipping and
// Firefox non-matches are not explicit negative feedback.
export function evidence(rows: Story[]) {
  const counts = new Map<number, Evidence>()
  for (const s of rows) {
    const c = counts.get(s.source) ?? { sample: 0, opened: 0, positive: 0, negative: 0 }
    if (c.sample >= 60) continue
    c.sample++
    if (s.seen || s.visited) c.opened++
    if (s.vote > 0 || s.saved) c.positive++
    if (s.vote < 0) c.negative++
    counts.set(s.source, c)
  }
  return counts
}

export function classify(source: Source, stats?: Evidence) {
  const { opened = 0, positive = 0, negative = 0, sample = 0 } = stats ?? {}
  const social = ['Bluesky', 'Mastodon'].includes(source.kind)
  const video = source.kind === 'YouTube'
  let level = 3
  let reason = 'Limited reading history'
  if (source.hint) {
    level = source.hint
    reason = source.basis
  } else if (source.mode === 'always') {
    level = 4
    reason = 'Previously protected author'
  } else if (social) {
    level = opened ? 3 : 2
    reason = opened ? 'Visited social posts' : 'Short-lived social feed'
  } else if (video) {
    if (sample >= 8 && opened / sample < 0.15) {
      level = 2
      reason = 'Occasional video visits'
    }
  } else if (source.mode === 'digest' || source.volume >= 8) {
    level = 2
    reason = 'High publishing frequency'
  } else if (source.volume > 0 && source.volume <= 1) {
    level = 4
    reason = 'Occasional publisher'
  }
  if ((opened >= 3 && opened / sample >= 0.4) || (opened >= 10 && opened / sample >= 0.2)) {
    level = 4
    reason = 'Frequent visits'
  } else if (opened >= 3 && level === 2) {
    level = 3
    reason = 'Recurring visits'
  }
  const net = positive - negative
  if (net !== 0) {
    level += Math.sign(net) * (Math.abs(net) >= 4 ? 2 : 1)
    reason = net > 0 ? 'Likes and saves' : 'Negative feedback'
  }
  const autoPriority = Math.max(1, Math.min(4, level))
  const priority = source.manual_priority ?? autoPriority
  return {
    priority,
    autoPriority,
    manual: source.manual_priority !== null,
    explanation: reason + (sample ? ' · ' + opened + ' of ' + sample + ' opened' : ''),
  }
}
