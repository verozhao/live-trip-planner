// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Place } from '../lib/types'
import craig from '../test/fixtures/nominatim-craig.json'
import museum from '../test/fixtures/nominatim-museum.json'
import photon from '../test/fixtures/photon-search.json'
import { PlaceSearch } from './PlaceSearch'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('the place field', () => {
  let box: HTMLElement
  let root: Root
  let picked: Place[]
  let asked: URL[]
  /** What the two search services answer. Saved real answers by default. */
  let quick: (words: string) => { status?: number; body: unknown }
  let exact: (words: string) => unknown

  beforeEach(() => {
    vi.useFakeTimers()
    picked = []
    asked = []
    quick = (words) => ({ body: words === 'Carnegie' ? photon.carnegie : words.startsWith('417') ? photon.craig : photon.museum })
    exact = (words) => (words.startsWith('417') ? craig : museum)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    vi.stubGlobal('fetch', async (address: string) => {
      const url = new URL(address)
      asked.push(url)
      const words = url.searchParams.get('q') ?? ''
      const { status = 200, body } = url.host.includes('photon') ? quick(words) : { body: exact(words) }
      return new Response(JSON.stringify(body), { status })
    })
    box = document.createElement('div')
    document.body.append(box)
    root = createRoot(box)
    act(() =>
      root.render(
        createElement(PlaceSearch, {
          label: 'Place',
          placeholder: '',
          near: () => null,
          onPick: (p: Place) => picked.push(p),
          onList: () => undefined,
        }),
      ),
    )
    // Nobody types into a field without being in it, and the list of results only shows then.
    act(() => field().focus())
  })

  afterEach(() => {
    act(() => root.unmount())
    box.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const field = () => box.querySelector('input')!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const type = (text: string) => {
    setValue.call(field(), text)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  }
  const enter = () => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  const settle = () => act(() => vi.advanceTimersByTimeAsync(4000))
  const used = (service: string) => asked.filter((u) => u.host.includes(service)).length

  it('takes the first result when Enter comes after the results', async () => {
    act(() => type('Carnegie Museum of Art'))
    await settle()
    act(() => enter())
    await settle()
    expect(picked.map((p) => p.name)).toEqual(['Carnegie Museum of Art'])
    expect(used('nominatim')).toBe(0)
  })

  it('waits for the search when Enter comes right after the words', async () => {
    // Both at once, the way a paste followed by Enter arrives while the page is busy drawing the map.
    act(() => {
      type('Carnegie Museum of Art')
      enter()
    })
    await settle()
    expect(picked.map((p) => p.name)).toEqual(['Carnegie Museum of Art'])
    expect(used('nominatim')).toBe(0)
  })

  it('does not take a result that was found for earlier words', async () => {
    act(() => type('Carnegie'))
    await settle()
    expect(box.querySelector('[role=option] b')!.textContent).not.toBe('Carnegie Museum of Art')
    act(() => {
      type('Carnegie Museum of Art')
      enter()
    })
    await settle()
    expect(picked.map((p) => p.name)).toEqual(['Carnegie Museum of Art'])
  })

  it('forgets Enter when the words change afterwards', async () => {
    act(() => {
      type('Carnegie Museum of Art')
      enter()
      type('Carnegie')
    })
    await settle()
    expect(picked).toEqual([])
  })

  it('uses the address lookup when the quick search is down, and keeps the name of the place', async () => {
    quick = () => ({ status: 503, body: {} })
    act(() => {
      type('Carnegie Museum of Art')
      enter()
    })
    await settle()
    expect(picked).toEqual([
      { name: 'Carnegie Museum of Art', address: '4400 Forbes Avenue, Pittsburgh, Pennsylvania', lat: 40.4437092, lon: -79.9490541 },
    ])
  })

  it('looks up a house number that the quick search does not know, and names the stop by its address', async () => {
    act(() => {
      type('Lunch: 417 S Craig St, Pittsburgh')
      enter()
    })
    await settle()
    expect(picked).toHaveLength(1)
    expect(picked[0]).toMatchObject({ name: 'Lunch', address: '417 South Craig Street, Pittsburgh, Pennsylvania' })
    expect(used('nominatim')).toBe(1)
  })
})
