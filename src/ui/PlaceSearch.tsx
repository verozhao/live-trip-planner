import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { looksLikeAddress, parseEntry, parseList } from '../lib/parse'
import type { Place } from '../lib/types'
import { lookUpAddress, nameOfPoint, type Near, searchPlaces } from '../services/places'
import { PinIcon } from './icons'

interface Props {
  placeholder: string
  label: string
  autoFocus?: boolean
  near: () => Near | null
  onPick: (place: Place) => void
  /** Several lines were pasted at once. */
  onList: (text: string) => void
}

type Option =
  | { kind: 'place'; place: Place }
  | { kind: 'exact'; query: string }
  | { kind: 'here' }

/** Puts the person's own name on a place: "Dinner" at "Joe's Pizza, 7 Carmine Street". */
export function named(place: Place, label?: string): Place {
  if (!label || label === place.name) return place
  return { ...place, name: label, address: [place.name, place.address].filter(Boolean).join(', ') }
}

export function whereAmI(): Promise<{ lat: number; lon: number }> {
  return new Promise((done, fail) => {
    if (!navigator.geolocation) return fail(new Error('This browser cannot tell where you are.'))
    navigator.geolocation.getCurrentPosition(
      (p) => done({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) =>
        fail(
          new Error(
            e.code === e.PERMISSION_DENIED
              ? 'Your location is blocked for this page. Allow it in the browser, or type a place.'
              : 'Could not find where you are. Type a place instead.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    )
  })
}

/**
 * The quick search knows places, not every house number. When the number someone typed is missing from what it
 * found, the exact address lookup goes first.
 */
function optionsFor(query: string, found: Place[]): Option[] {
  const places = found.map((place): Option => ({ kind: 'place', place }))
  const number = looksLikeAddress(query) ? /^\d+/.exec(query)?.[0] : undefined
  if (!number) return places
  const known = found.some((p) => `${p.name} ${p.address}`.split(/[\s,]+/).includes(number))
  const exact: Option = { kind: 'exact', query }
  return known ? [...places, exact] : [exact, ...places]
}

export function PlaceSearch({ placeholder, label, autoFocus, near, onPick, onList }: Props) {
  const [text, setText] = useState('')
  /** The last search that came back, together with the words it was for. */
  const [result, setResult] = useState<{ query: string; places: Place[]; failed: boolean } | null>(null)
  /** True while an exact address or the device's own position is being looked up. */
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  /** Row picked with the arrow keys. The mouse only highlights, so a resting pointer never changes what Enter does. */
  const [active, setActive] = useState(-1)
  const [focused, setFocused] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  /** The words Enter was pressed for while their search was still on its way. */
  const wanted = useRef<string | null>(null)
  const latest = useRef(text)
  latest.current = text
  const id = useId()
  const entry = parseEntry(text)
  const query = entry?.query ?? ''
  const searchable = query.length >= 2 && !entry?.at
  // Worked out while drawing and not in an effect. An effect runs a moment later, and an Enter that came
  // in that moment took a result for earlier words, or skipped the search.
  const fresh = searchable && result?.query === query
  const found = searchable ? (result?.places ?? []) : []
  const busy = working || (searchable && !fresh)

  useEffect(() => {
    if (autoFocus && matchMedia('(hover: hover)').matches) field.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    if (!searchable) return
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      let places: Place[] = []
      let failed = false
      try {
        places = await searchPlaces(query, near(), stop.signal)
      } catch {
        failed = true
      }
      if (stop.signal.aborted) return
      setResult({ query, places, failed })
      if (wanted.current === query) {
        wanted.current = null
        void pick(optionsFor(query, places)[0] ?? { kind: 'exact', query })
      }
    }, 220)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
    // `near` is read when the search starts, so it does not need to restart one.
  }, [query, searchable])

  const options: Option[] = !text.trim()
    ? [{ kind: 'here' }]
    : fresh && !found.length
      ? [{ kind: 'exact', query }]
      : optionsFor(query, found)

  const hint =
    message ||
    (!fresh
      ? ''
      : result?.failed
        ? 'Search did not answer. Press Enter to try the address lookup.'
        : found.length || looksLikeAddress(query)
          ? ''
          : 'Nothing by that name. Add a city, or try the street address.')

  /** Every change of the words, typed or not, also cancels an Enter that was waiting for the old ones. */
  const change = (next: string) => {
    wanted.current = null
    setMessage('')
    setActive(-1)
    setText(next)
  }

  const finish = (place: Place) => {
    onPick(named(place, parseEntry(latest.current)?.label))
    change('')
    // The next place is searched around this one, so the old results no longer fit.
    setResult(null)
    // With a real keyboard the next place can be typed right away. On a phone the keyboard should get out of the way.
    if (matchMedia('(hover: hover)').matches) field.current?.focus()
    else field.current?.blur()
  }

  const pick = async (o: Option) => {
    if (o.kind === 'place') return finish(o.place)
    setWorking(true)
    setMessage('')
    try {
      if (o.kind === 'here') {
        const at = await whereAmI()
        const place = await nameOfPoint(at.lat, at.lon)
        finish({ ...place, name: 'My location', address: [place.name, place.address].filter(Boolean).join(', ') })
      } else {
        const [first] = await lookUpAddress(o.query, near())
        if (first) finish(first)
        else setMessage('Nothing was found for that. Check the spelling and add the city.')
      }
    } catch (e) {
      setMessage(o.kind === 'here' && e instanceof Error ? e.message : 'The address lookup did not answer. Try again.')
    }
    setWorking(false)
  }

  const enter = async () => {
    if (entry?.at) {
      setWorking(true)
      finish(await nameOfPoint(entry.at.lat, entry.at.lon))
      setWorking(false)
      return
    }
    if (active >= 0 && options[active]) return pick(options[active])
    if (!searchable) return
    // The results on screen can still be for earlier words. Then the search for these words picks when it is back.
    if (!fresh) wanted.current = query
    else if (options[0]) await pick(options[0])
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (options.length ? (a + step + options.length + (a < 0 && step < 0 ? 1 : 0)) % options.length : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      void enter()
    } else if (e.key === 'Escape') {
      if (text) change('')
      else field.current?.blur()
    }
  }

  const open = focused && options.length > 0
  return (
    <div
      className="search"
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
    >
      <input
        ref={field}
        className="search-field"
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        placeholder={placeholder}
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKey}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text')
          if (parseList(pasted).length > 1) {
            e.preventDefault()
            onList(pasted)
          }
        }}
      />
      {busy && <span className="search-busy" aria-hidden="true" />}
      {open && (
        <ul className="search-list" id={`${id}-list`} role="listbox" aria-label="Places">
          {options.map((o, i) => (
            <li
              key={o.kind === 'place' ? `${o.place.lat},${o.place.lon},${o.place.name}` : o.kind}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'search-row search-row-on' : 'search-row'}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => void pick(o)}
            >
              {o.kind === 'place' && (
                <>
                  <b>{o.place.name}</b>
                  <span>{o.place.address}</span>
                </>
              )}
              {o.kind === 'exact' && (
                <>
                  <b>Look up “{o.query}”</b>
                  <span>Finds exact street addresses</span>
                </>
              )}
              {o.kind === 'here' && (
                <b className="search-here">
                  <PinIcon /> Use my location
                </b>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="search-message" role="status">
        {hint}
      </p>
    </div>
  )
}
