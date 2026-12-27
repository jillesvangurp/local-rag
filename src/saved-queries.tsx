import { useState } from 'react'
import { PenLine, Tags } from 'lucide-react'
import { browseMode } from '../server/browse-mode.ts'
import { newsSections, types, type Filter, type Library } from './client.ts'
import { localeSelection, tagLabel, tagType } from './controls.tsx'
import { gradeNames } from './desk.tsx'
import { publicationLabel, storyPriorityLabel } from './explorer.tsx'
import { readerScopeLabel } from './reader.tsx'

type SavedQuery = Library['savedQueries'][number]
export type Query = SavedQuery['state']

export const viewNames = {
  all: 'All stories',
  home: 'For you',
  quiet: 'Never miss',
  discover: 'Discover',
  history: 'History',
  media: 'Media',
}

function querySummary(state: Query, sources: Library['sources']) {
  const f: Filter = state.filter
  const sections = { ...newsSections, nonlocal: 'Non-local', general: 'General' }
  const view =
    state.mode === 'reader'
      ? 'Rag Reader · ' + readerScopeLabel(state.scope, sources)
      : [
          viewNames[f.view ?? 'home'],
          f.shelf,
          f.source && readerScopeLabel(f.source, sources),
          f.category && types[f.category],
          f.section && sections[f.section],
          f.area,
          f.topic,
          f.thread && 'Thread ' + f.thread,
        ]
          .filter(Boolean)
          .join(' · ')
  const hideRead = state.mode === 'reader' ? f.hideRead : browseMode(f).hideRead
  const scores = (values: Filter['minScores'], sign: string) =>
    Object.entries(values ?? {}).map(
      ([key, value]) => gradeNames[key as keyof typeof gradeNames] + sign + value,
    )
  const filters = [
    hideRead && 'Unread only',
    f.language &&
      'Article language · ' +
        (f.language === 'und' ? 'Unknown' : tagLabel({ type: 'language', value: f.language })),
    f.minSeconds && 'Media ≥ ' + f.minSeconds / 60 + ' min',
    f.maxSeconds && 'Media ≤ ' + f.maxSeconds / 60 + ' min',
    f.resume && 'Media in progress',
    f.annotated && 'With notes',
    ...scores(f.minScores, ' ≥ '),
    ...scores(f.maxScores, ' ≤ '),
  ]
    .filter(Boolean)
    .join(' · ')
  return [
    ['View', view],
    ['Search', f.query],
    ['Published', publicationLabel(f, true)],
    ['Story priority', (f.readPriority || f.minReadPriority) && storyPriorityLabel(f)],
    [
      'Source priority',
      f.minPriority && f.minPriority > 1 && (f.minPriority === 5 ? '5 only' : f.minPriority + ' and up'),
    ],
    ['Filters', filters],
    ['Order', f.latest ? 'Newest first' : f.oldest ? 'Oldest first' : undefined],
  ] as const
}

// The server orders fields by schema, while the UI adds them in interaction order.
export function queryKey(query: Query) {
  return JSON.stringify(query, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  )
}

export function SavedQueries({
  queries,
  active,
  open,
  edit,
}: {
  queries: SavedQuery[]
  active?: number
  open: (state: Query) => void
  edit: (id: number) => void
}) {
  if (!queries.length) return null
  return (
    <>
      <div className="section">Saved queries</div>
      {queries.map(({ id, name, state }) => (
        <div key={id} className="saved-query">
          <button
            title={name}
            aria-current={id === active ? 'page' : undefined}
            onClick={() => open(state)}
          >
            <Tags />
            <span>{name}</span>
          </button>
          <button className="icon" title={'Edit query ' + name} onClick={() => edit(id)}>
            <PenLine />
          </button>
        </div>
      ))}
    </>
  )
}

export function QueryForm({
  saved,
  current,
  sources,
  change,
}: {
  saved?: SavedQuery
  current?: Query
  sources: Library['sources']
  change: (name: string, args: object) => Promise<void>
}) {
  const [replace, setReplace] = useState(false)
  const [removing, setRemoving] = useState(false)
  const canReplace = saved && current && queryKey(current) !== queryKey(saved.state)
  const state = saved && !replace ? saved.state : current
  if (!state) return null
  const { filter } = state
  const included = [...(filter.tags ?? [])]
  if (filter.locale) included.push(localeSelection(filter.locale))
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const name = new FormData(e.currentTarget).get('name')
        void change('save_query', { id: saved?.id, name, state })
      }}
    >
      <label>
        Query name
        <input name="name" autoFocus required maxLength={100} defaultValue={saved?.name} />
      </label>
      <dl className="query-summary">
        {querySummary(state, sources).map(([label, value]) =>
          value ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <div className="tagline">
        {[included, filter.excludeTags ?? []].map((tags, excluded) =>
          tags.map((tag, i) => (
            <span
              key={i}
              className={'token chosen' + (excluded ? ' negative' : '')}
              data-tag={tagType(tag)}
            >
              <span>
                {excluded ? '− ' : '+ '}
                {tagLabel(tag, sources)}
              </span>
            </span>
          )),
        )}
      </div>
      {canReplace && (
        <label className="check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Replace with current filters
        </label>
      )}
      <button className="primary">{saved ? 'Save changes' : 'Save query'}</button>
      {saved && (
        <div className="pair">
          {removing ? (
            <>
              <span>Delete this query?</span>
              <button type="button" className="clear" onClick={() => setRemoving(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="clear"
                onClick={() => void change('remove_query', { id: saved.id })}
              >
                Delete
              </button>
            </>
          ) : (
            <button type="button" className="clear" onClick={() => setRemoving(true)}>
              Delete query
            </button>
          )}
        </div>
      )}
    </form>
  )
}
