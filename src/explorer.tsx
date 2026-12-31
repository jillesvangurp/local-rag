import { publicationBounds, rollingRange } from '../server/publication-range.ts'
import { useId, useState, useRef } from 'react'
import { ChartNoAxesColumn, ChevronDown, Eye, EyeOff, RotateCcw } from 'lucide-react'
import { browseMode } from '../server/browse-mode.ts'
import type { Filter, Page, Library } from './client.ts'
import { LocaleFilter, localeSelection, TagFilter, changeTag, tagLabel } from './controls.tsx'
import './explore.css'

const hour = 3600000
const short = (t: number, days: boolean) =>
  new Date(t).toLocaleString(
    undefined,
    days ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit' },
  )
export const stamp = (t: number) =>
  new Date(t).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export function Timeline({
  values,
  start,
  step,
  end,
  selected,
  range,
  select,
  unit,
}: {
  values: number[]
  start: number
  step: number
  end: number
  selected?: number
  range?: Filter['publicationRange']
  select: (i: number) => void
  unit: string
}) {
  const max = Math.max(1, ...values)
  const [hover, set] = useState<number>()
  const binLabel = (i: number) =>
    stamp(start + i * step) + ' – ' + stamp(Math.min(end, start + (i + 1) * step))
  const detail = (i: number) => binLabel(i) + ' · ' + values[i].toLocaleString() + ' ' + unit
  // The exclusive upper bound includes the current millisecond.
  const days = end - start > 24 * hour + 1
  const active = hover ?? selected
  return (
    <div className="plot">
      <div className="plot-bars" onMouseLeave={() => set(undefined)}>
        {values.map((n, i) => (
          <button
            key={i}
            className={
              start + (i + 1) * step <= (range?.from ?? start) ||
              start + i * step >= (range?.until ?? end)
                ? 'outside-range'
                : undefined
            }
            aria-label={detail(i)}
            aria-pressed={i === selected}
            disabled={!n}
            onClick={() => select(i)}
            onMouseEnter={() => set(i)}
            onFocus={() => set(i)}
            onBlur={() => set(undefined)}
          >
            <i style={{ height: (n / max) * 100 + '%' }} />
          </button>
        ))}
      </div>
      <div className="plot-axis">
        {active !== undefined && values[active] !== undefined ? (
          <b>{detail(active)}</b>
        ) : (
          <>
            <span>{short(start, days)}</span>
            <span>{short((start + end) / 2, days)}</span>
            <span>{short(end, days)}</span>
          </>
        )}
      </div>
    </div>
  )
}

const periods = [
  [24, '24h'],
  [168, '7d'],
  [720, '30d'],
  [0, 'All time'],
] as const
function periodLabel(hours: number) {
  return periods.find(([value]) => value === hours)?.[1] ?? hours + 'h'
}

function relativeTime(ms: number) {
  if (!ms) return 'Now'
  const seconds = Math.max(1, Math.round(Math.abs(ms) / 1000))
  const minutes = seconds < 3600 ? Math.floor(seconds / 60) : Math.round(seconds / 60)
  const duration = [
    minutes >= 1440 && Math.floor(minutes / 1440) + 'd',
    minutes % 1440 >= 60 && Math.floor((minutes % 1440) / 60) + 'h',
    minutes % 60 && (minutes % 60) + 'm',
    seconds < 3600 && seconds % 60 && (seconds % 60) + 's',
  ]
    .filter(Boolean)
    .join(' ')
  return ms > 0 ? duration + ' ago' : 'In ' + duration
}

export function publicationLabel(filter: Filter, showPreset = false) {
  const { publishedHours, publicationRange, since, before } = filter
  const preset = publishedHours && periodLabel(publishedHours)
  const { fromAgoMs, untilAgoMs, from = since, until = before } = publicationRange ?? {}
  if (fromAgoMs === undefined && untilAgoMs === undefined && from === undefined && until === undefined)
    return preset ? 'Past ' + preset : 'All time'
  const fixed = (time: number) => new Date(time).toLocaleString()
  function edge(age: number | undefined, date: number | undefined, fallback: string) {
    if (age !== undefined) return relativeTime(age)
    return date === undefined ? fallback : fixed(date)
  }
  const start = edge(fromAgoMs, from, preset ? preset + ' ago' : 'Oldest')
  const end = edge(untilAgoMs, until, 'Now')
  const context = showPreset && preset && fromAgoMs !== undefined ? ' (' + preset + ' preset)' : ''
  return start + ' – ' + end + context
}

