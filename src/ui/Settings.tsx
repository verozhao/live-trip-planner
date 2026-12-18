import { useEffect, useRef, useState } from 'react'
import type { Look } from '../map/style'
import { type Locked, unlock } from '../lib/lock'
import { checkTrafficKey } from '../services/car'
import { CloseIcon } from './icons'

interface Props {
  look: Look
  trafficKey: string
  /** The traffic key that comes with the site, locked with a password. */
  builtIn: Locked | null
  onLook: (look: Look) => void
  /** `from` says which built-in key this one was unlocked from, so a replaced key is asked for again. */
  onTrafficKey: (key: string, from?: string) => void
  onClose: () => void
}

/** Filled in when the site is published, so the address of the project is not written in the code. */
const projectPage: string | undefined = import.meta.env.VITE_PROJECT_URL

/** The password field for the built-in key. A real form, so that password managers offer to remember it. */
function Unlock({ builtIn, onDone }: { builtIn: Locked; onDone: (key: string) => void }) {
  const [state, setState] = useState<{ busy?: boolean; text?: string }>({})
  return (
    <form
      className="key-form"
      onSubmit={async (e) => {
        e.preventDefault()
        const password = String(new FormData(e.currentTarget).get('password') ?? '')
        setState({ busy: true })
        const key = await unlock(builtIn, password)
        if (key) onDone(key)
        else setState({ text: 'That is not the password.' })
      }}
    >
      <input type="text" name="username" autoComplete="username" defaultValue="Live Trip Planner" hidden readOnly />
      <label htmlFor="traffic-password">Password</label>
      <div className="key-row">
        <input id="traffic-password" name="password" type="password" autoComplete="current-password" required autoFocus />
        <button type="submit" className="button" disabled={state.busy}>
          {state.busy ? 'Checking' : 'Unlock'}
        </button>
      </div>
      <p role="status" className="key-bad">
        {state.text}
      </p>
    </form>
  )
}

/** For someone who has a TomTom key of their own. It stays in this browser. */
function OwnKey({ onTrafficKey }: Pick<Props, 'onTrafficKey'>) {
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<{ busy?: boolean; text?: string }>({})
  const save = async () => {
    const key = draft.trim()
    setState({ busy: true })
    const result = await checkTrafficKey(key)
    if (result.ok) onTrafficKey(key)
    else setState({ text: result.why })
  }
  return (
    <form
      className="key-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <ol className="how">
        <li>
          <a href="https://docs.tomtom.com/how-to-get-tomtom-api-key" target="_blank" rel="noopener">
            Make a TomTom account
          </a>{' '}
          and copy the key it gives you. It is free and needs no bank card.
        </li>
        <li>Paste it here. It stays in this browser and only goes to TomTom.</li>
      </ol>
      <label htmlFor="traffic-key">TomTom key</label>
      <div className="key-row">
        <input
          id="traffic-key"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            setState({})
          }}
        />
        <button type="submit" className="button" disabled={!draft.trim() || state.busy}>
          {state.busy ? 'Checking' : 'Save key'}
        </button>
      </div>
      <p role="status" className="key-bad">
        {state.text}
      </p>
    </form>
  )
}

export function Settings({ look, trafficKey, builtIn, onLook, onTrafficKey, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog
      ref={dialog}
      className="settings"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
    >
      <div className="settings-inner">
        <button type="button" className="icon-button settings-close" aria-label="Close settings" onClick={() => dialog.current?.close()}>
          <CloseIcon />
        </button>
        <h2 id="settings-title">Live traffic</h2>
        {trafficKey ? (
          <>
            <p>
              Live traffic is on for this device. Car and taxi times, and the best order of your stops, are counted with the
              traffic of the moment.
            </p>
            <p className="fine">
              <button type="button" className="text-button" onClick={() => onTrafficKey('')}>
                Turn it off on this device
              </button>
            </p>
          </>
        ) : builtIn ? (
          <>
            <p>
              Enter the password to plan with live traffic on this device: car and taxi times, and the best order of your
              stops. You only have to do this once here.
            </p>
            <Unlock builtIn={builtIn} onDone={(key) => onTrafficKey(key, builtIn.salt)} />
            <details className="fold">
              <summary>Use a TomTom key of your own</summary>
              <OwnKey onTrafficKey={onTrafficKey} />
            </details>
          </>
        ) : (
          <>
            <p>Planning with the traffic of the moment needs a key from TomTom.</p>
            <OwnKey onTrafficKey={onTrafficKey} />
          </>
        )}

        <h2>Map</h2>
        <div className="choice" role="radiogroup" aria-label="Map colors">
          {(['night', 'day'] as const).map((l) => (
            <label key={l}>
              <input type="radio" name="look" checked={look === l} onChange={() => onLook(l)} />
              {l === 'night' ? 'Night' : 'Day, easier to read in the sun'}
            </label>
          ))}
        </div>

        <h2>Where the numbers come from</h2>
        <ul className="sources">
          <li>
            Transit and walking:{' '}
            <a href="https://transitous.org/sources/" target="_blank" rel="noopener">
              Transitous
            </a>
            , run by volunteers. Live where the local agency shares it.
          </li>
          <li>
            Roads without traffic:{' '}
            <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">
              FOSSGIS
            </a>
            . With a key, roads come from TomTom.
          </li>
          <li>
            Map, places and parking:{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
              OpenStreetMap
            </a>
            . Something wrong or missing?{' '}
            <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">
              Fix the map
            </a>
            .
          </li>
          {projectPage && (
            <li>
              Code and contact:{' '}
              <a href={projectPage} target="_blank" rel="noopener">
                this project on GitHub
              </a>
            </li>
          )}
        </ul>
      </div>
    </dialog>
  )
}
