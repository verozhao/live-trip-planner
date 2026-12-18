import { distance, duration, isoTime, tidyName } from '../lib/format'
import { decodeLine } from '../lib/geo'
import { getJson, persistent, spaced } from '../lib/net'
import type { LngLat, PathPart, Step, TrackPart, Way } from '../lib/types'

/**
 * Transit times come from Transitous, a free service run by volunteers. It mixes the timetable with live
 * positions where the local agency shares them. It asks apps to stay light (under 720 plans a day),
 * to be open source and non-commercial, and to link to its sources.
 */
const PLAN_URL = 'https://api.transitous.org/api/v6/plan'

interface PlanPlace {
  name: string
  lat: number
  lon: number
  tz?: string
  track?: string
  departure?: string
  arrival?: string
}

export interface PlanLeg {
  mode: string
  from: PlanPlace
  to: PlanPlace
  duration: number
  startTime: string
  endTime: string
  scheduledStartTime: string
  scheduledEndTime: string
  realTime: boolean
  cancelled?: boolean
  distance?: number
  headsign?: string
  routeColor?: string
  routeTextColor?: string
  routeShortName?: string
  routeLongName?: string
  displayName?: string
  intermediateStops?: PlanPlace[]
  legGeometry: { points: string; precision: number }
  alerts?: { headerText?: string; descriptionText?: string }[]
}

export interface PlanItinerary {
  duration: number
  startTime: string
  endTime: string
  transfers: number
  legs: PlanLeg[]
}

export interface PlanAnswer {
  direct?: PlanItinerary[]
  itineraries?: PlanItinerary[]
}

export interface TransitAnswer {
  ways: Way[]
  /** Going the whole way on foot, when it is under two hours. */
  walk: { seconds: number; meters: number; coords: LngLat[] } | null
  /** Time zone of the starting point. */
  tz?: string
}

const VEHICLES: Record<string, [name: string, color: string]> = {
  BUS: ['Bus', '2f6fb7'],
  COACH: ['Coach', '2f6fb7'],
  TRAM: ['Tram', 'b5482f'],
  SUBWAY: ['Subway', '4f5b93'],
  METRO: ['Subway', '4f5b93'],
  SUBURBAN: ['Train', '5a6b7b'],
  RAIL: ['Train', '5a6b7b'],
  REGIONAL_RAIL: ['Train', '5a6b7b'],
  REGIONAL_FAST_RAIL: ['Train', '5a6b7b'],
  LONG_DISTANCE: ['Train', '5a6b7b'],
  HIGHSPEED_RAIL: ['Train', '5a6b7b'],
  NIGHT_RAIL: ['Night train', '5a6b7b'],
  FERRY: ['Ferry', '1f8a9e'],
  AIRPLANE: ['Flight', '6a5aa0'],
  FUNICULAR: ['Funicular', 'b5482f'],
  CABLE_CAR: ['Cable car', 'b5482f'],
  AERIAL_LIFT: ['Cable car', 'b5482f'],
}

const isHex = (c?: string): c is string => !!c && /^[0-9a-f]{6}$/i.test(c)

/** Black or white, whichever is easier to read on this color. */
export function textOn(hex: string): string {
  const n = Number.parseInt(hex.replace('#', ''), 16)
  const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
  const light = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return light > 0.18 ? '#000000' : '#ffffff'
}

function lineLook(leg: PlanLeg) {
  const [vehicle, fallback] = VEHICLES[leg.mode] ?? ['Transit', '5a6b7b']
  const color = `#${isHex(leg.routeColor) ? leg.routeColor : fallback}`
  // Some feeds give unreadable pairs such as black on navy, so the text color is always worked out here.
  const textColor = textOn(color)
  const name = (leg.routeShortName || leg.displayName || leg.routeLongName || '').trim()
  return { vehicle, color, textColor, name: name || vehicle }
}

const ms = (iso: string) => Date.parse(iso)
const placeName = (p: PlanPlace, fallback: string) => (p.name === 'START' || p.name === 'END' ? fallback : tidyName(p.name))

/** "Bus 61B", "Subway 4, then bus M14A", "Subway 5 and 2 changes". */
function wayTitle(looks: ReturnType<typeof lineLook>[]): string {
  const say = (l: (typeof looks)[number]) => (l.name === l.vehicle ? l.vehicle : `${l.vehicle} ${l.name}`)
  const [first, second] = looks
  if (!first) return 'Transit'
  if (looks.length === 1) return say(first)
  if (looks.length === 2) {
    const next = second.vehicle === first.vehicle ? second.name : say(second).replace(/^./, (c) => c.toLowerCase())
    return `${say(first)}, then ${next}`
  }
  return `${say(first)} and ${looks.length - 1} changes`
}

function lateness(leg: PlanLeg): string {
  const min = Math.round((ms(leg.startTime) - ms(leg.scheduledStartTime)) / 60000)
  if (min >= 1) return `${min} min late`
  if (min <= -1) return `${-min} min early`
  return 'on time'
}

function readAlerts(leg: PlanLeg): Step['alerts'] {
  const out = new Map<string, string>()
  for (const a of leg.alerts ?? []) {
    const title = (a.headerText ?? '').trim()
    const text = (a.descriptionText ?? '').trim()
    if (title || text) out.set(title || text.split('\n')[0], text === title ? '' : text)
  }
  return out.size ? [...out].slice(0, 8).map(([title, text]) => ({ title, text })) : undefined
}

