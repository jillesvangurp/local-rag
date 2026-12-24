import { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, Globe2, MapPin, Play, Pause, RefreshCw, Search, X, Radio } from 'lucide-react'
import L from 'leaflet'
import Supercluster from 'supercluster'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import boundaries from 'world-atlas/countries-50m.json?url'
import 'leaflet/dist/leaflet.css'
import './news-map.css'
import type { newsMap } from '../server/news-map.ts'
import type { Location, mapLabels } from '../server/locations.ts'
import { tool, age, request } from './client.ts'
import { useLoad, Task } from './desk.tsx'

type Data = ReturnType<typeof newsMap>
type Report = Data['stories'][number]
const layers = [
  ['event', 'Events', MapPin, 'Where events happened. Feed coordinates take priority over estimates.'],
  [
    'affected',
    'Affected places',
    Radio,
    'Places identified as directly affected. One report can affect several places.',
  ],
  [
    'publisher',
    'Publishers',
    Building2,
    'Publisher bases. AI estimates countries. You can set a more precise location.',
  ],
] as const
type Layer = (typeof layers)[number][0]
const hour = 3600000
const stamp = (time: number) =>
  new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
const world = L.latLngBounds([
  [-58, -180],
  [76, 180],
])
const zoomFor = { country: 5, region: 7, city: 10, point: 14 }
const reset = (map: L.Map) => map.fitBounds(world, { animate: false, padding: [8, 8] })
const focus = (map: L.Map, point: Location) =>
  map.setView(point, zoomFor[point.level], { animate: false })

// Only local geometry is loaded by default. Skip the basemap entirely if the
// reader leaves before the lazy asset arrives.
async function baseMap(map: L.Map, signal: AbortSignal) {
  const res = await fetch(boundaries, { signal })
  const data: Topology<{ countries: GeometryCollection }> = await res.json()
  if (signal.aborted) return
  const countries = feature(data, data.objects.countries)
  // The world file stitches coastlines across ±180°. Split these island and
  // mainland rings at the two seam crossings for Leaflet's flat projection.
  for (const f of countries.features) {
    const g = f.geometry
    if (g.type !== 'MultiPolygon') continue
    g.coordinates = g.coordinates.flatMap((poly) => {
      const ring = poly[0]
      const cuts = ring.flatMap(([lng], i) => (i && Math.abs(lng - ring[i - 1][0]) > 180 ? [i] : []))
      if (cuts.length !== 2) return [poly]
      const [a, b] = cuts
      const inner = ring.slice(a, b)
      const outer = [...ring.slice(b), ...ring.slice(1, a)]
      return [[inner], [outer, ...poly.slice(1)]]
    })
  }
  L.geoJSON(countries, {
    style: { className: 'news-country', weight: 0.85, fillOpacity: 1 },
    onEachFeature: (f, layer) => {
      const name = document.createElement('span')
      name.textContent = f.properties.name
      layer.bindTooltip(name, { sticky: true })
    },
  }).addTo(map)
}

function PublisherLocations({ data, refresh }: { data: Data; refresh: () => void }) {
  const [id, select] = useState(data.newsrooms[0]?.id)
  const item = data.newsrooms.find((p) => p.id === id) ?? data.newsrooms[0]
  const input = useRef<HTMLInputElement>(null)
  if (!item) return null
  async function save(place: string | null) {
    await tool('newsroom', { id: item.id, place })
    refresh()
  }
  return (
    <details className="map-publishers">
      <summary>Edit publisher locations</summary>
      <div>
        <select aria-label="Publisher" value={item.id} onChange={(e) => select(+e.target.value)}>
          {data.newsrooms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.point?.name || 'Unmapped'}
            </option>
          ))}
        </select>
        <input
          ref={input}
          aria-label="Publisher location"
          key={item.id + item.location}
          defaultValue={item.location}
          placeholder="City, Country"
          maxLength={120}
        />
        <Task run={() => save(input.current!.value.trim())}>Save location</Task>
        {item.manual && <Task run={() => save(null)}>Use estimate</Task>}
      </div>
      <Task
        run={async () => {
          await request('estimate-newsrooms', {})
          refresh()
        }}
      >
        Estimate missing locations with AI
      </Task>
      <small>
        Enter a city and country, or just a country. Save an empty field to hide this publisher.
      </small>
    </details>
  )
}

