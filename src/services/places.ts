import { tidyName } from '../lib/format'
import { metersBetween } from '../lib/geo'
import { getJson, spaced } from '../lib/net'
import { looksLikeAddress } from '../lib/parse'
import type { LngLat, Place } from '../lib/types'

/** Search as you type, from OpenStreetMap data. Run for free by komoot. */
const PHOTON = 'https://photon.komoot.io'
/** Exact street addresses. One request per second, and never while someone is still typing. */
const NOMINATIM = 'https://nominatim.openstreetmap.org/search'

interface PhotonFeature {
  properties: {
    name?: string
    housenumber?: string
    street?: string
    district?: string
    city?: string
    county?: string
    state?: string
    country?: string
    countrycode?: string
    osm_value?: string
    type?: string
  }
  geometry: { coordinates: LngLat }
}

/** Things inside or next to a place that share its name. They go to the end of the list. */
const SIDE_THINGS = new Set(
  'bus_stop stop stop_position platform footway path steps corridor crossing elevator tower toilets dog_toilet bench parking parking_entrance parking_space vending_machine gate entrance pier information bicycle_parking charging_station military'.split(
    ' ',
  ),
)

export function readPhoton(features: PhotonFeature[]): Place[] {
  const rows = features.map((f) => {
    const p = f.properties
    const street = [p.housenumber, p.street].filter(Boolean).join(' ')
    const town = p.city ?? p.county ?? p.district ?? ''
    const name = p.name || street || town
    const rest = [name === street ? '' : street, town === name ? '' : town, p.state, p.countrycode === 'US' ? '' : p.country]
    return {
      place: {
        name: tidyName(name),
        address: rest.filter(Boolean).join(', '),
        lat: f.geometry.coordinates[1],
        lon: f.geometry.coordinates[0],
      },
      side: SIDE_THINGS.has(p.osm_value ?? ''),
    }
  })
  rows.sort((a, b) => Number(a.side) - Number(b.side))
  const out: Place[] = []
  for (const { place } of rows) {
    if (!place.name) continue
    // Large places are drawn several times in the data (building, garden, entrance). One is enough.
    const twin = out.some(
      (o) => o.name === place.name && metersBetween([o.lon, o.lat], [place.lon, place.lat]) < 400,
    )
    if (!twin) out.push(place)
  }
  return out
}

export interface Near {
  at: LngLat
  /** Higher means "only care about this neighborhood", lower means "somewhere in this part of the country". */
  zoom: number
}

export async function searchPlaces(query: string, near: Near | null, signal?: AbortSignal): Promise<Place[]> {
  const q = new URLSearchParams({ q: query, limit: '12', lang: 'en' })
  if (near) {
    q.set('lon', near.at[0].toFixed(3))
    q.set('lat', near.at[1].toFixed(3))
    q.set('zoom', String(near.zoom))
    q.set('location_bias_scale', '0.3')
  }
  const { features } = await getJson<{ features: PhotonFeature[] }>(`${PHOTON}/api/?${q}`, { signal, timeoutMs: 8000 })
  return readPhoton(features).slice(0, 6)
}

interface NominatimRow {
  lat: string
  lon: string
  name?: string
  display_name: string
  address?: Record<string, string>
}

/**
 * Someone who typed a house number wants to see that address on the stop. Someone who typed a name wants the name
 * back, with the street as the second line.
 */
export function readNominatim(rows: NominatimRow[], addressFirst: boolean): Place[] {
  return rows.map((r) => {
    const a = r.address ?? {}
    // A house number alone, without its street, says nothing.
    const street = a.road ? [a.house_number, a.road].filter(Boolean).join(' ') : ''
    const town = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.suburb ?? a.county ?? ''
    const own = r.name || r.display_name.split(',')[0].trim()
    const name = addressFirst ? street || own : own || street
    // The same parts the quick search gives, so a stop looks the same whichever of the two found it.
    const rest = [street, town, a.state, a.country_code === 'us' ? '' : a.country]
    return {
      name,
      address: rest.filter((x) => x && x !== name).join(', '),
      lat: Number(r.lat),
      lon: Number(r.lon),
    }
  })
}

export async function lookUpAddress(query: string, near: Near | null, signal?: AbortSignal): Promise<Place[]> {
  const q = new URLSearchParams({ q: query, format: 'jsonv2', addressdetails: '1', limit: '4', 'accept-language': 'en' })
  if (near) {
    const [lon, lat] = near.at
    const d = near.zoom >= 11 ? 0.4 : 3
    q.set('viewbox', [lon - d, lat + d, lon + d, lat - d].map((n) => n.toFixed(3)).join(','))
  }
  const rows = await spaced('nominatim', 1100, () =>
    getJson<NominatimRow[]>(`${NOMINATIM}?${q}`, { signal, timeoutMs: 10000 }),
  )
  return readNominatim(rows, looksLikeAddress(query))
}

/** Names a point on the map. Falls back to its coordinates when nothing is known there. */
export async function nameOfPoint(lat: number, lon: number, signal?: AbortSignal): Promise<Place> {
  try {
    const { features } = await getJson<{ features: PhotonFeature[] }>(
      `${PHOTON}/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&lang=en&radius=0.2&limit=1`,
      { signal, timeoutMs: 8000 },
    )
    const [place] = readPhoton(features)
    if (place) return { ...place, lat, lon }
  } catch (e) {
    if (signal?.aborted) throw e
  }
  return { name: 'Dropped pin', address: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon }
}
