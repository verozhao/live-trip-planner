import { useEffect, useRef, useState } from 'react'
import { looksLikeAddress, parseList } from '../lib/parse'
import type { Place } from '../lib/types'
import { lookUpAddress, nameOfPoint, type Near, searchPlaces } from '../services/places'
import { named } from './PlaceSearch'

export interface Pasted {
  text: string
  /** How many of these lines were looked up and not found. */
  missing: number
}

interface Props {
  /** Kept by the page, because this box moves into the sign as soon as the first place is found. */
  value: Pasted
  near: () => Near | null
  onChange: (value: Pasted) => void
  onAdd: (places: Place[]) => void
  onClose: () => void
}

/** Finds every line of a pasted list. Lines that cannot be found stay in the box, so they can be fixed. */
export function PasteList({ value: { text, missing }, near, onChange, onAdd, onClose }: Props) {
  const [progress, setProgress] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [offline, setOffline] = useState(false)
  const search = useRef<AbortController>(null)
  useEffect(() => {
    area.current?.focus()
    // Closing the box stops the search, so nothing is added after Cancel.
    return () => search.current?.abort()
  }, [])

  const find = async () => {
    const entries = parseList(text)
    if (!entries.length) return
    const stop = new AbortController()
    search.current = stop
    let unanswered = false
    setOffline(false)
    const added: Place[] = []
    const lost: string[] = []
    let close = near()
    for (const [i, e] of entries.entries()) {
      setProgress(`Finding ${i + 1} of ${entries.length}`)
      try {
        let place: Place | undefined
        if (e.at) {
          place = e.label ? { name: e.label, address: '', ...e.at } : await nameOfPoint(e.at.lat, e.at.lon, stop.signal)
        } else {
          const lookups = looksLikeAddress(e.query) ? [lookUpAddress, searchPlaces] : [searchPlaces, lookUpAddress]
          for (const look of lookups) {
            try {
              place = (await look(e.query, close, stop.signal))[0]
            } catch {
              if (stop.signal.aborted) return
              unanswered = true
            }
            if (place) break
          }
          if (place) place = named(place, e.label)
        }
        if (!place) throw new Error('not found')
        added.push(place)
        // Places in one list are usually in one town, so each find helps the next one.
        close = { at: [place.lon, place.lat], zoom: 11 }
      } catch {
        if (stop.signal.aborted) return
        lost.push(e.label ? `${e.label}: ${e.query}` : e.query)
      }
    }
    if (stop.signal.aborted) return
    setProgress(null)
    setOffline(unanswered && lost.length > 0)
    if (lost.length) onChange({ text: lost.join('\n'), missing: lost.length })
    else onClose()
    if (added.length) onAdd(added)
  }

  return (
    <form
      className="paste"
      onSubmit={(e) => {
        e.preventDefault()
        void find()
      }}
    >
      <label htmlFor="paste-area">One place on each line. Put your own name first if you like, then a colon.</label>
      <textarea
        id="paste-area"
        ref={area}
        rows={5}
        value={text}
        disabled={progress !== null}
        placeholder={'Phipps Conservatory\nLunch: La Prima Espresso\nHotel: 107 6th St, Pittsburgh'}
        onChange={(e) => onChange({ text: e.target.value, missing: 0 })}
      />
      {missing > 0 && (
        <p role="alert">
          {offline
            ? 'The search did not answer for these. Check your connection and try again.'
            : `${missing === 1 ? 'This one was not found.' : `These ${missing} were not found.`} Add a city or a street number and try again.`}
        </p>
      )}
      <div className="paste-actions">
        <button type="submit" className="button" disabled={progress !== null || !text.trim()}>
          {progress ?? 'Add these places'}
        </button>
        <button type="button" className="text-button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  )
}
