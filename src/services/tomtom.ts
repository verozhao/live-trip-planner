/**
 * The requests this site sends to TomTom. They are kept here on their own, with nothing imported,
 * so that the script that sets up the built-in key can send exactly the same ones as a check.
 */
export interface At {
  lat: number
  lon: number
}

const ROUTE = 'https://api.tomtom.com/routing/1/calculateRoute'
const spots = (points: At[]) => points.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join(':')

/** One drive with all that the page shows: the time in traffic, the usual time, slow stretches and the turns. */
export function routeUrl(from: At, to: At, key: string, leaveAt?: string): string {
  const q = new URLSearchParams({
    key,
    traffic: 'true',
    travelMode: 'car',
    routeType: 'fastest',
    computeTravelTimeFor: 'all',
    sectionType: 'traffic',
    instructionsType: 'text',
    language: 'en-US',
  })
  if (leaveAt) q.set('departAt', leaveAt)
  return `${ROUTE}/${spots([from, to])}/json?${q}`
}

/** Only the total time of a drive through these stops in this order, in the traffic of now. Used to compare orders. */
export function totalUrl(points: At[], key: string): string {
  const q = new URLSearchParams({ key, traffic: 'true', travelMode: 'car', routeType: 'fastest', routeRepresentation: 'summaryOnly' })
  return `${ROUTE}/${spots(points)}/json?${q}`
}
