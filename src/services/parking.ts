import { boxAround, metersBetween, walkSecondsGuess } from '../lib/geo'
import { getJson } from '../lib/net'
import type { LngLat } from '../lib/types'

/**
 * Parking places drawn by OpenStreetMap volunteers. There is no free source for empty spaces or live prices,
 * so the page only says what is known: where it is, what kind it is, and whether you pay.
 */
const POSTPASS = 'https://postpass.geofabrik.de/api/interpreter'
const OVERPASS = 'https://overpass-api.de/api/interpreter'
const PHOTON = 'https://photon.komoot.io/reverse'

export interface ParkingSpot {
  id: string
  name: string
  /** False when the map has no name, so the page says "the garage" instead. */
  named: boolean
  /** "Garage", "Lot", "Street parking". */
  kind: string
  fee: 'paid' | 'free' | 'unknown'
  spaces?: number
  hours?: string
  website?: string
  lat: number
  lon: number
  meters: number
  walkSeconds: number
  /** True when walkSeconds is a real route. Until then it is worked out from the straight line. */
  routed?: boolean
  /** Someone wrote down who runs it, what it costs or what it is called. Bare lots are often private. */
  known: boolean
}

type Tags = Record<string, string | undefined>

const CLOSED_TO_YOU = new Set(['private', 'no', 'customers', 'permit', 'residents', 'employees', 'delivery', 'military'])

const KINDS: Record<string, string> = {
  'multi-storey': 'Garage',
  underground: 'Underground garage',
  rooftop: 'Rooftop parking',
  street_side: 'Street parking',
  lane: 'Street parking',
  surface: 'Lot',
}

const DAYS: Record<string, string> = { Mo: 'Mon', Tu: 'Tue', We: 'Wed', Th: 'Thu', Fr: 'Fri', Sa: 'Sat', Su: 'Sun' }

function hours(raw?: string): string | undefined {
  if (!raw) return undefined
  if (raw === '24/7') return 'Open 24 hours'
  if (raw.length > 40) return undefined
  return raw
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, (d) => DAYS[d])
    .replace(/(\w{3})-(\w{3})/g, '$1 to $2')
    .replace(/(\d\d:\d\d)-(\d\d:\d\d)/g, '$1 to $2')
    .replace(/;\s*/g, ', ')
}

export function readSpot(id: string, tags: Tags, at: LngLat, goal: LngLat): ParkingSpot | null {
  if (CLOSED_TO_YOU.has(tags.access ?? '')) return null
  const kind = KINDS[tags.parking ?? ''] ?? (/garage/i.test(tags.name ?? '') ? 'Garage' : 'Parking')
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ')
  const name = tags.name || (street ? `${kind} at ${street}` : tags.operator ? `${tags.operator} ${kind.toLowerCase()}` : kind)
  const fee = tags.fee === 'no' ? 'free' : tags.fee && tags.fee !== 'unknown' ? 'paid' : 'unknown'
  const website = tags.website ?? tags['contact:website']
  return {
    id,
    name,
    named: name !== kind,
    kind,
    fee,
    spaces: Number(tags.capacity) || undefined,
    hours: hours(tags.opening_hours),
    website: website && /^https?:\/\//.test(website) ? website : undefined,
    lat: at[1],
    lon: at[0],
    meters: metersBetween(at, goal),
    walkSeconds: walkSecondsGuess(at, goal),
    known: Boolean(tags.name || tags.operator || tags.fee || /^(yes|public|permissive)$/.test(tags.access ?? '')),
  }
}

/**
 * Nearest first, with a handicap for places we know little about: a bare lot on the map is often a shop's own lot,
 * so it has to be a good bit closer to win from a real garage.
 */
export function rankSpots(spots: ParkingSpot[]): ParkingSpot[] {
  const cost = (s: ParkingSpot) =>
    s.meters +
    (s.known ? 0 : 350) +
    // A sign with a name on it is much easier to find from behind the wheel.
    (s.named ? 0 : 130) +
    (s.kind === 'Street parking' ? 120 : 0) +
    (s.spaces && s.spaces < 10 ? 150 : 0)
  const sorted = [...spots].sort((a, b) => cost(a) - cost(b))
  const out: ParkingSpot[] = []
  for (const s of sorted) {
    const twin = out.some((o) => o.name === s.name && metersBetween([o.lon, o.lat], [s.lon, s.lat]) < (s.named ? 120 : 50))
    if (!twin) out.push(s)
  }
  return out
}

