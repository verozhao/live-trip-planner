import { useEffect, useId, useRef, useState } from 'react'
import { clock, clockShort, distance, duration, fromWallTime, wallTime } from '../lib/format'
import type { LegChoice, Mode, Stop, Way } from '../lib/types'
import { MODES } from '../lib/types'
import { type LegData, type LegView, type Load, travelSeconds } from '../plan/compose'
import { NO_ROAD } from '../plan/loader'
import { type ParkingSpot, spotHeroLink } from '../services/parking'
import { googleMapsLink, lyftLink, uberLink } from '../services/rides'
import { CloseIcon, MinusIcon, PlusIcon } from './icons'
import { StepRow } from './Steps'
import { scaleFor, Track } from './Track'

interface Props {
  from: Stop
  to: Stop
  view: LegView
  data: LegData | undefined
  choice: LegChoice
  open: boolean
  hasTrafficKey: boolean
  trafficIssue: string | null
  onOpen: () => void
  onClose: () => void
  onChoose: (change: Partial<LegChoice>) => void
  onRetry: () => void
  onTraffic: () => void
}

const NAMES: Record<Mode, string> = { transit: 'Transit', walk: 'Walk', ride: 'Uber or Lyft', drive: 'Drive' }

const why = (l?: Load<unknown>) => (l?.state === 'failed' ? l.why : null)

/** What to say in place of a line when there is none. */
function missing(mode: Mode, d: LegData | undefined): string {
  if (mode === 'transit') {
    if (d?.transit?.state === 'ready') return 'No departures found for this time'
    return why(d?.transit) ?? 'Looking up departures'
  }
  if (mode === 'walk') {
    if (d?.transit?.value && (!d.foot || d.foot.state === 'ready')) return 'Over two hours on foot'
    return why(d?.foot) ?? (d?.transit?.state === 'failed' && !d.foot ? d.transit.why : 'Working out the walk')
  }
  return why(d?.car) ?? 'Working out the drive'
}

function note(way: Way): string {
  if (way.mode === 'ride' || way.mode === 'drive') return way.note ?? 'without traffic'
  if (way.mode === 'walk') return way.meters ? distance(way.meters) : ''
  return way.note ?? 'timetable'
}

const isLate = (way: Way) => /late$|slower than usual$|of traffic$/.test(way.note ?? '')

function sentence(view: LegView, way: Way): string {
  const there = `there by ${clock(way.arriveAt, view.tz)}`
  if (way.mode === 'transit') {
    const wait = Math.round((way.leaveAt - view.start) / 60000)
    return wait >= 1 ? `Leave at ${clock(way.leaveAt, view.tz)}, ${there}.` : `Leave now, ${there}.`
  }
  if (way.mode === 'ride') {
    return view.waitMinutes
      ? `${there.replace('there', 'There')}, if a car comes in ${view.waitMinutes} min.`
      : `${there.replace('there', 'There')}.`
  }
  if (way.mode === 'drive' && view.spot) {
    const walk = way.track.at(-1)
    const foot = walk?.kind === 'walk' ? ` and a ${duration(walk.seconds)} walk` : ''
    return `${there.replace('there', 'There')}, with parking${foot}.`
  }
  return `${there.replace('there', 'There')}.`
}

export function ClosedLeg({ from, to, view, data, onOpen }: Pick<Props, 'from' | 'to' | 'view' | 'data' | 'onOpen'>) {
  const way = view.ways[view.chosen]
  const total = way ? travelSeconds(way, view.start) : 0
  return (
    <button type="button" className="leg-closed" aria-expanded="false" onClick={onOpen}>
      <span className="sr">
        From {from.name} to {to.name}:{' '}
      </span>
      {way ? (
        <>
          <span className="leg-line">
            <b>{duration(total)}</b> {way.title}
            {(way.note || way.source === 'no-traffic') && <i className={isLate(way) ? 'late' : ''}>{note(way)}</i>}
          </span>
          <Track way={way} scale={{ start: view.start, span: total, ticks: [] }} thin />
        </>
      ) : (
        <span className="leg-line">{missing(view.chosen, data)}</span>
      )}
    </button>
  )
}

