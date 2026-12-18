import { describe, expect, it } from 'vitest'
import planNewYork from '../test/fixtures/plan-new-york.json'
import planPittsburgh from '../test/fixtures/plan-pittsburgh.json'
import osrmCar from '../test/fixtures/osrm-car.json'
import parking from '../test/fixtures/parking-pittsburgh.json'
import valhallaWalk from '../test/fixtures/valhalla-walk.json'
import photon from '../test/fixtures/photon-phipps.json'
import nominatim from '../test/fixtures/nominatim-craig.json'
import market from '../test/fixtures/nominatim-market.json'
import museum from '../test/fixtures/nominatim-museum.json'
import { metersBetween } from '../lib/geo'
import type { LngLat } from '../lib/types'
import { osrmTurn, readTomTom, readValhalla, type OsrmAnswer, type TomTomAnswer } from './car'
import { rankSpots, readSpot, spotLabel } from './parking'
import { readNominatim, readPhoton } from './places'
import { lyftLink, uberLink } from './rides'
import { readPlan, textOn, type PlanAnswer } from './transit'

describe('transit', () => {
  const pgh = readPlan(planPittsburgh as PlanAnswer, 'the office')

  it('reads a bus that is running late', () => {
    const bus = pgh.ways.find((w) => w.title === 'Bus 61B')!
    expect(bus.source).toBe('live')
    expect(bus.note).toBe('7 min late')
    const board = bus.steps.find((s) => s.kind === 'board')!
    expect(board.at! - board.plannedAt!).toBe(7 * 60000)
    expect(board.detail).toMatch(/^From Forbes Ave \+ Morewood Ave/)
    expect(board.badge).toEqual({ text: '61B', color: '#5f9ea0', textColor: '#000000' })
    expect(bus.steps.at(-1)!.title).toBe('Walk to the office')
    expect(pgh.tz).toBe('America/New_York')
  })

  it('fills the whole trip with parts, with no holes', () => {
    for (const plan of [pgh, readPlan(planNewYork as PlanAnswer, 'home')]) {
      for (const way of plan.ways) {
        const sum = way.track.reduce((t, p) => t + p.seconds, 0)
        expect(Math.abs(sum - (way.arriveAt - way.leaveAt) / 1000)).toBeLessThan(90)
      }
    }
  })

  it('puts the earliest arrival first and names changes', () => {
    const nyc = readPlan(planNewYork as PlanAnswer, 'home')
    const arrivals = nyc.ways.map((w) => w.arriveAt)
    expect(arrivals).toEqual([...arrivals].sort((a, b) => a - b))
    const titles = nyc.ways.map((w) => w.title)
    expect(titles).toContain('Subway 4, then bus M14A-SBS')
    expect(titles).toContain('Subway 5 and 2 changes')
    expect(titles).toHaveLength(5)
    expect(nyc.ways.find((w) => w.title.startsWith('Subway 4'))!.source).toBe('timetable')
    expect(nyc.ways.find((w) => w.title === 'Bus M101')!.source).toBe('live')
    expect(nyc.walk!.seconds).toBe(2445)
    expect(nyc.walk!.coords.length).toBeGreaterThan(50)
  })

  it('follows the ground from start to end', () => {
    const bus = pgh.ways[0]
    const points = bus.paths.flatMap((p) => p.coords)
    expect(metersBetween(points[0], [-79.9436, 40.4433])).toBeLessThan(250)
    expect(metersBetween(points.at(-1)!, [-79.9959, 40.4406])).toBeLessThan(250)
  })

  it('keeps text readable on route colors', () => {
    expect(textOn('#fccc0a')).toBe('#000000')
    expect(textOn('#0039a6')).toBe('#ffffff')
  })
})

describe('driving', () => {
  it('turns steps into plain words', () => {
    const steps = (osrmCar as OsrmAnswer).routes[0].legs[0].steps
    expect(steps.map(osrmTurn)).toEqual([
      'Start driving',
      'Turn left onto Forbes Avenue',
      'Turn right onto South Craig Street',
      'Turn left onto Centre Avenue',
      'Bear right onto Centre Avenue',
      'Turn right onto Sixth Avenue',
      'Turn left onto Grant Street',
      'Make a U-turn onto Grant Street',
      null,
    ])
  })

  // Shape and field names from TomTom's documentation for calculateRoute version 1.
  const tomtom: TomTomAnswer = {
    routes: [
      {
        summary: {
          lengthInMeters: 5700,
          travelTimeInSeconds: 1080,
          trafficDelayInSeconds: 300,
          noTrafficTravelTimeInSeconds: 720,
          historicTrafficTravelTimeInSeconds: 900,
        },
        legs: [
          {
            points: [
              { latitude: 40.4433, longitude: -79.9436 },
              { latitude: 40.444, longitude: -79.95 },
              { latitude: 40.4406, longitude: -79.9959 },
            ],
          },
        ],
        sections: [
          { sectionType: 'TRAFFIC', startPointIndex: 1, endPointIndex: 2, magnitudeOfDelay: 2 },
          { sectionType: 'TRAFFIC', startPointIndex: 0, endPointIndex: 1, magnitudeOfDelay: 0 },
        ],
        guidance: {
          instructions: [
            { routeOffsetInMeters: 0, maneuver: 'DEPART', message: 'Leave from Frew Street' },
            { routeOffsetInMeters: 400, maneuver: 'TURN_LEFT', message: 'Turn left onto Forbes Avenue' },
            { routeOffsetInMeters: 5700, maneuver: 'ARRIVE', message: 'You have arrived' },
          ],
        },
      },
    ],
  }

  it('reads live traffic', () => {
    const r = readTomTom(tomtom)
    expect(r).toMatchObject({ live: true, seconds: 1080, delay: 360, versusUsual: 180, jams: [{ from: 1, to: 2 }] })
    expect(r.coords[0]).toEqual([-79.9436, 40.4433])
    expect(r.turns).toEqual([
      { text: 'Leave from Frew Street', meters: 400 },
      { text: 'Turn left onto Forbes Avenue', meters: 5300 },
    ])
  })
})

