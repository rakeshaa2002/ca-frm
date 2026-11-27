import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ShieldAlert } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../store/hooks.js'
import { TASK_STATUS, availableActions, riskOf, levelLabel, progressOf } from '../domain/tasks.js'
import { workload, nextWorkingDays } from '../domain/people.js'
import { entityName, userName } from '../state/selectors.js'
import { fmtWeekday, fmtShort } from '../lib/dates.js'
import { inrP } from '../lib/format.js'
import { Chip, DueChip, Avatar, Button, Modal, Field } from './ui.jsx'
import { Ring, Heatmap } from './viz.jsx'

export function TaskStatus({ task, today }) {
  const s = TASK_STATUS[task.status]
  if (task.status === 'approved' && task.clientApproval === 'pending') return <Chip tone="warn" dot>Awaiting client OTP</Chip>
  if (task.status === 'ready_for_review') return <Chip tone="violet" dot>{levelLabel(task)}</Chip>
  return <Chip tone={s.tone} dot>{s.label}</Chip>
}
export function TaskRing({ task, today, size = 34 }) {
  const r = riskOf(task, today)
  const tone = ['filed', 'completed', 'archived'].includes(task.status) ? 'ok' : r === 'overdue' || r === 'late' ? 'bad' : r === 'critical' ? 'bad' : task.status === 'waiting_client' || task.clientApproval === 'pending' ? 'warn' : task.status === 'ready_for_review' ? 'violet' : 'accent'
  return <Ring value={progressOf(task)} size={size} stroke={4} tone={tone} pulse={r === 'critical' || r === 'overdue'} title={`${Math.round(progressOf(task) * 100)}% through workflow`}>{Math.round(progressOf(task) * 100)}</Ring>
}
// Comment-needing actions open a small dialog; others are one click.
export function useTaskAction() {
  const api = useApi(); const run = useRun()
  const [pending, setPending] = useState(null)
  const act = (task, a) => {
    if (a.needsComment || a.needsAck) { setPending({ task, a, text: '' }); return }
    run(() => api.work.transition(task.id, a.key), `${a.label} — ${task.title}`)
  }
  const dialog = pending && (
    <Modal title={`${pending.a.label} — ${pending.task.title}`} onClose={() => setPending(null)} center footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" disabled={!pending.text.trim()} onClick={() => { const ok = run(() => api.work.transition(pending.task.id, pending.a.key, pending.a.needsAck ? { ackRef: pending.text } : { comment: pending.text }), `${pending.a.label} — done`); if (ok !== undefined) setPending(null) }}>{pending.a.label}</Button></>}>
      <Field label={pending.a.needsAck ? `${pending.task.evidenceLabel} from the ${pending.task.portal || 'portal'}` : 'Comment (sent to the assignee)'}>
        {pending.a.needsAck ? <input className="input mono" autoFocus value={pending.text} onChange={(e) => setPending({ ...pending, text: e.target.value })} placeholder="e.g. AA291126012345X" /> : <textarea className="textarea" autoFocus value={pending.text} onChange={(e) => setPending({ ...pending, text: e.target.value })} />}
      </Field>
      {pending.a.needsAck && <p className="tiny faint mt-s">Filing happens on the government portal; this records the acknowledgement as evidence and locks the work.</p>}
    </Modal>
  )
  return { act, dialog }
}
export function TaskLine({ task, actions = true, showClient = true, showOwner = false }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const { act, dialog } = useTaskAction()
  const docs = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id))
  const acts = actions ? availableActions(task, user, { docRequests: docs }).filter((a) => !a.disabled).slice(0, 2) : []
  return (
    <div className="list-item click" onClick={() => nav(`/work/task/${task.id}`)}>
      <TaskRing task={task} today={today} />
      <div className="grow">
        <div className="row gap-s"><b className="small ellipsis">{task.title}</b>{task.priority === 'high' && <Chip tone="bad">High</Chip>}</div>
        <div className="tiny muted ellipsis">{showClient && entityName(db, task.entityId)}{showOwner && ` · ${userName(db, task.assigneeId)}`}{task.status === 'blocked' && ` · ${task.blockedReason}`}</div>
      </div>
      <TaskStatus task={task} today={today} />
      <DueChip date={task.statutoryDue && task.statutoryDue < task.dueDate ? task.statutoryDue : task.dueDate} today={today} statutory={task.statutory} />
      {acts.map((a) => <Button key={a.key} size="xs" variant={a.primary ? 'primary' : ''} onClick={(e) => { e.stopPropagation(); act(task, a) }}>{a.label}</Button>)}
      <ChevronRight size={15} className="faint" />
      {dialog && <span onClick={(e) => e.stopPropagation()}>{dialog}</span>}
    </div>
  )
}
export function CapacityHeatmap({ userIds, days = 8, onCell }) {
  const { db } = useDb(); const today = useToday()
  const cols = useMemo(() => nextWorkingDays(db, today, days), [db, today, days])
  const grid = useMemo(() => workload(db, userIds, cols, today), [db, userIds, cols, today])
  const rows = userIds.map((id) => { const u = db.users.find((x) => x.id === id); return { key: id, label: u?.name.replace(/^CA /, ''), title: `${u?.name} · ${u?.title}` } })
  return (
    <div>
      <Heatmap rows={rows} cols={cols.map((d) => ({ key: d, label: `${fmtWeekday(d)[0]}${d.slice(8)}`, title: fmtShort(d) }))} onCell={onCell}
        cell={(r, c) => { const g = grid[r.key][c.key]; return { util: g.util, capacity: g.capacity, text: g.capacity ? `${Math.round(g.util * 100)}` : g.leave ? 'L' : '—', title: `${r.label} · ${fmtShort(c.key)}: ${g.hours.toFixed(1)} h of ${g.capacity} h${g.leave ? ' (on leave)' : ''}` } }} />
      <div className="row tiny faint mt-s" style={{ gap: 14 }}><span>% of daily capacity booked by open tasks</span><span>L = approved leave</span><span style={{ color: 'var(--bad)' }}>red = over capacity</span></div>
    </div>
  )
}
export function AnomalyList({ items, onOpen, max = 6 }) {
  if (!items.length) return <div className="empty small">No anomalies flagged.</div>
  return (
    <div className="col gap-s">
      {items.slice(0, max).map((a) => (
        <div key={a.id} className="list-item click" style={{ alignItems: 'flex-start' }} onClick={() => onOpen?.(a)}>
          <ShieldAlert size={16} style={{ color: a.severity === 'high' ? 'var(--bad)' : a.severity === 'medium' ? 'var(--warn)' : 'var(--text-3)', marginTop: 2, flex: 'none' }} />
          <div className="grow"><b className="small">{a.title}</b><div className="tiny muted">{a.entityName ? `${a.entityName} · ` : ''}{a.rule} · {a.confidence}</div></div>
          <span className="num small">{inrP(a.amount)}</span>
        </div>
      ))}
    </div>
  )
}
export const Person = ({ id, sub }) => { const { db } = useDb(); const n = userName(db, id); return <span className="row gap-s"><Avatar name={n} size={22} /><span className="small">{n}{sub && <span className="tiny muted" style={{ display: 'block' }}>{sub}</span>}</span></span> }
