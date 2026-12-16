import type { LineString } from 'geojson'
import { describe, expect, it } from 'vitest'
import { lineLength, metersBetween } from '../lib/geo'
import type { LngLat } from '../lib/types'
import { placeLabels } from './declutter'
import { dimLines, labelSpots, type LegDrawing, litLine } from './lines'

const a: LngLat = [-79.99, 40.44]
const b: LngLat = [-79.95, 40.44]
const c: LngLat = [-79.95, 40.47]
const there: LegDrawing = { index: 0, ends: [a, b], label: '10 min', paths: [{ kind: 'car', coords: [a, b] }] }
const back: LegDrawing = { index: 1, ends: [b, a], label: '12 min', paths: [{ kind: 'car', coords: [b, a] }] }

describe('lines on the map', () => {
  it('leaves the open leg out of the dim lines', () => {
    expect(dimLines([there, back], null).features).toHaveLength(2)
    expect(dimLines([there, back], 0).features.map((f) => f.properties!.leg)).toEqual([1])
  })

  it('draws a plain link until the way is known', () => {
    const [f] = dimLines([{ ...there, paths: [] }], null).features
    expect(f.properties).toEqual({ leg: 0, known: false })
    expect(f.geometry).toEqual({ type: 'LineString', coordinates: [a, b] })
  })

  it('offers the middle of the line first for the time', () => {
    const spots = labelSpots(there)
    expect(spots[0][0]).toBeCloseTo((a[0] + b[0]) / 2, 4)
    expect(metersBetween(spots[0], spots[1])).toBeGreaterThan(300)
  })

  it('lights up from the start of the line', () => {
    const leg: LegDrawing = {
      ...there,
      ends: [a, c],
      paths: [
        { kind: 'walk', coords: [a, b] },
        { kind: 'transit', color: '#ff0000', coords: [b, c] },
      ],
    }
    const length = (share: number) =>
      litLine(leg, share)
        .features.filter((f) => f.geometry.type === 'LineString')
        .reduce((t, f) => t + lineLength((f.geometry as LineString).coordinates as LngLat[]), 0)
    expect(length(0.25) / length(1)).toBeCloseTo(0.25, 2)
    expect(length(0.9) / length(1)).toBeCloseTo(0.9, 2)
    // Both ends of the ride get a dot once the line is complete.
    expect(litLine(leg, 1).features.filter((f) => f.properties!.kind === 'board')).toHaveLength(2)
    expect(litLine(null).features).toHaveLength(0)
  })
})

describe('finding room for names and times', () => {
  const view = { width: 400, height: 300 }
  const pin = (x: number, y: number) => ({ x, y, w: 100, h: 18 })

  it('puts a name on the right when there is room', () => {
    expect(placeLabels(view, [pin(100, 100)], []).sides).toEqual(['right'])
  })

  it('moves a name that would leave the map or cover a neighbor', () => {
    expect(placeLabels(view, [pin(350, 100)], []).sides).toEqual(['left'])
    expect(placeLabels(view, [pin(150, 100), pin(190, 100)], []).sides[0]).toBe('left')
  })

  it('moves the second time along a shared street, and hides it when there is no room at all', () => {
    const sign = (spots: { x: number; y: number }[], keep = false) => ({ w: 60, h: 24, spots, keep })
    const middle = { x: 200, y: 150 }
    expect(placeLabels(view, [], [sign([middle]), sign([middle, { x: 280, y: 150 }])]).spots).toEqual([0, 1])
    expect(placeLabels(view, [], [sign([middle]), sign([middle])]).spots).toEqual([0, null])
    expect(placeLabels(view, [], [sign([middle]), sign([middle], true)]).spots).toEqual([null, 0])
  })
})
