// Partner dashboard headline boxes: active clients (added / left), filings for the year (filed / overdue) and
// approvals pending (high priority first). Each number comes from a selector and opens the matching list.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, ArrowDownRight, Building2, FileCheck2, ClipboardCheck } from 'lucide-react'
import { Tile, Chip, Button, Drawer } from '../../components/ui.jsx'
import { Bar } from '../../components/viz.jsx'
import { ACTION_KIND, ActionList } from './ActionCentre.jsx'
import { inrShort, pct } from '../../lib/format.js'

export const Head = ({ icon: I, tone = 'indigo', children }) => <span className="row gap-s"><span className={`head-ic hi-${tone}`}><I size={14} /></span>{children}</span>
// traffic-light verdict with the reason in plain words
const LEVEL = { act: ['bad', 'Act now'], watch: ['warn', 'Watch'], good: ['ok', 'On track'] }
export const Verdict = ({ level, why }) => <div className="row" style={{ gap: 6, margin: '2px 0 8px' }}><Chip tone={LEVEL[level][0]} dot>{LEVEL[level][1]}</Chip><span className="tiny muted">{why}</span></div>
// a clickable figure inside a tile
export const Stat = ({ value, label, tone, onClick }) => (
  <button type="button" className="kpi" style={{ flex: 1, cursor: 'pointer' }} onClick={onClick}>
    <span className="v" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</span><span className="l">{label}</span>
  </button>
)
export const Line = ({ label, value, tone, onClick }) => (
  <div className={`row sb small ${onClick ? 'click' : ''}`} style={{ padding: '3px 0' }} onClick={onClick}><span className="muted">{label}</span><b className="num" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</b></div>
)
export const Big = ({ children, onClick, label }) => <button type="button" className="big-num" aria-label={label} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', fontSize: 36, color: 'inherit' }} onClick={onClick}>{children}</button>

export function ClientsBox({ mv, current, tools }) {
  const nav = useNavigate()
  const fyq = current ? '' : `&fy=${mv.fy.id}`
  return (
    <Tile className="tile-t-emerald" title={<Head icon={Building2} tone="emerald">Active clients</Head>} tools={tools} action={<span className="tiny faint">{mv.fy.label}</span>}>
      <Verdict level={mv.net < 0 ? 'watch' : 'good'} why={mv.net < 0 ? 'More clients left than joined' : mv.left.length ? `Growing, but ${mv.left.length} left` : 'Growing'} />
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}><Big label="Active clients" onClick={() => nav(`/clients?show=active${fyq}`)}>{mv.active.length}</Big><Chip tone={mv.net >= 0 ? 'ok' : 'bad'}>{mv.net >= 0 ? '+' : ''}{mv.net} net</Chip></div>
      <div className="row mt-s" style={{ gap: 8 }}>
        <Stat value={<span className="row" style={{ gap: 2 }}><ArrowUpRight size={16} />+{mv.added.length}</span>} label="Added" tone="ok" onClick={() => nav(`/clients?show=added${fyq}`)} />
        <Stat value={<span className="row" style={{ gap: 2 }}><ArrowDownRight size={16} />−{mv.left.length}</span>} label="Left" tone={mv.left.length ? 'bad' : undefined} onClick={() => nav(`/clients?show=left${fyq}`)} />
      </div>
      <div className="mt-s">
        <Line label="Yearly fees added" value={`+${inrShort(mv.feeAdded)}`} tone="ok" />
        <Line label="Yearly fees lost" value={`−${inrShort(mv.feeLost)}`} tone={mv.feeLost ? 'bad' : undefined} />
      </div>
    </Tile>
  )
}

export function FilingsBox({ f, tools }) {
  const nav = useNavigate()
  const share = f.total ? f.done / f.total : 0
  const go = (q) => nav(`/compliance?fy=${f.fy.id}${q ? `&${q}` : ''}`)
  return (
    <Tile className="tile-t-blue" title={<Head icon={FileCheck2} tone="blue">Total filings</Head>} tools={tools} action={<span className="tiny faint">{f.fy.label}</span>}>
      <Verdict level={f.overdue ? 'act' : f.next7 ? 'watch' : 'good'} why={f.overdue ? `${f.overdue} are past due date` : f.total ? `${f.next7} due in 7 days` : 'No filings in this year'} />
      <div className="row" style={{ alignItems: 'baseline', gap: 8 }}><Big label="Total filings" onClick={() => go('status=all')}>{f.total}</Big><span className="small muted">{pct(share)} filed</span></div>
      <Bar value={share} tone="ok" height={9} />
      <div className="row mt-s" style={{ gap: 8 }}>
        <Stat value={f.done} label="Filed" tone="ok" onClick={() => go('status=filed')} />
        <Stat value={f.overdue} label="Overdue" tone={f.overdue ? 'bad' : undefined} onClick={() => go('status=overdue')} />
      </div>
      <div className="mt-s">
        <Line label="Still to file" value={f.remaining} onClick={() => go('status=remaining')} />
        <Line label="Filed late" value={f.late} tone={f.late ? 'warn' : undefined} />
      </div>
    </Tile>
  )
}

export function ApprovalsBox({ actions, tools }) {
  const [open, setOpen] = useState(false)
  const high = actions.filter((a) => a.urgency >= 3)
  const kinds = Object.entries(actions.reduce((m, a) => { m[a.kind] = (m[a.kind] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1])
  return (
    <Tile className="tile-t-amber" title={<Head icon={ClipboardCheck} tone="amber">Approvals pending</Head>} tools={tools} action={<span className="tiny faint">now</span>}>
      <Verdict level={high.length ? 'act' : actions.length ? 'watch' : 'good'} why={high.length ? `${high.length} high priority` : actions.length ? 'Nothing urgent' : 'All clear'} />
      <div className="row" style={{ alignItems: 'baseline', gap: 8 }}><Big label="Approvals pending" onClick={() => setOpen(true)}>{actions.length}</Big><span className="small muted">waiting on you</span></div>
      <div className="row mt-s" style={{ gap: 8 }}>
        <Stat value={high.length} label="High priority" tone={high.length ? 'bad' : undefined} onClick={() => setOpen(true)} />
        <Stat value={actions.length - high.length} label="Others" onClick={() => setOpen(true)} />
      </div>
      <div className="mt-s">{kinds.slice(0, 3).map(([k, n]) => <Line key={k} label={ACTION_KIND[k]?.plain || k} value={n} onClick={() => setOpen(true)} />)}</div>
      <Button size="xs" className="mt-s" onClick={() => setOpen(true)}>Open approvals</Button>
      {open && <Drawer title={`Approvals pending · ${actions.length}`} subtitle="High priority first; each one opens where you decide it." onClose={() => setOpen(false)} wide><ActionList grouped max={100} /></Drawer>}
    </Tile>
  )
}
