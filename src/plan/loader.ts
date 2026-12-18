import { metersBetween } from '../lib/geo'
import { HttpError } from '../lib/net'
import type { Stop } from '../lib/types'
import { backupWalk, type CarRoute, driveChain, driveLive, type FootRoute, NoRoad } from '../services/car'
import { findParking } from '../services/parking'
import { planTransit, planWalk } from '../services/transit'
import type { LegData, Load } from './compose'

export interface LegRequest {
  from: Stop
  to: Stop
  leaveAt?: number
  /** Parking place to work out exactly. Only asked for the open leg. */
  spot?: { id: string; lat: number; lon: number }
  open: boolean
}

const SECOND = 1000
const MINUTE = 60 * SECOND

const point = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
export const dataKey = (r: { from: Stop; to: Stop; leaveAt?: number }) =>
  `${point(r.from)}>${point(r.to)}@${r.leaveAt ?? 'now'}`

export const NO_ROAD = 'No road connects these places.'

/** Says what went wrong in words that help. */
export function explain(e: unknown): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You are offline.'
  if (e instanceof DOMException && e.name === 'TimeoutError') return 'The server took too long to answer.'
  if (e instanceof HttpError && e.status === 429) return 'The server is busy. It will be asked again in a moment.'
  if (e instanceof HttpError && e.status >= 500) return 'The server has a problem right now.'
  if (e instanceof NoRoad) return NO_ROAD
  return 'Could not reach the server.'
}

/**
 * Looks up times for every leg and keeps the open one fresh. The free servers are shared with many people,
 * so closed legs are left alone for ten minutes and nothing is asked while the page is hidden.
 */
export class LegLoader {
  private legs = new Map<string, LegData>()
  private snapshot: ReadonlyMap<string, LegData> = new Map()
  private listeners = new Set<() => void>()
  private wanted: LegRequest[] = []
  private key = ''
  /** Why live traffic is off even though there is a key. */
  trafficIssue: string | null = null
  /** When to try live traffic again after the allowance was used up. */
  private trafficPause = Infinity

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = () => this.snapshot

  private publish() {
    this.snapshot = new Map(this.legs)
    for (const fn of this.listeners) fn()
  }

  private patch(id: string, change: Partial<LegData>) {
    this.legs.set(id, { ...this.legs.get(id), ...change })
    this.publish()
  }

  /** Call whenever the trip, the open leg or the traffic key changes. */
  want(requests: LegRequest[], trafficKey: string) {
    if (trafficKey !== this.key) {
      this.key = trafficKey
      this.trafficIssue = null
      this.trafficPause = Infinity
      // Times without traffic and times with traffic must not be mixed up.
      for (const [id, d] of this.legs) this.legs.set(id, { ...d, car: undefined, toSpot: undefined })
      this.publish()
    }
    this.wanted = requests
    this.refresh()
  }

  /** Asks again right away for everything that failed, in one leg or in all of them. */
  retry(id?: string) {
    for (const r of this.wanted) {
      const k = dataKey(r)
      if (id && k !== id) continue
      const d = this.legs.get(k)
      if (!d) continue
      const old = <T>(l?: Load<T>): Load<T> | undefined => (l?.state === 'failed' ? { ...l, at: 0 } : l)
      this.legs.set(k, { ...d, transit: old(d.transit), car: old(d.car), spots: old(d.spots), foot: old(d.foot) })
    }
    this.refresh()
  }

  /** Starts whatever is missing or too old. Cheap to call often. */
  refresh = () => {
    if (typeof document !== 'undefined' && document.hidden) return
    const now = Date.now()
    if (now > this.trafficPause) {
      this.trafficPause = Infinity
      this.trafficIssue = null
    }
    const due = (l: Load<unknown> | undefined, maxAge: number, retryAfter: number) => {
      if (!l) return true
      if (l.state === 'loading' || (l.state === 'failed' && l.why === NO_ROAD)) return false
      return now - l.at > (l.state === 'failed' ? Math.min(maxAge, retryAfter) : maxAge)
    }

    const needCar: LegRequest[] = []
    // The open leg goes first, because someone is looking at it.
    for (const r of [...this.wanted].sort((a, b) => Number(b.open) - Number(a.open))) {
      const id = dataKey(r)
      const d = this.legs.get(id) ?? {}
      const retryAfter = r.open ? 30 * SECOND : 90 * SECOND
      const isNow = r.leaveAt === undefined

      if (due(d.transit, r.open && isNow ? MINUTE : 10 * MINUTE, retryAfter)) this.loadTransit(id, r)
      if (due(d.spots, Infinity, retryAfter)) this.loadSpots(id, r)
      const carAge = !this.key ? Infinity : r.open && isNow ? 2 * MINUTE : 10 * MINUTE
      if (due(d.car, carAge, retryAfter)) needCar.push(r)
      if (r.open && r.spot && due(d.toSpot?.[r.spot.id], carAge, retryAfter)) this.loadToSpot(id, r, r.spot)
    }
    if (needCar.length) this.loadCars(needCar)
  }

