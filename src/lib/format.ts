/** "4 min", "1 h 12 min". Rounds up from half a minute so nothing ever reads "0 min". */
export function duration(seconds: number): string {
  const total = Math.max(1, Math.round(seconds / 60))
  if (total < 60) return `${total} min`
  const h = Math.floor(total / 60)
  const m = total % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

const clocks = new Map<string, Intl.DateTimeFormat>()

/** "5:42 PM" or "17:42", by the reader's own habit, in the time zone of the place. */
export function clock(ms: number, timeZone?: string): string {
  const key = timeZone ?? ''
  let f = clocks.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone })
    clocks.set(key, f)
  }
  // Some browsers put a narrow no-break space before PM, which several fonts cannot draw.
  return f.format(ms).replace(/ /g, ' ')
}

/** Clock without AM or PM, for tight places where the day part is already clear. */
export function clockShort(ms: number, timeZone?: string): string {
  return clock(ms, timeZone).replace(/\s?[AP]M$/i, '')
}

/** "2026-12-16T22:29:00Z", the form both routing services read. */
export const isoTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

/** "2026-12-16T18:30" as a clock on the wall of that time zone would show it. The form time fields use. */
export function wallTime(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleString('sv-SE', { timeZone }).slice(0, 16).replace(' ', 'T')
}

/** The other way around: the moment when a clock in that time zone shows this time. */
export function fromWallTime(text: string, timeZone?: string): number {
  const asUtc = Date.parse(`${text.slice(0, 16)}:00Z`)
  const ahead = (ms: number) => Date.parse(`${wallTime(ms, timeZone)}:00Z`) - Math.floor(ms / 60000) * 60000
  // The second round settles times right after the clocks change.
  return asUtc - ahead(asUtc - ahead(asUtc))
}

const usesMiles = /-(US|GB|LR|MM)$/i.test(typeof navigator === 'undefined' ? 'en-US' : navigator.language)

export function distance(meters: number, miles = usesMiles): string {
  if (miles) {
    const mi = meters / 1609.344
    if (mi < 0.1) return `${Math.max(50, Math.round((meters * 3.28084) / 50) * 50)} ft`
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`
  }
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`
  const km = meters / 1000
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`
}

const SMALL = new Set(['and', 'at', 'of', 'the', 'via', 'to', 'in', 'on', 'for'])
const KEEP = /^(NE|NW|SE|SW|N|S|E|W|FS|NS|US|UK|JFK|LGA|EWR|SFO|LAX|MIT|NYU|UCLA|II|III|IV|[A-Z]\d+[A-Z]?|\d+[A-Z](?![A-Z]))$/

/** Many agencies publish stop names in capitals. "FORBES AVE + MOREWOOD AVE" becomes "Forbes Ave + Morewood Ave". */
export function tidyName(name: string): string {
  const letters = name.replace(/[^A-Za-z]/g, '')
  const capitals = letters.replace(/[^A-Z]/g, '').length
  if (letters.length < 4 || capitals / letters.length < 0.7) return name.trim()
  return name
    .trim()
    .split(/(\s+|[/()+&-])/)
    .map((word, i) => {
      if (!/[A-Za-z]/.test(word) || KEEP.test(word)) return word
      const low = word.toLowerCase()
      if (/^\d/.test(word)) return low
      if (i > 0 && SMALL.has(low)) return low
      return (low.charAt(0).toUpperCase() + low.slice(1)).replace(/^Mc([a-z])/, (_, c: string) => `Mc${c.toUpperCase()}`)
    })
    .join('')
}
