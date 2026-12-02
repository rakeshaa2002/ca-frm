// Tasks Management: the four count boxes, work progress for the financial year, and the next actions.
// All three use the same list as the table (workYear), so the numbers always agree with it.
import { useNavigate } from 'react-router-dom'
import { ListTodo, AlertTriangle, Loader, CircleCheck, TrendingUp, Zap } from 'lucide-react'
import { Tile, Empty } from '../../components/ui.jsx'
import { Bar } from '../../components/viz.jsx'
import CountBox from '../../components/CountBox.jsx'
import { nextActionOf, userName, entityName } from '../../state/selectors.js'
import { pct } from '../../lib/format.js'
import { fmtShort } from '../../lib/dates.js'

const CAT_COLORS = ['#4f46e5', '#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899']

export function WorkBoxes({ w, state, onPick }) {
  return (
    <div className="cw-boxes mb">
      <CountBox icon={ListTodo} label="Total work" value={w.all} tone="indigo" sub={w.fy.label} on={state === 'all'} onClick={() => onPick('all')} />
      <CountBox icon={AlertTriangle} label="Overdue" value={w.overdue} tone="bad" sub="past the due date" on={state === 'overdue'} onClick={() => onPick('overdue')} />
      <CountBox icon={Loader} label="In process" value={w.inprocess} tone="info" sub="open, not overdue" on={state === 'inprocess'} onClick={() => onPick('inprocess')} />
      <CountBox icon={CircleCheck} label="Completed" value={w.completed} tone="ok" sub={w.fy.label} on={state === 'completed'} onClick={() => onPick('completed')} />
    </div>
  )
}

export function WorkProgress({ w }) {
  const share = w.all ? w.completed / w.all : 0
  return (
    <Tile className="tile-t-emerald" title={<span className="row gap-s"><span className="head-ic hi-emerald"><TrendingUp size={14} /></span>Work progress</span>} action={<span className="tiny faint">{w.fy.label}</span>}>
      {!w.all ? <Empty title="No work in this view" /> : <>
        <div className="row sb small mb-s"><span className="muted">{w.completed} of {w.all} completed</span><b>{pct(share)}</b></div>
        <Bar value={share} tone="ok" height={10} />
        <div className="mt">{w.byCategory.map((c, i) => <div key={c.name} style={{ padding: '4px 0' }}><div className="row sb tiny"><span>{c.name}</span><span className="muted">{c.done} of {c.total}</span></div><Bar value={c.done} max={c.total} tone={CAT_COLORS[i % CAT_COLORS.length]} height={6} /></div>)}</div>
      </>}
    </Tile>
  )
}

export function NextActions({ db, w, count = 5 }) {
  const nav = useNavigate()
  const next = w.rows.filter((r) => r.state !== 'completed').slice(0, count)
  return (
    <Tile className="tile-t-amber" title={<span className="row gap-s"><span className="head-ic hi-amber"><Zap size={14} /></span>Next action</span>}>
      {!next.length && <Empty title="Nothing open" />}
      {next.map(({ task: t, state }, i) => (
        <button type="button" key={t.id} className={`cw-next ${i === 0 ? 'first' : ''}`} onClick={() => nav(`/work/task/${t.id}`)}>
          <b className="small">{nextActionOf(db, t)}</b>
          <span className="tiny muted">{t.title} · {entityName(db, t.entityId)}</span>
          <span className="tiny"><span style={{ color: state === 'overdue' ? 'var(--bad)' : undefined }}>{state === 'overdue' ? 'Was due' : 'Due'} {fmtShort(t.dueDate)}</span><span className="muted"> · {t.assigneeId ? userName(db, t.assigneeId) : 'Unassigned'}</span></span>
        </button>
      ))}
    </Tile>
  )
}
