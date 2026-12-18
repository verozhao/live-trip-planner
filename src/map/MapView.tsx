import {
  AttributionControl,
  GeolocateControl,
  type GeoJSONSource,
  Map as MapLibre,
  Marker,
  NavigationControl,
  type PaddingOptions,
  setWorkerUrl,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './map.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useRef, useState } from 'react'
import { boxOf, metersBetween } from '../lib/geo'
import type { LngLat, Stop } from '../lib/types'
import type { ParkingSpot } from '../services/parking'
import { startingCity } from './cities'
import { placeLabels } from './declutter'
import { dimLines, labelSpots, type LegDrawing, litLine, wholeLine } from './lines'
import { FIRST_LABEL, type Look, mapStyle, streetLight } from './style'

setWorkerUrl(workerUrl)

interface Props {
  look: Look
  stops: Stop[]
  legs: LegDrawing[]
  open: number | null
  /** Parking places to show, only while driving is the chosen way. */
  spots: ParkingSpot[]
  spotId?: string
  /** True before the first stop is added: the camera drifts over a city. */
  opening: boolean
  /** A stop to move to. */
  focus: LngLat | null
  /** Room taken by the panel, so lines are not hidden behind it. */
  padding: () => PaddingOptions
  onOpenLeg: (index: number) => void
  onStop: (index: number) => void
  onSpot: (id: string) => void
  onPoint: (at: LngLat) => void
  onLocated: (at: LngLat) => void
  onMoved: (center: LngLat) => void
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Colors of the drawn lines. Car lines are lamp yellow at night and deep orange by day, to stand out from the streets. */
const INK = {
  night: { dim: '#f6efdd', car: '#ffc247', walk: '#fff8e6', casing: '#0a0f1d', jam: '#ff4b3a' },
  day: { dim: '#0f4a3a', car: '#d96a00', walk: '#0f4a3a', casing: '#ffffff', jam: '#d4281a' },
} as const

function addRouteLayers(map: MapLibre, look: Look) {
  const ink = INK[look]
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const
  const data = { type: 'FeatureCollection' as const, features: [] }
  map.addSource('dim', { type: 'geojson', data })
  map.addSource('lit', { type: 'geojson', data })

  map.addLayer(
    {
      id: 'dim-casing',
      type: 'line',
      source: 'dim',
      layout: round,
      paint: { 'line-color': ink.casing, 'line-width': 8, 'line-opacity': 0.5 },
    },
    FIRST_LABEL,
  )
  map.addLayer(
    {
      id: 'dim-line',
      type: 'line',
      source: 'dim',
      filter: ['==', ['get', 'known'], true],
      layout: round,
      paint: {
        'line-color': ink.dim,
        'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 5, 3.5],
        'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.9, 0.5],
      },
    },
    FIRST_LABEL,
  )
  map.addLayer(
    {
      id: 'dim-loose',
      type: 'line',
      source: 'dim',
      filter: ['==', ['get', 'known'], false],
      layout: round,
      paint: { 'line-color': ink.dim, 'line-width': 2.5, 'line-opacity': 0.4, 'line-dasharray': [1, 3] },
    },
    FIRST_LABEL,
  )
  const lit = (id: string, kinds: string[], paint: object) =>
    map.addLayer(
      { id, type: 'line', source: 'lit', filter: ['match', ['get', 'kind'], kinds, true, false], layout: round, paint },
      FIRST_LABEL,
    )
  lit('lit-glow', ['car', 'transit'], {
    'line-color': ['coalesce', ['get', 'color'], ink.car],
    'line-width': 26,
    'line-blur': 22,
    'line-opacity': look === 'night' ? 0.5 : 0,
  })
  lit('lit-casing', ['car', 'transit', 'walk'], { 'line-color': ink.casing, 'line-width': 11, 'line-opacity': 0.9 })
  lit('lit-edge', ['transit'], { 'line-color': look === 'night' ? '#fffaf0' : '#1d2a25', 'line-width': 8.5 })
  lit('lit-transit', ['transit'], { 'line-color': ['coalesce', ['get', 'color'], ink.car], 'line-width': 6 })
  lit('lit-car', ['car'], { 'line-color': ink.car, 'line-width': 6.5 })
  lit('lit-jam', ['jam'], { 'line-color': ink.jam, 'line-width': 6.5 })
  // A zero length dash with round ends draws a row of dots.
  lit('lit-walk', ['walk'], { 'line-color': ink.walk, 'line-width': 5.5, 'line-dasharray': [0, 1.75] })
  map.addLayer(
    {
      id: 'lit-board',
      type: 'circle',
      source: 'lit',
      filter: ['==', ['get', 'kind'], 'board'],
      paint: {
        'circle-radius': 5.5,
        'circle-color': '#ffffff',
        'circle-stroke-width': 3,
        'circle-stroke-color': ['coalesce', ['get', 'color'], ink.car],
      },
    },
    FIRST_LABEL,
  )
  // Wide and invisible, so a finger can hit a thin line.
  map.addLayer({ id: 'dim-touch', type: 'line', source: 'dim', layout: round, paint: { 'line-color': '#000', 'line-width': 30, 'line-opacity': 0 } })
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

export function MapView(props: Props) {
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibre | null>(null)
  const [ready, setReady] = useState(0)
  const [failed, setFailed] = useState(false)
  const now = useRef(props)
  now.current = props

  // ---- the map itself, made once
  useEffect(() => {
    let map: MapLibre
    try {
      map = new MapLibre({
        container: box.current!,
        style: mapStyle(now.current.look),
        center: now.current.stops[0] ? [now.current.stops[0].lon, now.current.stops[0].lat] : startingCity(),
        zoom: now.current.stops.length ? 13 : 14.1,
        pitch: now.current.opening ? 58 : 0,
        bearing: now.current.opening ? -28 : 0,
        maxPitch: 70,
        attributionControl: false,
      })
    } catch {
      setFailed(true)
      return
    }
    mapRef.current = map
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    const locate = new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true })
    locate.on('geolocate', (e) => now.current.onLocated([e.coords.longitude, e.coords.latitude]))
    map.addControl(locate, 'top-right')
    map.addControl(
      new AttributionControl({
        compact: matchMedia('(max-width: 859px)').matches,
        customAttribution:
          'Transit: <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a> Roads: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">FOSSGIS</a> <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Fix the map</a>',
      }),
      'bottom-right',
    )

    // On a small screen the credits show for a few seconds and then fold into the round button.
    const fold = setTimeout(() => {
      box.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show')
    }, 6000)

    map.on('style.load', () => {
      addRouteLayers(map, now.current.look)
      setReady((n) => n + 1)
    })

    let hover: number | null = null
    const setHover = (id: number | null) => {
      if (hover === id) return
      if (hover !== null) map.setFeatureState({ source: 'dim', id: hover }, { hover: false })
      if (id !== null) map.setFeatureState({ source: 'dim', id }, { hover: true })
      hover = id
      map.getCanvas().style.cursor = id === null ? '' : 'pointer'
    }
    map.on('mousemove', 'dim-touch', (e) => setHover((e.features?.[0]?.properties.leg as number) ?? null))
    map.on('mouseleave', 'dim-touch', () => setHover(null))
    map.on('click', 'dim-touch', (e) => {
      const leg = e.features?.[0]?.properties.leg as number | undefined
      if (leg !== undefined) {
        setHover(null)
        now.current.onOpenLeg(leg)
      }
    })
    map.on('moveend', () => now.current.onMoved(map.getCenter().toArray() as LngLat))

    // Right click on a computer, long press on a phone: use that point as a stop.
    let press: ReturnType<typeof setTimeout> | undefined
    const cancel = () => clearTimeout(press)
    map.on('contextmenu', (e) => {
      cancel()
      now.current.onPoint(e.lngLat.toArray() as LngLat)
    })
    map.on('touchstart', (e) => {
      cancel()
      if (e.points.length === 1) press = setTimeout(() => now.current.onPoint(e.lngLat.toArray() as LngLat), 600)
    })
    for (const type of ['touchend', 'touchcancel', 'touchmove', 'movestart'] as const) map.on(type, cancel)

    return () => {
      cancel()
      clearTimeout(fold)
      map.remove()
      mapRef.current = null
    }
  }, [])

  // ---- day and night
  const firstLook = useRef(true)
  useEffect(() => {
    if (firstLook.current) {
      firstLook.current = false
      return
    }
    mapRef.current?.setStyle(mapStyle(props.look), { diff: false })
  }, [props.look])

  // ---- opening shot: one slow turn over the city lights, until the first stop is added
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    for (const layer of map.getStyle().layers) {
      if (layer.type === 'symbol') map.setLayoutProperty(layer.id, 'visibility', props.opening ? 'none' : 'visible')
    }
    // Once there is a trip, the street lights step back so the chosen line is the brightest thing on the map.
    streetLight(map, props.look, props.opening)
    if (props.opening) {
      if (!calm()) map.easeTo({ bearing: map.getBearing() + 80, duration: 160000, easing: (t) => t, essential: true })
      return () => void map.stop()
    }
    if (map.getPitch() > 1) map.easeTo({ pitch: 0, bearing: 0, duration: calm() ? 0 : 900 })
  }, [props.opening, props.look, ready])

  // ---- dim lines
  useEffect(() => {
    const src = mapRef.current?.getSource('dim') as GeoJSONSource | undefined
    if (ready && src) src.setData(dimLines(props.legs, props.open))
  }, [ready, props.legs, props.open])

  // ---- the lit line runs from one stop to the other when it is opened or when the way changes
  const litLeg = props.open === null ? null : (props.legs[props.open] ?? null)
  const litKind = litLeg ? `${props.open}:${litLeg.paths.map((p) => p.kind + (p.color ?? '')).join()}` : ''
  const shown = useRef('')
  useEffect(() => {
    const src = mapRef.current?.getSource('lit') as GeoJSONSource | undefined
    if (!ready || !src) return
    const changed = shown.current !== litKind
    shown.current = litKind
    if (!litLeg || !changed || calm() || !litLeg.paths.length) {
      src.setData(litLine(litLeg))
      return
    }
    const began = performance.now()
    let frame = 0
    const step = (t: number) => {
      const x = Math.min(1, (t - began) / 750)
      src.setData(litLine(litLeg, x >= 1 ? 1 : 1 - (1 - x) ** 3))
      if (x < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    // A page in the background gets no frames, so make sure the full line is there in the end.
    const finish = setTimeout(() => src.setData(litLine(litLeg)), 1100)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(finish)
    }
  }, [ready, litLeg, litKind])

  // ---- names of stops and time signs, moved apart whenever the map comes to rest
  const pins = useRef<{ marker: Marker; name: HTMLElement }[]>([])
  const plates = useRef<{ marker: Marker; spots: LngLat[]; keep: boolean }[]>([])
  const tidy = useRef(() => {
    const map = mapRef.current
    if (!map) return
    const { clientWidth: width, clientHeight: height } = map.getContainer()
    const placed = placeLabels(
      { width, height },
      pins.current.map(({ marker, name }) => ({ ...map.project(marker.getLngLat()), w: name.offsetWidth, h: name.offsetHeight })),
      plates.current.map(({ marker, spots, keep }) => {
        const node = marker.getElement()
        return { w: node.offsetWidth, h: node.offsetHeight, keep, spots: spots.map((s) => map.project(s)) }
      }),
    )
    pins.current.forEach(({ marker }, i) => {
      for (const side of ['left', 'below', 'above']) marker.getElement().classList.toggle(`pin-${side}`, placed.sides[i] === side)
    })
    plates.current.forEach(({ marker, spots }, i) => {
      const spot = placed.spots[i]
      marker.getElement().classList.toggle('plate-away', spot === null)
      if (spot !== null) marker.setLngLat(spots[spot])
    })
  })

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // A round trip ends where it starts. One ring and one name are enough for that place.
    const firstThere = (s: Stop, i: number) =>
      props.stops.findIndex((o) => metersBetween([o.lon, o.lat], [s.lon, s.lat]) < 25) === i
    pins.current = props.stops.flatMap((s, i) => {
      if (!firstThere(s, i)) return []
      const pin = el('button', 'pin') as HTMLButtonElement
      pin.type = 'button'
      const name = el('span', 'pin-name', s.name)
      pin.append(name)
      pin.addEventListener('click', (e) => {
        e.stopPropagation()
        now.current.onStop(i)
      })
      return [{ name, marker: new Marker({ element: pin }).setLngLat([s.lon, s.lat]).addTo(map) }]
    })
    const settle = tidy.current
    settle()
    map.on('moveend', settle)
    return () => {
      map.off('moveend', settle)
      pins.current.forEach((p) => p.marker.remove())
      pins.current = []
    }
  }, [props.stops, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    plates.current = props.legs
      .filter((l) => l.label)
      .map((l) => {
        const open = l.index === props.open
        const plate = el('button', open ? 'plate plate-lit' : 'plate', l.label) as HTMLButtonElement
        plate.type = 'button'
        const [a, b] = [props.stops[l.index], props.stops[l.index + 1]]
        plate.setAttribute('aria-label', `${l.label} from ${a?.name} to ${b?.name}. Show the ways to go.`)
        plate.addEventListener('click', (e) => {
          e.stopPropagation()
          now.current.onOpenLeg(l.index)
        })
        const spots = labelSpots(l)
        return { spots, keep: open, marker: new Marker({ element: plate }).setLngLat(spots[0]).addTo(map) }
      })
    tidy.current()
    return () => {
      plates.current.forEach((p) => p.marker.remove())
      plates.current = []
    }
  }, [props.legs, props.open, props.stops, ready])

  // ---- parking
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const marks = props.spots.map((s) => {
      const p = el('button', s.id === props.spotId ? 'p-sign p-sign-on' : 'p-sign', 'P') as HTMLButtonElement
      p.type = 'button'
      p.title = s.name
      p.setAttribute('aria-label', `Park at ${s.name}`)
      p.addEventListener('click', (e) => {
        e.stopPropagation()
        now.current.onSpot(s.id)
      })
      return new Marker({ element: p }).setLngLat([s.lon, s.lat]).addTo(map)
    })
    return () => marks.forEach((m) => m.remove())
  }, [props.spots, props.spotId, ready])

  // ---- camera: the whole trip, or the open leg
  const places = props.stops.map((s) => `${s.lon},${s.lat}`).join(';')
  const known = litLeg ? litLeg.paths.length > 0 : false
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || props.opening) return
    const leg = now.current.open === null ? null : now.current.legs[now.current.open]
    const points: LngLat[] = leg
      ? [...wholeLine(leg), ...leg.ends]
      : now.current.stops.map((s): LngLat => [s.lon, s.lat])
    const frame = boxOf(points)
    if (!frame) return
    map.fitBounds(frame, {
      padding: now.current.padding(),
      maxZoom: points.length === 1 ? 14.5 : 16,
      pitch: 0,
      bearing: 0,
      duration: calm() ? 0 : 1100,
    })
  }, [ready, places, props.open, known, props.opening])

  // After the effect above, so that a clicked stop wins over the view of the whole trip.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !props.focus) return
    const { top = 0, right = 0, bottom = 0, left = 0 } = now.current.padding()
    map.easeTo({
      center: props.focus,
      zoom: Math.max(map.getZoom(), 15),
      offset: [(left - right) / 2, (top - bottom) / 2],
      duration: calm() ? 0 : 900,
    })
  }, [props.focus])

  return (
    <div className="map" data-look={props.look}>
      <div ref={box} className="map-canvas" />
      {failed && (
        <p className="map-failed">
          This browser cannot draw the map because WebGL is off. The list of stops and times still works.
        </p>
      )}
    </div>
  )
}
