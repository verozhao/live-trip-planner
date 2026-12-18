import { distance, duration } from '../lib/format'
import { metersBetween } from '../lib/geo'
import type { LegChoice, LngLat, Mode, PathPart, Place, Prefer, TrackPart, Way } from '../lib/types'
import { MODES } from '../lib/types'
import type { CarRoute, FootRoute } from '../services/car'
import { type ParkingSpot, spotLabel } from '../services/parking'
import { GUESSED_WAIT_MIN } from '../services/rides'
import type { TransitAnswer } from '../services/transit'

export type Load<T> =
  | { state: 'loading'; value?: T; at: number }
  | { state: 'ready'; value: T; at: number }
  | { state: 'failed'; value?: T; at: number; why: string }

/** Everything that was looked up for one leg. */
export interface LegData {
  transit?: Load<TransitAnswer>
  /** Door to door, for Uber and Lyft. */
  car?: Load<CarRoute>
  spots?: Load<ParkingSpot[]>
  /** Exact drive to a parking place and the walk from there, by parking id. */
  toSpot?: Record<string, Load<{ car: CarRoute; foot: FootRoute }>>
  /** Only used when the transit server, which also answers walking, is down. */
  foot?: Load<FootRoute>
}

/** One leg, ready to show. */
export interface LegView {
  /** Epoch ms the clock starts from: now, or the time that was picked. */
  start: number
  /** True when the times are for a moment that was picked, not for right now. */
  planned: boolean
  ways: Record<Mode, Way | null>
  /** Every departure that can still be caught, earliest arrival first. */
  departures: Way[]
  fastest: Mode | null
  chosen: Mode
  spots: ParkingSpot[]
  spot: ParkingSpot | null
  tz?: string
  waitMinutes: number
}

/** A change costs effort and can go wrong, so it has to save more than 5 minutes to be worth suggesting. */
const CHANGE_COST_MS = 5 * 60000
/** Up to 10 minutes on foot is fine. Every minute beyond that counts like half a minute of arriving later. */
const EASY_WALK_S = 600
const walkSeconds = (way: Way) => way.track.reduce((t, p) => (p.kind === 'walk' ? t + p.seconds : t), 0)

const at = (p: { lat: number; lon: number }): LngLat => [p.lon, p.lat]

function stayFirst(way: Way, start: number): Way {
  const stay = (way.leaveAt - start) / 1000
  return stay >= 30 ? { ...way, track: [{ kind: 'stay', seconds: stay }, ...way.track] } : way
}

function carTrack(car: CarRoute): TrackPart[] {
  const delay = car.delay >= 30 ? car.delay : 0
  const track: TrackPart[] = [{ kind: 'car', seconds: car.seconds - delay }]
  if (delay) track.push({ kind: 'delay', seconds: delay })
  return track
}

function carPaths(car: CarRoute): PathPart[] {
  return [
    { kind: 'car', coords: car.coords },
    ...car.jams.map((j): PathPart => ({ kind: 'jam', coords: car.coords.slice(j.from, j.to + 1) })),
  ]
}

export function trafficNote(car: CarRoute): string | undefined {
  if (!car.live) return undefined
  const off = car.versusUsual
  if (off !== undefined && Math.abs(off) >= 90) {
    return `${duration(Math.abs(off))} ${off > 0 ? 'slower' : 'quicker'} than usual`
  }
  if (off === undefined && car.delay >= 60) return `${duration(car.delay)} of traffic`
  return 'traffic is normal'
}

function walkWay(walk: FootRoute, to: Place, start: number): Way {
  return {
    id: 'walk',
    mode: 'walk',
    title: 'Walk',
    leaveAt: start,
    arriveAt: start + walk.seconds * 1000,
    track: [{ kind: 'walk', seconds: walk.seconds }],
    paths: [{ kind: 'walk', coords: walk.coords }],
    steps: [{ kind: 'walk', at: start, title: `Walk to ${to.name}`, detail: `${duration(walk.seconds)}, ${distance(walk.meters)}` }],
    source: 'distance',
    meters: walk.meters,
  }
}

function rideWay(car: CarRoute, to: Place, start: number, waitMinutes: number): Way {
  const wait = waitMinutes * 60
  const pickup = start + wait * 1000
  return {
    id: 'ride',
    mode: 'ride',
    title: 'Uber or Lyft',
    leaveAt: start,
    arriveAt: pickup + car.seconds * 1000,
    track: [...(wait ? [{ kind: 'wait', seconds: wait } as TrackPart] : []), ...carTrack(car)],
    paths: carPaths(car),
    steps: [
      { kind: 'call', at: start, title: 'Ask for a ride' },
      { kind: 'car', at: pickup, title: `Ride to ${to.name}`, detail: `${duration(car.seconds)}, ${distance(car.meters)}` },
    ],
    source: car.live ? 'live' : 'no-traffic',
    note: trafficNote(car),
    meters: car.meters,
  }
}

