import { useState } from 'react'
import { PenLine, Tags } from 'lucide-react'
import type { Library } from './client.ts'
import { localeSelection, tagLabel, tagType } from './controls.tsx'

type SavedQuery = Library['savedQueries'][number]
export type Query = SavedQuery['state']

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
      <p>
        Saves the {state.mode === 'reader' ? 'Rag Reader' : 'story'} view with all applied filters and
        priorities.
        {filter.publicationRange && ' The publication range moves with the current time.'}
      </p>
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
