/** [longitude, latitude], the order GeoJSON and the map use. */
export type LngLat = [number, number]

export interface Place {
  name: string
  address: string
  lat: number
  lon: number
}

export interface Stop extends Place {
  id: string
}

export type Mode = 'transit' | 'walk' | 'ride' | 'drive'
export const MODES: readonly Mode[] = ['transit', 'walk', 'ride', 'drive']

/** What the person picked for one leg. Anything left out falls back to a default. */
export interface LegChoice {
  mode?: Mode
  /** Epoch ms. Left out means "right now". */
  leaveAt?: number
  /** Minutes until an Uber or Lyft arrives, as read from the app. */
  wait?: number
  /** Id of the parking place to use. */
  spot?: string
  /** Id of the picked departure. Forgotten once it has left. */
  departure?: string
}

/** Which way to show for legs where nothing was picked. */
export type Prefer = 'fastest' | Mode

export interface Trip {
  stops: Stop[]
  /** Keyed by `${from.id}>${to.id}`. */
  choices: Record<string, LegChoice>
}

/** A stretch of time, drawn to scale on the clock. */
export interface TrackPart {
  kind: 'stay' | 'walk' | 'wait' | 'transit' | 'car' | 'delay'
  seconds: number
  label?: string
  color?: string
  textColor?: string
}

/** A stretch of ground, drawn on the map. */
export interface PathPart {
  kind: 'walk' | 'transit' | 'car' | 'jam'
  coords: LngLat[]
  color?: string
}

export interface Step {
  kind: 'walk' | 'board' | 'car' | 'call' | 'park'
  title: string
  detail?: string
  /** Epoch ms when the step starts. */
  at?: number
  /** Timetable time, when the live time is different. */
  plannedAt?: number
  /** True when the vehicle reports where it is, false when only the timetable is known. */
  live?: boolean
  badge?: { text: string; color: string; textColor: string }
  /** Stops passed on the way, the last one is where to get off. */
  passes?: string[]
  /** Street by street directions. */
  turns?: string[]
  alerts?: { title: string; text: string }[]
}

/** Where a time comes from, so the page can say so. */
export type Source = 'live' | 'timetable' | 'no-traffic' | 'distance'

/** One way to do one leg. */
export interface Way {
  id: string
  mode: Mode
  /** Short name such as "Bus 61B". */
  title: string
  /** Epoch ms when you have to set off, and when you get there. */
  leaveAt: number
  arriveAt: number
  track: TrackPart[]
  paths: PathPart[]
  steps: Step[]
  source: Source
  /** One short line about how it is running: "7 min late". */
  note?: string
  changes?: number
  meters?: number
}