describe('walking from parking', () => {
  it('reads a short walk across the street', () => {
    const walk = readValhalla(valhallaWalk)
    expect(Math.round(walk.seconds / 60)).toBe(3)
    expect(walk.meters).toBe(155)
    expect(metersBetween(walk.coords[0], [-79.9490541, 40.4437092])).toBeLessThan(60)
    expect(metersBetween(walk.coords.at(-1)!, [-79.9486383, 40.4450632])).toBeLessThan(60)
  })
})

describe('parking', () => {
  const goal: LngLat = [-79.949, 40.4432]
  const spots = parking.features
    .map((f) => {
      const p = f.properties as unknown as { osm_type: string; osm_id: number; tags: Record<string, string> }
      return readSpot(`${p.osm_type}${p.osm_id}`, p.tags, f.geometry.coordinates as LngLat, goal)
    })
    .filter((s) => s !== null)

  it('puts real public parking before bare lots', () => {
    const top = rankSpots(spots).slice(0, 4)
    expect(top.every((s) => s.known)).toBe(true)
  })

  it('leaves out places closed to the public', () => {
    expect(readSpot('x', { access: 'private', name: 'Staff' }, goal, goal)).toBeNull()
    expect(readSpot('x', { access: 'customers' }, goal, goal)).toBeNull()
  })

  it('says what is known and nothing more', () => {
    const s = readSpot('x', { parking: 'multi-storey', fee: 'yes', capacity: '449', opening_hours: 'Mo-Fr 06:00-22:00' }, goal, goal)!
    expect(s).toMatchObject({ kind: 'Garage', fee: 'paid', spaces: 449, hours: 'Mon to Fri 06:00 to 22:00' })
    const bare = readSpot('y', {}, goal, goal)!
    expect(bare).toMatchObject({ fee: 'unknown', spaces: undefined, known: false, named: false })
    expect(spotLabel(bare)).toBe('the parking')
    expect(spotLabel(readSpot('z', { name: 'North Shore Garage' }, goal, goal)!)).toBe('North Shore Garage')
  })
})

describe('places', () => {
  it('lists a large place once', () => {
    const names = readPhoton(photon.features as never).map((p) => p.name)
    expect(names.filter((n) => n === 'Phipps Conservatory')).toHaveLength(1)
  })

  it('names a stop by its address when a house number was typed', () => {
    expect(readNominatim(nominatim as never, true)[0]).toMatchObject({
      name: '417 South Craig Street',
      address: 'Pittsburgh, Pennsylvania',
    })
    expect(readNominatim(museum, true)[0].name).toBe('4400 Forbes Avenue')
  })

  it('keeps the name of a place that was found by its name', () => {
    expect(readNominatim(museum, false)[0]).toEqual({
      name: 'Carnegie Museum of Art',
      address: '4400 Forbes Avenue, Pittsburgh, Pennsylvania',
      lat: 40.4437092,
      lon: -79.9490541,
    })
  })

  it('does not call a place by a bare house number', () => {
    // This market comes back with the number 85 and no street.
    expect(market[0].address).toMatchObject({ house_number: '85' })
    expect(market[0].address).not.toHaveProperty('road')
    expect(readNominatim(market, false)[0]).toMatchObject({ name: 'Pike Place Market', address: 'Seattle, Washington' })
    expect(readNominatim(market, true)[0].name).toBe('Pike Place Market')
  })
})

describe('ride links', () => {
  const a = { name: 'Café & Bar', address: '1 Main St', lat: 40.4433, lon: -79.9436 }
  const b = { name: 'Museum', address: '', lat: 40.4406, lon: -79.9959 }

  it('fills in both ends for Uber', () => {
    const u = new URL(uberLink(a, b))
    expect(JSON.parse(u.searchParams.get('pickup')!)).toEqual({
      latitude: 40.4433,
      longitude: -79.9436,
      addressLine1: 'Café & Bar',
      addressLine2: '1 Main St',
    })
    expect(JSON.parse(u.searchParams.get('drop[0]')!).addressLine1).toBe('Museum')
  })

  it('fills in both ends for Lyft', () => {
    const u = new URL(lyftLink(a, b))
    expect(u.searchParams.get('pickup[latitude]')).toBe('40.4433')
    expect(u.searchParams.get('destination[longitude]')).toBe('-79.9959')
  })
})
