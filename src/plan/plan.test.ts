import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import osrmCar from '../test/fixtures/osrm-car.json'
import parking from '../test/fixtures/parking-pittsburgh.json'
import planNewYork from '../test/fixtures/plan-new-york.json'
import planPittsburgh from '../test/fixtures/plan-pittsburgh.json'
import valhallaWalk from '../test/fixtures/valhalla-walk.json'
import type { Stop, Way } from '../lib/types'
import type { CarRoute } from '../services/car'
import type { ParkingSpot } from '../services/parking'
import { readPlan, type PlanAnswer } from '../services/transit'
import { fastestForTrip, legOfTrip, type LegData, trafficNote, viewLeg } from './compose'
import { dataKey, LegLoader, type LegRequest, NO_ROAD } from './loader'

const a: Stop = { id: 'a', name: 'Campus', address: '', lat: 40.4433, lon: -79.9436 }
const b: Stop = { id: 'b', name: 'Museum', address: '', lat: 40.4406, lon: -79.9959 }
const c: Stop = { id: 'c', name: 'Dinner', address: '', lat: 40.4484, lon: -80.0024 }
const MIN = 60000

const ready = <T>(value: T) => ({ state: 'ready' as const, value, at: 0 })
const car = (over: Partial<CarRoute> = {}): CarRoute => ({
  seconds: 600,
  meters: 5000,
  coords: [
    [a.lon, a.lat],
    [b.lon, b.lat],
  ],
  turns: [],
  live: false,
  delay: 0,
  jams: [],
  ...over,
})
const garage = (id: string, walkSeconds: number): ParkingSpot => ({
  id,
  name: `Garage ${id}`,
  named: true,
  kind: 'Garage',
  fee: 'paid',
  lat: 40.441,
  lon: -79.995,
  meters: walkSeconds,
  walkSeconds,
  known: true,
})
const sum = (w: Way) => w.track.reduce((t, p) => t + p.seconds, 0)

