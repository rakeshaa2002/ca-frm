import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Overlays render into <body> so tiles with their own stacking context (bento, glass blur) can't paint over them.
const toBody = (node) => (typeof document !== 'undefined' ? createPortal(node, document.body) : node)
import { X, Check, AlertTriangle, Columns3 } from 'lucide-react'
import { initials } from '../lib/format.js'
import { dueLabel, diffDays } from '../lib/dates.js'

export const Chip = ({ tone = 'neutral', dot, pulse, children, title, className = '' }) => (
  <span className={`chip t-${tone} ${pulse ? 'pulse' : ''} ${className}`} title={title}>{(dot || pulse) && <i className="dot" />}{children}</span>
)
export function DueChip({ date, today, statutory, done }) {
  if (!date) return null
  if (done) return <Chip tone="ok" dot>Done</Chip>
  const n = diffDays(date, today)
  const tone = n < 0 ? 'bad' : n <= 2 ? (statutory ? 'bad' : 'warn') : n <= 7 ? 'warn' : 'neutral'
  return <Chip tone={tone} pulse={statutory && n <= 2} title={date}>{dueLabel(date, today)}</Chip>
}
export const Tile = ({ title, action, children, className = '', onClick, pad = true, style, tools }) => (
  <section className={`tile ${onClick ? 'click' : ''} ${className}`} onClick={onClick} style={style}>
    {(title || action || tools) && <header className="tile-h"><h3>{title}</h3><div className="row gap-s">{tools}{action}</div></header>}
    <div className={pad ? 'tile-b' : ''}>{children}</div>
  </section>
)
export const PageHeader = ({ eyebrow, title, subtitle, actions, live, badge, children }) => (
  <div className="page-h">
    <div>
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
      {children}
    </div>
    {(actions || badge || live) && (
      <div className="row wrap gap-s">
        {badge}
        {live && <span className="live-pill"><span className="live-dot" />{typeof live === 'string' ? live : 'LIVE'}</span>}
        {actions}
      </div>
    )}
  </div>
)
export const Button = ({ variant = '', size = '', icon: Icon, children, className = '', ...p }) => (
  <button type="button" {...p} className={`btn ${variant} ${size} ${className}`}>{Icon && <Icon size={size ? 14 : 15} />}{children}</button>
)
export const IconButton = ({ icon: Icon, label, size = 16, className = '', badge, ...p }) => (
  <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...p}><Icon size={size} />{badge ? <span className="badge-dot">{badge}</span> : null}</button>
)
const PAL = ['#0f766e', '#6a4fc2', '#2f63b8', '#b85a1f', '#a8711a', '#2f7d55', '#b23a72', '#5b6b7a']
export const Avatar = ({ name = '?', size = 26, title }) => {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return <span className="avatar" title={title || name} style={{ width: size, height: size, fontSize: size * 0.38, background: PAL[h % PAL.length] }}>{initials(name)}</span>
}
export const AvatarStack = ({ names = [], size = 24 }) => <span className="avstack">{names.map((n, i) => <Avatar key={i} name={n} size={size} />)}</span>
export const Field = ({ label, hint, error, children, className = '' }) => (
  <label className={`field ${className}`}><span>{label}{hint && <em className="hint"> · {hint}</em>}</span>{children}{error && <em className="error">{error}</em>}</label>
)
export const Toggle = ({ on, onChange, label, disabled }) => <button type="button" className={`toggle ${on ? 'on' : ''}`} aria-pressed={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />
export const Seg = ({ value, onChange, options }) => (
  <div className="seg" role="tablist">{options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button> })}</div>
)
export const Tabs = ({ value, onChange, tabs }) => (
  <div className="tabs" role="tablist">
    {tabs.map((t) => { const [id, label, n] = Array.isArray(t) ? t : [t, t]; return <button key={id} role="tab" aria-selected={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{label}{n != null && <span className="n">{n}</span>}</button> })}
  </div>
)
export const Kbd = ({ children }) => <span className="kbd">{children}</span>
export const Empty = ({ icon: Icon, title, children }) => <div className="empty">{Icon && <Icon size={26} style={{ opacity: 0.6 }} />}<div className="bold" style={{ marginTop: 6 }}>{title}</div>{children && <div className="small" style={{ marginTop: 4 }}>{children}</div>}</div>

export function Modal({ title, onClose, children, footer, size = '', center = false }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose?.(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return toBody(
    <div className={`overlay ${center ? 'center' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`} role="dialog" aria-label={typeof title === 'string' ? title : 'Dialog'}>
        <div className="modal-h"><h3>{title}</h3>{onClose && <IconButton icon={X} label="Close" onClick={onClose} />}</div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  )
}
export function Drawer({ title, onClose, children, footer, wide, subtitle }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose?.(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return toBody(
    <div className="drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <aside className={`drawer ${wide ? 'wide' : ''}`} role="dialog" aria-label={typeof title === 'string' ? title : 'Details'}>
        <div className="modal-h"><div><h3>{title}</h3>{subtitle && <div className="small muted">{subtitle}</div>}</div><IconButton icon={X} label="Close" onClick={onClose} /></div>
        <div className="modal-b" style={{ flex: 1 }}>{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </aside>
    </div>
  )
}
// Confirmation for irreversible actions (blueprint §4).
export function Confirm({ title, body, confirmLabel = 'Confirm', tone = 'primary', onConfirm, onClose, input }) {
  const [v, setV] = useState('')
  return (
    <Modal title={title} onClose={onClose} center footer={<><Button onClick={onClose}>Cancel</Button><Button variant={tone} disabled={input?.required && !v.trim()} onClick={() => onConfirm(v)}>{confirmLabel}</Button></>}>
      <div className="row top" style={{ gap: 12 }}><AlertTriangle size={20} style={{ color: 'var(--warn)', flex: 'none' }} /><div className="col">{body}{input && <Field label={input.label}><textarea className="textarea" autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder={input.placeholder} /></Field>}</div></div>
    </Modal>
  )
}
export function Popover({ open, onClose, children, style, className = '' }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    setTimeout(() => document.addEventListener('mousedown', h), 0)
    return () => document.removeEventListener('mousedown', h)
  }, [open, onClose])
  if (!open) return null
  return <div ref={ref} className={`popover ${className}`} style={style}>{children}</div>
}
export const Check2 = ({ done, children, onClick, disabled }) => (
  <div className={`check ${done ? 'done' : ''}`} onClick={disabled ? undefined : onClick} role="checkbox" aria-checked={done} tabIndex={0} onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !disabled && onClick?.()}>
    <span className="box">{done && <Check size={13} />}</span><span className="txt">{children}</span>
  </div>
)
export const FilterChips = ({ filters, onClear }) => {
  const entries = Object.entries(filters).filter(([, v]) => v != null && v !== false && v !== '' && v !== 'all')
  if (!entries.length) return null
  return <div className="filter-bar"><span className="tiny faint">Filters</span>{entries.map(([k, v]) => <span key={k} className="fchip">{k}: {String(v)}<button onClick={() => onClear(k)} aria-label={`Clear ${k}`}><X size={12} /></button></span>)}</div>
}
export const Updated = ({ at = Date.now(), extra }) => { const d = new Date(at); return <span className="updated">Updated {String(d.getHours()).padStart(2, '0')}:{String(d.getMinutes()).padStart(2, '0')}{extra ? ` · ${extra}` : ''}</span> }

export const HeroKpi = ({ icon: Icon, label, value, sub, tag = 'Today', tone = 'indigo', onClick, className = '' }) => {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag type={onClick ? 'button' : undefined} className={`hero-kpi hk-${tone} ${onClick ? 'click' : ''} ${className}`} onClick={onClick}>
      <div className="hk-top">
        <span className="hk-ic">{Icon && <Icon size={18} strokeWidth={2.1} />}</span>
        {tag && <span className="hk-tag">{tag}</span>}
      </div>
      <div className="hk-body">
        <div className="hk-val">{value}</div>
        <div className="hk-lbl">{label}</div>
        {sub && <div className="hk-sub ellipsis">{sub}</div>}
      </div>
    </Tag>
  )
}

