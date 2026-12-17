import type { LegChoice, Stop, Trip } from './types'
import { MODES } from './types'

const round = (n: number) => Math.round(n * 1e5) / 1e5

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): string {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)))
}

export const newId = () => Math.random().toString(36).slice(2, 9)

export const legKey = (from: { id: string }, to: { id: string }) => `${from.id}>${to.id}`

/**
 * Puts the whole trip after the # of the address. Browsers never send that part to a server,
 * so a shared trip stays between the people who have the link.
 */
export function tripToHash(trip: Trip): string {
  const stops = trip.stops.map((s) => [s.name, s.address, round(s.lat), round(s.lon)])
  const picks = trip.stops.slice(1).map((to, i) => {
    const { mode, leaveAt, wait, spot } = trip.choices[legKey(trip.stops[i], to)] ?? {}
    return [mode ? MODES.indexOf(mode) : null, leaveAt ?? null, wait ?? null, spot ?? null]
  })
  return `#trip=${toBase64Url(JSON.stringify({ s: stops, c: picks }))}`
}

export function tripFromHash(hash: string): Trip | null {
  const packed = /[#&]trip=([\w-]+)/.exec(hash)?.[1]
  if (!packed) return null
  try {
    const data = JSON.parse(fromBase64Url(packed)) as { s?: unknown; c?: unknown }
    if (!Array.isArray(data.s)) return null
    const stops: Stop[] = []
    for (const row of data.s.slice(0, 60)) {
      if (!Array.isArray(row)) return null
      const [name, address, lat, lon] = row as unknown[]
      if (typeof name !== 'string' || typeof lat !== 'number' || typeof lon !== 'number') return null
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null
      stops.push({
        id: newId(),
        name: name.slice(0, 200),
        address: typeof address === 'string' ? address.slice(0, 300) : '',
        lat,
        lon,
      })
    }
    const choices: Record<string, LegChoice> = {}
    if (Array.isArray(data.c)) {
      data.c.forEach((row: unknown, i) => {
        if (!Array.isArray(row) || !stops[i + 1]) return
        const [m, leaveAt, wait, spot] = row as unknown[]
        const pick: LegChoice = {}
        if (typeof m === 'number' && MODES[m]) pick.mode = MODES[m]
        if (typeof leaveAt === 'number' && Number.isFinite(new Date(leaveAt).getTime())) pick.leaveAt = leaveAt
        if (typeof wait === 'number' && wait >= 0 && wait <= 60) pick.wait = wait
        if (typeof spot === 'string') pick.spot = spot.slice(0, 40)
        if (Object.keys(pick).length) choices[legKey(stops[i], stops[i + 1])] = pick
      })
    }
    return stops.length ? { stops, choices } : null
  } catch {
    return null
  }
}
