import { Component, type ReactNode } from 'react'

/**
 * Keeps the rest of the app on screen when one part fails. The usual cause is a part that is fetched when first
 * opened and is not there: the signal dropped, the sign-in ran out, or a newer version of the site has replaced it.
 */
export class Boundary extends Component<{ title: string; advice: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="photo-wait" role="alert">
        <strong>{this.props.title}</strong>
        <span>{this.props.advice} Your set is kept.</span>
        <button type="button" className="btn" onClick={() => location.reload()}>Reload the page</button>
      </div>
    )
  }
}
