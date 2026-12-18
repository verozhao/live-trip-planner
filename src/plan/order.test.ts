import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bestOrders, type End, orderCost } from './order'
import { suggestOrder } from './planner'

/** Times that are not the same in both directions, like real streets with one-way roads. */
function table(n: number, seed: number): number[][] {
  let x = seed
  const next = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648)
  const at = Array.from({ length: n }, () => [next() * 100, next() * 100])
  return at.map((a, i) => at.map((b, j) => (i === j ? 0 : Math.hypot(a[0] - b[0], a[1] - b[1]) * (0.8 + 0.4 * next()))))
}

/** Every possible order, the slow and sure way. */
function tryAll(times: number[][], end: End): number {
  const n = times.length
  const last = end === 'last' ? n - 1 : -1
  const free = Array.from({ length: n }, (_, i) => i).filter((i) => i !== 0 && i !== last)
  const all = (rest: number[]): number[][] => (rest.length ? rest.flatMap((v) => all(rest.filter((w) => w !== v)).map((o) => [v, ...o])) : [[]])
  return Math.min(...all(free).map((o) => orderCost(times, last < 0 ? [0, ...o] : [0, ...o, last], end)))
}

describe('the quickest order', () => {
  it('finds the true best for every kind of trip end', () => {
    for (const end of ['anywhere', 'last', 'start'] as const) {
      for (const seed of [1, 2, 3]) {
        const times = table(7, seed)
        const [best] = bestOrders(times, end)
        expect(orderCost(times, best, end)).toBeCloseTo(tryAll(times, end), 6)
        expect(best[0]).toBe(0)
        expect([...best].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6])
        if (end === 'last') expect(best[6]).toBe(6)
      }
    }
  })

  it('counts the way back when the trip returns to the start', () => {
    const times = [
      [0, 1, 9],
      [1, 0, 1],
      [1, 9, 0],
    ]
    expect(orderCost(times, [0, 1, 2], 'anywhere')).toBe(2)
    expect(orderCost(times, [0, 1, 2], 'start')).toBe(3)
    expect(bestOrders(times, 'start')[0]).toEqual([0, 1, 2])
  })

  it('gives the next best orders too, quickest first', () => {
    const times = table(6, 5)
    const top = bestOrders(times, 'anywhere', 3)
    expect(top).toHaveLength(3)
    const costs = top.map((o) => orderCost(times, o, 'anywhere'))
    expect(costs).toEqual([...costs].sort((a, b) => a - b))
    expect(new Set(top.map((o) => o.join())).size).toBe(3)
  })

  it('leaves out orders that use a road that does not exist', () => {
    const times = [
      [0, 5, 1, 1],
      [5, 0, Infinity, 1],
      [1, 1, 0, 1],
      [1, 1, 1, 0],
    ]
    for (const order of bestOrders(times, 'anywhere', 3)) expect(Number.isFinite(orderCost(times, order, 'anywhere'))).toBe(true)
  })

  it('still finds a good order for many stops', () => {
    // Twelve stops are too many to try all orders in the page, so the answer is checked against a slower exact method.
    const n = 12
    const times = table(n, 9)
    const [found] = bestOrders(times, 'anywhere')
    expect([...found].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i))
    const best = new Map<string, number>()
    const go = (at: number, seen: number): number => {
      if (seen === (1 << n) - 1) return 0
      const id = `${at}|${seen}`
      if (best.has(id)) return best.get(id)!
      let low = Infinity
      for (let v = 1; v < n; v++) if (!(seen & (1 << v))) low = Math.min(low, times[at][v] + go(v, seen | (1 << v)))
      best.set(id, low)
      return low
    }
    expect(orderCost(times, found, 'anywhere')).toBeLessThan(go(0, 1) * 1.08)
  })
})

