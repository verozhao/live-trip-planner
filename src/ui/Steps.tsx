import { type CSSProperties, useState } from 'react'
import { clock } from '../lib/format'
import type { Step } from '../lib/types'

/** Street by street directions, folded away because most people only need the map. */
export function Turns({ turns }: { turns: string[] }) {
  return (
    <details className="fold">
      <summary>Street by street</summary>
      <ol>
        {turns.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ol>
    </details>
  )
}

function Passes({ names }: { names: string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="passes">
      <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide the stops' : `Show all ${names.length} stops`}
      </button>
      {open && (
        <ol>
          {names.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** One step on the line. The line itself shows how you move: dots on foot, solid in a vehicle. */
export function StepRow({ step, tz, children }: { step: Step; tz?: string; children?: React.ReactNode }) {
  const style = step.badge ? ({ '--line': step.badge.color } as CSSProperties) : undefined
  return (
    <li className={`step step-${step.kind}`} style={style}>
      <div className="step-head">
        <p className="step-title">
          {step.badge && (
            <b className="badge" style={{ background: step.badge.color, color: step.badge.textColor }}>
              {step.badge.text}
            </b>
          )}
          {step.title}
        </p>
        {step.at !== undefined && (
          <span className="step-time">
            {step.plannedAt !== undefined && <s aria-label={`planned ${clock(step.plannedAt, tz)}`}>{clock(step.plannedAt, tz)}</s>}
            {clock(step.at, tz)}
          </span>
        )}
      </div>
      {step.detail && <p className="step-detail">{step.detail}</p>}
      {step.kind === 'board' && (
        <p className={step.live ? 'step-live' : 'step-detail'}>{step.live ? 'Live position' : 'Timetable only, no live position'}</p>
      )}
      {step.alerts && (
        <details className="fold">
          <summary>{step.alerts.length === 1 ? '1 service alert' : `${step.alerts.length} service alerts`}</summary>
          <ul>
            {step.alerts.map((a) => (
              <li key={a.title}>
                <b>{a.title}</b>
                {a.text && <p>{a.text}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {step.passes && <Passes names={step.passes} />}
      {step.turns && step.turns.length > 1 && <Turns turns={step.turns} />}
      {children}
    </li>
  )
}
