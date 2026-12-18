import { clock, distance, duration } from '../lib/format'
import type { Way } from '../lib/types'
import type { LegView } from '../plan/compose'

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Seconds of a way spent in these kinds of parts. */
export const secondsOf = (way: Way, ...kinds: string[]) =>
  way.track.reduce((total, part) => (kinds.includes(part.kind) ? total + part.seconds : total), 0)

/** True when the note is bad news, so it can be shown in the warning color. */
export const isLate = (way: Way) => /late$|slower than usual$|of traffic$/.test(way.note ?? '')

/** How the roads are, in a few words. Without traffic data the page says so once, under the list. */
const traffic = (way: Way) => (way.source === 'live' ? way.note : undefined)

const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(', ')

/**
 * When to set off for a bus or train. The big time counts from now until you are there, so the minutes
 * before leaving are said out loud. Otherwise "57 min" next to "11:52 to 12:32" looks like a mistake.
 */
function leave(view: LegView, way: Way, withClock: boolean): string {
  const wait = Math.round((way.leaveAt - view.start) / 60000)
  const at = clock(way.leaveAt, view.tz)
  if (view.planned) return `leave at ${at}`
  if (wait < 1) return 'leave now'
  return withClock ? `leave in ${wait} min, at ${at}` : `leave in ${wait} min`
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The sentence under the big time: how, where to, and when you are there. */
export function headline(view: LegView, way: Way, to: string): string {
  const at = clock(way.arriveAt, view.tz)
  switch (way.mode) {
    case 'transit':
      return `by ${lowerFirst(way.title)} to ${to}. ${upperFirst(leave(view, way, true))}. There at ${at}.`
    case 'walk':
      return `on foot to ${to}. There at ${at}.`
    case 'ride':
      return `by Uber or Lyft to ${to}. There at ${at}${view.waitMinutes ? `, if a car comes in ${view.waitMinutes} min` : ''}.`
    case 'drive': {
      const walk = secondsOf(way, 'walk')
      return `by car to ${to}. There at ${at}${walk >= 30 ? `, with ${duration(walk)} on foot from parking` : ''}.`
    }
  }
}

/** The line under each way in the list. Plain words, so nothing has to be decoded. */
export function wayNote(view: LegView, way: Way): string {
  switch (way.mode) {
    case 'transit': {
      const walk = secondsOf(way, 'walk')
      return join(
        way.title,
        leave(view, way, false),
        walk >= 60 && `${duration(walk)} walking`,
        // Only said when the vehicle reports where it is. Without that, nobody knows if it is on time.
        way.source === 'live' && way.note && `running ${way.note}`,
      )
    }
    case 'walk':
      return way.meters ? distance(way.meters) : ''
    case 'ride':
      return join(
        view.waitMinutes > 0 && `${view.waitMinutes} min wait`,
        `${duration(secondsOf(way, 'car', 'delay'))} ride`,
        traffic(way),
      )
    case 'drive': {
      const walk = secondsOf(way, 'walk')
      return join(`${duration(secondsOf(way, 'car', 'delay'))} drive`, walk >= 30 && `${duration(walk)} walk from parking`, traffic(way))
    }
  }
}

/** The short line of a part that is not open: only the name, and bad news if there is any. */
export const closedNote = (way: Way) => (isLate(way) ? way.note : undefined)