describe('planning the order of a trip', () => {
  // Four places on a line. They are entered in a zigzag, so the best order is clear: 0, 2, 1, 3.
  const stops = [0, 2, 1, 3].map((x) => ({ lat: 40.44, lon: -80 + x / 100 }))
  const east = (p: { lon: number }) => Math.round((p.lon + 80) * 100)
  let asked: string[]
  let traffic: (order: number[]) => { status?: number; seconds?: number }
  let hour = Date.UTC(2026, 11, 18, 15, 0)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime((hour += 3600000))
    asked = []
    traffic = () => ({ status: 403 })
    vi.stubGlobal('fetch', async (address: string) => {
      asked.push(address)
      if (address.includes('/table/')) {
        const at = address.split('/driving/')[1].split('?')[0].split(';').map((c) => ({ lon: Number(c.split(',')[0]) }))
        return new Response(JSON.stringify({ code: 'Ok', durations: at.map((a) => at.map((b) => Math.abs(east(a) - east(b)) * 600)) }))
      }
      if (address.includes('tomtom')) {
        const order = address.split('/calculateRoute/')[1].split('/json')[0].split(':').map((c) => east({ lon: Number(c.split(',')[1]) }))
        const { status = 200, seconds } = traffic(order)
        return new Response(JSON.stringify({ routes: [{ summary: { travelTimeInSeconds: seconds }, legs: [] }] }), { status })
      }
      return new Response('{}', { status: 404 })
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const wait = async <T>(p: Promise<T>) => {
    await vi.advanceTimersByTimeAsync(9000)
    return p
  }
  const count = (part: string) => asked.filter((u) => u.includes(part)).length

  it('offers the quicker order and says how much it saves', async () => {
    const advice = await wait(suggestOrder(stops, 'anywhere', 'car', ''))
    // Entered: 0, 2, 1, 3 costs 2 + 1 + 2 = 5 steps of ten minutes. Best: 0, 1, 2, 3 costs 3.
    expect(advice).toEqual({ order: [0, 2, 1, 3], saves: 1200, basis: 'empty roads' })
    expect(count('/table/')).toBe(1)
    expect(count('tomtom')).toBe(0)
  })

  it('says so when the order is already the best, and asks nothing again for the same places', async () => {
    const sorted = [stops[0], stops[2], stops[1], stops[3]]
    await wait(suggestOrder(sorted, 'anywhere', 'car', ''))
    expect(await wait(suggestOrder(sorted, 'last', 'car', ''))).toMatchObject({ order: [0, 1, 2, 3], saves: 0 })
    expect(count('/table/')).toBe(0)
  })

  it('lets live traffic decide between the best orders when there is a key', async () => {
    // A jam between the places 1 and 2 makes the order that looked best the slowest one.
    traffic = (order) => ({ seconds: order.slice(1).reduce((t, v, i) => t + Math.abs(v - order[i]) * 600 + ([v, order[i]].sort().join() === '1,2' ? 3000 : 0), 0) })
    const advice = await wait(suggestOrder(stops, 'anywhere', 'car', 'key'))
    expect(advice.basis).toBe('live traffic')
    const visited = advice.order.map((i) => east(stops[i]))
    for (let i = 1; i < visited.length; i++) expect([visited[i - 1], visited[i]].sort().join()).not.toBe('1,2')
    expect(count('tomtom')).toBeLessThanOrEqual(4)
  })

  it('still plans when the key is refused', async () => {
    const advice = await wait(suggestOrder(stops.map((s) => ({ ...s, lat: 40.45 })), 'anywhere', 'car', 'bad key'))
    expect(advice).toMatchObject({ order: [0, 2, 1, 3], basis: 'empty roads' })
  })

  it('has nothing to plan with fewer than two stops that can move', async () => {
    expect(await suggestOrder(stops.slice(0, 2), 'anywhere', 'car', '')).toMatchObject({ saves: 0 })
    expect(await suggestOrder(stops.slice(0, 3), 'last', 'car', '')).toMatchObject({ saves: 0 })
    expect(asked).toEqual([])
  })
})
