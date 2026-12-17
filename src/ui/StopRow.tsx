import { type PointerEvent, useEffect, useRef, useState } from 'react'
import type { Stop } from '../lib/types'
import { MoreIcon } from './icons'

interface Props {
  stop: Stop
  index: number
  count: number
  dragging: boolean
  onRename: (name: string) => void
  onRemove: () => void
  onMove: (to: number) => void
  onGrab: (e: PointerEvent<HTMLButtonElement>) => void
  onShow: () => void
}

export function StopRow({ stop, index, count, dragging, onRename, onRemove, onMove, onGrab, onShow }: Props) {
  const [menu, setMenu] = useState(false)
  const [naming, setNaming] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [menu])

  // The state is the same for the whole trip, so "Butler Street, Pittsburgh" is enough here.
  const parts = stop.address.split(', ')
  const address = (parts.length > 2 ? parts.slice(0, -1) : parts).join(', ')

  const act = (fn: () => void) => () => {
    setMenu(false)
    fn()
  }

  return (
    <div className={dragging ? 'stop stop-held' : 'stop'} ref={box}>
      <button
        type="button"
        className="stop-ring"
        onPointerDown={onGrab}
        aria-label={`Drag ${stop.name} to change the order`}
        title="Drag to change the order"
        tabIndex={-1}
      />
      {naming ? (
        <form
          className="stop-text"
          onSubmit={(e) => {
            e.preventDefault()
            onRename(new FormData(e.currentTarget).get('name') as string)
            setNaming(false)
          }}
        >
          <input
            className="stop-rename"
            name="name"
            aria-label="Name for this place"
            defaultValue={stop.name}
            autoFocus
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              onRename(e.target.value)
              setNaming(false)
            }}
            onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
          />
        </form>
      ) : (
        <button type="button" className="stop-text" onClick={onShow}>
          <span className="stop-name">{stop.name}</span>
          {address && <span className="stop-address">{address}</span>}
        </button>
      )}
      <button
        type="button"
        className="icon-button stop-more"
        aria-label={`Options for ${stop.name}`}
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <MoreIcon />
      </button>
      {menu && (
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={act(() => setNaming(true))}>
            Rename
          </button>
          {index > 0 && (
            <button type="button" role="menuitem" onClick={act(() => onMove(index - 1))}>
              Move earlier
            </button>
          )}
          {index < count - 1 && (
            <button type="button" role="menuitem" onClick={act(() => onMove(index + 1))}>
              Move later
            </button>
          )}
          <button type="button" role="menuitem" onClick={act(onRemove)}>
            Remove
          </button>
        </div>
      )}
    </div>
  )
}