type Bounds = NonNullable<Filter['publicationRange']>
function PublishedRange({
  facets,
  filter,
  change,
}: {
  facets: NonNullable<Page['facets']>
  filter: Filter
  change: (filter: Filter) => void
}) {
  const { start, end, step } = facets
  const selectionId = useId()
  const [draft, setDraft] = useState<Bounds>()
  const applied = publicationBounds(filter.publicationRange ?? {}, facets.now)
  const range = draft ?? applied
  const low = range.from ?? start
  const high = range.until ?? end
  const span = end - start
  const fraction = (time: number) => (time - start) / span
  const left = useRef<HTMLInputElement>(null)
  const right = useRef<HTMLInputElement>(null)
  const drag = useRef<{ side: 'from' | 'until'; offset: number }>(undefined)
  const tick = Math.max(1, Math.min(hour * 6, Math.round(span / 288)))
  const oldest = range.from === undefined && !filter.publishedHours && filter.since === undefined
  const throughNow = range.until === undefined && filter.before === undefined
  const lower = oldest ? 'Oldest' : stamp(low)
  const upper = throughNow ? 'Now' : stamp(high)
  const fixedDates = filter.since !== undefined || filter.before !== undefined
  const selection = fixedDates
    ? 'Fixed dates'
    : publicationLabel({
        publishedHours: filter.publishedHours,
        publicationRange: rollingRange(range, facets.now),
      })
  function move(side: 'from' | 'until', time: number) {
    const next = { ...range }
    if (side === 'from')
      next.from = time <= start ? undefined : Math.max(start, Math.min(high - tick, time))
    else next.until = time >= end ? undefined : Math.min(end, Math.max(low + tick, time))
    return next
  }
  function commit(next: Bounds) {
    setDraft(undefined)
    if (next.from !== applied.from || next.until !== applied.until)
      change({
        publicationRange:
          next.from === undefined && next.until === undefined
            ? undefined
            : filter.since || filter.before
              ? next
              : rollingRange(next, facets.now),
      })
  }
  // The handles have separate hit areas even for a very narrow time window.
  function pointer(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const width = rect.width - 32
    const x = e.clientX - rect.left
    if (!drag.current) {
      const a = 8 + width * fraction(low)
      const b = 24 + width * fraction(high)
      const first = x < (a + b) / 2
      const offset = x - (first ? a : b)
      drag.current = { side: first ? 'from' : 'until', offset: Math.abs(offset) <= 8 ? offset : 0 }
      e.currentTarget.setPointerCapture(e.pointerId)
      const input = first ? left : right
      input.current?.focus({ preventScroll: true })
    }
    const { side, offset } = drag.current
    const ratio = (x - offset - (side === 'from' ? 8 : 24)) / width
    return move(side, Math.round(start + span * ratio))
  }
  return (
    <>
      <Timeline
        {...facets}
        unit="stories"
        values={facets.timeline}
        range={range}
        select={(i) =>
          change({
            publishedHours: undefined,
            publicationRange: undefined,
            since: start + i * step,
            before: Math.min(end, start + (i + 1) * step),
          })
        }
      />
      <div
        className="time-range"
        role="group"
        aria-label="Publication time"
        onPointerDown={(e) => {
          if (e.button === 0 && e.isPrimary) setDraft(pointer(e))
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setDraft(pointer(e))
        }}
        onPointerUp={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          commit(pointer(e))
          drag.current = undefined
        }}
        onLostPointerCapture={() => {
          drag.current = undefined
          setDraft(undefined)
        }}
      >
        <div className="time-track">
          <i style={{ left: fraction(low) * 100 + '%', right: (1 - fraction(high)) * 100 + '%' }} />
        </div>
        {(['from', 'until'] as const).map((side) => {
          const first = side === 'from'
          const value = first ? low : high
          return (
            <input
              key={side}
              ref={first ? left : right}
              type="range"
              aria-label={first ? 'Minimum publication time' : 'Maximum publication time'}
              aria-valuetext={first ? lower : upper}
              aria-describedby={selectionId}
              min={start}
              max={end}
              value={value}
              onChange={(e) => commit(move(side, +e.target.value))}
              onKeyDown={(e) => {
                const delta = {
                  ArrowLeft: -1,
                  ArrowDown: -1,
                  ArrowRight: 1,
                  ArrowUp: 1,
                  PageDown: -10,
                  PageUp: 10,
                }[e.key]
                if (delta) {
                  e.preventDefault()
                  commit(move(side, value + tick * delta))
                }
              }}
            />
          )
        })}
      </div>
      <div className="time-labels">
        <span>{lower}</span>
        <strong id={selectionId}>{selection}</strong>
        <span>{throughNow && !oldest ? stamp(facets.now) : upper}</span>
      </div>
    </>
  )
}

