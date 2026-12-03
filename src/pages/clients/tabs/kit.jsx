// Pieces shared by the client page tabs: count boxes, row selection with CSV export, paging, a donut and a side panel.
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { Button, IconButton, Tile } from '../../../components/ui.jsx'
import { download, toCsv } from '../../../lib/csv.js'
import '../../../styles/dashboard.css'
import '../../../styles/client.css'

// A box that only shows information. Boxes that filter a list use components/CountBox.jsx; both look the same here.
export const InfoBox = ({ icon: I, label, value, sub, tone, children }) => (
  <div className="kpi cw-box cl-info">
    <span className="row sb"><span className="l">{label}</span><I size={15} className="faint" /></span>
    <span className="v" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</span>
    {sub && <span className="tiny muted">{sub}</span>}
    {children}
  </div>
)

export const Boxes = ({ children, n = 4 }) => <div className={`cl-boxes n${n}`}>{children}</div>

export const Panel = ({ icon: I, title, action, children, pad = true }) => (
  <Tile pad={pad} className="cl-panel" title={<span className="row gap-s">{I && <I size={15} />}{title}</span>} action={action}>{children}</Tile>
)

function Check({ checked, some, label, onChange }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !checked }, [some, checked])
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onClick={(e) => e.stopPropagation()} onChange={(e) => onChange(e.target.checked)} />
}

// Only rows on screen count as selected, so a bulk action never touches something hidden.
export function useSelection(shown) {
  const [picked, setPicked] = useState(() => new Set())
  const chosen = shown.filter((r) => picked.has(r.id))
  const toggle = (id, on) => setPicked((s) => { const x = new Set(s); if (on) x.add(id); else x.delete(id); return x })
  return {
    chosen,
    clear: () => setPicked(new Set()),
    head: <Check label="Select all rows shown" checked={!!shown.length && chosen.length === shown.length} some={chosen.length > 0} onChange={(on) => setPicked(new Set(on ? shown.map((r) => r.id) : []))} />,
    box: (id, label) => <Check label={`Select ${label}`} checked={picked.has(id)} onChange={(on) => toggle(id, on)} />,
  }
}

export const SelectBar = ({ sel, file, header, row, children }) => (!sel.chosen.length ? null : (
  <div className="row wrap inv-bulk" role="status">
    <b className="small">{sel.chosen.length} selected</b><span className="grow" />
    {children}
    <Button size="sm" icon={Download} onClick={() => download(file, toCsv([header, ...sel.chosen.map(row)]))}>Export CSV</Button>
    <Button size="sm" onClick={sel.clear}>Clear</Button>
  </div>
))

export function usePaged(list, size, noun) {
  const [page, setPage] = useState(1)
  const pages = Math.max(1, Math.ceil(list.length / size))
  const at = Math.min(page, pages)
  const shown = list.slice((at - 1) * size, at * size)
  const numbers = [...new Set([1, at - 1, at, at + 1, pages])].filter((n) => n >= 1 && n <= pages)
  const pager = !list.length ? null : (
    <div className="row wrap sb cl-pager">
      <span className="tiny muted">Showing {(at - 1) * size + 1}–{(at - 1) * size + shown.length} of {list.length} {noun}</span>
      {pages > 1 && <span className="row" style={{ gap: 4 }}>
        <IconButton icon={ChevronLeft} size={14} className="sm" label="Previous page" disabled={at === 1} onClick={() => setPage(at - 1)} />
        {numbers.map((n, i) => <span key={n} className="row" style={{ gap: 4 }}>{i > 0 && n - numbers[i - 1] > 1 && <span className="faint">…</span>}<button type="button" className={`cl-page ${n === at ? 'on' : ''}`} aria-current={n === at ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button></span>)}
        <IconButton icon={ChevronRight} size={14} className="sm" label="Next page" disabled={at === pages} onClick={() => setPage(at + 1)} />
      </span>}
    </div>
  )
  return { shown, pager, reset: () => setPage(1) }
}

// parts = [{ label, value, tone }]
export function Donut({ parts, center, label }) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  const R = 40; const C = 2 * Math.PI * R
  let from = 0
  return (
    <div className="cl-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--sunken)" strokeWidth="11" />
        {total > 0 && parts.filter((p) => p.value).map((p) => { const len = (p.value / total) * C; const arc = <circle key={p.label} cx="50" cy="50" r={R} fill="none" stroke={`var(--${p.tone})`} strokeWidth="11" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-from} transform="rotate(-90 50 50)" />; from += len; return arc })}
        <text x="50" y="49" textAnchor="middle" className="cl-donut-v">{center}</text>
        <text x="50" y="63" textAnchor="middle" className="cl-donut-l">{label}</text>
      </svg>
      <div className="col grow" style={{ gap: 6 }}>{parts.map((p) => <div key={p.label} className="row sb small"><span className="row gap-s"><span className="sw" style={{ background: `var(--${p.tone})` }} />{p.label}</span><b className="num">{p.value}</b></div>)}</div>
    </div>
  )
}

export const KeyLines = ({ lines }) => lines.map(([I, label, value]) => (
  <div key={label} className="cl-line small"><span className="row gap-s muted"><I size={14} />{label}</span><span className="num">{value}</span></div>
))