describe('comparing the ways for one leg', () => {
  const transit = readPlan(planPittsburgh as PlanAnswer, b.name)
  const start = transit.ways[0].leaveAt - 3 * MIN
  const data: LegData = {
    transit: ready(transit),
    car: ready(car({ live: true, delay: 180, versusUsual: 240 })),
    spots: ready([garage('one', 240), garage('two', 60)]),
  }

  it('counts everything from the same moment, so the lines can share one clock', () => {
    const v = viewLeg(a, b, data, {}, 'fastest', start)
    for (const way of Object.values(v.ways)) {
      if (way) expect(Math.abs(sum(way) - (way.arriveAt - start) / 1000)).toBeLessThan(90)
    }
    expect(v.ways.transit!.track[0]).toMatchObject({ kind: 'stay', seconds: 180 })
  })

  it('adds the wait to a ride and the walk to a drive', () => {
    const v = viewLeg(a, b, data, {}, 'fastest', start)
    expect(v.ways.ride!.arriveAt).toBe(start + (5 * 60 + 600) * 1000)
    expect(v.ways.drive!.arriveAt).toBe(start + (600 + 240) * 1000)
    expect(v.fastest).toBe('drive')
  })

  it('picks the quickest of all ways, also when the car time has no traffic in it', () => {
    const noTraffic = { ...data, car: ready(car()) }
    const v = viewLeg(a, b, noTraffic, {}, 'fastest', start)
    expect(v.fastest).toBe('drive')
    // The page still says that this time does not count traffic.
    expect(v.ways.drive!.source).toBe('no-traffic')
  })

  it('picks nothing before transit has answered, so the pick does not jump', () => {
    expect(viewLeg(a, b, { car: ready(car()) }, {}, 'fastest', start).fastest).toBeNull()
    const down = { state: 'failed' as const, at: 0, why: '' }
    expect(viewLeg(a, b, { car: ready(car()), transit: down }, {}, 'fastest', start).fastest).toBe('drive')
  })

  it('uses the wait and the parking place that were picked', () => {
    const v = viewLeg(a, b, data, { wait: 0, spot: 'two' }, 'fastest', start)
    expect(v.ways.ride!.arriveAt).toBe(start + 600 * 1000)
    expect(v.ways.ride!.track[0].kind).toBe('car')
    expect(v.spot!.id).toBe('two')
    expect(v.ways.drive!.arriveAt).toBe(start + 660 * 1000)
  })

  it('shows the same walk in the parking list and in the headline', () => {
    const foot = { seconds: 400, meters: 420, coords: [] }
    const v = viewLeg(a, b, { ...data, toSpot: { one: ready({ car: car(), foot }) } }, {}, 'fastest', start)
    expect(v.spot).toMatchObject({ id: 'one', walkSeconds: 400, routed: true })
    expect(v.spots[1]).toMatchObject({ id: 'two', walkSeconds: 60 })
    expect(v.spots[1].routed).toBeUndefined()
    expect(v.ways.drive!.arriveAt).toBe(start + (600 + 400) * 1000)
  })

  it('splits traffic from driving', () => {
    const v = viewLeg(a, b, data, {}, 'fastest', start)
    expect(v.ways.ride!.track.map((p) => p.kind)).toEqual(['wait', 'car', 'delay'])
    expect(v.ways.ride!.note).toBe('4 min slower than usual')
    expect(trafficNote(car({ live: true, versusUsual: 20 }))).toBe('traffic is normal')
    expect(trafficNote(car())).toBeUndefined()
  })

  it('forgets departures that have left', () => {
    const late = viewLeg(a, b, data, {}, 'fastest', transit.ways[0].leaveAt + 2 * MIN)
    expect(late.departures.every((d) => d.leaveAt >= transit.ways[0].leaveAt)).toBe(true)
    const gone = viewLeg(a, b, data, { departure: transit.ways[0].id }, 'fastest', start + 10 * 60 * MIN)
    expect(gone.ways.transit).toBeNull()
  })

  it('keeps a picked way, and falls back to the usual one', () => {
    expect(viewLeg(a, b, data, { mode: 'walk' }, 'drive', start).chosen).toBe('walk')
    expect(viewLeg(a, b, data, {}, 'transit', start).chosen).toBe('transit')
    expect(viewLeg(a, b, undefined, {}, 'fastest', start).chosen).toBe('transit')
  })

  it('suggests fewer changes when the gain is small', () => {
    const base = transit.ways[0]
    const quick = { ...base, id: 'quick', changes: 2, arriveAt: base.arriveAt - 9 * MIN }
    const v = viewLeg(a, b, { transit: ready({ ...transit, ways: [quick, base] }) }, {}, 'transit', start)
    expect(v.ways.transit!.id).toBe(base.id)
  })

  it('suggests a change of bus over a long walk', () => {
    // The case from a real trip: one bus and 25 minutes on foot, or two buses and arriving 2 minutes earlier.
    const base = transit.ways[0]
    const longWalk = { ...base, id: 'long walk', changes: 0, track: [{ kind: 'transit' as const, seconds: 1800 }, { kind: 'walk' as const, seconds: 1500 }] }
    const twoBuses = { ...base, id: 'two buses', changes: 1, arriveAt: base.arriveAt - 2 * MIN, track: [{ kind: 'transit' as const, seconds: 3000 }, { kind: 'walk' as const, seconds: 240 }] }
    const v = viewLeg(a, b, { transit: ready({ ...transit, ways: [longWalk, twoBuses] }) }, {}, 'transit', start)
    expect(v.ways.transit!.id).toBe('two buses')
  })
})

describe('one way of travelling for the whole trip', () => {
  const transit = readPlan(planPittsburgh as PlanAnswer, b.name)
  const start = transit.ways[0].leaveAt - 3 * MIN
  const foot = (seconds: number) => ready({ seconds, meters: seconds, coords: [] })
  // Driving wins the first leg by a minute, a taxi wins the second. Per leg that would be "drive, then taxi".
  const one = viewLeg(a, b, { transit: ready(transit), car: ready(car({ seconds: 600 })), spots: ready([garage('g', 180)]), foot: foot(3000) }, {}, 'fastest', start)
  const two = viewLeg(b, c, { transit: ready({ ...transit, ways: [] }), car: ready(car({ seconds: 300 })), spots: ready([garage('h', 600)]), foot: foot(2400) }, {}, 'fastest', start)

  it('does not switch between the own car and a taxi from leg to leg', () => {
    expect([one.fastest, two.fastest]).toEqual(['drive', 'ride'])
    const whole = fastestForTrip([one, two])
    expect(whole).toBe('ride')
    expect([one, two].map((v) => legOfTrip(v, whole))).toEqual(['ride', 'ride'])
  })

  it('walks a short hop, but not when the own car has to come along', () => {
    const hop = viewLeg(a, b, { transit: ready({ ...transit, ways: [] }), car: ready(car({ seconds: 120 })), foot: foot(300) }, {}, 'fastest', start)
    expect(legOfTrip(hop, 'ride')).toBe('walk')
    expect(legOfTrip(hop, 'transit')).toBe('walk')
    expect(legOfTrip(hop, 'drive')).toBe('drive')
  })

  it('waits until every leg has its times', () => {
    const loading = viewLeg(b, c, { car: ready(car()) }, {}, 'fastest', start)
    expect(fastestForTrip([one, loading])).toBeNull()
    expect(legOfTrip(loading, null)).toBe(loading.chosen)
  })
})

