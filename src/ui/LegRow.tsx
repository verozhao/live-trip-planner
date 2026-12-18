import { useEffect, useId, useRef, useState } from 'react'
import { clock, duration, fromWallTime, wallTime } from '../lib/format'
import type { LegChoice, Mode, Stop } from '../lib/types'
import { MODES } from '../lib/types'
import { type LegData, type LegView, type Load, travelSeconds } from '../plan/compose'
import { NO_ROAD } from '../plan/loader'
import { type ParkingSpot, spotHeroLink } from '../services/parking'
import { googleMapsLink, lyftLink, uberLink } from '../services/rides'
import { CloseIcon, MinusIcon, PlusIcon } from './icons'
import { StepRow } from './Steps'
import { closedNote, headline, secondsOf, wayNote } from './words'

interface Props {
  from: Stop
  to: Stop
  view: LegView
  data: LegData | undefined
  choice: LegChoice
  open: boolean
  hasTrafficKey: boolean
  trafficIssue: string | null
  /** What the link that turns on live traffic says. */
  trafficLabel: string
  onOpen: () => void
  onClose: () => void
  onChoose: (change: Partial<LegChoice>) => void
  onRetry: () => void
  onTraffic: () => void
}

const NAMES: Record<Mode, string> = { transit: 'Transit', walk: 'Walk', ride: 'Uber or Lyft', drive: 'Drive' }

const why = (l?: Load<unknown>) => (l?.state === 'failed' ? l.why : null)

/** What to say in place of a time when there is none. */
function missing(mode: Mode, d: LegData | undefined): string {
  if (mode === 'transit') {
    if (d?.transit?.state === 'ready') return 'No bus or train found for this time'
    return why(d?.transit) ?? 'Looking up buses and trains'
  }
  if (mode === 'walk') {
    if (d?.transit?.value && (!d.foot || d.foot.state === 'ready')) return 'Too far to walk'
    return why(d?.foot) ?? (d?.transit?.state === 'failed' && !d.foot ? d.transit.why : 'Working out the walk')
  }
  return why(d?.car) ?? 'Working out the drive'
}

export function ClosedLeg({ from, to, view, data, onOpen }: Pick<Props, 'from' | 'to' | 'view' | 'data' | 'onOpen'>) {
  const way = view.ways[view.chosen]
  return (
    <button type="button" className="leg-closed" aria-expanded="false" onClick={onOpen}>
      <span className="sr">
        From {from.name} to {to.name}:{' '}
      </span>
      {way ? (
        <span className="leg-line">
          <b>{duration(travelSeconds(way, view.start))}</b> {way.title}
          {closedNote(way) && <i className="late">{closedNote(way)}</i>}
        </span>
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
        {choice.leaveAt ? `Ready to leave ${today ? '' : `${day}, `}at ${clock(view.start, view.tz)}` : 'Ready to leave now'}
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
      <label htmlFor={id}>Ready to leave at</label>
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

function TrafficLine({ hasTrafficKey, trafficIssue, trafficLabel, onTraffic }: Pick<Props, 'hasTrafficKey' | 'trafficIssue' | 'trafficLabel' | 'onTraffic'>) {
  if (hasTrafficKey && !trafficIssue) return null
  return (
    <p className="traffic-line">
      {trafficIssue ?? 'Car times do not count traffic.'}{' '}
      <button type="button" className="text-button" onClick={onTraffic}>
        {trafficIssue ? 'Check the key' : trafficLabel}
      </button>
    </p>
  )
}

/** The other buses and trains, folded away until someone wants a different one. */
function OtherTransit({ view, onChoose }: Pick<Props, 'view' | 'onChoose'>) {
  const others = view.departures.filter((d) => d.id !== view.ways.transit?.id).slice(0, 5)
  if (!others.length) return null
  return (
    <details className="fold others">
      <summary>{others.length === 1 ? '1 other bus or train' : `${others.length} other buses and trains`}</summary>
      <ul>
        {others.map((d) => (
          <li key={d.id}>
            <button type="button" onClick={() => onChoose({ mode: 'transit', departure: d.id })}>
              <span className="others-times">
                {clock(d.leaveAt, view.tz)} to {clock(d.arriveAt, view.tz)}
              </span>
              <b>{duration(travelSeconds(d, d.leaveAt))}</b>
              <span className="others-how">
                {d.title}
                {secondsOf(d, 'walk') >= 60 && `, ${duration(secondsOf(d, 'walk'))} walking`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function OpenLeg(props: Props) {
  const { from, to, view, data, choice, onChoose, onClose, onRetry } = props
  const way = view.ways[view.chosen]
  const top = useRef<HTMLDivElement>(null)
  const failed = why(data?.transit) ?? why(data?.car)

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
        <p className="leg-sentence">{way ? headline(view, way, to.name) : `to ${to.name}`}</p>
        <LeaveAt view={view} choice={choice} onChoose={onChoose} />

        <div className="ways" role="radiogroup" aria-label={`Ways to get to ${to.name}`}>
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
                <span className="way-name">{NAMES[m]}</span>
                {w && <b className="way-time">{duration(travelSeconds(w, view.start))}</b>}
                <span className="way-note">{w ? wayNote(view, w) : missing(m, data)}</span>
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
        {(view.ways.ride || view.ways.drive) && <TrafficLine {...props} />}
        {view.chosen === 'transit' && <OtherTransit view={view} onChoose={onChoose} />}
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
