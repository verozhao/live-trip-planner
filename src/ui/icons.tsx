import type { ReactNode } from 'react'

const draw = (path: ReactNode) =>
  function Icon() {
    return (
      <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {path}
      </svg>
    )
  }

export const CloseIcon = draw(<path d="M5 5l10 10M15 5L5 15" />)
export const PlusIcon = draw(<path d="M10 4v12M4 10h12" />)
export const MinusIcon = draw(<path d="M4 10h12" />)
export const MoreIcon = draw(
  <>
    <circle cx="4" cy="10" r="1" />
    <circle cx="10" cy="10" r="1" />
    <circle cx="16" cy="10" r="1" />
  </>,
)
export const DownIcon = draw(<path d="M5 8l5 5 5-5" />)
export const LinkIcon = draw(
  <path d="M8.5 11.5l3-3M7 9L5.2 10.8a2.8 2.8 0 004 4L11 13M9 7l1.8-1.8a2.8 2.8 0 014 4L13 11" />,
)
export const SettingsIcon = draw(
  <>
    <path d="M3 6h7M14 6h3M3 14h3M10 14h7" />
    <circle cx="12" cy="6" r="2" />
    <circle cx="8" cy="14" r="2" />
  </>,
)
export const PinIcon = draw(
  <>
    <circle cx="10" cy="10" r="3" />
    <path d="M10 2v3M10 15v3M2 10h3M15 10h3" />
  </>,
)
