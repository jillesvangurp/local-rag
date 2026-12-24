// Loaded only when a map is requested. No place names or reading history leave the reader.
import cities from 'all-the-cities'
import regions from 'cities.json/admin1.json' with { type: 'json' }
import countries from 'world-countries'
import type { Area } from './areas.ts'

export type Location = {
  name: string
  lat: number
  lng: number
  level: 'city' | 'region' | 'country' | 'point'
}
const key = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}|\./gu, '')
    .trim()
    .toLowerCase()
const nations = new Map<string, Location>()
const codes = new Map<string, string>()
const towns = new Map<string, cities.City[]>()
const divisions = new Map<string, Location[]>()
const labels = new Map<string, string>()
for (const c of countries) {
  const [lat, lng] = c.latlng
  const name = c.name.common
  labels.set(c.cca2, name)
  const point: Location = { name, lat, lng, level: 'country' }
  for (const n of [
    name,
    c.name.official,
    ...Object.values(c.name.native).map((v) => v.common),
    ...Object.values(c.translations).map((v) => v.common),
  ]) {
    if (n) {
      nations.set(key(n), point)
      codes.set(key(n), c.cca2)
    }
  }
  for (const n of [c.cca2, c.cca3, ...c.altSpellings.filter((n) => /^[A-Z]{2,3}$/.test(n))])
    codes.set(n, c.cca2)
}

// Approximate regions by the centre of their populated places, not a random
// small town that happens to share a state's name.
const centres = new Map<string, { lat: number; lng: number; n: number }>()
for (const city of cities) {
  const [lng, lat] = city.loc.coordinates
  const code = city.country + '.' + city.adminCode
  const centre = centres.get(code) ?? { lat: 0, lng: 0, n: 0 }
  centre.lat += lat
  centre.lng += lng
  centre.n++
  centres.set(code, centre)
  const k = key(city.name)
  const list = towns.get(k) ?? []
  list.push(city)
  towns.set(k, list)
}
for (const { code, name } of regions) {
  const c = centres.get(code)
  if (!c) continue
  const point: Location = {
    name: name + ', ' + labels.get(code.slice(0, 2)),
    lat: c.lat / c.n,
    lng: c.lng / c.n,
    level: 'region',
  }
  const k = key(name)
  const list = divisions.get(k) ?? []
  list.push(point)
  divisions.set(k, list)
}

function country(name: string) {
  const code = codes.get(name.trim().replaceAll('.', '')) ?? codes.get(key(name))
  return code && labels.get(code) ? nations.get(key(labels.get(code)!)) : undefined
}
export function locate(text: string, headline = false): Location | undefined {
  const parts = text.split(',').map((p) => p.trim())
  const name = parts[0]
  if (!name) return
  const k = key(name)
  if (parts.length === 1) {
    const c = headline ? nations.get(k) : country(name)
    if (c) return c
  }
  const qualifier = parts.length > 1 ? country(parts.at(-1)!) : undefined
  if (parts.length > 1 && !qualifier) return
  const candidates = (towns.get(k) ?? towns.get(k + ' city') ?? [])
    .filter((c) => !qualifier || labels.get(c.country) === qualifier.name)
    .sort((a, b) => b.population - a.population)
  const city = candidates[0]
  const states = divisions.get(k)?.filter((r) => !qualifier || r.name.endsWith(', ' + qualifier.name))
  if (states?.length === 1 && (!city || city.population < 200000)) return states[0]
  if (!city || (headline && city.population < 100000)) return
  // Leave similar-sized namesakes unresolved unless the country distinguishes them.
  if (candidates[1] && city.population < 2 * candidates[1].population) return
  const [lng, lat] = city.loc.coordinates
  return { name: city.name + ', ' + labels.get(city.country), lat, lng, level: 'city' }
}

export function resolver(areas: Area[]) {
  const aliases = new Map<string, Location>()
  const followed = areas.map((a) => {
    const names = [a.name, ...a.aliases]
    const point = names.map((n) => locate(n)).find(Boolean)
    if (point) {
      aliases.set(key(a.name), point)
      // A reader may group a surrounding region with a city in the same news
      // section. Keep identifiable regions on the map at their own location.
      for (const n of a.aliases) {
        const place = locate(n, true)
        aliases.set(key(n), place?.level === 'region' ? place : point)
      }
    }
    return { name: a.name, point }
  })
  const resolve = (name: string) => aliases.get(key(name)) ?? locate(name)
  function fromTitle(title: string) {
    // Use explicit locative phrases or a dateline. A mere mention of a
    // country, e.g. the actor in an international story, isn't an event site.
    const dateline = title.match(/^([\p{L}’'. -]{2,45}):/u)?.[1]
    if (dateline) {
      const match = aliases.get(key(dateline)) ?? locate(dateline, true)
      if (match) return match
    }
    const cues =
      /\b(?:in|near|across|outside|at|bei|nahe|bij|rond|im|en|à)\s+(?:the |der |den |de |het )?/giu
    for (const match of title.matchAll(cues)) {
      const phrase = title.slice(match.index + match[0].length).match(/^[\p{L}’'. -]+/u)?.[0]
      if (!phrase) continue
      const words = phrase.trim().split(/\s+/).slice(0, 5)
      if (!/^\p{Lu}/u.test(words[0])) continue
      while (words.length) {
        const name = words.join(' ')
        const point = aliases.get(key(name)) ?? locate(name, true)
        if (point) return point
        words.pop()
      }
    }
  }
  return { followed, resolve, fromTitle }
}

// A small, population-ordered selection for local map labels. The browser
// handles label collisions in screen coordinates at its actual zoom.
export function mapLabels([west, south, east, north]: number[]) {
  return cities
    .filter((c) => {
      const [lng, lat] = c.loc.coordinates
      return lng >= west && lng <= east && lat >= south && lat <= north
    })
    .sort((a, b) => b.population - a.population)
    .slice(0, 100)
    .map((c) => ({
      name: c.name,
      lat: c.loc.coordinates[1],
      lng: c.loc.coordinates[0],
    }))
}
