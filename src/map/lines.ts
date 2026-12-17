import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from 'geojson'
import { lineLength, lineStart } from '../lib/geo'
import type { LngLat, PathPart } from '../lib/types'

/** One leg as the map needs it. */
export interface LegDrawing {
  /** Position in the trip, 0 for the first leg. */
  index: number
  ends: [LngLat, LngLat]
  /** The chosen way. Empty while it is being looked up. */
  paths: PathPart[]
  /** "27 min" */
  label: string
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

/** All the ground a leg covers as one line, or a straight line while the real one is unknown. */
export function wholeLine(leg: LegDrawing): LngLat[] {
  const all = leg.paths.filter((p) => p.kind !== 'jam').flatMap((p) => p.coords)
  return all.length > 1 ? all : leg.ends
}

/** The dim lines between stops. The open leg is left out, because it is drawn lit instead. */
export function dimLines(legs: LegDrawing[], open: number | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: legs
      .filter((l) => l.index !== open)
      .map((l): Feature<MultiLineString | LineString> => {
        const parts = l.paths.filter((p) => p.kind !== 'jam' && p.coords.length > 1).map((p) => p.coords)
        return {
          type: 'Feature',
          id: l.index,
          properties: { leg: l.index, known: parts.length > 0 },
          geometry: parts.length ? { type: 'MultiLineString', coordinates: parts } : { type: 'LineString', coordinates: l.ends },
        }
      }),
  }
}

/** The lit line, drawn up to `share` of its length so it can run from one stop to the other. */
export function litLine(leg: LegDrawing | null, share = 1): FeatureCollection {
  if (!leg) return EMPTY
  const base = leg.paths.filter((p) => p.kind !== 'jam' && p.coords.length > 1)
  const parts: PathPart[] = base.length ? base : [{ kind: 'walk', coords: leg.ends }]
  const features: Feature<LineString | Point>[] = []
  let left = parts.reduce((t, p) => t + lineLength(p.coords), 0) * share
  for (const part of parts) {
    if (left <= 0) break
    const length = lineLength(part.coords)
    const coords = share >= 1 || length <= left ? part.coords : lineStart(part.coords, left)
    left -= length
    if (coords.length < 2) continue
    features.push({
      type: 'Feature',
      properties: { kind: part.kind, color: part.color ?? null },
      geometry: { type: 'LineString', coordinates: coords },
    })
    if (part.kind === 'transit') {
      const ends = coords === part.coords ? [coords[0], coords.at(-1)!] : [coords[0]]
      for (const at of ends) {
        features.push({
          type: 'Feature',
          properties: { kind: 'board', color: part.color ?? null },
          geometry: { type: 'Point', coordinates: at },
        })
      }
    }
  }
  if (share >= 1) {
    for (const part of leg.paths) {
      if (part.kind === 'jam' && part.coords.length > 1) {
        features.push({ type: 'Feature', properties: { kind: 'jam' }, geometry: { type: 'LineString', coordinates: part.coords } })
      }
    }
  }
  return { type: 'FeatureCollection', features }
}

/** Where the time of a leg can stand: halfway along its line, or a bit before or after when that spot is taken. */
export function labelSpots(leg: LegDrawing): LngLat[] {
  const line = wholeLine(leg)
  const length = lineLength(line)
  return [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((share) => lineStart(line, length * share).at(-1)!)
}
