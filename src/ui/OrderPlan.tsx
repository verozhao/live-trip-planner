import { duration } from '../lib/format'
import type { Stop } from '../lib/types'
import type { End } from '../plan/order'
import type { OrderAdvice } from '../plan/planner'

export type Advice = { id: string; state: 'working' | 'failed' } | { id: string; state: 'ready'; value: OrderAdvice }

interface Props {
  stops: Stop[]
  advice: Advice
  end: End
  /** The trip already comes back to where it started, so there is no end to choose. */
  loops: boolean
  onEnd: (end: End) => void
  onUse: (order: number[]) => void
  onRetry: () => void
}

const COUNTED: Record<OrderAdvice['basis'], string> = {
  'live traffic': ' in the traffic right now',
  'empty roads': ' of driving',
  walking: ' of walking',
}

/** The route planning: says whether the stops are in the quickest order, and offers that order when they are not. */
export function OrderPlan({ stops, advice, end, loops, onEnd, onUse, onRetry }: Props) {
  const first = stops[0]
  const last = stops[stops.length - 1]
  const value = advice.state === 'ready' ? advice.value : null
  return (
    <section className="order" aria-label="Order of the stops">
      {advice.state === 'working' && <p>Working out the quickest order.</p>}
      {advice.state === 'failed' && (
        <p>
          Could not work out the quickest order.{' '}
          <button type="button" className="text-button" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
      {value && value.saves === 0 && <p>Your stops are in the quickest order.</p>}
      {value && value.saves === 0 && end === 'start' && (
        // Choosing a round trip has to show up in the trip: the way back is one more part of it.
        <button type="button" className="button" onClick={() => onUse(value.order)}>
          Add the way back to {first.name}
        </button>
      )}
      {value && value.saves > 0 && (
        <>
          <p className="order-gain">
            A quicker order saves about {duration(value.saves)}
            {COUNTED[value.basis]}.
          </p>
          <p className="order-route">
            {value.order.map((i) => stops[i].name).join(', then ')}
            {end === 'start' && `, then back to ${first.name}`}.
          </p>
          <button type="button" className="button" onClick={() => onUse(value.order)}>
            Use this order
          </button>
        </>
      )}
      {!loops && (
        <label className="order-end">
          End the trip{' '}
          <select value={end} onChange={(e) => onEnd(e.target.value as End)}>
            <option value="anywhere">wherever is quickest</option>
            <option value="last">at {last.name}</option>
            <option value="start">back at {first.name}</option>
          </select>
        </label>
      )}
    </section>
  )
}