function LeaveAt({ view, choice, onChoose }: Pick<Props, 'view' | 'choice' | 'onChoose'>) {
  const [editing, setEditing] = useState(false)
  const id = useId()
  if (!editing) {
    const today = wallTime(view.start, view.tz).slice(0, 10) === wallTime(Date.now(), view.tz).slice(0, 10)
    const day = new Date(view.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: view.tz })
    return (
      <p className="leave">
        {choice.leaveAt
          ? `For ${today ? '' : `${day}, `}${clock(view.start, view.tz)}`
          : `For right now, ${clock(view.start, view.tz)}`}
        <button type="button" className="text-button" onClick={() => setEditing(true)}>
          Change time
        </button>
        {choice.leaveAt && (
          <button type="button" className="text-button" onClick={() => onChoose({ leaveAt: undefined, departure: undefined })}>
            Back to now
          </button>
        )}
      </p>
    )
  }
  return (
    <p className="leave">
      <label htmlFor={id}>Leave at</label>
      <input
        id={id}
        type="datetime-local"
        autoFocus
        defaultValue={wallTime(choice.leaveAt ?? Date.now(), view.tz)}
        min={wallTime(Date.now(), view.tz)}
        onChange={(e) => {
          const t = e.target.value ? fromWallTime(e.target.value, view.tz) : 0
          if (t > Date.now() + 60000) onChoose({ leaveAt: t, departure: undefined })
        }}
      />
      <button type="button" className="text-button" onClick={() => setEditing(false)}>
        Done
      </button>
    </p>
  )
}

function RideExtras({ from, to, view, onChoose }: Pick<Props, 'from' | 'to' | 'view' | 'onChoose'>) {
  const set = (n: number) => onChoose({ wait: Math.min(60, Math.max(0, n)) })
  return (
    <div className="extras">
      <p className="step-detail">
        Uber and Lyft only show live waits in their own apps. Open one, both ends are filled in, then set the wait you see.
      </p>
      <div className="ride-apps">
        <a className="button" href={uberLink(from, to)} target="_blank" rel="noopener">
          Open Uber
        </a>
        <a className="button" href={lyftLink(from, to)} target="_blank" rel="noopener">
          Open Lyft
        </a>
      </div>
      <div className="stepper" role="group" aria-label="Minutes until the car comes">
        <span>Wait</span>
        <button type="button" aria-label="One minute less" onClick={() => set(view.waitMinutes - 1)}>
          <MinusIcon />
        </button>
        <output>{view.waitMinutes} min</output>
        <button type="button" aria-label="One minute more" onClick={() => set(view.waitMinutes + 1)}>
          <PlusIcon />
        </button>
      </div>
    </div>
  )
}

function spotFacts(s: ParkingSpot): string {
  const pay = { paid: 'paid', free: 'free', unknown: 'price not known' }[s.fee]
  return [s.named ? s.kind : '', pay, s.spaces ? `${s.spaces} spaces` : '', s.hours ?? '']
    .filter(Boolean)
    .join(', ')
    .replace(/^./, (c) => c.toUpperCase())
}

function Parking({ from, to, view, data, onChoose }: Pick<Props, 'from' | 'to' | 'view' | 'data' | 'onChoose'>) {
  const id = useId()
  const load = data?.spots
  const goal = view.spot ?? to
  return (
    <div className="extras">
      {load?.state === 'loading' && !view.spots.length && <p className="step-detail">Looking for parking nearby.</p>}
      {load?.state === 'failed' && !view.spots.length && <p className="step-detail">{load.why} SpotHero may still help.</p>}
      {load?.state === 'ready' && !view.spots.length && (
        <p className="step-detail">No public parking is marked on the map near here.</p>
      )}
      {view.spots.length > 0 && (
        <fieldset className="spots">
          <legend className="sr">Where to park near {to.name}</legend>
          {view.spots.slice(0, 5).map((s) => (
            <label key={s.id} className={s.id === view.spot?.id ? 'spot spot-on' : 'spot'}>
              <input type="radio" name={id} checked={s.id === view.spot?.id} onChange={() => onChoose({ spot: s.id })} />
              <span>
                <b>{s.name}</b>
                <small>{spotFacts(s)}</small>
                {!s.known && <small className="late">Check the signs, it may be private</small>}
              </span>
              <em>
                {s.routed ? '' : 'about '}
                {duration(s.walkSeconds)} walk
              </em>
            </label>
          ))}
        </fieldset>
      )}
      <div className="ride-apps">
        <a className="button" href={googleMapsLink(from, goal, 'driving')} target="_blank" rel="noopener">
          Start in Google Maps
        </a>
        <a className="button" href={spotHeroLink(to)} target="_blank" rel="noopener">
          See prices on SpotHero
        </a>
      </div>
      {view.spot?.website && (
        <p>
          <a href={view.spot.website} target="_blank" rel="noopener noreferrer">
            {view.spot.name} website
          </a>
        </p>
      )}
      <p className="step-detail">Parking comes from OpenStreetMap, which does not know how many spaces are free. Time to find a space is not counted.</p>
    </div>
  )
}

