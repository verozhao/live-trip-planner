/** Where a trip ends when its stops are put in the best order. It always starts at the first stop. */
export type End = 'anywhere' | 'last' | 'start'

/** Seconds on the road when the stops are visited in this order. `times[a][b]` is the time from a to b. */
export function orderCost(times: number[][], order: number[], end: End): number {
  let total = 0
  for (let i = 1; i < order.length; i++) total += times[order[i - 1]][order[i]]
  if (end === 'start' && order.length > 1) total += times[order[order.length - 1]][order[0]]
  return total
}

/**
 * The quickest orders to visit all stops, best first. Up to ten stops every possible order is tried, so the
 * answer is the true best. With more stops it is a good order, found by improving step by step.
 */
export function bestOrders(times: number[][], end: End, keep = 3): number[][] {
  const n = times.length
  const all = Array.from({ length: n }, (_, i) => i)
  if (n < 3) return [all]
  const last = end === 'last' ? n - 1 : -1
  const free = all.filter((i) => i !== 0 && i !== last)
  // Always a copy, because the path below is changed again while the search goes on.
  const finish = (path: number[]) => (last < 0 ? [...path] : [...path, last])
  if (free.length > 8) return [improve(times, finish(nearestFirst(times, free)), end, last >= 0)]

  const top: { cost: number; order: number[] }[] = []
  const path = [0]
  const used = new Set<number>()
  const walk = (cost: number) => {
    // Nothing that is already slower than the slowest kept order can still win.
    if (top.length === keep && cost >= top[keep - 1].cost) return
    if (path.length === free.length + 1) {
      const order = finish(path)
      const tail = path[path.length - 1]
      const total = cost + (last >= 0 ? times[tail][last] : 0) + (end === 'start' ? times[order[order.length - 1]][0] : 0)
      if (!Number.isFinite(total)) return
      top.push({ cost: total, order })
      top.sort((a, b) => a.cost - b.cost)
      if (top.length > keep) top.pop()
      return
    }
    for (const next of free) {
      if (used.has(next)) continue
      used.add(next)
      path.push(next)
      walk(cost + times[path[path.length - 2]][next])
      path.pop()
      used.delete(next)
    }
  }
  walk(0)
  return top.length ? top.map((t) => t.order) : [all]
}

function nearestFirst(times: number[][], free: number[]): number[] {
  const path = [0]
  const left = new Set(free)
  while (left.size) {
    const from = path[path.length - 1]
    let next = -1
    for (const i of left) if (next < 0 || times[from][i] < times[from][next]) next = i
    path.push(next)
    left.delete(next)
  }
  return path
}

/** Keeps moving and turning around pieces of the trip for as long as that makes it quicker. */
function improve(times: number[][], start: number[], end: End, lastStays: boolean): number[] {
  let best = start
  let bestCost = orderCost(times, best, end)
  const stop = lastStays ? best.length - 1 : best.length
  for (let better = true; better; ) {
    better = false
    search: for (let i = 1; i < stop; i++) {
      for (let j = i; j < Math.min(stop, i + 4); j++) {
        const piece = best.slice(i, j + 1)
        const rest = [...best.slice(0, i), ...best.slice(j + 1)]
        const room = lastStays ? rest.length - 1 : rest.length
        for (let k = 1; k <= room; k++) {
          for (const p of [piece, [...piece].reverse()]) {
            const candidate = [...rest.slice(0, k), ...p, ...rest.slice(k)]
            const cost = orderCost(times, candidate, end)
            if (cost < bestCost - 0.5) {
              best = candidate
              bestCost = cost
              better = true
              break search
            }
          }
        }
      }
    }
  }
  return best
}