type Feature = { properties: Record<string, unknown>; geometry: { coordinates: LngLat } }
const form = (data: string): RequestInit => ({ method: 'POST', body: new URLSearchParams({ data }) })

async function fromPostpass(goal: LngLat, radius: number, signal?: AbortSignal): Promise<ParkingSpot[]> {
  const [w, s, e, n] = boxAround(goal, radius).map((v) => v.toFixed(6))
  const sql = `SELECT osm_type, osm_id, tags, ST_PointOnSurface(geom) AS geom FROM postpass_pointpolygon
    WHERE tags->>'amenity'='parking' AND geom && ST_MakeEnvelope(${w},${s},${e},${n},4326)
    ORDER BY geom <-> ST_SetSRID(ST_MakePoint(${goal[0].toFixed(6)},${goal[1].toFixed(6)}),4326) LIMIT 80`
  const { features } = await getJson<{ features: Feature[] }>(POSTPASS, { signal, timeoutMs: 12000, init: form(sql) })
  return features
    .map((f) => {
      const p = f.properties as { osm_type: string; osm_id: number; tags: Tags }
      return readSpot(`${p.osm_type}${p.osm_id}`, p.tags, f.geometry.coordinates, goal)
    })
    .filter((x): x is ParkingSpot => x !== null)
}

async function fromOverpass(goal: LngLat, radius: number, signal?: AbortSignal): Promise<ParkingSpot[]> {
  const q = `[out:json][timeout:15];nwr["amenity"="parking"](around:${radius},${goal[1].toFixed(6)},${goal[0].toFixed(6)});out center tags 80;`
  type Row = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Tags }
  const { elements } = await getJson<{ elements: Row[] }>(OVERPASS, { signal, timeoutMs: 15000, init: form(q) })
  return elements
    .map((r) => {
      const c = r.center ?? { lat: r.lat!, lon: r.lon! }
      return readSpot(`${r.type[0].toUpperCase()}${r.id}`, r.tags ?? {}, [c.lon, c.lat], goal)
    })
    .filter((x): x is ParkingSpot => x !== null)
}

async function fromPhoton(goal: LngLat, radius: number, signal?: AbortSignal): Promise<ParkingSpot[]> {
  const url = `${PHOTON}?lat=${goal[1].toFixed(6)}&lon=${goal[0].toFixed(6)}&radius=${radius / 1000}&limit=20&osm_tag=amenity:parking`
  const { features } = await getJson<{ features: Feature[] }>(url, { signal, timeoutMs: 8000 })
  return features
    .map((f) => {
      const p = f.properties as { osm_type: string; osm_id: number; name?: string; street?: string; housenumber?: string }
      const tags: Tags = { name: p.name, 'addr:street': p.street, 'addr:housenumber': p.housenumber }
      return readSpot(`${p.osm_type}${p.osm_id}`, tags, f.geometry.coordinates, goal)
    })
    .filter((x): x is ParkingSpot => x !== null)
}

/** The best places to park near a stop. Tries three servers that hold the same map data, because each has bad days. */
export async function findParking(stop: { lat: number; lon: number }, signal?: AbortSignal): Promise<ParkingSpot[]> {
  const goal: LngLat = [stop.lon, stop.lat]
  let failure: unknown
  for (const source of [fromPostpass, fromOverpass, fromPhoton]) {
    try {
      let spots = await source(goal, 600, signal)
      if (spots.filter((s) => s.known).length < 2) spots = await source(goal, 1300, signal)
      return rankSpots(spots).slice(0, 6)
    } catch (e) {
      if (signal?.aborted) throw e
      failure = e
    }
  }
  throw failure
}

/** "North Shore Garage", or "the garage" when the map has no name for it. */
export const spotLabel = (s: ParkingSpot) => (s.named ? s.name : `the ${s.kind.toLowerCase()}`)

/** SpotHero shows live prices and lets you reserve. It opens on the right corner of the map. */
export const spotHeroLink = (at: { lat: number; lon: number }) =>
  `https://spothero.com/search?latitude=${at.lat.toFixed(5)}&longitude=${at.lon.toFixed(5)}`
