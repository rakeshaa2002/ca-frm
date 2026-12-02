// A count that filters the table below it; the selected one is outlined.
import '../styles/dashboard.css'

export default function CountBox({ icon: I, label, value, sub, tone, on, onClick }) {
  return (
    <button type="button" className={`kpi cw-box cb-${tone || 'indigo'} ${on ? 'on' : ''}`} aria-pressed={!!on} onClick={onClick}>
      <span className="row sb"><span className="l">{label}</span><span className="cb-ic"><I size={15} /></span></span>
      <span className="v" style={{ color: tone ? `var(--${tone})` : 'var(--cb-fg, var(--text))' }}>{value}</span>
      {sub && <span className="tiny muted">{sub}</span>}
    </button>
  )
}
