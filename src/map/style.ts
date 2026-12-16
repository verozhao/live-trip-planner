import type { ExpressionSpecification, FilterSpecification, LayerSpecification, Map as MapLibre, StyleSpecification } from 'maplibre-gl'

export type Look = 'night' | 'day'

/**
 * Night is a city seen from a plane: dark ground, black water, and streets lit by orange street lamps.
 * The chosen route is always the brightest thing on the map. Day is for reading the map in the sun.
 */
interface Palette {
  land: string
  water: string
  park: string
  building: string
  path: string
  street: string
  avenue: string
  main: string
  motorway: string
  glow: string
  glowOpacity: number
  rail: string
  text: string
  roadText: string
  waterText: string
  halo: string
}

const PALETTES: Record<Look, Palette> = {
  night: {
    land: '#131a2c',
    water: '#080c18',
    park: '#142430',
    building: '#1c2540',
    path: '#2f3346',
    street: '#463a33',
    avenue: '#75553a',
    main: '#a8743a',
    motorway: '#c98a3e',
    glow: '#ff9a2e',
    glowOpacity: 0.16,
    rail: '#3d4a70',
    text: '#d8d2c2',
    roadText: '#a59a88',
    waterText: '#5d6c94',
    halo: '#0d1322',
  },
  day: {
    land: '#e6e9e1',
    water: '#a3c6d3',
    park: '#c9dcba',
    building: '#d8dbd2',
    path: '#f4f5f0',
    street: '#ffffff',
    avenue: '#ffffff',
    main: '#f8e3ab',
    motorway: '#f0c878',
    glow: '#c3c9bd',
    glowOpacity: 0.55,
    rail: '#b3b8ae',
    text: '#26332e',
    roadText: '#5c6862',
    waterText: '#48707f',
    halo: '#f1f3ec',
  },
}

const name: ExpressionSpecification = ['coalesce', ['get', 'name:en'], ['get', 'name']]
const isLine: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false]
const grow = (...stops: number[]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.6], ['zoom'], ...stops] as unknown as ExpressionSpecification
/** Tunnels are drawn faintly, so bridges and streets above them stay clear. */
const underground: ExpressionSpecification = ['match', ['get', 'brunnel'], 'tunnel', 0.35, 1]

