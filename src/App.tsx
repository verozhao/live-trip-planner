import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { duration } from './lib/format'
import { metersBetween } from './lib/geo'
import { legKey, tripFromHash, tripToHash } from './lib/link'
import { isLocked, type Locked } from './lib/lock'
import { addStops, chooseFor, EMPTY_TRIP, isText, isTrip, moveStop, removeStop, renameStop, reorder, useStored } from './lib/store'
import type { LegChoice, LngLat, Place, Prefer, Trip } from './lib/types'
import { MODES } from './lib/types'
import type { LegDrawing } from './map/lines'
import type { Look } from './map/style'
import { fastestForTrip, legOfTrip, travelSeconds, viewLeg } from './plan/compose'
import { dataKey, LegLoader } from './plan/loader'
import type { End } from './plan/order'
import { suggestOrder } from './plan/planner'
import { nameOfPoint, type Near } from './services/places'
import { MapGuard } from './ui/MapGuard'
import { LinkIcon, PlusIcon, SettingsIcon } from './ui/icons'
import { type Advice, OrderPlan } from './ui/OrderPlan'
import { type Pasted, PasteList } from './ui/PasteList'
import { PlaceSearch } from './ui/PlaceSearch'
import { Settings } from './ui/Settings'
import { type Leg, TripList } from './ui/TripList'

// The map is most of the download. Loading it on its own lets the words and the search field show first.
const MapView = lazy(() => import('./map/MapView').then((m) => ({ default: m.MapView })))

const isPrefer = (v: unknown): v is Prefer => v === 'fastest' || MODES.includes(v as never)
const isLook = (v: unknown): v is Look => v === 'night' || v === 'day'
const isEnd = (v: unknown): v is End => v === 'anywhere' || v === 'last' || v === 'start'
const isPhone = () => matchMedia('(max-width: 859px)').matches

const PREFER_NAMES: Record<Prefer, string> = {
  fastest: 'the fastest way',
  transit: 'transit',
  walk: 'foot',
  ride: 'Uber or Lyft',
  drive: 'car',
}

interface Toast {
  text: string
  action?: string
  run?: () => void
  /** For undo: only offered while the trip is still exactly this one, so later changes are never lost. */
  trip?: Trip
}

/** Same picture as before? Then keep the old object, so the map is not redrawn every few seconds. */
function sameDrawing(a: LegDrawing, b: LegDrawing): boolean {
  return (
    a.index === b.index &&
    a.label === b.label &&
    a.ends.every((e, i) => e[0] === b.ends[i][0] && e[1] === b.ends[i][1]) &&
    a.paths.length === b.paths.length &&
    a.paths.every((p, i) => {
      const q = b.paths[i]
      return p.kind === q.kind && p.color === q.color && (p.coords === q.coords || (p.kind === 'jam' && p.coords.length === q.coords.length))
    })
  )
}

