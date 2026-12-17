/** Finds room for the names of stops and the time signs, in screen pixels, so they do not cover each other. */

export type Side = 'right' | 'left' | 'below' | 'above'
type Rect = [left: number, top: number, right: number, bottom: number]

interface Pin {
  x: number
  y: number
  /** Size of the name. */
  w: number
  h: number
}

interface Sign {
  w: number
  h: number
  /** Places along the line where the sign could stand, best first. */
  spots: { x: number; y: number }[]
  /** The sign of the open leg always shows. */
  keep: boolean
}

/** Distance from the middle of a ring to its name. */
const GAP = 19

const touch = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

export function placeLabels(view: { width: number; height: number }, pins: Pin[], signs: Sign[]) {
  const taken: Rect[] = pins.map((p) => [p.x - 13, p.y - 13, p.x + 13, p.y + 13])

  const spots: (number | null)[] = signs.map(() => null)
  const order = signs.map((_, i) => i).sort((a, b) => Number(signs[b].keep) - Number(signs[a].keep))
  for (const i of order) {
    const s = signs[i]
    const rect = (at: { x: number; y: number }): Rect => [at.x - s.w / 2 - 3, at.y - s.h / 2 - 3, at.x + s.w / 2 + 3, at.y + s.h / 2 + 3]
    const free = s.spots.findIndex((at) => !taken.some((t) => touch(t, rect(at))))
    const pick = free >= 0 ? free : s.keep && s.spots.length ? 0 : null
    spots[i] = pick
    if (pick !== null) taken.push(rect(s.spots[pick]))
  }

  const sides = pins.map((p): Side => {
    const options: [Side, Rect][] = [
      ['right', [p.x + GAP, p.y - p.h / 2, p.x + GAP + p.w, p.y + p.h / 2]],
      ['left', [p.x - GAP - p.w, p.y - p.h / 2, p.x - GAP, p.y + p.h / 2]],
      ['below', [p.x - p.w / 2, p.y + GAP, p.x + p.w / 2, p.y + GAP + p.h]],
      ['above', [p.x - p.w / 2, p.y - GAP - p.h, p.x + p.w / 2, p.y - GAP]],
    ]
    const trouble = ([, r]: [Side, Rect]) =>
      taken.filter((t) => touch(t, r)).length + (r[0] < 0 || r[2] > view.width || r[1] < 0 || r[3] > view.height ? 2 : 0)
    let best = options[0]
    for (const o of options) if (trouble(o) < trouble(best)) best = o
    taken.push(best[1])
    return best[0]
  })
  return { sides, spots }
}
