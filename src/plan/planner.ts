import { driveTotalLive, roadTimes } from '../services/car'
import { bestOrders, type End, orderCost } from './order'

type Point = { lat: number; lon: number }

export interface OrderAdvice {
  /** Positions of the stops in the best order. The first stays first. */
  order: number[]
  /** Seconds saved against the order as it is now. 0 when that is already the best. */
  saves: number
  /** What the times were counted with. */
  basis: 'live traffic' | 'empty roads' | 'walking'
}

const spot = (p: Point) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
const MINUTE = 60000

/** Times between pairs of places that were already asked for. Putting the same stops in a new order needs no request. */
const pairs = new Map<string, number>()
/** Totals with live traffic, kept for five minutes. */
const totals = new Map<string, { at: number; seconds: number }>()

async function timesBetween(by: 'car' | 'foot', stops: Point[], signal?: AbortSignal): Promise<number[][]> {
  const key = (a: Point, b: Point) => `${by}|${spot(a)}>${spot(b)}`
  if (!stops.every((a) => stops.every((b) => pairs.has(key(a, b))))) {
    const table = await roadTimes(by, stops, signal)
    stops.forEach((a, i) => stops.forEach((b, j) => pairs.set(key(a, b), table[i][j])))
  }
  return stops.map((a) => stops.map((b) => pairs.get(key(a, b))!))
}

async function liveTotal(points: Point[], key: string, signal?: AbortSignal): Promise<number> {
  const id = points.map(spot).join('>')
  const known = totals.get(id)
  if (known && Date.now() - known.at < 5 * MINUTE) return known.seconds
  const seconds = await driveTotalLive(points, key, signal)
  totals.set(id, { at: Date.now(), seconds })
  return seconds
}

/** A new order has to save at least a minute, and at least 2 percent, to be worth moving stops around for. */
const worthIt = (now: number, best: number) => now - best >= Math.max(60, now * 0.02)

/**
 * Works out the quickest order for these stops. The times between all stops come from the free road data.
 * With a traffic key, the few best orders are then driven "for real" in the traffic of now, and the quickest wins.
 */
export async function suggestOrder(
  stops: Point[],
  end: End,
  by: 'car' | 'foot',
  trafficKey: string,
  signal?: AbortSignal,
): Promise<OrderAdvice> {
  const current = stops.map((_, i) => i)
  // With fewer than two stops that can change places there is nothing to plan, and nothing to ask.
  if (stops.length - (end === 'last' ? 2 : 1) < 2) return { order: current, saves: 0, basis: by === 'foot' ? 'walking' : 'empty roads' }
  const times = await timesBetween(by, stops, signal)
  const candidates = bestOrders(times, end, 3)
  const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i])

  let basis: OrderAdvice['basis'] = by === 'foot' ? 'walking' : 'empty roads'
  let cost = (order: number[]) => orderCost(times, order, end)

  if (by === 'car' && trafficKey) {
    try {
      const live = new Map<string, number>()
      for (const order of [current, ...candidates.filter((c) => !same(c, current))]) {
        const points = order.map((i) => stops[i])
        live.set(order.join(), await liveTotal(end === 'start' ? [...points, points[0]] : points, trafficKey, signal))
      }
      cost = (order) => live.get(order.join())!
      basis = 'live traffic'
    } catch (e) {
      // A refused key, a used up allowance or a lost connection to TomTom must not stop the planning.
      // The free times still give a good order.
      if (signal?.aborted) throw e
    }
  }

  const now = cost(current)
  const best = candidates.reduce((a, b) => (cost(b) < cost(a) ? b : a), current)
  if (same(best, current) || !worthIt(now, cost(best))) return { order: current, saves: 0, basis }
  return { order: best, saves: now - cost(best), basis }
}