export default function NewsMap({
  open,
  minPriority,
  areas,
  reading,
}: {
  reading?: Pick<Report, 'id' | 'read'>
  open: (id: number, reports: Report[]) => void
  minPriority?: number
  areas: string
}) {
  const { value: data, status, reload, set } = useLoad<Data>('news_map', { minPriority }, areas)
  const container = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [map, ready] = useState<L.Map>()
  const [bounds, view] = useState<L.LatLngBounds>()
  const [streets, detail] = useState(false)
  const [warning, warn] = useState('')
  const [layer, choose] = useState<Layer>('event')
  const [query, search] = useState('')
  const [unread, filter] = useState(false)
  const [selection, pick] = useState<string[]>([])
  const [offset, scrub] = useState(0)
  const [week, allDays] = useState(true)
  const [playing, play] = useState(false)
  useEffect(() => {
    if (!reading) return
    play(false)
    set(
      (old) =>
        old && {
          ...old,
          stories: old.stories.map((s) => (s.id === reading.id ? { ...s, read: reading.read } : s)),
        },
    )
  }, [reading?.id, reading?.read])
  const end = (data?.generated ?? 0) - offset * hour
  const since = end - (week ? 168 : 24) * hour
  const active = layers.find((l) => l[0] === layer)!
  const matches = useMemo(() => {
    const text = query.trim().toLowerCase()
    return (
      data?.stories.filter(
        (s) =>
          (!unread || !s.read) &&
          (!text ||
            [s.name, s.title, ...s.tags, ...s[layer].map((p) => p.name)]
              .join(' ')
              .toLowerCase()
              .includes(text)),
      ) ?? []
    )
  }, [data, layer, query, unread])
  const period = useMemo(
    () => matches.filter((s) => s.published > since && s.published <= end),
    [matches, since, end],
  )
  const located = useMemo(() => period.filter((s) => s[layer].length), [period, layer])
  const shown = located.filter((s) =>
    s[layer].some((p) =>
      selection.length ? selection.includes(p.name) : !bounds || bounds.contains(p),
    ),
  )
  const index = useMemo(() => {
    const locations = new Map<string, { point: Location; ids: number[] }>()
    for (const story of located)
      for (const point of story[layer]) {
        const group = locations.get(point.name) ?? { point, ids: [] }
        group.ids.push(story.id)
        locations.set(point.name, group)
      }
    return new Supercluster<{ point: Location; ids: number[] }>({ radius: 102, maxZoom: 18 }).load(
      [...locations.values()].map((properties) => ({
        type: 'Feature',
        properties,
        geometry: { type: 'Point', coordinates: [properties.point.lng, properties.point.lat] },
      })),
    )
  }, [located, layer])

  useEffect(() => {
    const m = L.map(container.current!, {
      zoomSnap: 0.25,
      zoomDelta: 1,
      minZoom: 0,
      maxZoom: 18,
      maxBounds: [
        [-85, -180],
        [85, 180],
      ],
      maxBoundsViscosity: 1,
      attributionControl: false,
    })
    L.control.attribution({ prefix: false }).addTo(m).addAttribution('Natural Earth')
    const controller = new AbortController()
    void baseMap(m, controller.signal).catch(() => {
      if (!controller.signal.aborted) warn('Could not load country outlines.')
    })
    reset(m)
    ready(m)
    view(m.getBounds())
    m.on('moveend', () => {
      view(m.getBounds())
      pick([])
    })
    m.on('click', () => pick([]))
    const observer = new ResizeObserver(() => {
      if (container.current?.clientWidth) m.invalidateSize({ pan: false })
    })
    observer.observe(container.current!)
    return () => {
      controller.abort()
      observer.disconnect()
      m.remove()
    }
  }, [])

  useEffect(() => {
    if (!map || !bounds || streets || map.getZoom() < 3) return
    const labels = L.layerGroup().addTo(map)
    let active = true
    void request<ReturnType<typeof mapLabels>>('map-labels', {
      bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
    })
      .then((cities) => {
        if (!active) return
        const used: L.Point[] = []
        map.eachLayer((layer) => {
          if (layer instanceof L.Marker && layer.getElement()?.classList.contains('news-pin'))
            used.push(map.latLngToContainerPoint(layer.getLatLng()))
        })
        const size = map.getSize()
        for (const city of cities) {
          const p = map.latLngToContainerPoint(city)
          if (p.x < 45 || p.x > size.x - 45 || p.y < 10 || p.y > size.y - 10) continue
          if (used.some((q) => Math.abs(p.x - q.x) < 106 && Math.abs(p.y - q.y) < 38)) continue
          used.push(p)
          const text = document.createElement('span')
          text.textContent = city.name
          const icon = L.divIcon({ className: 'news-city', html: text, iconSize: [110, 18] })
          L.marker(city, { icon, interactive: false, keyboard: false, zIndexOffset: -1000 }).addTo(
            labels,
          )
        }
      })
      .catch(() => {
        if (active) warn('Could not load city labels.')
      })
    return () => {
      active = false
      labels.remove()
    }
  }, [bounds, map, streets])

  useEffect(() => {
    if (!map || !streets) return
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      noWrap: true,
      maxZoom: 18,
      referrerPolicy: 'origin',
      updateWhenIdle: true,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
    })
    tiles.on('tileerror', () => {
      warn('Street tiles unavailable. Showing local outlines.')
      detail(false)
    })
    tiles.addTo(map)
    return () => {
      tiles.off('tileerror')
      tiles.remove()
    }
  }, [map, streets])

  useEffect(() => {
    if (!map) return
    const markers = L.layerGroup().addTo(map)
    const render = () => {
      markers.clearLayers()
      for (const pin of index.getClusters([-180, -90, 180, 90], Math.floor(map.getZoom()))) {
        const props = pin.properties
        const leaves =
          'cluster' in props
            ? index.getLeaves(props.cluster_id, Infinity).map((l) => l.properties)
            : [props]
        const names = leaves.map((l) => l.point.name)
        const n = new Set(leaves.flatMap((l) => l.ids)).size
        const caption = names.slice(0, 4).join(' · ') + (names.length > 4 ? ' …' : '')
        const size = Math.min(48, 24 + Math.round(4 * Math.log2(n)))
        const [lng, lat] = pin.geometry.coordinates
        const marker = L.marker([lat, lng], {
          title: caption,
          icon: L.divIcon({
            className: 'news-pin' + (names.some((p) => selection.includes(p)) ? ' picked' : ''),
            iconSize: [size, size],
            html: String(n),
          }),
        }).addTo(markers)
        marker.getElement()?.setAttribute('aria-label', caption + ' · ' + n + ' reports')
        const tip = document.createElement('span')
        tip.textContent = caption
        marker.bindTooltip(tip, { direction: 'top', offset: [0, -size / 2] })
        marker.on('click', () => {
          if (leaves.length > 1)
            map.fitBounds(L.latLngBounds(leaves.map((l) => l.point)), {
              padding: [46, 46],
              maxZoom: 18,
              animate: false,
            })
          pick(names)
          if (list.current) list.current.scrollTop = 0
        })
      }
    }
    render()
    map.on('zoomend', render)
    return () => {
      map.off('zoomend', render)
      markers.remove()
    }
  }, [map, index, selection])

  useEffect(() => {
    if (!playing) return
    if (!offset) {
      play(false)
      return
    }
    const timer = setTimeout(() => scrub(Math.max(0, offset - 6)), 1100)
    return () => clearTimeout(timer)
  }, [playing, offset])
  const bars = useMemo(() => {
    const counts = Array<number>(28).fill(0)
    for (const s of matches)
      if (s[layer].length) counts[27 - Math.floor((data!.generated - s.published) / (6 * hour))]++
    return counts
  }, [matches, data, layer])
  const peak = Math.max(1, ...bars)

  return (
    <div className={'news-map map-' + layer}>
      <div className="map-title">
        <h1>News Map</h1>
        {data && (
          <small>
            {located.length} of {period.length} reports mapped
          </small>
        )}
        <button className="outline" onClick={reload}>
          <RefreshCw />
          Refresh map
        </button>
      </div>
      <div className="map-controls">
        <div className="map-layers">
          {layers.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={key === layer}
              onClick={() => {
                choose(key)
                pick([])
              }}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <label className="map-find">
          <Search />
          <input
            placeholder="Place, tag or headline"
            aria-label="Search map"
            type="search"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              pick([])
            }}
          />
        </label>
        <label>
          <input type="checkbox" checked={unread} onChange={(e) => filter(e.target.checked)} />
          Unread
        </label>
      </div>
      <p className="map-hint">{active[3]}</p>
      {layer === 'publisher' && data && <PublisherLocations data={data} refresh={reload} />}
      {status}
      <div className="map-layout">
        <div className="map-body">
          <div className="map-jumps">
            <button
              onClick={() => {
                if (map) reset(map)
                pick([])
              }}
            >
              <Globe2 />
              World
            </button>
            {data?.followed.map(
              ({ name, point }) =>
                point && (
                  <button
                    key={name}
                    onClick={() => {
                      if (map) focus(map, point)
                      pick([])
                    }}
                  >
                    {name}
                  </button>
                ),
            )}
          </div>
          <div className="map-canvas" ref={container} role="region" aria-label="Interactive news map" />
          <div className="map-timeline">
            <div>
              <button
                className="map-play"
                aria-label={playing ? 'Pause timeline' : 'Play timeline'}
                onClick={() => {
                  if (!playing) {
                    if (!offset || week) scrub(144)
                    allDays(false)
                  }
                  play(!playing)
                }}
              >
                {playing ? <Pause /> : <Play />}
              </button>
              <button
                aria-pressed={week}
                onClick={() => {
                  play(false)
                  allDays(true)
                  scrub(0)
                }}
              >
                7 days
              </button>
              <button
                aria-pressed={!week}
                onClick={() => {
                  play(false)
                  allDays(false)
                  scrub(0)
                }}
              >
                24 hours
              </button>
              {data && (
                <time>
                  {stamp(since)} – {offset ? stamp(end) : 'Now'}
                </time>
              )}
            </div>
            <div className="map-history">
              {bars.map((n, i) => (
                <i
                  key={i}
                  className={week || (i * 6 >= 144 - offset && i * 6 < 168 - offset) ? 'in-window' : ''}
                  style={{ height: Math.max(3, (30 * n) / peak) }}
                />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={144}
              step={1}
              aria-label="End of 24-hour window"
              aria-valuetext={stamp(end)}
              value={144 - offset}
              onChange={(e) => {
                play(false)
                allDays(false)
                scrub(144 - Number(e.target.value))
              }}
            />
            <div className="map-range">
              <span>6 days ago</span>
              <span>Publication time</span>
              <span>Now</span>
            </div>
          </div>
        </div>
        <div className="map-results">
          <div>
            <strong>
              {selection.length === 1
                ? selection[0]
                : selection.length
                  ? selection.length + ' places'
                  : 'In view'}{' '}
              · {shown.length}
            </strong>
            {!!selection.length && (
              <button aria-label="Clear place selection" onClick={() => pick([])}>
                <X />
              </button>
            )}
          </div>
          <div ref={list} className="map-stories">
            {!shown.length && data && (
              <p>
                {!located.length
                  ? 'No locations for these filters. Try another layer or time window.'
                  : 'No reports here. Zoom out or choose World.'}
              </p>
            )}
            {shown.map((s) => (
              <div key={s.id}>
                <button className="map-report" onClick={() => open(s.id, shown)}>
                  <small>
                    {s.name} · {age(s.published)} {s.read ? ' · Read' : ''}
                  </small>
                  <strong>{s.title}</strong>
                </button>
                <div className="map-links">
                  {s[layer].map((p) => (
                    <button
                      key={p.name}
                      onClick={() => {
                        if (map) focus(map, p)
                        pick([p.name])
                      }}
                    >
                      <MapPin />
                      {p.name}
                    </button>
                  ))}
                </div>
                <small>{s.via[layer]}</small>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="map-credits">
        <label>
          <input
            type="checkbox"
            checked={streets}
            onChange={(e) => {
              warn('')
              detail(e.target.checked)
            }}
          />
          Street tiles from OpenStreetMap (shares map view)
        </label>
        <span>
          Places ·{' '}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
            GeoNames
          </a>{' '}
          ·{' '}
          <a href="https://github.com/mledoze/countries" target="_blank" rel="noreferrer">
            Countries
          </a>
        </span>
      </div>
      {warning && <p className="error">{warning}</p>}
    </div>
  )
}
