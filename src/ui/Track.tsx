import type { CSSProperties } from 'react'
import type { TrackPart, Way } from '../lib/types'

/** Minutes between marks, so that a clock of any length gets a handful of round times. */
const STEPS = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720, 1440]

export interface Scale {
  start: number
  /** Seconds across the full width. */
  span: number
  ticks: number[]
}

/** One clock for all the lines of a leg. Very long ways, usually walking, may run off the edge. */
export function scaleFor(start: number, ways: (Way | null)[]): Scale {
  const ends = ways
    .filter((w): w is Way => w !== null)
    .map((w) => ({ mode: w.mode, s: (w.arriveAt - start) / 1000 }))
  // Walking is often many times longer than the rest. Its dots run off the edge instead of squeezing the others.
  const riding = ends.filter((e) => e.mode !== 'walk').map((e) => e.s)
  const span = Math.max(600, ...(riding.length ? riding : ends.map((e) => e.s))) * 1.08
  const step = (STEPS.find((m) => span / 60 / m <= 5) ?? 1440) * 60000
  // Marks sit on round times of the clock on the wall, not on round minutes from now.
  const zone = new Date(start).getTimezoneOffset() * 60000
  const ticks: number[] = []
  for (let t = Math.ceil((start - zone) / step) * step + zone; t <= start + span * 1000; t += step) {
    if (t - start > span * 1000 * 0.1 && t - start < span * 1000 * 0.94) ticks.push(t)
  }
  return { start, span, ticks }
}

/** One way drawn to scale: dots are walking, hollow is waiting, solid is moving, red is traffic. */
export function Track({ way, scale, thin }: { way: Way; scale: Scale; thin?: boolean }) {
  let from = 0
  const parts = way.track.map((p) => {
    const part = { ...p, from }
    from += p.seconds
    return part
  })
  const over = from > scale.span * 1.001
  return (
    <span className={`track${thin ? ' track-thin' : ''}${over ? ' track-over' : ''}`} aria-hidden="true">
      {parts.map((p, i) => {
        const left = (p.from / scale.span) * 100
        const width = (p.seconds / scale.span) * 100
        if (left >= 100) return null
        const style: CSSProperties = { left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }
        if (p.kind === 'transit') {
          style.background = p.color
          style.color = p.textColor
        }
        return (
          <span key={i} className={`part part-${p.kind}`} style={style}>
            {!thin && p.label && fits(p, width) && <b>{p.label}</b>}
          </span>
        )
      })}
      {!thin &&
        way.mode === 'drive' &&
        parts.map((p, i) =>
          p.kind === 'walk' && p.from / scale.span < 0.98 ? (
            <span key={`p${i}`} className="part-park" style={{ left: `${(p.from / scale.span) * 100}%` }}>
              P
            </span>
          ) : null,
        )}
    </span>
  )
}

const fits = (p: TrackPart, width: number) => width * 3.1 > (p.label?.length ?? 0) * 7.2 + 6