export function readItinerary(it: PlanItinerary, toName: string): Way | null {
  const rides = it.legs.filter((l) => l.mode !== 'WALK')
  // Only vehicles count here. The service marks ordinary walks between two vehicles as cancelled.
  if (!rides.length || rides.some((l) => l.cancelled)) return null

  const track: TrackPart[] = []
  const paths: PathPart[] = []
  const steps: Step[] = []
  let clockAt = ms(it.startTime)
  let meters = 0

  for (const leg of it.legs) {
    const start = ms(leg.startTime)
    const end = ms(leg.endTime)
    const wait = (start - clockAt) / 1000
    if (wait >= 30) track.push({ kind: 'wait', seconds: wait })
    clockAt = end
    let coords = decodeLine(leg.legGeometry.points, leg.legGeometry.precision)
    if (coords.length < 2) {
      // Walks between two platforms often come without a shape.
      coords = [
        [leg.from.lon, leg.from.lat],
        [leg.to.lon, leg.to.lat],
      ]
    }

    if (leg.mode === 'WALK') {
      const seconds = (end - start) / 1000
      meters += leg.distance ?? 0
      if (seconds >= 30) track.push({ kind: 'walk', seconds })
      paths.push({ kind: 'walk', coords })
      if (seconds >= 45) {
        const from = placeName(leg.from, '')
        const to = placeName(leg.to, toName)
        steps.push({
          kind: 'walk',
          at: start,
          title: from && from === to ? `Change platforms at ${to}` : `Walk to ${to}`,
          detail: leg.distance ? `${duration(seconds)}, ${distance(leg.distance)}` : duration(seconds),
        })
      }
      continue
    }

    const look = lineLook(leg)
    track.push({
      kind: 'transit',
      seconds: (end - start) / 1000,
      label: look.name,
      color: look.color,
      textColor: look.textColor,
    })
    paths.push({ kind: 'transit', coords, color: look.color })
    const planned = ms(leg.scheduledStartTime)
    const between = (leg.intermediateStops ?? []).map((s) => tidyName(s.name))
    const off = placeName(leg.to, toName)
    const count = between.length + 1
    const track_ = leg.from.track ? `, track ${leg.from.track}` : ''
    steps.push({
      kind: 'board',
      at: start,
      plannedAt: leg.realTime && Math.abs(start - planned) >= 60000 ? planned : undefined,
      badge: { text: look.name, color: look.color, textColor: look.textColor },
      title: leg.headsign ? `toward ${tidyName(leg.headsign)}` : look.vehicle,
      detail: `From ${placeName(leg.from, 'the start')}${track_}. Get off at ${off}, ${count === 1 ? 'the next stop' : `${count} stops`}, ${duration((end - start) / 1000)}.`,
      passes: between.length ? [...between, off] : undefined,
      live: leg.realTime,
      alerts: readAlerts(leg),
    })
  }

  const looks = rides.map(lineLook)
  return {
    // Stays the same after a refresh, so a picked departure is still picked when its live time moves.
    id: `transit:${rides.map((l) => `${l.routeShortName ?? l.mode}@${l.scheduledStartTime}`).join('+')}`,
    mode: 'transit',
    title: wayTitle(looks),
    leaveAt: ms(it.startTime),
    arriveAt: ms(it.endTime),
    track,
    paths,
    steps,
    // About the first vehicle, because that is the one you have to catch.
    source: rides[0].realTime ? 'live' : 'timetable',
    note: rides[0].realTime ? lateness(rides[0]) : undefined,
    changes: rides.length - 1,
    meters,
  }
}

export function readPlan(answer: PlanAnswer, toName: string): TransitAnswer {
  const seen = new Set<string>()
  const ways: Way[] = []
  for (const it of answer.itineraries ?? []) {
    const way = readItinerary(it, toName)
    if (way && !seen.has(way.id)) {
      seen.add(way.id)
      ways.push(way)
    }
  }
  ways.sort((a, b) => a.arriveAt - b.arriveAt || b.leaveAt - a.leaveAt)

  const onFoot = answer.direct?.find((d) => d.legs.length === 1 && d.legs[0].mode === 'WALK')
  const leg = onFoot?.legs[0]
  return {
    ways,
    walk: leg
      ? {
          seconds: onFoot.duration,
          meters: leg.distance ?? 0,
          coords: decodeLine(leg.legGeometry.points, leg.legGeometry.precision),
        }
      : null,
    tz: (answer.itineraries?.[0] ?? onFoot)?.legs[0].from.tz,
  }
}

/** Queues requests, because the service answers about three at once and refuses the rest. */
const ask = (q: URLSearchParams, signal?: AbortSignal) =>
  persistent(() => spaced('transitous', 450, () => getJson<PlanAnswer>(`${PLAN_URL}?${q}`, { signal, timeoutMs: 25000 })))

/**
 * Only the walk between two places, without looking up departures. Used from parking to the door: this service finds
 * the right side of a building, where the other free ones now and then lead the long way around it.
 */
export async function planWalk(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  signal?: AbortSignal,
): Promise<TransitAnswer['walk']> {
  const q = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`,
    toPlace: `${to.lat},${to.lon}`,
    transitModes: '',
    maxDirectTime: '7200',
  })
  return readPlan(await ask(q, signal), '').walk
}

export async function planTransit(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number; name: string },
  leaveAt: number | undefined,
  signal?: AbortSignal,
): Promise<TransitAnswer> {
  const q = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`,
    toPlace: `${to.lat},${to.lon}`,
    numItineraries: '5',
    maxItineraries: '7',
    maxDirectTime: '7200',
    maxPreTransitTime: '1500',
    maxPostTransitTime: '1500',
    language: 'en',
  })
  if (leaveAt) q.set('time', isoTime(leaveAt))
  return readPlan(await ask(q, signal), to.name)
}
