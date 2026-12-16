import { describe, expect, it } from 'vitest'
import { clockShort, distance, duration, fromWallTime, tidyName, wallTime } from './format'
import { boxAround, decodeLine, lineLength, lineStart, metersBetween } from './geo'
import { tripFromHash, tripToHash } from './link'
import { shortestOrder } from './order'
import { looksLikeAddress, parseEntry, parseList } from './parse'
import type { LngLat, Trip } from './types'

describe('geo', () => {
  it('measures a known distance', () => {
    // Grand Central to Union Square is about 2 km.
    expect(metersBetween([-73.9772, 40.7527], [-73.9903, 40.7359])).toBeCloseTo(2170, -2)
  })

  it('decodes the example from the polyline documentation', () => {
    expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })

  it('decodes 7 decimals without overflowing', () => {
    const encode = (points: LngLat[], precision: number) => {
      let out = ''
      let last = [0, 0]
      for (const [lon, lat] of points) {
        const now = [Math.round(lat * 10 ** precision), Math.round(lon * 10 ** precision)]
        for (const k of [0, 1]) {
          const d = now[k] - last[k]
          let v = d < 0 ? -2 * d - 1 : 2 * d
          while (v >= 32) {
            out += String.fromCharCode((v % 32) + 32 + 63)
            v = Math.floor(v / 32)
          }
          out += String.fromCharCode(v + 63)
        }
        last = now
      }
      return out
    }
    const line: LngLat[] = [
      [-179.1234567, 40.7654321],
      [-73.9866001, -33.8688197],
    ]
    const back = decodeLine(encode(line, 7), 7)
    back.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(line[i][0], 6)
      expect(p[1]).toBeCloseTo(line[i][1], 6)
    })
  })

  it('cuts a line by distance', () => {
    const line: LngLat[] = [
      [0, 0],
      [0, 0.01],
      [0, 0.02],
    ]
    const total = lineLength(line)
    expect(lineLength(lineStart(line, total / 4))).toBeCloseTo(total / 4, 3)
    expect(lineStart(line, total * 2)).toEqual(line)
  })

  it('draws a box of the right size', () => {
    const [w, s, e, n] = boxAround([-80, 40.44], 500)
    expect(metersBetween([w, 40.44], [e, 40.44])).toBeCloseTo(1000, -1)
    expect(metersBetween([-80, s], [-80, n])).toBeCloseTo(1000, -1)
  })
})

describe('format', () => {
  it('writes durations the way people say them', () => {
    expect(duration(10)).toBe('1 min')
    expect(duration(27 * 60)).toBe('27 min')
    expect(duration(3600)).toBe('1 h')
    expect(duration(72 * 60)).toBe('1 h 12 min')
  })

  it('writes distances in miles or kilometers', () => {
    expect(distance(60, true)).toBe('200 ft')
    expect(distance(1609, true)).toBe('1.0 mi')
    expect(distance(420, false)).toBe('420 m')
    expect(distance(12400, false)).toBe('12 km')
  })

  it('shows the time of the place, not of the reader', () => {
    const t = Date.UTC(2026, 11, 16, 22, 29)
    expect(clockShort(t, 'America/New_York')).toBe('5:29')
    expect(clockShort(t, 'America/Los_Angeles')).toBe('2:29')
  })

  it('reads a time the way a clock in that city shows it', () => {
    const t = Date.UTC(2026, 11, 16, 23, 30)
    expect(wallTime(t, 'America/Los_Angeles')).toBe('2026-12-16T15:30')
    expect(fromWallTime('2026-12-16T15:30', 'America/Los_Angeles')).toBe(t)
    // The morning after the clocks go forward in March.
    expect(fromWallTime('2027-03-14T09:00', 'America/New_York')).toBe(Date.UTC(2027, 2, 14, 13, 0))
  })

  it('calms down names written in capitals', () => {
    expect(tidyName('FORBES AVE + MOREWOOD AVE FS (CARNEGIE MELLON)')).toBe('Forbes Ave + Morewood Ave FS (Carnegie Mellon)')
    expect(tidyName('LEXINGTON AV/E 42 ST')).toBe('Lexington Av/E 42 St')
    expect(tidyName('Grand Central-42 St')).toBe('Grand Central-42 St')
    expect(tidyName('JFK')).toBe('JFK')
    expect(tidyName('19TH ST OAKLAND')).toBe('19th St Oakland')
    expect(tidyName('MCKEESPORT-HOMESTEAD TO DOWNTOWN')).toBe('McKeesport-Homestead to Downtown')
  })
})

