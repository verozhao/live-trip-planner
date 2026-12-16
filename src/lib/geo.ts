import type { LngLat } from './types'

const EARTH_M = 6371008.8
const rad = (d: number) => (d * Math.PI) / 180

/** Straight line distance in meters. */
export function metersBetween(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1])
  const dLon = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Streets are never straight, so on foot the way is about a third longer than the straight line. */
export function walkSecondsGuess(a: LngLat, b: LngLat): number {
  return (metersBetween(a, b) * 1.3) / 1.35
}

/** Decodes Google's polyline format. Routing services use 5, 6 or 7 decimals. */
export function decodeLine(text: string, precision: number): LngLat[] {
  const factor = 10 ** precision
  const out: LngLat[] = []
  let i = 0
  let lat = 0
  let lon = 0
  const next = () => {
    let shift = 1
    let value = 0
    let byte: number
    // Multiplying instead of shifting keeps 7 decimal values from overflowing 32 bits.
    do {
      byte = text.charCodeAt(i++) - 63
      value += (byte & 0x1f) * shift
      shift *= 32
    } while (byte >= 0x20 && i < text.length)
    return value % 2 ? -(value + 1) / 2 : value / 2
  }
  while (i < text.length) {
    lat += next()
    lon += next()
    out.push([lon / factor, lat / factor])
  }
  return out
}

export type Box = [west: number, south: number, east: number, north: number]

export function boxOf(points: LngLat[]): Box | null {
  if (!points.length) return null
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    if (x < box[0]) box[0] = x
    if (y < box[1]) box[1] = y
    if (x > box[2]) box[2] = x
    if (y > box[3]) box[3] = y
  }
  return box
}

/** A box around a point, `meters` in each direction. */
export function boxAround([lon, lat]: LngLat, meters: number): Box {
  const dLat = meters / 111320
  const dLon = dLat / Math.max(0.1, Math.cos(rad(lat)))
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat]
}

export function lineLength(coords: LngLat[]): number {
  let total = 0
  for (let i = 1; i < coords.length; i++) total += metersBetween(coords[i - 1], coords[i])
  return total
}

/** The first `meters` of a line. */
export function lineStart(coords: LngLat[], meters: number): LngLat[] {
  if (coords.length < 2 || meters <= 0) return coords.slice(0, 1)
  const out: LngLat[] = [coords[0]]
  let left = meters
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]
    const b = coords[i]
    const d = metersBetween(a, b)
    if (d >= left) {
      const t = d === 0 ? 0 : left / d
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      return out
    }
    left -= d
    out.push(b)
  }
  return out
}

/** The point halfway along a line. */
export function middleOf(coords: LngLat[]): LngLat {
  return lineStart(coords, lineLength(coords) / 2).at(-1) ?? coords[0]
}