describe('loading', () => {
  const calls: string[] = []
  // Each test starts an hour later, because the one-request-per-second queue remembers real moments.
  let today = Date.UTC(2026, 11, 16, 22, 20)
  let answer: (url: string) => { status?: number; body: unknown }
  const usual = (url: string) => {
    if (url.includes('transitous')) return { body: planPittsburgh }
    if (url.includes('routed-')) {
      const legs = url.split('/driving/')[1].split('?')[0].split(';').length - 1
      const all = osrmCar.routes[0].legs
      return { body: { code: 'Ok', routes: [{ legs: Array.from({ length: legs }, (_, i) => all[i % all.length]) }] } }
    }
    if (url.includes('valhalla')) return { body: valhallaWalk }
    if (url.includes('postpass')) return { body: parking }
    return { status: 404, body: {} }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime((today += 60 * MIN))
    calls.length = 0
    answer = usual
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      const { status = 200, body } = answer(url)
      return new Response(JSON.stringify(body), { status })
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const legs = (open?: number): LegRequest[] => [
    { from: a, to: b, open: open === 0 },
    { from: b, to: c, open: open === 1 },
  ]
  const count = (part: string) => calls.filter((u) => u.includes(part)).length
  // Long enough for three tries and a fallback.
  const settle = () => vi.advanceTimersByTimeAsync(9000)

  it('asks for the whole drive at once', async () => {
    const loader = new LegLoader()
    loader.want(legs(), '')
    await settle()
    expect(count('routed-car')).toBe(1)
    expect(count('transitous')).toBe(2)
    const d = loader.getSnapshot().get(dataKey(legs()[0]))!
    expect(d.car).toMatchObject({ state: 'ready', value: { live: false } })
    expect(d.transit!.state).toBe('ready')
    expect(d.spots!.value!.length).toBeGreaterThan(2)
  })

  it('does not send all transit requests at once', async () => {
    const sent: number[] = []
    answer = (url) => {
      if (url.includes('transitous')) sent.push(Date.now())
      return usual(url)
    }
    const stops = [a, b, c, { ...a, lat: 40.45 }, { ...b, lat: 40.45 }, { ...c, lat: 40.46 }]
    const loader = new LegLoader()
    loader.want(
      stops.slice(1).map((to, i) => ({ from: stops[i], to, open: false })),
      '',
    )
    await settle()
    expect(sent).toHaveLength(5)
    expect(Math.min(...sent.slice(1).map((t, i) => t - sent[i]))).toBeGreaterThanOrEqual(400)
  })

  it('refreshes only the open leg every minute', async () => {
    const loader = new LegLoader()
    loader.want(legs(0), '')
    await settle()
    calls.length = 0
    await vi.advanceTimersByTimeAsync(70 * 1000)
    loader.refresh()
    await settle()
    expect(count('transitous')).toBe(1)
    expect(count('routed-car')).toBe(0)
  })

  it('asks leg by leg when the whole chain is impossible', async () => {
    answer = (url) =>
      url.includes('routed-car') && url.split(';').length > 2 ? { status: 400, body: { code: 'NoRoute' } } : usual(url)
    const loader = new LegLoader()
    loader.want(legs(), '')
    await settle()
    expect(count('routed-car')).toBe(3)
    expect([...loader.getSnapshot().values()].every((d) => d.car?.state === 'ready')).toBe(true)
  })

  it('says when no road exists, and does not keep asking', async () => {
    answer = (url) => (url.includes('routed-') ? { status: 400, body: { code: 'NoRoute' } } : usual(url))
    const loader = new LegLoader()
    loader.want(legs(0).slice(0, 1), '')
    await settle()
    expect(loader.getSnapshot().get(dataKey(legs()[0]))!.car).toMatchObject({ state: 'failed', why: NO_ROAD })
    calls.length = 0
    await vi.advanceTimersByTimeAsync(5 * MIN)
    loader.refresh()
    await settle()
    expect(count('routed-car')).toBe(0)
  })

  it('falls back to times without traffic when the key is refused, and says so', async () => {
    answer = (url) => (url.includes('tomtom') ? { status: 403, body: {} } : usual(url))
    const loader = new LegLoader()
    loader.want(legs(), 'bad-key')
    await settle()
    expect(loader.trafficIssue).toMatch(/did not accept/)
    expect(loader.getSnapshot().get(dataKey(legs()[0]))!.car).toMatchObject({ state: 'ready', value: { live: false } })
  })

  it('tries live traffic again some time after the allowance ran out', async () => {
    let full = true
    const live = { routes: [{ summary: { lengthInMeters: 1, travelTimeInSeconds: 900 }, legs: [{ points: [] }] }] }
    answer = (url) => (url.includes('tomtom') ? (full ? { status: 429, body: {} } : { body: live }) : usual(url))
    const loader = new LegLoader()
    loader.want(legs(0), 'key')
    await settle()
    expect(loader.trafficIssue).toMatch(/used up/)
    full = false
    await vi.advanceTimersByTimeAsync(11 * MIN)
    loader.refresh()
    await settle()
    expect(loader.trafficIssue).toBeNull()
    expect(loader.getSnapshot().get(dataKey(legs()[0]))!.car).toMatchObject({ state: 'ready', value: { live: true } })
  })

  it('asks again when a single request is refused, instead of falling back', async () => {
    let refused = 0
    answer = (url) => {
      if (url.includes('transitous') && refused++ === 0) throw new TypeError('Failed to fetch')
      // This saved answer also holds the walk, so there is no reason to ask anyone else.
      return url.includes('transitous') ? { body: planNewYork } : usual(url)
    }
    const loader = new LegLoader()
    loader.want(legs(0).slice(0, 1), '')
    await settle()
    expect(count('transitous')).toBe(2)
    expect(count('valhalla')).toBe(0)
    expect(loader.getSnapshot().get(dataKey(legs()[0]))!.transit).toMatchObject({ state: 'ready', value: { walk: { seconds: 2445 } } })
  })

  it('still knows the walk when the transit server is down', async () => {
    answer = (url) => (url.includes('transitous') ? { status: 503, body: {} } : usual(url))
    const loader = new LegLoader()
    loader.want(legs(0).slice(0, 1), '')
    await settle()
    const d = loader.getSnapshot().get(dataKey(legs()[0]))!
    expect(d.transit!.state).toBe('failed')
    expect(d.foot).toMatchObject({ state: 'ready', value: { seconds: valhallaWalk.trip.summary.time } })
  })

  describe('the walk from parking', () => {
    const spot = { id: 'g', lat: 40.441, lon: -79.995 }
    const walkTo = async () => {
      const loader = new LegLoader()
      loader.want([{ ...legs(0)[0], spot }], '')
      await settle()
      return loader.getSnapshot().get(dataKey(legs()[0]))!.toSpot!.g
    }

    it('comes from the transit service', async () => {
      answer = (url) => (url.includes('transitous') ? { body: planNewYork } : usual(url))
      expect(await walkTo()).toMatchObject({ state: 'ready', value: { foot: { seconds: 2445 } } })
      expect(count('transitModes=&')).toBe(1)
      expect(count('valhalla')).toBe(0)
    })

    it('comes from the backup when that service is down', async () => {
      answer = (url) => (url.includes('transitous') ? { status: 503, body: {} } : usual(url))
      expect(await walkTo()).toMatchObject({ state: 'ready', value: { foot: { seconds: valhallaWalk.trip.summary.time } } })
    })
  })

  it('asks again at once for what failed, and only for that', async () => {
    answer = (url) => (url.includes('transitous') ? { status: 502, body: {} } : usual(url))
    const loader = new LegLoader()
    loader.want(legs(0), '')
    await settle()
    answer = usual
    calls.length = 0
    loader.retry()
    await settle()
    expect(count('transitous')).toBe(2)
    expect(count('postpass') + count('routed-car')).toBe(0)
  })

  it('keeps showing the last times when the server stops answering', async () => {
    const loader = new LegLoader()
    loader.want(legs(0), '')
    await settle()
    answer = (url) => (url.includes('transitous') ? { status: 502, body: {} } : usual(url))
    await vi.advanceTimersByTimeAsync(70 * 1000)
    loader.refresh()
    await settle()
    const t = loader.getSnapshot().get(dataKey(legs()[0]))!.transit!
    expect(t.state).toBe('failed')
    expect(t.value!.ways.length).toBeGreaterThan(0)
  })

  it('does not ask for the drive again when only the time changes', async () => {
    const loader = new LegLoader()
    loader.want(legs(0), '')
    await settle()
    calls.length = 0
    loader.want([{ ...legs(0)[0], leaveAt: Date.now() + 60 * MIN }], '')
    await settle()
    expect(count('transitous')).toBe(1)
    expect(count('routed-car')).toBe(0)
    expect(count('postpass')).toBe(0)
  })
})
