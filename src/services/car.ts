import { isoTime } from '../lib/format'
import { decodeLine, metersBetween } from '../lib/geo'
import { getJson, HttpError, persistent, spaced } from '../lib/net'
import { routeUrl, totalUrl } from './tomtom'
import type { LngLat } from '../lib/types'

export interface Turn {
  text: string
  meters: number
}

export interface CarRoute {
  seconds: number
  meters: number
  coords: LngLat[]
  turns: Turn[]
  /** True when the time includes the traffic that is on the road now. */
  live: boolean
  /** How much longer than an empty road, in seconds. Only known with live traffic. */
  delay: number
  /** Compared with the normal traffic for this hour, in seconds. Negative means quicker than usual. */
  versusUsual?: number
  /** Slow stretches, as index ranges into coords. */
  jams: { from: number; to: number }[]
}

export interface FootRoute {
  seconds: number
  meters: number
  coords: LngLat[]
}

/** No drive or walk is possible here, so asking again will not help. */
export class NoRoad extends Error {}

/** These services answer an impossible trip with error 400 and say why in the body. */
function roadError(e: unknown): unknown {
  const impossible =
    e instanceof HttpError &&
    e.status === 400 &&
    /NoRoute|NoSegment|NO_ROUTE_FOUND|MAP_MATCHING_FAILURE|"error_code":(154|171|442)\b/.test(e.body)
  return impossible ? new NoRoad() : e
}

type Point = { lat: number; lon: number }

// ---------------------------------------------------------------- without a key: OSRM, no traffic

/** Both run by the OpenStreetMap community in Germany, which allows one request per second. */
const OSRM = 'https://routing.openstreetmap.de/routed-car/route/v1/driving'
const OSRM_TABLE = 'https://routing.openstreetmap.de/routed-car/table/v1/driving'
const VALHALLA = 'https://valhalla1.openstreetmap.de/route'
const VALHALLA_TABLE = 'https://valhalla1.openstreetmap.de/sources_to_targets'
const community = <T>(url: string, signal?: AbortSignal) =>
  persistent(() => spaced('fossgis', 1100, () => getJson<T>(url, { signal, timeoutMs: 20000 }))).catch((e) => {
    throw roadError(e)
  })

interface OsrmStep {
  distance: number
  duration: number
  geometry: string
  name: string
  ref?: string
  destinations?: string
  maneuver: { type: string; modifier?: string; exit?: number }
}

export interface OsrmAnswer {
  code: string
  routes: { legs: { duration: number; distance: number; steps: OsrmStep[] }[] }[]
}

function roadName(s: OsrmStep): string {
  return s.name || s.ref?.split(';')[0].trim() || ''
}

/** Plain words for one OSRM step. Returns nothing when the driver has nothing to do. */
export function osrmTurn(s: OsrmStep): string | null {
  const { type, modifier = '', exit } = s.maneuver
  const road = roadName(s)
  const onto = road ? ` onto ${road}` : ''
  const side = /left/.test(modifier) ? 'left' : /right/.test(modifier) ? 'right' : ''
  const toward = s.destinations ? ` toward ${s.destinations.split(/[,:]/).pop()!.trim()}` : ''
  switch (type) {
    case 'depart':
      return road ? `Start on ${road}` : 'Start driving'
    case 'arrive':
      return null
    case 'merge':
      return `Merge${side ? ` ${side}` : ''}${onto}`
    case 'on ramp':
      return `Take the ramp${side ? ` on the ${side}` : ''}${onto}${toward}`
    case 'off ramp':
      return `Take the exit${side ? ` on the ${side}` : ''}${onto}${toward}`
    case 'fork':
      return `Keep ${side || 'straight'}${onto}${toward}`
    case 'roundabout':
    case 'rotary':
      return `At the roundabout take exit ${exit ?? 1}${onto}`
    case 'exit roundabout':
    case 'exit rotary':
      return null
    default:
      if (modifier === 'uturn') return `Make a U-turn${onto}`
      if (!side) return road ? `Continue on ${road}` : null
      return `${/slight/.test(modifier) ? 'Bear' : /sharp/.test(modifier) ? 'Turn sharp' : 'Turn'} ${side}${onto}`
  }
}