export const StatusBoard = ({ title = 'Status Board', subtitle = 'Where every assignment currently stands', stages = [], total, onSelect, className = '' }) => {
  const sum = total ?? stages.reduce((s, x) => s + (Number(s.count) || 0), 0)
  return (
    <section className={`status-board ${className}`}>
      <div className="sb-head">
        <span className="sb-ic"><Columns3 size={17} /></span>
        <div>
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      <div className="sb-stages">
        {stages.map((s) => {
          const pct = sum ? Math.round(((Number(s.count) || 0) / sum) * 100) : 0
          return (
            <button
              key={s.key || s.label}
              type="button"
              className={`sb-card ${s.focus ? 'is-focus' : ''}`}
              style={{ '--sb-color': s.color || 'var(--accent)' }}
              onClick={() => onSelect?.(s)}
            >
              <span className="sb-topstrip" />
              <div className="sb-count">{s.count}</div>
              <div className="sb-lbl" title={s.label}>{s.label}</div>
              <div className="sb-pct">{pct}% of {sum}</div>
            </button>
          )
        })}
      </div>
      {sum > 0 && (
        <div className="sb-track" aria-hidden="true">
          {stages.filter((s) => Number(s.count) > 0).map((s) => (
            <div key={s.key || s.label} className="sb-seg" style={{ width: `${(Number(s.count) / sum) * 100}%`, background: s.color || 'var(--accent)' }} />
          ))}
        </div>
      )}
    </section>
  )
}