export function mapStyle(look: Look): StyleSpecification {
  const c = PALETTES[look]
  const roads = (...classes: string[]): FilterSpecification =>
    ['all', isLine, ['match', ['get', 'class'], classes, true, false]] as FilterSpecification
  const road = (id: string, classes: string[], color: string, width: ExpressionSpecification, minzoom = 4): LayerSpecification => ({
    id,
    type: 'line',
    source: 'map',
    'source-layer': 'transportation',
    minzoom,
    filter: roads(...classes),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': underground },
  })
  const halo = { 'text-halo-color': c.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 }

  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      map: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
      },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      {
        id: 'green',
        type: 'fill',
        source: 'map',
        'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['wood', 'grass'], true, false],
        paint: { 'fill-color': c.park, 'fill-opacity': 0.7 },
      },
      { id: 'park', type: 'fill', source: 'map', 'source-layer': 'park', paint: { 'fill-color': c.park } },
      {
        id: 'water',
        type: 'fill',
        source: 'map',
        'source-layer': 'water',
        filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'fill-color': c.water },
      },
      {
        id: 'stream',
        type: 'line',
        source: 'map',
        'source-layer': 'waterway',
        minzoom: 9,
        paint: { 'line-color': c.water, 'line-width': grow(9, 0.5, 18, 8) },
      },
      {
        id: 'runway',
        type: 'line',
        source: 'map',
        'source-layer': 'aeroway',
        minzoom: 10,
        filter: ['match', ['get', 'class'], ['runway', 'taxiway'], true, false],
        paint: { 'line-color': c.path, 'line-width': ['match', ['get', 'class'], 'runway', 6, 1.5] },
      },
      {
        id: 'building',
        type: 'fill-extrusion',
        source: 'map',
        'source-layer': 'building',
        minzoom: 13,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': c.building,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.5, ['get', 'render_height']],
          'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.5, ['get', 'render_min_height']],
          'fill-extrusion-opacity': look === 'night' ? 0.82 : 0.6,
        },
      },
      {
        id: 'path',
        type: 'line',
        source: 'map',
        'source-layer': 'transportation',
        minzoom: 14.5,
        filter: roads('path', 'pedestrian'),
        paint: { 'line-color': c.path, 'line-width': grow(14.5, 0.6, 19, 4) },
      },
      road('street', ['minor', 'service', 'track', 'busway'], c.street, grow(11.5, 0.3, 14, 1.2, 17, 7, 20, 26), 11.5),
      {
        id: 'glow',
        type: 'line',
        source: 'map',
        'source-layer': 'transportation',
        filter: roads('motorway', 'trunk', 'primary', 'secondary'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.glow,
          'line-width': grow(6, 2, 12, 9, 16, 30, 20, 80),
          'line-blur': grow(6, 2, 12, 8, 16, 26, 20, 60),
          'line-opacity': c.glowOpacity,
        },
      },
      road('avenue', ['tertiary', 'secondary'], c.avenue, grow(8, 0.3, 12, 1.1, 15, 4, 18, 16, 20, 34)),
      road('main', ['primary', 'trunk'], c.main, grow(6, 0.5, 12, 1.7, 15, 5, 18, 20, 20, 40)),
      road('motorway', ['motorway'], c.motorway, grow(5, 0.7, 12, 2.4, 15, 6, 18, 22, 20, 44)),
      {
        id: 'rail',
        type: 'line',
        source: 'map',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['all', isLine, ['match', ['get', 'class'], ['rail', 'transit'], true, false], ['!', ['has', 'service']]],
        paint: { 'line-color': c.rail, 'line-width': grow(11, 0.6, 16, 2), 'line-dasharray': [3, 2] },
      },
      {
        id: 'border',
        type: 'line',
        source: 'map',
        'source-layer': 'boundary',
        filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.rail, 'line-width': 1, 'line-dasharray': [4, 3] },
      },
      {
        id: FIRST_LABEL,
        type: 'symbol',
        source: 'map',
        'source-layer': 'transportation_name',
        minzoom: 13,
        filter: isLine,
        layout: {
          'text-field': name,
          'text-font': ['Noto Sans Regular'],
          'symbol-placement': 'line',
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 18, 14],
          'symbol-spacing': 420,
        },
        paint: { 'text-color': c.roadText, ...halo },
      },
      // Rivers are named along their course, lakes and bays in the middle.
      ...(['line', 'point'] as const).map(
        (placement): LayerSpecification => ({
          id: `water-name-${placement}`,
          type: 'symbol',
          source: 'map',
          'source-layer': 'water_name',
          filter: placement === 'line' ? isLine : ['!', isLine],
          layout: {
            'text-field': name,
            'text-font': ['Noto Sans Italic'],
            'text-size': 12,
            'text-letter-spacing': 0.06,
            'symbol-placement': placement,
            'text-max-width': 7,
          },
          paint: { 'text-color': c.waterText, 'text-halo-color': c.water, 'text-halo-width': 1 },
        }),
      ),
      {
        id: 'station',
        type: 'symbol',
        source: 'map',
        'source-layer': 'poi',
        minzoom: 14,
        filter: ['all', ['==', ['get', 'class'], 'railway'], ['match', ['get', 'subclass'], ['station', 'subway', 'halt'], true, false]],
        layout: {
          'text-field': name,
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-max-width': 8,
          'text-optional': true,
        },
        paint: { 'text-color': c.roadText, ...halo },
      },
      {
        id: 'park-name',
        type: 'symbol',
        source: 'map',
        'source-layer': 'poi',
        minzoom: 14,
        filter: ['match', ['get', 'class'], ['park', 'museum', 'stadium', 'college', 'hospital', 'attraction', 'zoo'], true, false],
        layout: {
          'text-field': name,
          'text-font': ['Noto Sans Italic'],
          'text-size': 11,
          'text-max-width': 8,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': c.roadText, ...halo },
      },
      {
        id: 'airport',
        type: 'symbol',
        source: 'map',
        'source-layer': 'aerodrome_label',
        minzoom: 9,
        layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-max-width': 8 },
        paint: { 'text-color': c.text, ...halo },
      },
      {
        id: 'neighborhood',
        type: 'symbol',
        source: 'map',
        'source-layer': 'place',
        minzoom: 11.5,
        maxzoom: 16,
        filter: ['match', ['get', 'class'], ['suburb', 'neighbourhood', 'quarter'], true, false],
        layout: {
          'text-field': name,
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 15, 14],
          'text-max-width': 7,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': c.text, 'text-opacity': 0.72, ...halo },
      },
      {
        id: 'town',
        type: 'symbol',
        source: 'map',
        'source-layer': 'place',
        maxzoom: 14,
        filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
        layout: {
          'text-field': name,
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, ['match', ['get', 'class'], 'city', 12, 9], 12, ['match', ['get', 'class'], 'city', 20, 13]],
          'text-max-width': 8,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': c.text, ...halo },
      },
      {
        id: 'region',
        type: 'symbol',
        source: 'map',
        'source-layer': 'place',
        maxzoom: 7,
        filter: ['match', ['get', 'class'], ['state', 'country'], true, false],
        layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-max-width': 8 },
        paint: { 'text-color': c.roadText, ...halo },
      },
    ],
  }
}

/** Routes are drawn right under this layer, so names stay readable on top of them. */
export const FIRST_LABEL = 'road-name'

/** Full street lights for the opening shot, dimmed ones while planning. */
export function streetLight(map: MapLibre, look: Look, full: boolean) {
  const share = full || look === 'day' ? 1 : 0.55
  for (const id of ['avenue', 'main', 'motorway']) {
    map.setPaintProperty(id, 'line-opacity', ['match', ['get', 'brunnel'], 'tunnel', 0.35 * share, share])
  }
  map.setPaintProperty('glow', 'line-opacity', PALETTES[look].glowOpacity * share)
}