const levels = ['avoid', 'skim', 'read', 'lead'] as const
const labels = { avoid: 'Low interest', skim: 'Skim', read: 'Read', lead: 'Read first' }
const thresholds = ['All', 'Skim or higher', 'Read or higher', 'Read first']

export function storyPriorityLabel(filter: Filter, draft?: number) {
  if (draft === undefined && filter.readPriority) return labels[filter.readPriority] + ' only'
  return thresholds[draft ?? levels.indexOf(filter.minReadPriority ?? 'avoid')]
}

export function StoryExplorer({
  saveQuery,
  library,
  exploreAll,
  facets,
  filter,
  go,
  loading,
  archive = false,
}: {
  library?: Library
  exploreAll?: () => void
  facets: Page['facets']
  filter: Filter
  go: (filter: Filter) => void
  loading: boolean
  saveQuery: () => void
  archive?: boolean
}) {
  const sources = library?.sources ?? []
  const storageKey = 'explore'
  const [open, expand] = useState(() => {
    const saved = localStorage.getItem(storageKey) ?? localStorage.getItem('readerExplore')
    return saved ? saved === 'open' : !archive
  })
  const [draft, setDraft] = useState<number>()
  const dragging = useRef(false)
  const minimum = draft ?? levels.indexOf(filter.readPriority ?? filter.minReadPriority ?? 'avoid')
  const exact = draft === undefined ? filter.readPriority : undefined
  const priorityLabel = storyPriorityLabel(filter, draft)
  const hidden = browseMode(filter).hideRead
  const sourceList = !!(filter.source || filter.shelf)
  const change = (f: Filter) => go({ ...filter, ...f })
  const within = (hours: number) => {
    change({
      publishedHours: hours || undefined,
      since: undefined,
      before: undefined,
      publicationRange: undefined,
    })
  }
  const customDates =
    filter.publicationRange || filter.since !== undefined || filter.before !== undefined
  const windowHours = customDates ? undefined : filter.publishedHours || 0
  const summary = customDates || filter.publishedHours ? publicationLabel(filter) : ''
  function reset() {
    const { view, source, shelf, query, topic, area, thread } = filter
    go({
      view,
      source,
      shelf,
      query,
      topic,
      area,
      thread,
      category: area || (!archive && shelf === 'News') ? 'news' : undefined,
      section: area ? 'local' : undefined,
      unread: (!archive && sourceList) || undefined,
      minPriority: view === 'quiet' ? filter.minPriority : 1,
    })
  }
  const counts = facets?.readingDistribution ?? facets?.reading ?? {}
  const peak = Math.max(1, ...Object.values(counts))
  function setMinimum(value: number) {
    setDraft(undefined)
    change({ minReadPriority: value ? levels[value] : undefined, readPriority: undefined })
  }
  return (
    <section className="explorer" aria-label="Story explorer">
      <div className="explore-heading">
        <button
          aria-expanded={open}
          onClick={() => {
            expand(!open)
            localStorage.setItem(storageKey, open ? 'closed' : 'open')
          }}
        >
          <ChartNoAxesColumn /> Explore <ChevronDown />
        </button>
        <span>
          {loading
            ? 'Updating…'
            : (facets?.total ?? 0).toLocaleString() + (facets?.total === 1 ? ' story' : ' stories')}
        </span>
        <LocaleFilter
          sources={sources}
          value={filter.locale}
          change={(locale) =>
            locale ? go(changeTag(filter, localeSelection(locale), 'include')) : change({ locale })
          }
        />
        <button
          className={hidden ? 'hide-read active' : 'hide-read'}
          onClick={() =>
            change({
              hideRead: !hidden,
              unread: !archive && !hidden && sourceList && !filter.resume ? true : undefined,
            })
          }
        >
          {hidden ? <Eye /> : <EyeOff />}
          {hidden ? 'Show read' : 'Hide read'}
        </button>
        <button className="clear" onClick={saveQuery}>
          Save query
        </button>
        {exploreAll && (
          <button className="clear" onClick={exploreAll}>
            Explore all stories
          </button>
        )}
        <button className="clear" onClick={reset}>
          <RotateCcw />
          Reset all
        </button>
      </div>
      {open && (
        <>
          <div className="explore-charts">
            <div>
              <div className="chart-head">
                <h3>Published</h3>
                {customDates && (
                  <button className="clear" onClick={() => within(0)}>
                    Clear dates
                  </button>
                )}
                <div className="segments">
                  {periods.map(([hours, label]) => (
                    <button
                      key={hours}
                      aria-pressed={hours === windowHours}
                      onClick={() => within(hours)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {facets && <PublishedRange facets={facets} filter={filter} change={change} />}
            </div>
            <div>
              <div className="chart-head">
                <h3>Story priority</h3>
                {exact ? (
                  <button className="clear" onClick={() => setMinimum(0)}>
                    {priorityLabel} ×
                  </button>
                ) : (
                  <b>{priorityLabel}</b>
                )}
              </div>
              <div className="priority-bars" role="group" aria-label="Select a single story priority">
                {levels.map((key, index) => {
                  const count = counts[key] || 0
                  const label = labels[key]
                  return (
                    <button
                      key={key}
                      className={(exact ? key !== exact : index < minimum) ? 'outside-range' : undefined}
                      title={label + ' only · ' + count.toLocaleString()}
                      aria-label={label + ' only'}
                      aria-description={count.toLocaleString() + (count === 1 ? ' story' : ' stories')}
                      aria-pressed={key === exact}
                      onClick={() =>
                        change({
                          readPriority: key === exact ? undefined : key,
                          minReadPriority: undefined,
                        })
                      }
                    >
                      <i style={{ height: (100 * count) / peak + '%' }} />
                      <span>
                        {['Low', 'Skim', 'Read', 'First'][index]}
                        <small>{count.toLocaleString()}</small>
                      </span>
                    </button>
                  )
                })}
              </div>
              <input
                className={exact ? 'priority-range exact' : 'priority-range'}
                type="range"
                min="0"
                max={levels.length - 1}
                aria-label="Minimum story priority"
                aria-valuetext={priorityLabel}
                value={minimum}
                style={
                  { '--cutoff': (minimum / (levels.length - 1)) * 100 + '%' } as React.CSSProperties
                }
                onPointerDown={() => {
                  dragging.current = true
                }}
                onChange={(e) => {
                  if (dragging.current) setDraft(+e.target.value)
                  else setMinimum(+e.target.value)
                }}
                onPointerUp={(e) => {
                  dragging.current = false
                  setMinimum(+e.currentTarget.value)
                }}
                onPointerCancel={() => {
                  dragging.current = false
                  setDraft(undefined)
                }}
              />
            </div>
          </div>
          {library && (
            <TagFilter
              aggregate
              filter={filter}
              library={library}
              tags={facets?.tagCounts || []}
              go={go}
            />
          )}
        </>
      )}
      {!open && (
        <small>
          {[
            summary,
            (exact || minimum > 0) && priorityLabel,
            ...(filter.tags?.map((t) => tagLabel(t, sources)) || []),
            ...(filter.excludeTags?.map((t) => '−' + tagLabel(t, sources)) || []),
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
    </section>
  )
}
