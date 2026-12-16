import { metersBetween } from './geo'
import type { LngLat } from './types'

/**
 * Shortest order to visit all points, starting from the first one. Distances are straight lines, which is close
 * enough to sort stops inside a city and needs no server. Returns positions in the original list.
 */
export function shortestOrder(points: LngLat[]): number[] {
  const n = points.length
  if (n < 3) return points.map((_, i) => i)
  const d = points.map((a) => points.map((b) => metersBetween(a, b)))

  // Start with "always go to the nearest one next".
  const order = [0]
  const left = new Set(points.map((_, i) => i).slice(1))
  while (left.size) {
    const from = order[order.length - 1]
    let next = -1
    for (const i of left) if (next < 0 || d[from][i] < d[from][next]) next = i
    order.push(next)
    left.delete(next)
  }

  // Then keep turning around or moving pieces of the trip as long as that makes it shorter.
  const length = (o: number[]) => o.reduce((t, v, i) => (i ? t + d[o[i - 1]][v] : 0), 0)
  let best = order
  let bestLength = length(best)
  for (let improved = true; improved; ) {
    improved = false
    for (let i = 1; i < n; i++) {
      for (let j = i; j < n; j++) {
        const piece = best.slice(i, j + 1)
        const rest = [...best.slice(0, i), ...best.slice(j + 1)]
        for (let k = 1; k <= rest.length; k++) {
          for (const p of [piece, [...piece].reverse()]) {
            const candidate = [...rest.slice(0, k), ...p, ...rest.slice(k)]
            const l = length(candidate)
            if (l < bestLength - 0.5) {
              best = candidate
              bestLength = l
              improved = true
            }
          }
        }
        if (improved) break
      }
      if (improved) break
    }
  }
  return best
}
