import { useCallback, useEffect, useState } from 'react'
import { legKey, newId } from './link'
import type { LegChoice, Place, Stop, Trip } from './types'

export const EMPTY_TRIP: Trip = { stops: [], choices: {} }

/** State that survives a reload. It stays in this browser and is never sent anywhere. */
export function useStored<T>(key: string, initial: T, check: (v: unknown) => v is T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      return check(saved) ? saved : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Private windows can refuse to store anything. The page still works for this visit.
    }
  }, [key, value])
  return [value, useCallback((v) => setValue(v), [])]
}

export const isText = (v: unknown): v is string => typeof v === 'string'

export function isTrip(v: unknown): v is Trip {
  const t = v as Trip | null
  return (
    !!t &&
    typeof t === 'object' &&
    typeof t.choices === 'object' &&
    Array.isArray(t.stops) &&
    t.stops.every((s) => typeof s?.id === 'string' && typeof s.name === 'string' && Number.isFinite(s.lat) && Number.isFinite(s.lon))
  )
}

const asStop = (p: Place): Stop => ({ id: newId(), name: p.name, address: p.address, lat: p.lat, lon: p.lon })

/** Keeps only choices for legs that still exist. */
function withStops(trip: Trip, stops: Stop[]): Trip {
  const choices: Record<string, LegChoice> = {}
  for (let i = 1; i < stops.length; i++) {
    const key = legKey(stops[i - 1], stops[i])
    if (trip.choices[key]) choices[key] = trip.choices[key]
  }
  return { stops, choices }
}

export const addStops = (trip: Trip, places: Place[]): Trip => withStops(trip, [...trip.stops, ...places.map(asStop)])

export const removeStop = (trip: Trip, id: string): Trip => withStops(trip, trip.stops.filter((s) => s.id !== id))

export const renameStop = (trip: Trip, id: string, name: string): Trip => ({
  ...trip,
  stops: trip.stops.map((s) => (s.id === id ? { ...s, name: name.trim() || s.name } : s)),
})

export function moveStop(trip: Trip, from: number, to: number): Trip {
  if (from === to || to < 0 || to >= trip.stops.length) return trip
  const stops = [...trip.stops]
  stops.splice(to, 0, ...stops.splice(from, 1))
  return withStops(trip, stops)
}

export const reorder = (trip: Trip, order: number[]): Trip => withStops(trip, order.map((i) => trip.stops[i]))

export function chooseFor(trip: Trip, key: string, change: Partial<LegChoice>): Trip {
  const next = { ...trip.choices[key], ...change }
  for (const k of Object.keys(next) as (keyof LegChoice)[]) if (next[k] === undefined) delete next[k]
  return { ...trip, choices: { ...trip.choices, [key]: next } }
}
