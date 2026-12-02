// Lightweight SVG visualisations: ambient rings, sparklines, heatmaps, bars, funnel, stepper.
import { useEffect, useState } from 'react'
import { GripVertical, Maximize2, Minimize2 } from 'lucide-react'

const TONE = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)', risk: 'var(--risk)', info: 'var(--info)', violet: 'var(--violet)', neutral: 'var(--neutral)', accent: 'var(--accent)' }
const PALETTE = ['#4f46e5', '#06b6d4', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899']
export function Ring({ value = 0, size = 44, stroke = 5, tone = 'accent', pulse, label, children, title }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(1, value))
  return (
    <span style={{ position: 'relative', display: 'inline-grid', placeItems: 'center', width: size, height: size, flex: 'none' }} title={title}>
      <svg width={size} height={size} className={pulse ? 'ring-pulse' : ''} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={TONE[tone] || tone} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray 0.55s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.25s ease' }} />
      </svg>
      <span style={{ position: 'absolute', fontSize: size * 0.26, fontWeight: 650 }}>{children ?? label}</span>
    </span>
  )
}
export function Sparkline({ data = [], width = 120, height = 32, tone = 'accent', fill = true }) {
  if (data.length < 2) return <svg width={width} height={height} />
  const min = Math.min(...data), max = Math.max(...data), span = max - min || 1
  const pts = data.map((v, i) => [(i / (data.length - 1)) * (width - 4) + 2, height - 3 - ((v - min) / span) * (height - 6)])
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const col = TONE[tone] || tone
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ maxWidth: "100%" }} aria-hidden>
      {fill && <path d={`${d} L${pts.at(-1)[0]},${height} L${pts[0][0]},${height} Z`} fill={col} opacity="0.12" />}
      <path d={d} fill="none" stroke={col} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts.at(-1)[0]} cy={pts.at(-1)[1]} r="2.6" fill={col} />
    </svg>
  )
}
// util 0..1+ → colour intensity; capacity 0 → hatched grey
export function heatColor(u, cap = 1) {
  if (!cap) return { background: 'repeating-linear-gradient(45deg, var(--sunken), var(--sunken) 4px, var(--line-soft) 4px, var(--line-soft) 8px)', color: 'var(--text-3)' }
  if (u > 1.05) return { background: 'var(--bad-soft)', color: 'var(--bad)' }
  if (u > 0.85) return { background: 'var(--warn-soft)', color: 'var(--warn)' }
  const a = Math.round(8 + u * 40)
  return { background: `color-mix(in oklab, var(--accent) ${a}%, transparent)`, color: u > 0.55 ? '#fff' : 'var(--text-2)' }
}
export function Heatmap({ rows, cols, cell, labelWidth = 120, onCell }) {
  return (
    <div className="heat" style={{ gridTemplateColumns: `${labelWidth}px repeat(${cols.length}, minmax(26px, 1fr))` }}>
      <span />{cols.map((c) => <span key={c.key} className="tiny faint center" title={c.title}>{c.label}</span>)}
      {rows.map((r) => [
        <span key={`${r.key}-l`} className="small ellipsis" title={r.title || r.label}>{r.label}</span>,
        ...cols.map((c) => { const v = cell(r, c); return <span key={`${r.key}-${c.key}`} className="cell" title={v.title} style={{ ...heatColor(v.util, v.capacity), cursor: onCell ? 'pointer' : 'default' }} onClick={() => onCell?.(r, c)}>{v.text}</span> }),
      ])}
    </div>
  )
}
export const Bar = ({ value, max = 1, tone = 'accent', height = 8 }) => (
  <div className="bar-track" style={{ height }}><div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, (value / (max || 1)) * 100))}%`, background: TONE[tone] || tone }} /></div>
)
export const StackBar = ({ parts }) => {
  const tot = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1
  return <div className="stack">{parts.map((p, i) => <div key={i} title={`${p.label}: ${p.text || p.value}`} style={{ width: `${(Math.max(0, p.value) / tot) * 100}%`, background: TONE[p.tone] || p.tone }} />)}</div>
}
export function Columns({ data, height = 120, tone = 'accent', format = (v) => v, highlightLast = true, colorful = false }) {
  const max = Math.max(...data.map((d) => d.value), 1)
  return (
    <div className="row" style={{ alignItems: 'flex-end', gap: 6, height }}>
      {data.map((d, i) => {
        const bg = d.tone ? (TONE[d.tone] || d.tone) : colorful ? PALETTE[i % PALETTE.length] : (TONE[tone] || tone)
        return (
          <div key={d.label} className="col gap-s grow" style={{ alignItems: 'center', gap: 4 }} title={`${d.label}: ${format(d.value)}`}>
            <div style={{ width: '100%', maxWidth: 34, height: Math.max(3, (d.value / max) * (height - 22)), borderRadius: '7px 7px 3px 3px', background: bg, opacity: colorful ? (d.value ? 0.94 : 0.35) : (highlightLast && i !== data.length - 1 ? 0.55 : 1), transition: 'height 0.48s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease' }} />
            <span className="tiny faint">{d.label}</span>
          </div>
        )
      })}
    </div>
  )
}
export function Funnel({ steps }) {
  const max = Math.max(...steps.map((s) => s.value), 1)
  return (
    <div className="col gap-s">
      {steps.map((s, i) => (
        <div key={s.label} className="row" title={`${s.label}: ${s.value}`}>
          <span className="small muted" style={{ width: 92 }}>{s.label}</span>
          <div className="grow"><div style={{ width: `${Math.max(6, (s.value / max) * 100)}%`, height: 18, borderRadius: 7, background: s.color || PALETTE[i % PALETTE.length], opacity: 0.92, transition: 'width 0.5s cubic-bezier(0.22, 1, 0.36, 1)' }} /></div>
          <span className="num bold" style={{ width: 28, textAlign: 'right' }}>{s.value}</span>
        </div>
      ))}
    </div>
  )
}
export function Stepper({ steps, current }) {
  return (
    <div className="stepper">
      {steps.map((s, i) => [
        i > 0 && <span key={`l${i}`} className={`step-line ${i <= current ? 'done' : ''}`} />,
        <span key={s} className={`step ${i < current ? 'done' : i === current ? 'cur' : ''}`}><span className="n">{i < current ? '✓' : i + 1}</span><span className="desktop-only">{s}</span></span>,
      ])}
    </div>
  )
}

// Bento grid: tiles can be resized (S/M/L/full) and reordered by drag; layout saved per user & screen.
const SIZES = ['s3', 's4', 's5', 's6', 's7', 's8', 's12']
export function Bento({ id, tiles, editing }) {
  const key = `caos.bento.${id}`
  const [layout, setLayout] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) || null } catch { return null } })
  const [drag, setDrag] = useState(null)
  useEffect(() => { try { if (layout) localStorage.setItem(key, JSON.stringify(layout)) } catch { /* ignore */ } }, [layout, key])
  const known = new Map((layout || []).map((l) => [l.id, l]))
  const order = [...tiles].sort((a, b) => (known.get(a.id)?.i ?? 99 + tiles.indexOf(a)) - (known.get(b.id)?.i ?? 99 + tiles.indexOf(b)))
  const sizeOf = (t) => known.get(t.id)?.size || t.size
  const save = (next) => setLayout(next.map((t, i) => ({ id: t.id, size: sizeOf(t), i })))
  const resize = (t, dir) => { const i = SIZES.indexOf(sizeOf(t)); const s = SIZES[Math.max(0, Math.min(SIZES.length - 1, i + dir))]; setLayout(order.map((x, k) => ({ id: x.id, size: x.id === t.id ? s : sizeOf(x), i: k }))) }
  return (
    <div className={`bento ${editing ? 'editing' : ''}`}>
      {order.map((t) => (
        <div key={t.id} className={sizeOf(t)} draggable={editing} onDragStart={() => setDrag(t.id)} onDragOver={(e) => editing && e.preventDefault()}
          onDrop={() => { if (!drag || drag === t.id) return; const arr = order.filter((x) => x.id !== drag); arr.splice(arr.findIndex((x) => x.id === t.id), 0, order.find((x) => x.id === drag)); save(arr); setDrag(null) }}>
          {t.render({ tools: editing ? <span className="tile-tools"><button className="icon-btn sm" title="Smaller" onClick={() => resize(t, -1)}><Minimize2 size={13} /></button><button className="icon-btn sm" title="Larger" onClick={() => resize(t, 1)}><Maximize2 size={13} /></button><span className="icon-btn sm" title="Drag to reorder"><GripVertical size={13} /></span></span> : null })}
        </div>
      ))}
    </div>
  )
}
export const resetBento = (id) => { try { localStorage.removeItem(`caos.bento.${id}`) } catch { /* ignore */ } }
