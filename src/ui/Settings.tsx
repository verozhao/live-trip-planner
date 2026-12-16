import { useEffect, useRef, useState } from 'react'
import type { Look } from '../map/style'
import { checkTrafficKey } from '../services/car'
import { CloseIcon } from './icons'

interface Props {
  look: Look
  trafficKey: string
  onLook: (look: Look) => void
  onTrafficKey: (key: string) => void
  onClose: () => void
}

/** The page of the project on GitHub, worked out from the address so no account name is written in the code. */
function projectPage(): string | null {
  const owner = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1]
  const repo = location.pathname.split('/')[1]
  return owner && repo ? `https://github.com/${owner}/${repo}` : (import.meta.env.VITE_PROJECT_URL ?? null)
}

export function Settings({ look, trafficKey, onLook, onTrafficKey, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(trafficKey)
  const [state, setState] = useState<{ busy?: boolean; good?: boolean; text?: string }>({})
  const page = projectPage()

  useEffect(() => dialog.current?.showModal(), [])

  const save = async () => {
    const key = draft.trim()
    setState({ busy: true })
    const result = await checkTrafficKey(key)
    if (result.ok) {
      onTrafficKey(key)
      setState({ good: true, text: 'It works. Drive, Uber and Lyft times now include the traffic on the road.' })
    } else {
      setState({ text: result.why })
    }
  }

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
        <p>
          Traffic data needs a free key from TomTom. No bank card is needed, and it covers 20,000 routes a month.
        </p>
        <ol className="how">
          <li>
            <a href="https://docs.tomtom.com/how-to-get-tomtom-api-key" target="_blank" rel="noopener">
              Make a TomTom account
            </a>{' '}
            and copy the key it gives you.
          </li>
          <li>Paste it here.</li>
        </ol>
        <form
          className="key-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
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
          <p role="status" className={state.good ? 'key-good' : 'key-bad'}>
            {state.text}
          </p>
          <p className="fine">
            The key stays in this browser and only goes to TomTom.
            {trafficKey && (
              <>
                {' '}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    onTrafficKey('')
                    setDraft('')
                    setState({ text: 'The key is gone. Drive times are for an empty road again.' })
                  }}
                >
                  Remove key
                </button>
              </>
            )}
          </p>
        </form>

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
            . With a key: TomTom.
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
          {page && (
            <li>
              Code and contact:{' '}
              <a href={page} target="_blank" rel="noopener">
                this project on GitHub
              </a>
            </li>
          )}
        </ul>
      </div>
    </dialog>
  )
}
