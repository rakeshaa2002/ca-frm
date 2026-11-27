import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Modal, Avatar } from '../../components/ui.jsx'
import { CapacityHeatmap, TaskStatus, AnomalyList } from '../../components/work.jsx'
import { Bar } from '../../components/viz.jsx'
import { visibleTasks, todayBuckets, approvalsFor, entityName, docsPending, bottlenecks } from '../../state/selectors.js'
import { teamOf } from '../../domain/rbac.js'
import { isOpen } from '../../domain/tasks.js'
import { workload, nextWorkingDays, remainingHours } from '../../domain/people.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { fyOf, fmtShort } from '../../lib/dates.js'
import { firstName } from '../../lib/format.js'
import VoucherReview from '../accounting/VoucherReview.jsx'

export function AllocationBoard({ members }) {
  const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [drag, setDrag] = useState(null); const [over, setOver] = useState(null); const [confirm, setConfirm] = useState(null)
  const ids = members.map((m) => m.id)
  const days = useMemo(() => nextWorkingDays(db, today, 5), [db, today])
  const grid = useMemo(() => workload(db, ids, days, today), [db, ids, days, today]) // eslint-disable-line
  const open = db.tasks.filter((t) => isOpen(t) && t.status !== 'approved' && ids.includes(t.assigneeId))
  const drop = (task, to) => {
    if (!task || task.assigneeId === to) return
    const r = run(() => api.work.reassign(task.id, to))
    if (r?.needsConfirm) setConfirm({ task, to, warnings: r.warnings })
    else if (r) run(() => null, `Reassigned to ${members.find((m) => m.id === to)?.name}`)
  }
  return (
    <>
      <div className="board" style={{ gridAutoColumns: 'minmax(230px, 1fr)' }}>
        {members.map((m) => {
          const list = open.filter((t) => t.assigneeId === m.id).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
          const cap = days.reduce((s, d) => s + grid[m.id][d].capacity, 0), load = days.reduce((s, d) => s + grid[m.id][d].hours, 0)
          return (
            <div key={m.id} className={`lane ${over === m.id ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(m.id) }} onDragLeave={() => setOver(null)} onDrop={() => { setOver(null); drop(open.find((t) => t.id === drag), m.id) }}>
              <div className="lane-h"><Avatar name={m.name} size={24} /><span className="grow ellipsis">{m.name.replace(/^CA /, '')}</span><span className="tiny muted">{list.length}</span></div>
              <div style={{ padding: '0 6px 8px' }}><Bar value={load} max={cap || 1} tone={cap && load / cap > 1 ? 'bad' : load / cap > 0.85 ? 'warn' : 'accent'} /><div className="tiny faint mt-s">{cap ? `${Math.round((load / cap) * 100)}% booked · 5 days` : 'On leave'} · {m.skills?.slice(0, 3).join(', ')}</div></div>
              {list.map((t) => (
                <div key={t.id} className="card" draggable onDragStart={() => setDrag(t.id)} onClick={() => nav(`/work/task/${t.id}`)}>
                  <div className="row sb"><b className="small ellipsis">{t.title}</b></div>
                  <div className="tiny muted ellipsis">{entityName(db, t.entityId)} · {remainingHours(t)} h left</div>
                  <div className="row sb mt-s"><TaskStatus task={t} today={today} /><span className={`tiny ${t.dueDate < today ? 'bold' : 'faint'}`} style={{ color: t.dueDate < today ? 'var(--bad)' : undefined }}>{fmtShort(t.dueDate)}</span></div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      {confirm && (
        <Modal title="Assignment checks" center onClose={() => setConfirm(null)} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={() => { run(() => api.work.reassign(confirm.task.id, confirm.to, { force: true }), 'Reassigned (override recorded in task history)'); setConfirm(null) }}>Assign anyway</Button></>}>
          <p className="small mb">{confirm.task.title} → <b>{members.find((m) => m.id === confirm.to)?.name}</b></p>
          {confirm.warnings.map((w, i) => <div key={i} className="row small mb-s"><AlertTriangle size={15} style={{ color: 'var(--warn)' }} />{w.text}</div>)}
        </Modal>
      )}
    </>
  )
}

export default function ManagerDesk() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [review, setReview] = useState(null)
  const team = teamOf(db, user).filter((u) => u.billRate > 0 && u.active !== false)
  const tasks = useMemo(() => visibleTasks(db, user).filter((t) => team.some((m) => m.id === t.assigneeId)), [db, user]) // eslint-disable-line
  const b = todayBuckets(tasks, today)
  const approvals = approvalsFor(db, user)
  const docs = docsPending(db, user, today)
  const anomalies = useMemo(() => {
    const fy = fyOf(today)
    return Object.keys(db.books.settings).filter((eid) => eid !== db.firm.entityId && tasks.some((t) => t.entityId === eid)).flatMap((eid) => detectAnomalies(db.books, eid, { from: fy.start, to: today }).map((a) => ({ ...a, entityId: eid, entityName: entityName(db, eid) })))
      .sort((a, c) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[c.severity]))
  }, [db, tasks, today])
  const kpis = [
    ['Team open', tasks.filter(isOpen).length, '/work?scope=team'], ['Blocked', tasks.filter((t) => t.status === 'blocked').length, '/work?status=blocked&scope=team'],
    ['Missing documents', docs.filter((r) => r.status !== 'uploaded').length, '/documents?view=requests&status=open'], ['Uploads to review', docs.filter((r) => r.status === 'uploaded').length, '/documents?view=requests&status=uploaded'],
    ['Review queue', approvals.length, '/work/review'], ['Due next 7 days', b.next7.length + b.dueToday.length, '/work?bucket=next7&scope=team'],
  ]
  return (
    <>
      <PageHeader title={`${firstName(user.name)}’s desk`} subtitle="Team bandwidth, allocation and quality control before sign-off." />
      <div className="grid g3 mb" style={{ gridTemplateColumns: 'repeat(6, minmax(0,1fr))' }}>{kpis.map(([l, v, to]) => <button key={l} className="kpi" onClick={() => nav(to)}><span className="v">{v}</span><span className="l">{l}</span></button>)}</div>
      <div className="bento mb">
        <div className="s8"><Tile title="Team capacity heatmap — next 8 working days"><CapacityHeatmap userIds={team.map((u) => u.id)} /></Tile></div>
        <div className="s4"><Tile title={`Review queue · ${approvals.length}`} action={<Button size="xs" onClick={() => nav('/work/review')}>Open</Button>}>{approvals.slice(0, 6).map((a) => <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="violet">{a.kind}</Chip><span className="grow small ellipsis"><b>{a.title}</b><span className="tiny muted" style={{ display: 'block' }}>{a.entityId ? entityName(db, a.entityId) : ''} · {a.sub}</span></span></div>)}{!approvals.length && <div className="empty small">All reviewed</div>}</Tile></div>
        <div className="s8"><Tile title="Drag tasks between people to rebalance" pad><AllocationBoard members={team} /></Tile></div>
        <div className="s4"><Tile title={`Ledger anomalies before sign-off · ${anomalies.length}`}><AnomalyList items={anomalies} onOpen={(a) => a.journalIds?.length ? setReview(a) : nav(`/accounting/${a.entityId}`)} /><p className="tiny faint mt-s">Rule-based checks on posted books — each needs human judgement.</p></Tile></div>
        <div className="s12"><Tile title="Bottlenecks">{bottlenecks(db, today, user).map((x, i) => <div key={i} className="list-item click" onClick={() => nav(x.link)}><AlertTriangle size={15} style={{ color: `var(--${x.tone})` }} /><span className="small">{x.text}</span></div>)}</Tile></div>
      </div>
      {review && <VoucherReview anomaly={review} onClose={() => setReview(null)} />}
    </>
  )
}