export function App() {
  const [trip, setTrip] = useStored<Trip>('trip', EMPTY_TRIP, isTrip)
  const [prefer, setPrefer] = useStored<Prefer>('prefer', 'fastest', isPrefer)
  const [look, setLook] = useStored<Look>('look', 'night', isLook)
  const [trafficKey, setTrafficKey] = useStored<string>('traffic-key', '', isText)
  /** Which built-in key the stored key was unlocked from. Empty for a key someone pasted in themselves. */
  const [keyFrom, setKeyFrom] = useStored<string>('traffic-key-from', '', isText)
  const [builtIn, setBuiltIn] = useState<Locked | null>(null)
  const [end, setEnd] = useStored<End>('end', 'anywhere', isEnd)
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [adviceTry, setAdviceTry] = useState(0)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [pasting, setPasting] = useState<Pasted | null>(null)
  /** Stop that was clicked in the list. A new array each time, so clicking twice moves the map twice. */
  const [focus, setFocus] = useState<LngLat | null>(null)
  const [settings, setSettings] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [now, setNow] = useState(Date.now)

  const loader = useRef<LegLoader>(null)
  loader.current ??= new LegLoader()
  const found = useSyncExternalStore(loader.current.subscribe, loader.current.getSnapshot)

  const current = useRef(trip)
  current.current = trip
  const panel = useRef<HTMLElement>(null)
  const mapCenter = useRef<LngLat | null>(null)
  const here = useRef<LngLat | null>(null)

  // ---- a trip that came in with the link
  useEffect(() => {
    const read = () => {
      const shared = tripFromHash(location.hash)
      if (!shared) return
      history.replaceState(null, '', location.pathname + location.search)
      const old = current.current
      const places = (t: Trip) => t.stops.map((s) => `${s.name}@${s.lat.toFixed(4)},${s.lon.toFixed(4)}`).join()
      if (places(old) === places(shared)) return
      setTrip(shared)
      setOpenKey(null)
      if (old.stops.length) {
        setToast({ text: 'Opened the trip from the link.', action: 'Go back to mine', run: () => setTrip(old), trip: shared })
      }
    }
    read()
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [setTrip])

  // ---- the traffic key that comes with the site, locked with a password
  useEffect(() => {
    fetch('./traffic-key.json', { cache: 'no-cache' })
      .then((answer) => (answer.ok ? answer.json() : null))
      .then((value: unknown) => {
        if (isLocked(value)) setBuiltIn(value)
      })
      // No built-in key is fine. The site then works with the free data, or with a key someone pastes in.
      .catch(() => undefined)
  }, [])
  useEffect(() => {
    // The built-in key was replaced, so the one this device unlocked earlier is no longer the right one.
    if (builtIn && keyFrom && keyFrom !== builtIn.salt) {
      setTrafficKey('')
      setKeyFrom('')
    }
  }, [builtIn, keyFrom, setTrafficKey, setKeyFrom])

  // ---- the clock moves on, and old times are asked again
  useEffect(() => {
    const tick = () => {
      if (document.hidden) return
      setNow(Date.now())
      loader.current?.refresh()
    }
    const online = () => loader.current?.retry()
    const timer = setInterval(tick, 10000)
    document.addEventListener('visibilitychange', tick)
    addEventListener('online', online)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      removeEventListener('online', online)
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.action ? 9000 : 4000)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    setToast((t) => (t?.trip && t.trip !== trip ? null : t))
  }, [trip])

  // ---- every leg with its four ways
  // The departure someone is reading about stays put while new times come in, until it has left.
  /** Time zone of each leg, kept while times for a new moment are on their way. */
  const zones = useRef(new Map<string, string>())
  const reading = useRef<{ id: string; departure?: string } | null>(null)
  const legs = useMemo((): Leg[] => {
    const all = trip.stops.slice(1).map((to, i) => {
      const from = trip.stops[i]
      const id = legKey(from, to)
      const saved = trip.choices[id] ?? {}
      // A picked time that has passed means "now" again.
      const choice: LegChoice = saved.leaveAt && saved.leaveAt < now ? { ...saved, leaveAt: undefined } : saved
      const data = found.get(dataKey({ from, to, leaveAt: choice.leaveAt }))
      const held = reading.current?.id === id ? reading.current.departure : undefined
      const view = viewLeg(from, to, data, { ...choice, departure: choice.departure ?? held }, prefer, now)
      if (view.tz) zones.current.set(id, view.tz)
      else view.tz = zones.current.get(id)
      if (id === openKey) reading.current = { id, departure: view.ways.transit?.id }
      return { id, from, to, choice, data, view }
    })
    if (prefer === 'fastest') {
      const whole = fastestForTrip(all.map((l) => l.view))
      for (const l of all) if (!l.choice.mode) l.view.chosen = legOfTrip(l.view, whole)
    }
    return all
  }, [trip, found, prefer, now, openKey])

  const openIndex = legs.findIndex((l) => l.id === openKey)
  const openLeg = openIndex >= 0 ? legs[openIndex] : null

  // ---- ask for what is missing
  const spotId = openLeg?.view.chosen === 'drive' ? openLeg.view.spot?.id : undefined
  const asks = legs.map((l) => dataKey({ ...l, leaveAt: l.choice.leaveAt })).join('|')
  useEffect(() => {
    loader.current?.want(
      legs.map((l) => {
        const open = l.id === openKey
        const spot = open && l.view.chosen === 'drive' ? (l.view.spot ?? undefined) : undefined
        return { from: l.from, to: l.to, leaveAt: l.choice.leaveAt, open, spot }
      }),
      trafficKey,
    )
    // `legs` changes with every tick of the clock. Only these parts of it matter here.
  }, [asks, openKey, spotId, trafficKey])

  // ---- route planning: is there a quicker order for these stops?
  const firstStop = trip.stops[0]
  const lastStop = trip.stops[trip.stops.length - 1]
  const loops =
    trip.stops.length > 2 && metersBetween([firstStop.lon, firstStop.lat], [lastStop.lon, lastStop.lat]) < 60
  const ends: End = loops ? 'last' : end
  const orderBy = prefer === 'walk' ? 'foot' : 'car'
  const orderId =
    trip.stops.length < 3
      ? ''
      : `${trip.stops.map((s) => `${s.lat},${s.lon}`).join(';')}|${ends}|${orderBy}|${trafficKey ? 'live' : 'free'}`
  useEffect(() => {
    if (!orderId) {
      setAdvice(null)
      return
    }
    const stop = new AbortController()
    setAdvice((a) => (a?.id === orderId ? a : { id: orderId, state: 'working' }))
    // A short pause, so that adding several places in a row asks only once.
    const timer = setTimeout(async () => {
      try {
        const value = await suggestOrder(current.current.stops, ends, orderBy, trafficKey, stop.signal)
        if (!stop.signal.aborted) setAdvice({ id: orderId, state: 'ready', value })
      } catch {
        if (!stop.signal.aborted) setAdvice({ id: orderId, state: 'failed' })
      }
    }, 600)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [orderId, adviceTry])

  // ---- what the map draws
  const lastDrawings = useRef<LegDrawing[]>([])
  const drawings = useMemo(() => {
    const next = legs.map((l, index): LegDrawing => {
      const way = l.view.ways[l.view.chosen]
      return {
        index,
        ends: [
          [l.from.lon, l.from.lat],
          [l.to.lon, l.to.lat],
        ],
        paths: way?.paths ?? [],
        label: way ? duration(travelSeconds(way, l.view.start)) : '',
      }
    })
    const old = lastDrawings.current
    const kept = next.map((d, i) => (old[i] && sameDrawing(old[i], d) ? old[i] : d))
    if (kept.length !== old.length || kept.some((d, i) => d !== old[i])) lastDrawings.current = kept
    return lastDrawings.current
  }, [legs])

  const spots = useMemo(
    () => (openLeg?.view.chosen === 'drive' ? openLeg.view.spots.slice(0, 5) : []),
    // The markers only need to know which places there are, not how their walking times change.
    [openLeg?.view.chosen, openLeg?.data?.spots],
  )

  const total = legs.reduce((t, l) => {
    const way = l.view.ways[l.view.chosen]
    return way ? t + travelSeconds(way, l.view.start) : t
  }, 0)
  const complete = legs.every((l) => l.view.ways[l.view.chosen])

  // ---- things people do
  const near = useCallback((): Near | null => {
    const last = trip.stops.at(-1)
    if (last) return { at: [last.lon, last.lat], zoom: 12 }
    if (here.current) return { at: here.current, zoom: 12 }
    // Nothing is known yet except the time zone, so only lean toward this part of the world.
    return mapCenter.current ? { at: mapCenter.current, zoom: 6 } : null
  }, [trip.stops])

  const add = (places: Place[]) => setTrip((t) => addStops(t, places))

  const remove = (id: string) => {
    const before = trip
    const gone = trip.stops.find((s) => s.id === id)
    const after = removeStop(trip, id)
    setTrip(after)
    setToast({ text: `Removed ${gone?.name}.`, action: 'Undo', run: () => setTrip(before), trip: after })
  }

  const startOver = () => {
    const before = trip
    setTrip(EMPTY_TRIP)
    setOpenKey(null)
    setToast({ text: 'Cleared the trip.', action: 'Undo', run: () => setTrip(before), trip: EMPTY_TRIP })
  }

  const applyOrder = (order: number[]) => {
    const before = trip
    let after = reorder(trip, order)
    // Coming back to the start is one more stop at the end of the list.
    if (ends === 'start') after = addStops(after, [after.stops[0]])
    setOpenKey(null)
    setTrip(after)
    const moved = order.some((v, i) => v !== i)
    const text = moved ? 'Your stops are now in the quickest order.' : `Added the way back to ${trip.stops[0].name}.`
    setToast({ text, action: 'Undo', run: () => setTrip(before), trip: after })
  }

  const share = async () => {
    const url = `${location.origin}${location.pathname}${tripToHash(trip)}`
    if (isPhone() && navigator.share) {
      await navigator.share({ title: 'My trip', url }).catch(() => undefined)
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setToast({ text: 'Link copied. Open it on your phone to take the trip along.' })
    } catch {
      setToast({ text: 'The browser did not allow copying.' })
    }
  }

  const offerPoint = async ([lon, lat]: LngLat) => {
    const place = await nameOfPoint(lat, lon)
    setToast({ text: `${place.name}${place.address ? `, ${place.address}` : ''}`, action: 'Add this place', run: () => add([place]) })
  }

  const setAll = (p: Prefer) => {
    setPrefer(p)
    // One choice for the whole trip replaces what was picked leg by leg.
    setTrip((t) => ({
      ...t,
      choices: Object.fromEntries(Object.entries(t.choices).map(([k, c]) => [k, { ...c, mode: undefined }])),
    }))
  }

  const padding = useCallback(() => {
    const r = panel.current?.getBoundingClientRect()
    if (!r) return { top: 60, right: 60, bottom: 60, left: 60 }
    if (isPhone()) {
      // The sheet is pulled up while typing and comes down again, so plan for the half height.
      const edge = Math.max(r.top, innerHeight * 0.43)
      return { top: 56, right: 64, bottom: innerHeight - edge + 40, left: 40 }
    }
    return { top: 80, right: 240, bottom: 80, left: r.right + 70 }
  }, [])

  const planning = trip.stops.length > 0
  const far = openLeg && metersBetween([openLeg.from.lon, openLeg.from.lat], [openLeg.to.lon, openLeg.to.lat]) > 400000

  return (
    <div className={planning ? 'app app-planning' : 'app app-opening'} data-look={look}>
      <MapGuard>
      <Suspense>
        <MapView
          look={look}
          stops={trip.stops}
          legs={drawings}
          open={openIndex >= 0 ? openIndex : null}
          spots={spots}
          spotId={openLeg?.view.spot?.id}
          opening={!planning}
          focus={focus}
          padding={padding}
          onOpenLeg={(i) => setOpenKey(legs[i]?.id ?? null)}
          onStop={(i) => document.querySelectorAll('[data-stop]')[i]?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
          onSpot={(spot) => openLeg && setTrip((t) => chooseFor(t, openLeg.id, { spot }))}
          onPoint={(at) => void offerPoint(at)}
          onLocated={(at) => {
            here.current = at
          }}
          onMoved={(at) => {
            mapCenter.current = at
          }}
        />
      </Suspense>
      </MapGuard>

      {!planning && (
        <main className="opening">
          <h1>Where are you going?</h1>
          <p>Add two or more places, then tap the line between them to see every way to get there right now.</p>
          {pasting === null ? (
            <>
              <PlaceSearch
                label="First place"
                placeholder="Place name or street address"
                autoFocus
                near={near}
                onPick={(p) => add([p])}
                onList={(text) => setPasting({ text, missing: 0 })}
              />
              <button type="button" className="text-button" onClick={() => setPasting({ text: '', missing: 0 })}>
                Paste a list of places
              </button>
            </>
          ) : (
            <PasteList value={pasting} near={near} onChange={setPasting} onAdd={add} onClose={() => setPasting(null)} />
          )}
        </main>
      )}

      {planning && (
        <Panel ref={panel} openKey={openKey}>
          <header className="trip-head">
            <div>
              {legs.length > 0 ? (
                <>
                  <h1>{total ? duration(total) : 'Your trip'}</h1>
                  <p>
                    {total ? (complete ? 'in all, ' : 'so far, ') : ''}going by{' '}
                    <label className="prefer">
                      <span className="sr">Go by</span>
                      <select value={prefer} onChange={(e) => setAll(e.target.value as Prefer)}>
                        {(['fastest', ...MODES] as Prefer[]).map((p) => (
                          <option key={p} value={p}>
                            {PREFER_NAMES[p]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </p>
                </>
              ) : (
                <>
                  <h1>And then?</h1>
                  <p>Add the next place to see how to get there.</p>
                </>
              )}
            </div>
            <div className="head-buttons">
              <button type="button" className="icon-button" aria-label="Copy a link to this trip" title="Copy a link to this trip" onClick={() => void share()}>
                <LinkIcon />
              </button>
              <button type="button" className="icon-button" aria-label="Settings" title="Settings" onClick={() => setSettings(true)}>
                <SettingsIcon />
              </button>
            </div>
          </header>

          {builtIn && !trafficKey && legs.length > 0 && (
            <p className="unlock-line">
              Plan with live traffic.{' '}
              <button type="button" className="text-button" onClick={() => setSettings(true)}>
                Enter the password
              </button>
            </p>
          )}
          {advice && advice.id === orderId && (
            <OrderPlan
              stops={trip.stops}
              advice={advice}
              end={ends}
              loops={loops}
              onEnd={setEnd}
              onUse={applyOrder}
              onRetry={() => setAdviceTry((n) => n + 1)}
            />
          )}
          <TripList
            trip={trip}
            legs={legs}
            openKey={openKey}
            hasTrafficKey={trafficKey !== ''}
            trafficIssue={loader.current.trafficIssue}
            trafficLabel={builtIn ? 'Unlock live traffic' : 'Add live traffic'}
            onOpen={setOpenKey}
            onChoose={(key, change) => setTrip((t) => chooseFor(t, key, change))}
            onRename={(id, name) => setTrip((t) => renameStop(t, id, name))}
            onRemove={remove}
            onMove={(from, to) => setTrip((t) => moveStop(t, from, to))}
            onShowStop={(i) => {
              setOpenKey(null)
              setFocus([trip.stops[i].lon, trip.stops[i].lat])
            }}
            onRetry={(l) => loader.current?.retry(dataKey({ ...l, leaveAt: l.choice.leaveAt }))}
            onTraffic={() => setSettings(true)}
          />
          {far && <p className="far">This part is very long. Flights are not included.</p>}

          <div className="add">
            <span className="add-ring">
              <PlusIcon />
            </span>
            {pasting === null ? (
              <PlaceSearch
                label="Add a place"
                placeholder="Add a place"
                autoFocus={trip.stops.length === 1}
                near={near}
                onPick={(p) => add([p])}
                onList={(text) => setPasting({ text, missing: 0 })}
              />
            ) : (
              <PasteList value={pasting} near={near} onChange={setPasting} onAdd={add} onClose={() => setPasting(null)} />
            )}
          </div>
          <footer className="trip-foot">
            <button type="button" className="text-button" onClick={() => setPasting({ text: '', missing: 0 })}>
              Paste a list
            </button>
            <button type="button" className="text-button" onClick={startOver}>
              Start over
            </button>
          </footer>
        </Panel>
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                toast.run?.()
                setToast(null)
              }}
            >
              {toast.action}
            </button>
          )}
        </div>
      )}
      {settings && (
        <Settings
          look={look}
          trafficKey={trafficKey}
          builtIn={builtIn}
          onLook={setLook}
          onTrafficKey={(key, from = '') => {
            setTrafficKey(key)
            setKeyFrom(from)
          }}
          onClose={() => setSettings(false)}
        />
      )}
    </div>
  )
}

/** The road sign that holds the trip. On a phone it is a sheet that can be pulled up and down. */
function Panel({ ref, openKey, children }: { ref: React.Ref<HTMLElement>; openKey: string | null; children: React.ReactNode }) {
  const [size, setSize] = useState<'low' | 'mid' | 'high'>('mid')
  const [drag, setDrag] = useState<number | null>(null)
  const began = useRef<{ y: number; height: number; moved: boolean } | null>(null)

  useEffect(() => {
    if (openKey) setSize((s) => (s === 'low' ? 'mid' : s))
  }, [openKey])

  // Typing on a phone: pull the sheet up and bring the field to the top, so the results stay above the keyboard.
  const typing = (e: React.FocusEvent) => {
    const field = e.target
    if (!isPhone() || !field.matches('.search-field, .paste textarea')) return
    setSize('high')
    setTimeout(() => field.closest('.add')?.scrollIntoView({ block: 'start' }), 340)
  }

  return (
    <aside
      ref={ref}
      className={`sign sign-${size}${drag === null ? '' : ' sign-dragging'}`}
      style={drag === null ? undefined : { height: drag }}
      aria-label="Your trip"
      onFocus={typing}
      onBlur={(e) => {
        if (isPhone() && e.target.matches('.search-field') && !e.currentTarget.contains(e.relatedTarget)) setSize('mid')
      }}
    >
      <button
        type="button"
        className="grabber"
        aria-label={size === 'high' ? 'Make the list smaller' : 'Make the list bigger'}
        onPointerDown={(e) => {
          const height = e.currentTarget.parentElement!.getBoundingClientRect().height
          e.currentTarget.setPointerCapture(e.pointerId)
          began.current = { y: e.clientY, height, moved: false }
        }}
        onPointerMove={(e) => {
          const b = began.current
          if (!b) return
          if (Math.abs(e.clientY - b.y) > 5) b.moved = true
          if (b.moved) setDrag(Math.max(96, Math.min(innerHeight - 40, b.height + b.y - e.clientY)))
        }}
        onPointerUp={() => {
          const b = began.current
          if (b?.moved && drag !== null) {
            const share = drag / innerHeight
            setSize(share < 0.35 ? 'low' : share < 0.72 ? 'mid' : 'high')
          }
          setDrag(null)
        }}
        onPointerCancel={() => {
          began.current = null
          setDrag(null)
        }}
        onClick={() => {
          if (!began.current?.moved) setSize((s) => (s === 'low' ? 'mid' : s === 'mid' ? 'high' : 'mid'))
          began.current = null
        }}
      />
      <div className="sign-scroll">{children}</div>
    </aside>
  )
}
