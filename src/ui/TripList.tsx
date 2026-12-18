import { Fragment, type PointerEvent, useEffect, useRef, useState } from 'react'
import { legKey } from '../lib/link'
import type { LegChoice, Stop, Trip } from '../lib/types'
import type { LegData, LegView } from '../plan/compose'
import { ClosedLeg, OpenLeg } from './LegRow'
import { StopRow } from './StopRow'

export interface Leg {
  /** `${from.id}>${to.id}`, the same key the saved choices use. */
  id: string
  from: Stop
  to: Stop
  view: LegView
  data: LegData | undefined
  choice: LegChoice
}

interface Props {
  trip: Trip
  legs: Leg[]
  openKey: string | null
  hasTrafficKey: boolean
  trafficIssue: string | null
  trafficLabel: string
  onOpen: (key: string | null) => void
  onChoose: (key: string, change: Partial<LegChoice>) => void
  onRename: (id: string, name: string) => void
  onRemove: (id: string) => void
  onMove: (from: number, to: number) => void
  onShowStop: (index: number) => void
  onRetry: (leg: Leg) => void
  onTraffic: () => void
}

/** The trip as one line from top to bottom: rings are stops, and the line between two rings opens up. */
export function TripList(props: Props) {
  const { trip, legs, openKey, onOpen } = props
  const list = useRef<HTMLOListElement>(null)
  const [held, setHeld] = useState<{ from: number; to: number } | null>(null)

  // Bring the opened part into view, so a click on the map also moves the list.
  const lastOpen = useRef<string | null>(null)
  useEffect(() => {
    if (!openKey) {
      // Keyboard users continue from the part they just closed.
      const closed = lastOpen.current && list.current?.querySelector<HTMLElement>(`[data-leg="${CSS.escape(lastOpen.current)}"] .leg-closed`)
      if (closed && document.activeElement === document.body) closed.focus({ preventScroll: true })
      return
    }
    lastOpen.current = openKey
    // Scroll to the stop where this part begins, so it is clear where you are leaving from.
    const row = list.current?.querySelector(`[data-leg="${CSS.escape(openKey)}"]`)?.previousElementSibling
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    row?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
  }, [openKey])

  const grab = (index: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || trip.stops.length < 2) return
    e.preventDefault()
    let to = index
    let moved = false
    const move = (ev: globalThis.PointerEvent) => {
      if (!moved) {
        if (Math.abs(ev.clientY - e.clientY) < 5) return
        moved = true
        onOpen(null)
      }
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-stop]') ?? [])]
      const found = rows.findIndex((r) => ev.clientY < r.getBoundingClientRect().bottom)
      to = found < 0 ? rows.length - 1 : found
      setHeld({ from: index, to })
    }
    const end = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', cancel)
      setHeld(null)
      if (to !== index) props.onMove(index, to)
    }
    const cancel = () => {
      to = index
      end()
    }
    // On the window, because the ring itself changes place in the page during the drag and would lose the pointer.
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', cancel)
  }

  // While a stop is held, the list shows the order it would have.
  const order = trip.stops.map((_, i) => i)
  if (held) order.splice(held.to, 0, ...order.splice(held.from, 1))

  return (
    <ol className={held ? 'trip trip-moving' : 'trip'} ref={list}>
      {order.map((i, row) => {
        const stop = trip.stops[i]
        const leg = held ? undefined : legs.find((l) => l.id === (trip.stops[i + 1] ? legKey(stop, trip.stops[i + 1]) : ''))
        const open = leg !== undefined && leg.id === openKey
        const after = held ? undefined : legs[i - 1]
        return (
          <Fragment key={stop.id}>
            <li data-stop={row} className={[open && 'lit-below', after && after.id === openKey && 'lit-above'].filter(Boolean).join(' ')}>
              <StopRow
                stop={stop}
                index={i}
                count={trip.stops.length}
                dragging={held?.from === i}
                onRename={(name) => props.onRename(stop.id, name)}
                onRemove={() => props.onRemove(stop.id)}
                onMove={(to) => props.onMove(i, to)}
                onGrab={grab(i)}
                onShow={() => props.onShowStop(i)}
              />
            </li>
            {row < order.length - 1 && (
              <li className={open ? 'leg leg-is-open' : 'leg'} data-leg={leg?.id}>
                {leg && !open && <ClosedLeg {...leg} onOpen={() => onOpen(leg.id)} />}
                {leg && open && (
                  <OpenLeg
                    {...leg}
                    open
                    hasTrafficKey={props.hasTrafficKey}
                    trafficIssue={props.trafficIssue}
                    trafficLabel={props.trafficLabel}
                    onOpen={() => onOpen(leg.id)}
                    onClose={() => onOpen(null)}
                    onChoose={(change) => props.onChoose(leg.id, change)}
                    onRetry={() => props.onRetry(leg)}
                    onTraffic={props.onTraffic}
                  />
                )}
              </li>
            )}
          </Fragment>
        )
      })}
    </ol>
  )
}