function TrafficLine({ hasTrafficKey, trafficIssue, onTraffic }: Pick<Props, 'hasTrafficKey' | 'trafficIssue' | 'onTraffic'>) {
  if (hasTrafficKey && !trafficIssue) return null
  return (
    <p className="traffic-line">
      {trafficIssue ?? 'This drive time is for an empty road.'}{' '}
      <button type="button" className="text-button" onClick={onTraffic}>
        {trafficIssue ? 'Check the key' : 'Turn on live traffic'}
      </button>
    </p>
  )
}

export function OpenLeg(props: Props) {
  const { from, to, view, data, choice, onChoose, onClose, onRetry } = props
  const way = view.ways[view.chosen]
  const scale = scaleFor(view.start, MODES.map((m) => view.ways[m]))
  const top = useRef<HTMLDivElement>(null)
  const failed = why(data?.transit) ?? why(data?.car)
  const later = view.departures.filter((d) => d.id !== view.ways.transit?.id).slice(0, 5)

  useEffect(() => top.current?.focus({ preventScroll: true }), [])

  return (
    <section className="leg-open" aria-label={`From ${from.name} to ${to.name}`} ref={top} tabIndex={-1}>
      <div className="compare">
        <div className="leg-top">
          {way ? (
            <p className="leg-big">{duration(travelSeconds(way, view.start))}</p>
          ) : (
            <p className="leg-big leg-none">{failed ? 'No times yet' : 'Looking it up'}</p>
          )}
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close this part">
            <CloseIcon />
          </button>
        </div>
        {way && <p className="leg-sentence">{sentence(view, way)}</p>}
        <LeaveAt view={view} choice={choice} onChoose={onChoose} />

        <div className="ways" role="radiogroup" aria-label="Ways to get there">
          <div className="clock" aria-hidden="true">
            <span className="clock-now">{choice.leaveAt ? clockShort(view.start, view.tz) : 'now'}</span>
            {scale.ticks.map((t) => (
              <span key={t} style={{ left: `${((t - view.start) / 1000 / scale.span) * 100}%` }}>
                {clockShort(t, view.tz)}
              </span>
            ))}
          </div>
          {MODES.map((m) => {
            const w = view.ways[m]
            const on = m === view.chosen
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                className={on ? 'way way-on' : 'way'}
                onClick={() => onChoose({ mode: m })}
                onKeyDown={(e) => {
                  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
                  if (!step) return
                  e.preventDefault()
                  const next = MODES[(MODES.indexOf(m) + step + MODES.length) % MODES.length]
                  onChoose({ mode: next })
                  e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('.way')[MODES.indexOf(next)]?.focus()
                }}
              >
                <span className="way-text">
                  <span className="way-name">{w?.title ?? NAMES[m]}</span>
                  {w ? (
                    <>
                      <span className={isLate(w) ? 'way-note late' : 'way-note'}>{note(w)}</span>
                      <b className="way-time">{duration(travelSeconds(w, view.start))}</b>
                    </>
                  ) : (
                    <span className="way-note">{missing(m, data)}</span>
                  )}
                </span>
                {w ? <Track way={w} scale={scale} /> : <span className="track" />}
              </button>
            )
          })}
        </div>

        {failed && (
          <p className="traffic-line" role="status">
            {failed}{' '}
            {failed !== NO_ROAD && (
              <button type="button" className="text-button" onClick={onRetry}>
                Try again
              </button>
            )}
          </p>
        )}
        {(view.chosen === 'ride' || view.chosen === 'drive') && way && <TrafficLine {...props} />}

        {view.chosen === 'transit' && (
          <div className="later">
            {later.length > 0 && (
              <>
                <h3>
                  <span>Leave</span>
                  <span>Other departures</span>
                  <span>Arrive</span>
                </h3>
                <ul>
                  {later.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => onChoose({ mode: 'transit', departure: d.id })}>
                        <span>{clock(d.leaveAt, view.tz)}</span>
                        <b>{d.title}</b>
                        <span>{clock(d.arriveAt, view.tz)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="credit">
              Times from{' '}
              <a href="https://transitous.org/sources/" target="_blank" rel="noopener">
                Transitous
              </a>
            </p>
          </div>
        )}
      </div>

      {way && (
        <ol className="steps">
          {way.steps.map((s, i) => (
            <StepRow key={`${way.id}${i}`} step={s} tz={view.tz}>
              {s.kind === 'call' && <RideExtras {...props} />}
              {s.kind === 'park' && <Parking {...props} />}
              {way.mode === 'walk' && (
                <p className="ride-apps">
                  <a className="button" href={googleMapsLink(from, to, 'walking')} target="_blank" rel="noopener">
                    Start in Google Maps
                  </a>
                </p>
              )}
            </StepRow>
          ))}
        </ol>
      )}
    </section>
  )
}