function driveWay(
  door: CarRoute,
  to: Place,
  start: number,
  spot: ParkingSpot | null,
  exact?: { car: CarRoute; foot: FootRoute },
): Way {
  const car = exact?.car ?? door
  const parked = start + car.seconds * 1000
  const walk = spot ? (exact?.foot.seconds ?? spot.walkSeconds) : 0
  return {
    id: `drive:${spot?.id ?? 'door'}`,
    mode: 'drive',
    title: 'Drive',
    leaveAt: start,
    arriveAt: parked + walk * 1000,
    track: [...carTrack(car), ...(walk >= 30 ? [{ kind: 'walk', seconds: walk } as TrackPart] : [])],
    paths: [...carPaths(car), ...(exact ? [{ kind: 'walk', coords: exact.foot.coords } as PathPart] : [])],
    steps: [
      {
        kind: 'car',
        at: start,
        title: `Drive to ${spot ? spotLabel(spot) : to.name}`,
        detail: `${duration(car.seconds)}, ${distance(car.meters)}`,
        turns: car.turns.map((t) => `${t.text}, ${distance(t.meters)}`),
      },
      { kind: 'park', at: parked, title: spot ? `Park at ${spotLabel(spot)}` : 'Find parking' },
      ...(spot
        ? [
            {
              kind: 'walk' as const,
              at: parked,
              title: `Walk to ${to.name}`,
              detail: `${duration(walk)}, ${distance(exact?.foot.meters ?? spot.meters * 1.3)}`,
            },
          ]
        : []),
    ],
    source: car.live ? 'live' : 'no-traffic',
    note: trafficNote(car),
    meters: car.meters,
  }
}

export function viewLeg(
  from: Place,
  to: Place,
  data: LegData | undefined,
  choice: LegChoice = {},
  prefer: Prefer = 'fastest',
  now: number = Date.now(),
): LegView {
  const start = Math.max(now, choice.leaveAt ?? 0)
  const transit = data?.transit?.value
  const departures = (transit?.ways ?? []).filter((w) => w.leaveAt >= start - 45000).map((w) => stayFirst(w, start))
  const suggested = departures.reduce<Way | null>((best, w) => {
    const cost = (x: Way) =>
      x.arriveAt + (x.changes ?? 0) * CHANGE_COST_MS + Math.max(0, walkSeconds(x) - EASY_WALK_S) * 500
    return !best || cost(w) < cost(best) ? w : best
  }, null)

  const foot = transit?.walk ?? data?.foot?.value
  const car = data?.car?.value
  // The list and the headline have to agree, so a walk that was really worked out replaces the estimate.
  const spots = (data?.spots?.value ?? []).map((s) => {
    const foot = data?.toSpot?.[s.id]?.value?.foot
    return foot ? { ...s, walkSeconds: foot.seconds, routed: true } : s
  })
  const spot = spots.find((s) => s.id === choice.spot) ?? spots[0] ?? null
  const waitMinutes = choice.wait ?? GUESSED_WAIT_MIN

  const ways: LegView['ways'] = {
    transit: departures.find((w) => w.id === choice.departure) ?? suggested,
    walk: foot ? walkWay(foot, to, start) : null,
    ride: car ? rideWay(car, to, start, waitMinutes) : null,
    drive: car ? driveWay(car, to, start, spot, spot ? data?.toSpot?.[spot.id]?.value : undefined) : null,
  }
  // While transit is still being looked up, nothing is picked yet. Otherwise the pick would jump a moment later.
  const answered = data?.transit !== undefined && (data.transit.state === 'failed' || data.transit.value !== undefined)
  const rivals = answered ? MODES.filter((m) => ways[m]) : []
  const fastest = rivals.reduce<Mode | null>((best, m) => (!best || ways[m]!.arriveAt < ways[best]!.arriveAt ? m : best), null)
  const liked = prefer === 'fastest' ? fastest : prefer

  return {
    start,
    planned: start > now + 60000,
    ways,
    departures,
    fastest,
    chosen: choice.mode ?? liked ?? (metersBetween(at(from), at(to)) < 1200 ? 'walk' : 'transit'),
    spots,
    spot,
    tz: transit?.tz,
    waitMinutes,
  }
}

export const travelSeconds = (way: Way, start: number) => (way.arriveAt - start) / 1000

/** Nobody waits for a bus or a car to go this far. */
const SHORT_HOP_S = 600

/**
 * Under "the fastest way" one way of travelling is picked for the whole trip: the one with the least time in
 * total. Picking per leg would switch between your own car and a taxi from one leg to the next, which nobody does.
 * A leg that cannot be done that way counts with its own quickest way. Returns null while times are still missing.
 */
export function fastestForTrip(views: LegView[]): Mode | null {
  if (views.some((v) => !v.fastest)) return null
  let best: Mode | null = null
  let least = Infinity
  for (const mode of MODES) {
    let total = 0
    for (const v of views) {
      const way = v.ways[mode] ?? (v.fastest ? v.ways[v.fastest] : null)
      total += way ? travelSeconds(way, v.start) : Infinity
    }
    if (total < least) {
      best = mode
      least = total
    }
  }
  return best
}

/** The way shown for one leg of such a trip. Short hops are walked, except with your own car, which has to come along. */
export function legOfTrip(view: LegView, trip: Mode | null): Mode {
  const walk = view.ways.walk
  if (trip !== 'drive' && walk && travelSeconds(walk, view.start) <= SHORT_HOP_S) return 'walk'
  if (trip && view.ways[trip]) return trip
  return view.fastest ?? view.chosen
}
