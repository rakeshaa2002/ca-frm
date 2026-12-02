import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ListTodo, ShieldAlert, ClipboardCheck, UsersRound, ArrowRight } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Modal, Avatar, Empty, HeroKpi, StatusBoard } from '../../components/ui.jsx'
import { CapacityHeatmap, TaskStatus, AnomalyList } from '../../components/work.jsx'
import { Bar } from '../../components/viz.jsx'
import { visibleTasks, todayBuckets, approvalsFor, entityName, docsPending, bottlenecks, workYear, upcomingDeadlines, teamToday } from '../../state/selectors.js'
import { teamOf } from '../../domain/rbac.js'
import { isOpen } from '../../domain/tasks.js'
import { workload, nextWorkingDays, remainingHours } from '../../domain/people.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { fyOf, fmtShort, fmtWeekday } from '../../lib/dates.js'
import { firstName, pct } from '../../lib/format.js'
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
  const wy = useMemo(() => workYear(tasks, today), [tasks, today])
  const deadlines = useMemo(() => upcomingDeadlines(db, today, user, 14), [db, today, user])
  const att = useMemo(() => teamToday(db, today), [db, today])
  const bList = useMemo(() => bottlenecks(db, today, user), [db, today, user])
  const anomalies = useMemo(() => {
    const fy = fyOf(today)
    return Object.keys(db.books.settings).filter((eid) => eid !== db.firm.entityId && tasks.some((t) => t.entityId === eid)).flatMap((eid) => detectAnomalies(db.books, eid, { from: fy.start, to: today }).map((a) => ({ ...a, entityId: eid, entityName: entityName(db, eid) })))
      .sort((a, c) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[c.severity]))
  }, [db, tasks, today])

  const blocked = tasks.filter((t) => t.status === 'blocked').length
  const missingDocs = docs.filter((r) => r.status !== 'uploaded').length
  const uploadsToReview = docs.filter((r) => r.status === 'uploaded').length
  const due7 = b.next7.length + b.dueToday.length
  const openTasks = tasks.filter(isOpen).length

  const stages = useMemo(() => [
    { key: 'not_started', label: 'Not Started', count: tasks.filter((t) => t.status === 'not_started').length, color: '#818cf8', to: '/work?status=not_started&scope=team' },
    { key: 'in_progress', label: 'In Progress', count: tasks.filter((t) => ['in_progress', 'waiting_client', 'blocked', 'changes_requested'].includes(t.status)).length, color: '#6366f1', to: '/work?status=in_progress&scope=team' },
    { key: 'under_review', label: 'Under Review', count: tasks.filter((t) => t.status === 'ready_for_review' && t.chain?.[t.level] !== 'partner').length, color: '#4f46e5', to: '/work/review' },
    { key: 'partner_review', label: 'Partner Review', count: tasks.filter((t) => (t.status === 'ready_for_review' && t.chain?.[t.level] === 'partner') || t.status === 'approved').length, color: '#4338ca', focus: true, to: '/work/review' },
    { key: 'completed', label: 'Completed', count: tasks.filter((t) => !isOpen(t)).length, color: '#312e81', to: '/work?scope=team&done=1' },
  ], [tasks])

  return (
    <>
      <PageHeader
        eyebrow="TEAM DASHBOARD"
        title="Team Dashboard"
        subtitle="Your team's engagements, productivity and pending items — at a glance."
        live
        actions={<Button icon={ClipboardCheck} variant="primary" onClick={() => nav('/work/review')}>Open review queue ({approvals.length})</Button>}
      />

      <div className="grid g4 mb">
        <HeroKpi icon={UsersRound} label="Team Members" value={team.length} sub="Active staff" tag="Today" tone="indigo" onClick={() => nav('/people')} />
        <HeroKpi icon={ListTodo} label="Pending Tasks" value={openTasks} sub="Awaiting action" tag="Today" tone="amber" onClick={() => nav('/work?scope=team')} />
        <HeroKpi icon={ShieldAlert} label="Overdue" value={b.overdue.length} sub="Needs attention" tag="Today" tone="red" onClick={() => nav('/work?bucket=overdue&scope=team')} />
        <HeroKpi icon={ClipboardCheck} label="Review Queue" value={approvals.length} sub="Active engagements" tag="Today" tone="green" onClick={() => nav('/work/review')} />
      </div>

      <StatusBoard className="mb" title="Status Board" subtitle="Where every team assignment currently stands" stages={stages} onSelect={(s) => nav(s.to)} />

      <div className="bento mb">
        <div className="s7">
          <Tile title="Team workload — next 5 working days" action={<Button size="xs" onClick={() => nav('/work/board')}>Reassign board</Button>}>
            <div className="row wrap gap-s mb-s">
              <Chip tone="ok" dot>Present {att.present.length}/{att.total}</Chip>
              <Chip tone="info">On leave {att.leave.length}</Chip>
              {att.wfh.length > 0 && <Chip tone="info">WFH {att.wfh.length}</Chip>}
              {att.client.length > 0 && <Chip tone="violet">At client site {att.client.length}</Chip>}
            </div>
            <CapacityHeatmap userIds={team.map((u) => u.id)} />
          </Tile>
        </div>

        <div className="s5">
          <Tile title={`Review queue · ${approvals.length}`} action={<Button size="xs" onClick={() => nav('/work/review')}>Open</Button>}>
            {approvals.slice(0, 6).map((a) => (
              <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}>
                <Chip tone="violet">{a.kind}</Chip>
                <span className="grow small ellipsis">
                  <b>{a.title}</b>
                  <span className="tiny muted" style={{ display: 'block' }}>{a.entityId ? entityName(db, a.entityId) : ''} · {a.sub}</span>
                </span>
                <ArrowRight size={13} className="faint" />
              </div>
            ))}
            {!approvals.length && <Empty title="All reviewed">Your approval queue is clear.</Empty>}
          </Tile>
        </div>

        <div className="s6">
          <Tile title="Filings & work by service" action={<Button size="xs" onClick={() => nav('/work')}>All tasks</Button>}>
            <div className="row wrap gap-s mb-s">
              <Chip tone="ok" dot>Completed {wy.completed}</Chip>
              <Chip tone="info">In process {wy.inprocess}</Chip>
              {wy.overdue > 0 && <Chip tone="bad" dot pulse>{wy.overdue} overdue</Chip>}
            </div>
            <div className="col gap-s">
              {wy.byCategory.slice(0, 6).map((c) => {
                const ratio = c.total ? c.done / c.total : 0
                return (
                  <div key={c.name} className="click" onClick={() => nav('/work')} style={{ padding: '4px 0' }}>
                    <div className="row sb small mb-s">
                      <b>{c.name}</b>
                      <span className="muted num">{c.done}/{c.total} ({pct(ratio)})</span>
                    </div>
                    <Bar value={ratio} tone={ratio >= 0.8 ? 'ok' : ratio >= 0.4 ? 'accent' : 'warn'} height={8} />
                  </div>
                )
              })}
              {!wy.byCategory.length && <Empty title="No service deliverables tracked yet" />}
            </div>
          </Tile>
        </div>

        <div className="s6">
          <Tile title="Upcoming deadlines — next 14 days" action={<Button size="xs" onClick={() => nav('/compliance')}>Calendar</Button>}>
            {!deadlines.length ? <Empty title="No statutory due dates in the next 14 days" /> : (
              <div className="col gap-s">
                {deadlines.slice(0, 5).map((d) => (
                  <div key={d.date} className="due-row" onClick={() => nav('/compliance')}>
                    <div className={`due-date ${d.days <= 2 ? 'soon' : ''}`}>
                      <b>{d.date.slice(8)}</b>
                      <span>{fmtWeekday(d.date).slice(0, 3)}</span>
                    </div>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="small bold ellipsis">{d.names.slice(0, 2).map(([n, c]) => `${n}${c > 1 ? ` (${c})` : ''}`).join(' · ')}</div>
                      <div className="tiny muted">
                        {d.count} {d.count === 1 ? 'filing' : 'filings'}
                        {d.waiting > 0 ? ` · ${d.waiting} waiting on client docs` : ''}
                        {d.notStarted > 0 ? ` · ${d.notStarted} not started` : ''}
                      </div>
                    </div>
                    <Chip tone={d.days === 0 ? 'bad' : d.days <= 3 ? 'warn' : 'neutral'}>{d.days === 0 ? 'Today' : `In ${d.days}d`}</Chip>
                  </div>
                ))}
              </div>
            )}
          </Tile>
        </div>

        <div className="s8"><Tile title="Drag tasks between people to rebalance" pad><AllocationBoard members={team} /></Tile></div>
        <div className="s4"><Tile title={`Ledger anomalies before sign-off · ${anomalies.length}`}><AnomalyList items={anomalies} onOpen={(a) => a.journalIds?.length ? setReview(a) : nav(`/accounting/${a.entityId}`)} /><p className="tiny faint mt-s">Rule-based checks on posted books — each needs human judgement.</p></Tile></div>
        <div className="s12"><Tile title="Bottlenecks">{bList.length ? bList.map((x, i) => <div key={i} className="list-item click" onClick={() => nav(x.link)}><AlertTriangle size={15} style={{ color: `var(--${x.tone})` }} /><span className="small">{x.text}</span></div>) : <Empty title="No bottlenecks right now" />}</Tile></div>
      </div>
      {review && <VoucherReview anomaly={review} onClose={() => setReview(null)} />}
    </>
  )
}