function readOsrmLeg(leg: OsrmAnswer['routes'][0]['legs'][0]): CarRoute {
  const coords: LngLat[] = []
  const turns: Turn[] = []
  for (const step of leg.steps) {
    const piece = decodeLine(step.geometry, 6)
    coords.push(...(coords.length ? piece.slice(1) : piece))
    const text = osrmTurn(step)
    if (text) turns.push({ text, meters: step.distance })
    else if (turns.length) turns[turns.length - 1].meters += step.distance
  }
  return { seconds: leg.duration, meters: leg.distance, coords, turns, live: false, delay: 0, jams: [] }
}

/** Driving times for a whole chain of stops in one request. No traffic. */
export async function driveChain(points: Point[], signal?: AbortSignal): Promise<CarRoute[]> {
  const at = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';')
  const answer = await community<OsrmAnswer>(`${OSRM}/${at}?overview=false&steps=true&geometries=polyline6`, signal)
  if (answer.code !== 'Ok' || !answer.routes[0]) throw new NoRoad()
  const legs = answer.routes[0].legs
  // Across an ocean the server starts and ends at some far away road and calls it a route. No real way is
  // shorter than the straight line.
  const faked = legs.some((leg, i) => {
    const [a, b] = [points[i], points[i + 1]]
    return metersBetween([a.lon, a.lat], [b.lon, b.lat]) - leg.distance > 2000
  })
  if (faked) throw new NoRoad()
  return legs.map(readOsrmLeg)
}

/**
 * Seconds between every pair of stops, in one request: `times[a][b]` is from a to b. Driving is for empty
 * roads. Pairs with no way between them are Infinity.
 */
export async function roadTimes(by: 'car' | 'foot', points: Point[], signal?: AbortSignal): Promise<number[][]> {
  if (by === 'car') {
    const at = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';')
    const table = await community<{ code: string; durations: (number | null)[][] }>(`${OSRM_TABLE}/${at}?annotations=duration`, signal)
    if (table.code !== 'Ok') throw new NoRoad()
    return table.durations.map((row) => row.map((s) => s ?? Infinity))
  }
  // On foot the other service is used, for the same reason as in backupWalk below.
  const places = points.map((p) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) }))
  const ask = { sources: places, targets: places, costing: 'pedestrian' }
  const table = await community<{ sources_to_targets: { time: number | null }[][] }>(
    `${VALHALLA_TABLE}?json=${encodeURIComponent(JSON.stringify(ask))}`,
    signal,
  )
  return table.sources_to_targets.map((row) => row.map((cell) => cell.time ?? Infinity))
}

export interface ValhallaAnswer {
  trip: {
    legs: { shape: string }[]
    /** Seconds and kilometers. */
    summary: { time: number; length: number }
  }
}

export function readValhalla({ trip }: ValhallaAnswer): FootRoute {
  return {
    seconds: trip.summary.time,
    meters: trip.summary.length * 1000,
    coords: trip.legs.flatMap((l) => decodeLine(l.shape, 6)),
  }
}

/**
 * The walk between two places when the transit service, which normally answers walks, is down. OSRM could do this as
 * well, but it leads the long way around a building more often: 12 minutes for two places 155 meters apart.
 */
