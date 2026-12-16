/** What someone typed or pasted for one place. */
export interface Entry {
  /** Their own name for it, such as "Dinner". */
  label?: string
  /** What to look up. */
  query: string
  /** Set when the text already says exactly where it is. */
  at?: { lat: number; lon: number }
}

const COORDS = /^\(?\s*(-?\d{1,2}(?:\.\d+)?)°?\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)°?\s*\)?$/

function coordsIn(text: string): Entry['at'] {
  const m = COORDS.exec(text.trim())
  if (!m || !m[0].includes('.')) return undefined
  const lat = Number(m[1])
  const lon = Number(m[2])
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined
}

/** Reads the place out of a full Google Maps or Apple Maps address. Short links cannot be read by a web page. */
function mapLink(text: string): Entry | undefined {
  if (!/^https?:\/\//i.test(text)) return undefined
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  if (!/(^|\.)google\.[a-z.]+$|(^|\.)apple\.com$|(^|\.)openstreetmap\.org$/i.test(url.hostname)) return undefined
  const path = decodeURIComponent(url.pathname.replace(/\+/g, ' '))
  const name = /\/place\/([^/@]+)/.exec(path)?.[1]?.trim()
  const pin = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(text) ?? /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(path)
  if (pin) {
    const at = { lat: Number(pin[1]), lon: Number(pin[2]) }
    return { label: name && !coordsIn(name) ? name : undefined, query: name ?? `${at.lat}, ${at.lon}`, at }
  }
  const asked = url.searchParams.get('query') ?? url.searchParams.get('q') ?? url.searchParams.get('daddr') ?? name
  if (!asked) return undefined
  const ll = url.searchParams.get('ll')
  return { query: asked, at: coordsIn(asked) ?? (ll ? coordsIn(ll) : undefined) }
}

/**
 * Understands "Carnegie Museum", "Dinner: 7 Carmine St", "Dinner - 7 Carmine St", "Dinner @ Joe's",
 * "40.73, -73.99" and full Google Maps links.
 */
export function parseEntry(raw: string): Entry | null {
  const text = raw.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').trim()
  if (!text) return null

  const link = mapLink(text)
  if (link) return link
  const at = coordsIn(text)
  if (at) return { query: text, at }

  // "Name: place". The colon needs a space after it, so "7:30" and "https:" stay in one piece.
  const split =
    /^([^:]{1,60}):\s+(.+)$/.exec(text) ??
    /^(.{1,60}?)\s+@\s+(.+)$/.exec(text) ??
    /^(.{1,60}?)\t+(.+)$/.exec(text) ??
    // "Name - place" only when the second half looks like an address. "Museum - Pittsburgh" is one place.
    /^(.{1,60}?)\s+[-–—|]\s+(\d+\s.+)$/.exec(text)
  if (split) {
    const inner = split[2].trim()
    const there = mapLink(inner)
    return { label: split[1].trim(), query: there?.query ?? inner, at: there?.at ?? coordsIn(inner) }
  }
  return { query: text }
}

export function parseList(text: string): Entry[] {
  return text
    .split(/\r?\n/)
    .map(parseEntry)
    .filter((e): e is Entry => e !== null)
}

/** "417 S Craig St" starts with a house number, so it deserves an exact address lookup. */
export function looksLikeAddress(query: string): boolean {
  return /^\d+[a-z]?[\s-]+\S*[a-z]/i.test(query.trim())
}