describe('reading what people type', () => {
  it('splits a name from a place', () => {
    expect(parseEntry('Dinner: 7 Carmine St')).toEqual({ label: 'Dinner', query: '7 Carmine St', at: undefined })
    expect(parseEntry('Dinner - 7 Carmine St')).toMatchObject({ label: 'Dinner', query: '7 Carmine St' })
    expect(parseEntry("Dinner @ Joe's Pizza")).toMatchObject({ label: 'Dinner', query: "Joe's Pizza" })
  })

  it('keeps one place in one piece', () => {
    expect(parseEntry('Carnegie Museum - Pittsburgh')).toEqual({ query: 'Carnegie Museum - Pittsburgh' })
    expect(parseEntry('7:30 Club')).toEqual({ query: '7:30 Club' })
  })

  it('drops list marks but not house numbers', () => {
    expect(parseEntry('1. Phipps')).toEqual({ query: 'Phipps' })
    expect(parseEntry('- Phipps')).toEqual({ query: 'Phipps' })
    expect(parseEntry('417 S Craig St')).toEqual({ query: '417 S Craig St' })
  })

  it('reads coordinates', () => {
    expect(parseEntry('40.7306, -73.9866')?.at).toEqual({ lat: 40.7306, lon: -73.9866 })
    expect(parseEntry('Car: 40.7306, -73.9866')).toMatchObject({ label: 'Car', at: { lat: 40.7306, lon: -73.9866 } })
    expect(parseEntry('15 20')?.at).toBeUndefined()
  })

  it('reads Google Maps links', () => {
    const e = parseEntry(
      'https://www.google.com/maps/place/The+Andy+Warhol+Museum/@40.448,-80.004,17z/data=!3m1!4b1!4m6!3m5!1s0x88!8m2!3d40.4484!4d-80.0024!16zL20',
    )
    expect(e).toEqual({
      label: 'The Andy Warhol Museum',
      query: 'The Andy Warhol Museum',
      at: { lat: 40.4484, lon: -80.0024 },
    })
    expect(parseEntry('https://maps.google.com/?q=40.4484,-80.0024')?.at).toEqual({ lat: 40.4484, lon: -80.0024 })
    expect(parseEntry('https://example.com/place/x/@1.5,2.5')?.at).toBeUndefined()
  })

  it('reads a pasted list', () => {
    expect(parseList('Phipps\n\n2) Lunch: La Prima Espresso\n').map((e) => e.query)).toEqual(['Phipps', 'La Prima Espresso'])
  })

  it('spots street addresses', () => {
    expect(looksLikeAddress('417 S Craig St')).toBe(true)
    expect(looksLikeAddress('Phipps')).toBe(false)
  })
})

describe('shortest order', () => {
  it('sorts stops along a street', () => {
    const at = (x: number): LngLat => [-80 + x / 100, 40.44]
    expect(shortestOrder([at(0), at(5), at(1), at(4), at(2)])).toEqual([0, 2, 4, 3, 1])
  })

  it('finds the best order, checked against trying them all', () => {
    const points = [3, 14, 15, 92, 65, 35, 89].map((n, i): LngLat => [-80 + ((n * 37) % 50) / 500, 40.4 + ((n * 91 + i * 13) % 50) / 500])
    const length = (o: number[]) => o.reduce((t, v, i) => (i ? t + metersBetween(points[o[i - 1]], points[v]) : 0), 0)
    const all = (rest: number[]): number[][] => (rest.length ? rest.flatMap((x) => all(rest.filter((y) => y !== x)).map((o) => [x, ...o])) : [[]])
    const best = Math.min(...all([1, 2, 3, 4, 5, 6]).map((o) => length([0, ...o])))
    expect(length(shortestOrder(points))).toBeLessThan(best * 1.02)
  })
})

describe('share link', () => {
  const trip: Trip = {
    stops: [
      { id: 'a', name: 'Café “Nuit” 夜', address: 'Pittsburgh', lat: 40.4433, lon: -79.9436 },
      { id: 'b', name: 'Museum', address: '', lat: 40.4406, lon: -79.9959 },
    ],
    choices: { 'a>b': { mode: 'ride', leaveAt: 1797514200000, wait: 8, spot: 'W123' } },
  }

  it('survives a round trip', () => {
    const back = tripFromHash(tripToHash(trip))!
    const plain = (t: Trip) => t.stops.map((s) => [s.name, s.address, s.lat, s.lon])
    expect(plain(back)).toEqual(plain(trip))
    expect(Object.values(back.choices)).toEqual([{ mode: 'ride', leaveAt: 1797514200000, wait: 8, spot: 'W123' }])
  })

  it('ignores broken links', () => {
    expect(tripFromHash('#trip=%%%')).toBeNull()
    expect(tripFromHash('#trip=abcd')).toBeNull()
    expect(tripFromHash(`#trip=${btoa(JSON.stringify({ s: [['x', '', 400, 0]] })).replace(/=+$/, '')}`)).toBeNull()
    expect(tripFromHash('')).toBeNull()
  })
})
