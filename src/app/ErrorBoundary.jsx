import { Component } from 'react'

// Keeps one broken screen from blanking the whole app; resets when the route changes (key).
export default class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error, info) { console.error('Screen error', error, info?.componentStack) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="empty" role="alert">
        <div className="bold">This screen hit an unexpected error</div>
        <div className="small" style={{ marginTop: 6 }}>{String(this.state.error?.message || this.state.error)}</div>
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
          <button className="btn" onClick={() => { window.location.hash = '#/' }}>Go to dashboard</button>
        </div>
      </div>
    )
  }
}
