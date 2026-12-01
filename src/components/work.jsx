import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ShieldAlert } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../store/hooks.js'
import { TASK_STATUS, availableActions, canApproveTask, riskOf, levelLabel, progressOf, isOpen } from '../domain/tasks.js'
import { can, LEVELS } from '../domain/rbac.js'
import { workload, nextWorkingDays, onLeave } from '../domain/people.js'
import { entityName, userName } from '../state/selectors.js'
import { fmtShort } from '../lib/dates.js'
import { inrP, pct } from '../lib/format.js'
import { Chip, DueChip, Avatar, Button, Modal, Field } from './ui.jsx'
import { Ring, Bar } from './viz.jsx'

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
  const api = useApi(); const run = useRun(); const { user } = useSession()
  const [pending, setPending] = useState(null)

  const submitPending = () => {
    if (!pending || !pending.text.trim()) return
    const { task, a, targetCol, text } = pending
    let ok
    if (a?.needsClientApproval) {
      ok = run(() => api.work.recordClientApproval(task.id, { approved: true, evidence: text }), `Client approval recorded — ${task.title}`)
    } else if (targetCol) {
      const msg = targetCol === 'blocked' ? `${task.title} marked blocked` : targetCol === 'changes_requested' ? `Changes requested — ${task.title}` : `${task.title} — ${TASK_STATUS[targetCol]?.label || targetCol}`
      ok = run(() => api.work.moveStatus(task.id, targetCol, a?.needsAck ? { ackRef: text } : { comment: text }), msg)
    } else {
      ok = run(() => api.work.transition(task.id, a.key, a.needsAck ? { ackRef: text } : { comment: text }), `${a.label} — done`)
    }
    if (ok !== undefined) setPending(null)
  }

  const act = (task, a) => {
    if (a.needsComment || a.needsAck || a.needsClientApproval) { setPending({ task, a, text: '' }); return }
    if (a.key === 'approve_all') {
      const next = run(() => api.work.approveTask(task.id), (res) => {
        if (res === 'ready_for_review') {
          const nextLvl = task.chain?.[Math.min((task.chain?.length || 1) - 1, (task.level || 0) + 1)]
          return `Approved — forwarded to ${LEVELS[nextLvl]?.label || 'next review'}`
        }
        return `Approved — ${task.title}`
      })
      return next
    }
    return run(() => api.work.transition(task.id, a.key), `${a.label} — ${task.title}`)
  }

  const moveTo = (task, targetCol) => {
    if (!task) return
    if (task.status === targetCol || (targetCol === 'filed' && ['filed', 'completed'].includes(task.status))) return
    if (['filed', 'completed', 'archived'].includes(task.status)) { run(() => { throw new Error('Finished work is locked') }); return }
    if (targetCol === 'blocked') {
      if (!(task.assigneeId === user.id || can(user, 'tasks.assign') || (task.status === 'ready_for_review' && (can(user, 'tasks.review') || can(user, 'tasks.approve'))))) {
        run(() => { throw new Error('Only the assignee or a manager can mark this blocked') }); return
      }
      setPending({ task, targetCol, a: { label: 'Mark blocked', needsComment: true }, text: '' }); return
    }
    if (targetCol === 'changes_requested') {
      if (!((task.status === 'ready_for_review' || (task.status === 'approved' && can(user, 'tasks.approve'))) && (can(user, 'tasks.review') || can(user, 'tasks.approve')) && task.assigneeId !== user.id)) {
        run(() => { throw new Error(task.assigneeId === user.id ? 'Maker-checker: you prepared this work' : 'Only a reviewer can request changes on tasks in review') }); return
      }
      setPending({ task, targetCol, a: { label: 'Request changes', needsComment: true }, text: '' }); return
    }
    if (targetCol === 'filed') {
      if (task.status !== 'approved') { run(() => { throw new Error('Approve the task before marking it filed or completed') }); return }
      if (!(task.assigneeId === user.id || can(user, 'tasks.file'))) { run(() => { throw new Error('Your role cannot record filing') }); return }
      if (task.clientApproval === 'pending') { run(() => { throw new Error('Client OTP approval is still pending — record client approval first') }); return }
      if (task.statutory) { setPending({ task, targetCol, a: { label: 'Record filing', needsAck: true }, text: '' }); return }
    }
    run(() => api.work.moveStatus(task.id, targetCol), (res) => {
      if (targetCol === 'approved' && res === 'ready_for_review') return 'Review level approved — awaiting final CA approval'
      return `${task.title} → ${TASK_STATUS[res]?.label || res}`
    })
  }

  const dialog = pending && (
    <Modal title={`${pending.a.label} — ${pending.task.title}`} onClose={() => setPending(null)} center footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" disabled={!pending.text.trim()} onClick={submitPending}>{pending.a.label}</Button></>}>
      <Field label={pending.a.needsClientApproval ? 'Client approval evidence (email, WhatsApp, signed note)' : pending.a.needsAck ? `${pending.task.evidenceLabel || 'Acknowledgement'} from the ${pending.task.portal || 'portal'}` : pending.targetCol === 'blocked' ? 'Blocking reason' : 'Comment (sent to the assignee)'}>
        {pending.a.needsAck || pending.a.needsClientApproval
          ? <input className={`input ${pending.a.needsAck ? 'mono' : ''}`} autoFocus value={pending.text} onChange={(e) => setPending({ ...pending, text: e.target.value })} placeholder={pending.a.needsClientApproval ? 'e.g. Email confirmation from client' : 'e.g. AA291126012345X'} />
          : <textarea className="textarea" autoFocus value={pending.text} onChange={(e) => setPending({ ...pending, text: e.target.value })} />}
      </Field>
      {pending.a.needsAck && <p className="tiny faint mt-s">Filing happens on the government portal; this records the acknowledgement as evidence and locks the work.</p>}
    </Modal>
  )
  return { act, moveTo, dialog }
}
export function TaskLine({ task, actions = true, showClient = true, showOwner = false, allowApprove = false }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const { act, dialog } = useTaskAction()
  const docs = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id))
  let acts = actions ? availableActions(task, user, { docRequests: docs }).filter((a) => !a.disabled).slice(0, 2) : []
  if (actions && allowApprove && can(user, 'tasks.approve')) {
    if (task.status === 'ready_for_review' && canApproveTask(task, user).ok) {
      acts = [{ key: 'approve_all', label: 'Approve', primary: true }, ...acts.filter((a) => a.key !== 'approve')]
    } else if (canApproveTask(task, user).ok && ['in_progress', 'waiting_client', 'blocked', 'changes_requested'].includes(task.status)) {
      acts = [...acts.slice(0, 1), { key: 'approve_all', label: 'Approve', primary: false }]
    } else if (task.status === 'approved' && task.clientApproval === 'pending' && can(user, 'tasks.file')) {
      acts = [{ key: 'client_approval', label: 'Client approval', primary: true, needsClientApproval: true }, ...acts.slice(0, 1)]
    }
  }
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
export function CapacityHeatmap({ userIds, days = 5, onCell }) {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const cols = useMemo(() => nextWorkingDays(db, today, days), [db, today, days])
  const grid = useMemo(() => workload(db, userIds, cols, today), [db, userIds, cols, today])
  const rows = useMemo(() => userIds.map((id) => {
    const u = db.users.find((x) => x.id === id)
    const hours = cols.reduce((s, d) => s + (grid[id]?.[d]?.hours || 0), 0)
    const capacity = cols.reduce((s, d) => s + (grid[id]?.[d]?.capacity || 0), 0)
    const util = capacity ? hours / capacity : (hours ? 2 : 0)
    const mine = db.tasks.filter((t) => isOpen(t) && t.assigneeId === id)
    const overdue = mine.filter((t) => t.dueDate && t.dueDate < today && t.status !== 'approved').length
    const leaveToday = onLeave(db, id, today)
    return { id, u, hours, capacity, util, open: mine.length, overdue, leaveToday }
  }).sort((a, b) => b.util - a.util), [db, userIds, cols, grid, today])

  const over = rows.filter((r) => r.util > 1).length
  const spare = rows.filter((r) => !r.leaveToday && r.util < 0.6).length
  const statusOf = (r) => {
    if (r.leaveToday && r.capacity === 0) return ['On leave', 'info']
    if (r.util > 1) return ['Overloaded', 'bad']
    if (r.util > 0.85) return ['Near full', 'warn']
    return ['Available', 'ok']
  }

  return (
    <div className="col gap-s">
      <div className="row wrap gap-s mb-s">
        <Chip tone={over ? 'bad' : 'ok'} dot>{over ? `${over} team member${over > 1 ? 's' : ''} overloaded` : 'Workload balanced'}</Chip>
        <span className="tiny muted">{spare} {spare === 1 ? 'person has' : 'people have'} spare bandwidth over the next {cols.length} working days ({fmtShort(cols[0])} – {fmtShort(cols.at(-1))})</span>
      </div>
      {rows.map((r) => {
        const [label, tone] = statusOf(r)
        return (
          <div
            key={r.id}
            className="list-item click"
            style={{ padding: '8px 10px', borderRadius: 12, background: 'var(--sunken)' }}
            onClick={() => (onCell ? onCell({ key: r.id }, { key: cols[0] }) : nav(`/work?owner=${r.id}`))}
            title={`${r.u?.name}: ${r.hours.toFixed(1)} h booked of ${r.capacity} h over ${cols.length} working days`}
          >
            <Avatar name={r.u?.name || '?'} size={30} />
            <div style={{ minWidth: 150, flex: '0 1 190px' }}>
              <b className="small ellipsis" style={{ display: 'block' }}>{r.u?.name.replace(/^CA /, '')}</b>
              <span className="tiny muted">
                {r.open} open {r.open === 1 ? 'task' : 'tasks'}
                {r.overdue > 0 ? <span style={{ color: 'var(--bad)', fontWeight: 600 }}> · {r.overdue} overdue</span> : ''}
              </span>
            </div>
            <div className="grow" style={{ minWidth: 110 }}>
              <Bar value={Math.min(1, r.util)} tone={r.util > 1 ? 'bad' : r.util > 0.85 ? 'warn' : 'ok'} height={9} />
              <div className="row sb tiny faint" style={{ marginTop: 3 }}>
                <span>{r.hours.toFixed(1)} h booked</span>
                <span>of {r.capacity} h available</span>
              </div>
            </div>
            <b className="small num" style={{ minWidth: 42, textAlign: 'right', color: r.util > 1 ? 'var(--bad)' : undefined }}>{pct(r.util)}</b>
            <Chip tone={tone} dot>{label}</Chip>
          </div>
        )
      })}
      <div className="tiny faint mt-s">Calculated from remaining hours on open tasks ÷ available working hours (Sundays, holidays and leave excluded). Click any person to open their tasks.</div>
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
