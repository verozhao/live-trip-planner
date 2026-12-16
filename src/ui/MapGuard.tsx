import { Component, type ReactNode } from 'react'

/** If the map cannot be loaded, the list of stops and times keeps working without it. */
export class MapGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <p className="map-failed">
        The map did not load. The list of stops and times still works.{' '}
        <button type="button" className="text-button" onClick={() => location.reload()}>
          Load the page again
        </button>
      </p>
    )
  }
}