  private async run<K extends 'transit' | 'car' | 'spots' | 'foot'>(
    id: string,
    field: K,
    job: () => Promise<NonNullable<LegData[K]>['value']>,
  ) {
    const before = this.legs.get(id)?.[field]?.value
    this.patch(id, { [field]: { state: 'loading', value: before, at: Date.now() } })
    try {
      this.patch(id, { [field]: { state: 'ready', value: await job(), at: Date.now() } })
      return true
    } catch (e) {
      this.patch(id, { [field]: { state: 'failed', value: before, at: Date.now(), why: explain(e) } })
      return false
    }
  }

  private async loadTransit(id: string, r: LegRequest) {
    const ok = await this.run(id, 'transit', () => planTransit(r.from, r.to, r.leaveAt))
    const close = metersBetween([r.from.lon, r.from.lat], [r.to.lon, r.to.lat]) < 8000
    const d = this.legs.get(id)
    if (close && !d?.foot && !d?.transit?.value?.walk && (!ok || d?.transit?.value)) {
      await this.run(id, 'foot', () => backupWalk(r.from, r.to))
    }
  }

  private loadSpots(id: string, r: LegRequest) {
    // Two legs can end at the same place. One lookup is enough.
    const tail = `>${point(r.to)}@`
    for (const [other, d] of this.legs) {
      if (other !== id && other.includes(tail) && d.spots?.state === 'ready') {
        this.patch(id, { spots: d.spots })
        return
      }
    }
    void this.run(id, 'spots', () => findParking(r.to))
  }

  /** Live traffic when there is a working key, the road network alone when not. */
  private async drive(from: { lat: number; lon: number }, to: { lat: number; lon: number }, leaveAt?: number): Promise<CarRoute> {
    const key = this.key
    if (key && !this.trafficIssue) {
      try {
        return await driveLive(from, to, key, leaveAt)
      } catch (e) {
        if (!(e instanceof HttpError) || ![401, 403, 429].includes(e.status)) throw e
        if (key === this.key) {
          if (e.status === 429) this.trafficPause = Date.now() + 10 * MINUTE
          this.trafficIssue =
            e.status === 429
              ? 'The free traffic allowance is used up for now, so driving times are without traffic.'
              : 'TomTom did not accept the traffic key, so driving times are without traffic.'
          this.publish()
        }
      }
    }
    const [route] = await driveChain([from, to])
    // The key can arrive while this was on its way. Then the answer without traffic is already out of date.
    return key === this.key ? route : this.drive(from, to, leaveAt)
  }

  /** Without traffic the time of day makes no difference, so a leg that was only moved in time is not asked again. */
  private reuseCar(r: LegRequest): boolean {
    if (this.key && !this.trafficIssue) return false
    const id = dataKey(r)
    const head = id.slice(0, id.lastIndexOf('@') + 1)
    for (const [other, d] of this.legs) {
      if (other !== id && other.startsWith(head) && d.car?.state === 'ready' && !d.car.value.live) {
        this.patch(id, { car: d.car, toSpot: d.toSpot })
        return true
      }
    }
    return false
  }

  private async loadCars(all: LegRequest[]) {
    const need = all.filter((r) => !this.reuseCar(r))
    if (!need.length) return
    const key = this.key
    // Without traffic one request can answer the whole trip, as long as the legs follow each other.
    const chain = this.wanted
    const linked = chain.every((r, i) => i === 0 || point(chain[i - 1].to) === point(r.from))
    if ((!this.key || this.trafficIssue) && linked && need.length > 1 && chain.length <= 24) {
      const ids = chain.map(dataKey)
      const since = Date.now()
      for (const id of ids) {
        const d = this.legs.get(id)
        if (!d?.car?.value) this.legs.set(id, { ...d, car: { state: 'loading', at: since } })
      }
      this.publish()
      try {
        const routes = await driveChain([chain[0].from, ...chain.map((r) => r.to)])
        if (key === this.key) {
          ids.forEach((id, i) => {
            this.legs.set(id, { ...this.legs.get(id), car: { state: 'ready', value: routes[i], at: Date.now() } })
          })
          this.publish()
          return
        }
      } catch {
        // One impossible leg, such as a trip over an ocean, fails the whole chain. Ask leg by leg instead.
      }
    }
    for (const r of need) void this.run(dataKey(r), 'car', () => this.drive(r.from, r.to, r.leaveAt))
  }

  private async walk(from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<FootRoute> {
    return (await planWalk(from, to).catch(() => null)) ?? backupWalk(from, to)
  }

  private async loadToSpot(id: string, r: LegRequest, spot: NonNullable<LegRequest['spot']>) {
    const set = (l: Load<{ car: CarRoute; foot: FootRoute }>) =>
      this.patch(id, { toSpot: { ...this.legs.get(id)?.toSpot, [spot.id]: l } })
    const before = this.legs.get(id)?.toSpot?.[spot.id]?.value
    set({ state: 'loading', value: before, at: Date.now() })
    try {
      const [car, foot] = await Promise.all([
        this.drive(r.from, spot, r.leaveAt),
        before?.foot ?? this.walk(spot, r.to),
      ])
      set({ state: 'ready', value: { car, foot }, at: Date.now() })
    } catch (e) {
      set({ state: 'failed', value: before, at: Date.now(), why: explain(e) })
    }
  }
}