export async function backupWalk(from: Point, to: Point, signal?: AbortSignal): Promise<FootRoute> {
  const ask = {
    locations: [from, to].map((p) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) })),
    costing: 'pedestrian',
    directions_type: 'none',
  }
  return readValhalla(await community<ValhallaAnswer>(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(ask))}`, signal))
}

// ---------------------------------------------------------------- with a key: TomTom, live traffic

export interface TomTomAnswer {
  routes: {
    summary: {
      lengthInMeters: number
      travelTimeInSeconds: number
      trafficDelayInSeconds?: number
      noTrafficTravelTimeInSeconds?: number
      historicTrafficTravelTimeInSeconds?: number
    }
    legs: { points: { latitude: number; longitude: number }[] }[]
    sections?: {
      sectionType: string
      startPointIndex: number
      endPointIndex: number
      magnitudeOfDelay?: number
    }[]
    guidance?: { instructions: { routeOffsetInMeters: number; message?: string; maneuver?: string }[] }
  }[]
}

export function readTomTom(answer: TomTomAnswer): CarRoute {
  const route = answer.routes[0]
  if (!route) throw new NoRoad()
  const s = route.summary
  const coords = route.legs.flatMap((l) => l.points.map((p): LngLat => [p.longitude, p.latitude]))
  const free = s.noTrafficTravelTimeInSeconds ?? s.travelTimeInSeconds - (s.trafficDelayInSeconds ?? 0)
  const steps = route.guidance?.instructions ?? []
  return {
    seconds: s.travelTimeInSeconds,
    meters: s.lengthInMeters,
    coords,
    turns: steps
      .map((i, n) => ({
        text: i.message ?? '',
        meters: Math.max(0, (steps[n + 1]?.routeOffsetInMeters ?? s.lengthInMeters) - i.routeOffsetInMeters),
        arrive: i.maneuver?.startsWith('ARRIVE'),
      }))
      .filter((t) => t.text && !t.arrive)
      .map(({ text, meters }) => ({ text, meters })),
    live: true,
    delay: Math.max(0, s.travelTimeInSeconds - free),
    versusUsual:
      s.historicTrafficTravelTimeInSeconds === undefined
        ? undefined
        : s.travelTimeInSeconds - s.historicTrafficTravelTimeInSeconds,
    jams: (route.sections ?? [])
      .filter((x) => x.sectionType === 'TRAFFIC' && (x.magnitudeOfDelay ?? 0) >= 1)
      .map((x) => ({ from: x.startPointIndex, to: x.endPointIndex })),
  }
}

/** The free plan allows five requests per second. */
const tomtom = <T>(url: string, signal?: AbortSignal) =>
  spaced('tomtom', 220, () => getJson<T>(url, { signal, timeoutMs: 20000 })).catch((e) => {
    throw roadError(e)
  })

export async function driveLive(
  from: Point,
  to: Point,
  key: string,
  leaveAt: number | undefined,
  signal?: AbortSignal,
): Promise<CarRoute> {
  return readTomTom(await tomtom<TomTomAnswer>(routeUrl(from, to, key, leaveAt ? isoTime(leaveAt) : undefined), signal))
}

/** Seconds to drive through these stops in this order, in the traffic of now. One request for the whole trip. */
export async function driveTotalLive(points: Point[], key: string, signal?: AbortSignal): Promise<number> {
  const answer = await tomtom<TomTomAnswer>(totalUrl(points, key), signal)
  const seconds = answer.routes[0]?.summary.travelTimeInSeconds
  if (!Number.isFinite(seconds)) throw new NoRoad()
  return seconds
}

/** Makes one small request to see whether a traffic key works, and says in plain words what is wrong if not. */
export async function checkTrafficKey(key: string): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    await driveLive({ lat: 40.7527, lon: -73.9772 }, { lat: 40.7484, lon: -73.9857 }, key, undefined)
    return { ok: true }
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status === 401 || e.status === 403)
        return {
          ok: false,
          why: 'TomTom did not accept this key. Check for a missing letter. If you limited the key to a website, this site has to be on that list.',
        }
      if (e.status === 429) return { ok: false, why: 'This key has used up its free requests for now.' }
      return { ok: false, why: `TomTom answered with error ${e.status}. Try again in a minute.` }
    }
    return { ok: false, why: 'Could not reach TomTom. Check your connection and try again.' }
  }
}
