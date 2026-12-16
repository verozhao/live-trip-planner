import type { Place } from '../lib/types'

/**
 * Uber only gives live pickup times to approved business partners, and Lyft has no open page for them either.
 * So the wait starts as a plain guess, the page says it is a guess, and the person can open either app with
 * both ends filled in, read the real wait there, and set it here.
 */
export const GUESSED_WAIT_MIN = 5

const near = (n: number) => Number(n.toFixed(6))

/** Format from Uber's own guide for links into its app. Opens the app on a phone and the website on a computer. */
export function uberLink(from: Place, to: Place): string {
  const spot = (p: Place) =>
    JSON.stringify({ latitude: near(p.lat), longitude: near(p.lon), addressLine1: p.name, addressLine2: p.address })
  return `https://m.uber.com/looking?pickup=${encodeURIComponent(spot(from))}&drop[0]=${encodeURIComponent(spot(to))}`
}

export function lyftLink(from: Place, to: Place): string {
  const q = new URLSearchParams({
    id: 'lyft',
    'pickup[latitude]': String(near(from.lat)),
    'pickup[longitude]': String(near(from.lon)),
    'destination[latitude]': String(near(to.lat)),
    'destination[longitude]': String(near(to.lon)),
  })
  return `https://lyft.com/ride?${q}`
}

/** Hands a leg to a navigation app for spoken directions. */
export function googleMapsLink(
  from: { lat: number; lon: number } | null,
  to: { lat: number; lon: number },
  mode: 'driving' | 'walking' | 'transit',
): string {
  const at = (p: { lat: number; lon: number }) => `${near(p.lat)},${near(p.lon)}`
  const q = new URLSearchParams({ api: '1', destination: at(to), travelmode: mode })
  if (from) q.set('origin', at(from))
  return `https://www.google.com/maps/dir/?${q}`
}
