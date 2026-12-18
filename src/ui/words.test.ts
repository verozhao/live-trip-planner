import { describe, expect, it } from 'vitest'
import planPittsburgh from '../test/fixtures/plan-pittsburgh.json'
import type { Stop } from '../lib/types'
import { type LegData, viewLeg } from '../plan/compose'
import type { CarRoute } from '../services/car'
import type { ParkingSpot } from '../services/parking'
import { readPlan, type PlanAnswer } from '../services/transit'
import { closedNote, headline, wayNote } from './words'

const a: Stop = { id: 'a', name: 'Campus', address: '', lat: 40.4433, lon: -79.9436 }
const b: Stop = { id: 'b', name: 'Museum', address: '', lat: 40.4406, lon: -79.9959 }
const ready = <T>(value: T) => ({ state: 'ready' as const, value, at: 0 })
const car = (over: Partial<CarRoute> = {}): CarRoute => ({ seconds: 600, meters: 5000, coords: [], turns: [], live: false, delay: 0, jams: [], ...over })
const garage: ParkingSpot = { id: 'g', name: 'Garage', named: true, kind: 'Garage', fee: 'paid', lat: 40.441, lon: -79.995, meters: 240, walkSeconds: 240, known: true }

describe('the words of a way', () => {
  const transit = readPlan(planPittsburgh as PlanAnswer, b.name)
  // New York time, like the saved bus times. The bus leaves 3 minutes after this moment.
  const start = transit.ways[0].leaveAt - 3 * 60000
  // This saved answer has no walk in it, so the walk comes from the backup, as it does on the site.
  const foot = ready({ seconds: 72 * 60, meters: 5300, coords: [] })
  const data: LegData = { transit: ready(transit), car: ready(car()), spots: ready([garage]), foot }
  const view = viewLeg(a, b, data, {}, 'fastest', start)

  it('says where to, how, and when for the big time', () => {
    expect(headline(view, view.ways.transit!, 'Museum')).toBe('by bus 61B to Museum. Leave in 3 min, at 5:25 PM. There at 5:52 PM.')
    expect(headline(view, view.ways.drive!, 'Museum')).toBe('by car to Museum. There at 5:36 PM, with 4 min on foot from parking.')
    expect(headline(view, view.ways.ride!, 'Museum')).toBe('by Uber or Lyft to Museum. There at 5:37 PM, if a car comes in 5 min.')
    expect(headline(view, view.ways.walk!, 'Museum')).toBe('on foot to Museum. There at 6:34 PM.')
  })

  it('describes each way in plain words', () => {
    expect(wayNote(view, view.ways.transit!)).toBe('Bus 61B, leave in 3 min, 8 min walking, running 7 min late')
    expect(wayNote(view, view.ways.ride!)).toBe('5 min wait, 10 min ride')
    expect(wayNote(view, view.ways.drive!)).toBe('10 min drive, 4 min walk from parking')
    expect(wayNote(view, view.ways.walk!)).toMatch(/^\d+\.\d (mi|km)$/)
  })

  it('says how the traffic is when it is known', () => {
    const live = viewLeg(a, b, { ...data, car: ready(car({ live: true, delay: 180, versusUsual: 240 })) }, { wait: 0 }, 'fastest', start)
    expect(wayNote(live, live.ways.ride!)).toBe('10 min ride, 4 min slower than usual')
    expect(wayNote(live, live.ways.drive!)).toBe('10 min drive, 4 min walk from parking, 4 min slower than usual')
  })

  it('says "leave now" when there is no time to spare', () => {
    const now = viewLeg(a, b, data, {}, 'fastest', transit.ways[0].leaveAt - 20000)
    expect(headline(now, now.ways.transit!, 'Museum')).toContain('Leave now. There at')
    expect(wayNote(now, now.ways.transit!)).toContain('leave now')
  })

  it('uses the clock, not "in 3 min", for a time that was picked', () => {
    // The times are for 3 minutes before the bus, but that moment is an hour from "now".
    const later = viewLeg(a, b, data, { leaveAt: start }, 'fastest', start - 3600000)
    expect(later.planned).toBe(true)
    expect(headline(later, later.ways.transit!, 'Museum')).toBe('by bus 61B to Museum. Leave at 5:25 PM. There at 5:52 PM.')
    expect(wayNote(later, later.ways.transit!)).toContain('leave at 5:25 PM')
  })

  it('keeps a closed part short: bad news only', () => {
    expect(closedNote(view.ways.transit!)).toBe('7 min late')
    expect(closedNote(view.ways.drive!)).toBeUndefined()
    expect(closedNote(view.ways.walk!)).toBeUndefined()
  })
})
