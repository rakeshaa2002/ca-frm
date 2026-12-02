import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Plus, Pencil, Trash2, CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, IconButton, Seg, FilterChips, Updated, Modal, Field, Empty, Confirm } from '../../components/ui.jsx'
import { TaskLine, CapacityHeatmap, useTaskAction } from '../../components/work.jsx'
import { AllocationBoard } from '../home/ManagerDesk.jsx'
import { visibleTasks, todayBuckets, BUCKETS, approvalsFor, entityName, userName, workYear, workState } from '../../state/selectors.js'
import { WorkBoxes, WorkProgress, NextActions } from './WorkSummary.jsx'
import { KANBAN_COLUMNS, TASK_STATUS, canApproveTask, isOpen } from '../../domain/tasks.js'
import { can, teamOf, visibleEntityIds, LEVELS } from '../../domain/rbac.js'
import { TEMPLATES } from '../../data/templates.js'
import { fmtShort, fmtDmy, isoOfMs, addDays } from '../../lib/dates.js'

const PRIORITY_META = {
  high: { label: 'HIGH', tone: 'bad' },
  medium: { label: 'MEDIUM', tone: 'warn' },
  normal: { label: 'MEDIUM', tone: 'warn' },
  low: { label: 'LOW', tone: 'neutral' },
}

const fileReceivedOn = (t, docRequests) => {
  if (t.fileReceivedOn) return t.fileReceivedOn
  const ms = docRequests.filter((r) => t.docRequestIds?.includes(r.id)).map((r) => r.uploadedAt || r.acceptedAt || 0).filter(Boolean).sort((a, b) => b - a)[0]
  return ms ? isoOfMs(ms) : null
}

const allocatedOn = (t) => {
  if (t.allocatedOn) return t.allocatedOn
  const assignEv = [...(t.events || [])].reverse().find((e) => e.type === 'assign')
  const ms = assignEv?.at || t.createdAt
  return ms ? isoOfMs(ms) : null
}

const completedOn = (t) => {
  if (t.completedOn) return t.completedOn
  const ms = t.filedAt || t.completedAt
  return ms ? isoOfMs(ms) : null
}

function NewTask({ onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const today = useToday(); const nav = useNavigate()
  const ents = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id))
  const [f, setF] = useState({ entityId: ents[0]?.id, templateId: 'notice_reply', title: '', priority: 'medium', dueDate: addDays(today, 5), fileReceivedOn: '', allocatedOn: today, assigneeId: '' })
  const staff = db.users.filter((u) => u.billRate > 0 && u.active !== false)
  return (
    <Modal title="New task" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.work.create(f), 'Task created'); if (id) { onClose(); nav(`/work/task/${id}`) } }}>Create</Button></>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{ents.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Template"><select className="select" value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.name}</option>)}</select></Field>
        <Field label="Task title" className="span2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={TEMPLATES[f.templateId].name} /></Field>
        <Field label="Assignee"><select className="select" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">Engagement preparer</option>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Priority"><select className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field>
        <Field label="Target date"><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="File received"><input type="date" className="input" value={f.fileReceivedOn} onChange={(e) => setF({ ...f, fileReceivedOn: e.target.value })} /></Field>
        <Field label="Allocated on"><input type="date" className="input" value={f.allocatedOn} onChange={(e) => setF({ ...f, allocatedOn: e.target.value })} /></Field>
      </div>
      <p className="tiny faint mt">Review chain from template: {TEMPLATES[f.templateId].chain.map((l) => LEVELS[l].label).join(' → ') || 'none'}</p>
    </Modal>
  )
}

function EditTask({ task, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const staff = db.users.filter((u) => u.billRate > 0 && u.active !== false)
  const canAssign = can(user, 'tasks.assign')
  const locked = ['filed', 'completed', 'archived'].includes(task.status)
  const [f, setF] = useState({
    title: task.title,
    assigneeId: task.assigneeId || '',
    priority: task.priority === 'normal' ? 'medium' : (task.priority || 'medium'),
    status: task.status,
    dueDate: task.statutoryDue || task.dueDate || '',
    fileReceivedOn: fileReceivedOn(task, db.docRequests) || '',
    allocatedOn: allocatedOn(task) || '',
    completedOn: completedOn(task) || '',
    comment: '',
    ackRef: task.ackRef || '',
  })
  const needsComment = f.status !== task.status && ['blocked', 'changes_requested'].includes(f.status)
  const needsAck = f.status !== task.status && f.status === 'filed' && task.statutory
  const stageOptions = ['not_started', 'in_progress', 'waiting_client', 'blocked', 'ready_for_review', 'changes_requested', 'approved', ...(task.statutory ? ['filed'] : ['completed'])]
  const save = () => {
    const patch = {
      title: f.title,
      priority: f.priority,
      dueDate: f.dueDate,
      fileReceivedOn: f.fileReceivedOn || null,
      allocatedOn: f.allocatedOn || null,
      completedOn: f.completedOn || null,
      ...(canAssign ? { assigneeId: f.assigneeId } : {}),
      ...(!locked && f.status !== task.status ? { status: f.status, comment: f.comment, ackRef: f.ackRef } : {}),
    }
    if (run(() => api.work.update(task.id, patch), 'Task updated') !== undefined) onClose()
  }
  return (
    <Modal title={`Edit task — ${entityName(db, task.entityId)}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.title.trim() || (needsComment && !f.comment.trim()) || (needsAck && !f.ackRef.trim())} onClick={save}>Save changes</Button></>}>
      <div className="form-grid">
        <Field label="Task title" className="span2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Assignee"><select className="select" value={f.assigneeId} disabled={!canAssign} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Priority"><select className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field>
        <Field label="Stage"><select className="select" value={f.status} disabled={locked} onChange={(e) => setF({ ...f, status: e.target.value })}>{stageOptions.map((s) => <option key={s} value={s}>{TASK_STATUS[s]?.label || s}</option>)}</select></Field>
        <Field label="Target date"><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="File received"><input type="date" className="input" value={f.fileReceivedOn} onChange={(e) => setF({ ...f, fileReceivedOn: e.target.value })} /></Field>
        <Field label="Allocated on"><input type="date" className="input" value={f.allocatedOn} onChange={(e) => setF({ ...f, allocatedOn: e.target.value })} /></Field>
        <Field label="Completed on"><input type="date" className="input" value={f.completedOn} onChange={(e) => setF({ ...f, completedOn: e.target.value })} /></Field>
        {needsComment && <Field label={f.status === 'blocked' ? 'Blocking reason' : 'Review comment'} className="span2"><input className="input" value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} /></Field>}
        {needsAck && <Field label={`${task.evidenceLabel || 'Acknowledgement'} reference`} className="span2"><input className="input mono" value={f.ackRef} onChange={(e) => setF({ ...f, ackRef: e.target.value })} placeholder="e.g. AA291126012345X" /></Field>}
      </div>
    </Modal>
  )
}

function TasksTable({ rows, isApprover, title = 'All work' }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const api = useApi(); const run = useRun()
  const { act, dialog } = useTaskAction()
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [more, setMore] = useState(false)
  const PAGE_SIZE = 25
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  useEffect(() => { if (page > pages) setPage(1) }, [page, pages])
  const offset = (page - 1) * PAGE_SIZE
  const slice = rows.slice(offset, offset + PAGE_SIZE)
  const canDelete = can(user, 'tasks.assign')
  const stageMeta = (t) => {
    if (t.status === 'ready_for_review') return { label: LEVELS[t.chain?.[t.level]]?.label || 'Ready for review', tone: 'violet' }
    if (t.status === 'approved' && t.clientApproval === 'pending') return { label: 'Client OTP', tone: 'warn' }
    return TASK_STATUS[t.status] || { label: t.status, tone: 'neutral' }
  }
  return (
    <Tile pad={false}>
      <div className="row sb wrap" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
        <div className="row gap-s">
          <b style={{ fontSize: 15 }}>{title} ({rows.length})</b>
          {pages > 1 && <span className="small muted">showing {offset + 1}–{offset + slice.length}</span>}
        </div>
        <span className="grow" />
        <label className="row small muted"><input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} />More columns</label>
        {pages > 1 && (
          <div className="row gap-s">
            <IconButton icon={ChevronLeft} label="Previous page" className="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} />
            <span className="small muted">{page} / {pages}</span>
            <IconButton icon={ChevronRight} label="Next page" className="sm" disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))} />
          </div>
        )}
      </div>
      {!slice.length ? <Empty title="No tasks match these filters" /> : (
        <div className="table-wrap">
          <table className="table dense work-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Period</th>
                <th>Due date</th>
                <th>Assigned</th>
                <th>Status</th>
                {more && <><th>Priority</th><th>File received</th><th>Allocated on</th><th>Completed on</th></>}
                <th className="right" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {slice.map((t) => {
                const client = entityName(db, t.entityId)
                const assignee = userName(db, t.assigneeId)
                const pm = PRIORITY_META[t.priority] || PRIORITY_META.normal
                const st = stageMeta(t)
                const late = workState(t, today) === 'overdue'
                const canEdit = can(user, 'tasks.assign') || t.assigneeId === user.id
                const canQuickApprove = isApprover && canApproveTask(t, user).ok && (t.status === 'ready_for_review' || ['in_progress', 'waiting_client', 'blocked', 'changes_requested'].includes(t.status))
                const canClientApprove = isApprover && t.status === 'approved' && t.clientApproval === 'pending' && can(user, 'tasks.file')
                return (
                  <tr key={t.id} className="click" onClick={() => nav(`/work/task/${t.id}`)}>
                    <td className="small"><b>{t.title}</b><div className="tiny muted">{client}</div></td>
                    <td className="small">{t.period || '—'}</td>
                    <td className="small nowrap"><span style={{ color: late ? 'var(--bad)' : undefined, fontWeight: late ? 600 : undefined }}>{fmtDmy(t.dueDate)}</span>{t.statutoryDue && t.statutoryDue !== t.dueDate && <div className="tiny muted">Legal date {fmtShort(t.statutoryDue)}</div>}</td>
                    <td className="small">{t.assigneeId ? assignee : <Chip tone="bad">Unassigned</Chip>}</td>
                    <td><span className="row wrap" style={{ gap: 4 }}>{late && <Chip tone="bad" dot>Overdue</Chip>}<Chip tone={st.tone}>{st.label}</Chip></span></td>
                    {more && <><td><Chip tone={pm.tone}>{pm.label}</Chip></td><td className="num small muted">{fmtDmy(fileReceivedOn(t, db.docRequests))}</td><td className="num small muted">{fmtDmy(allocatedOn(t))}</td><td className="num small muted">{fmtDmy(completedOn(t))}</td></>}
                    <td className="right nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 0 }}>
                        {canQuickApprove && <IconButton icon={CheckCircle2} size={15} className="sm" label="Approve task" style={{ color: 'var(--ok)' }} onClick={() => act(t, { key: 'approve_all', label: 'Approve' })} />}
                        {canClientApprove && <Button size="xs" variant="primary" onClick={() => act(t, { key: 'client_approval', label: 'Client approval', needsClientApproval: true })}>Client approval</Button>}
                        {canEdit && <IconButton icon={Pencil} size={15} className="sm" label="Edit task" onClick={() => setEditing(t)} />}
                        {canDelete && <IconButton icon={Trash2} size={15} className="sm" label="Delete task" onClick={() => setDeleting(t)} />}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EditTask task={editing} onClose={() => setEditing(null)} />}
      {deleting && <Confirm title={`Delete "${deleting.title}"?`} body="This removes the task from Tasks Management and is recorded in the audit log." confirmLabel="Delete" tone="danger" onClose={() => setDeleting(null)} onConfirm={() => { run(() => api.work.remove(deleting.id), 'Task deleted'); setDeleting(null) }} />}
      {dialog}
    </Tile>
  )
}

function KanbanBoard({ tasks }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const { act, moveTo, dialog } = useTaskAction()
  const [drag, setDrag] = useState(null); const [over, setOver] = useState(null)
  const canApprove = can(user, 'tasks.approve')
  const cols = KANBAN_COLUMNS
  return (
    <>
      <div className="board">
        {cols.map((col) => {
          const list = tasks.filter((t) => (col === 'filed' ? ['filed', 'completed'].includes(t.status) : t.status === col))
          const meta = TASK_STATUS[col]
          return (
            <div key={col} className={`lane ${over === col ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); if (over !== col) setOver(col) }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null) }}
              onDrop={(e) => {
                e.preventDefault()
                const id = drag || e.dataTransfer?.getData('text/plain')
                setOver(null); setDrag(null)
                const t = tasks.find((x) => x.id === id)
                if (t) moveTo(t, col)
              }}>
              <div className="lane-h">
                <Chip tone={meta.tone} dot>{col === 'filed' ? 'Filed / Done' : meta.label}</Chip>
                <span className="tiny muted">{list.length}</span>
              </div>
              {!list.length && <div className="lane-empty tiny faint">Drop task here</div>}
              {list.slice(0, 40).map((t) => {
                const locked = ['filed', 'completed', 'archived'].includes(t.status)
                const doneCount = (t.checklist || []).filter((c) => c.done).length
                const totalCount = (t.checklist || []).length
                const canQuickApprove = canApprove && t.status === 'ready_for_review' && canApproveTask(t, user).ok
                const canClientApprove = canApprove && t.status === 'approved' && t.clientApproval === 'pending' && can(user, 'tasks.file')
                return (
                  <div key={t.id} className={`card ${drag === t.id ? 'dragging' : ''}`} draggable={!locked}
                    onDragStart={(e) => { setDrag(t.id); e.dataTransfer?.setData('text/plain', t.id) }}
                    onDragEnd={() => { setDrag(null); setOver(null) }}
                    onClick={() => nav(`/work/task/${t.id}`)}>
                    <div className="row sb gap-s" style={{ alignItems: 'flex-start' }}>
                      <b className="small ellipsis grow">{t.title}</b>
                      {t.priority === 'high' && <Chip tone="bad">High</Chip>}
                    </div>
                    <div className="tiny muted ellipsis">{entityName(db, t.entityId)} · {userName(db, t.assigneeId).replace(/^CA /, '')}</div>
                    {t.status === 'blocked' && t.blockedReason && <div className="tiny mt-s" style={{ color: 'var(--risk)' }}>{t.blockedReason}</div>}
                    <div className="row sb mt-s gap-s">
                      {t.status === 'ready_for_review' ? <Chip tone="violet">{LEVELS[t.chain[t.level]]?.label}</Chip>
                        : t.status === 'approved' && t.clientApproval === 'pending' ? <Chip tone="warn" dot>Client OTP</Chip>
                        : totalCount > 0 ? <span className="tiny faint">{doneCount}/{totalCount} ✓</span> : <span />}
                      <span className="tiny" style={{ color: t.dueDate < today && isOpen(t) ? 'var(--bad)' : 'var(--text-3)' }}>{fmtShort(t.statutoryDue || t.dueDate)}</span>
                    </div>
                    {(canQuickApprove || canClientApprove) && (
                      <div className="row gap-s mt-s" onClick={(e) => e.stopPropagation()}>
                        {canQuickApprove && (
                          <>
                            <Button size="xs" variant="primary" onClick={() => act(t, { key: 'approve_all', label: 'Approve' })}>Approve</Button>
                            <Button size="xs" onClick={() => act(t, { key: 'request_changes', label: 'Changes', needsComment: true })}>Changes</Button>
                          </>
                        )}
                        {canClientApprove && (
                          <Button size="xs" variant="primary" onClick={() => act(t, { key: 'client_approval', label: 'Client approval', needsClientApproval: true })}>Client approval</Button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      <p className="tiny faint mt-s">Drag and drop any task card between columns to update its status. Maker-checker and filing rules apply automatically.</p>
      {dialog}
    </>
  )
}

export default function Work() {
  const { view = 'list' } = useParams()
  const [sp, setSp] = useSearchParams()
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [creating, setCreating] = useState(false)
  const all = useMemo(() => visibleTasks(db, user), [db, user])
  const scope = sp.get('scope') || (can(user, 'tasks.view_all') ? 'firm' : can(user, 'tasks.view_team') ? 'team' : 'me')
  const team = teamOf(db, user).map((u) => u.id)
  const filters = { scope, bucket: sp.get('bucket'), status: sp.get('status'), owner: sp.get('owner') && userName(db, sp.get('owner')), entity: sp.get('entity') && entityName(db, sp.get('entity')), q: sp.get('q') }
  const scoped = all.filter((t) => scope === 'firm' ? true : scope === 'team' ? team.includes(t.assigneeId) : t.assigneeId === user.id || Object.values(t.reviewers).includes(user.id))
  const buckets = todayBuckets(scoped, today)
  let baseRows = scoped
  if (filters.bucket === 'critical') baseRows = buckets.critical
  else if (filters.bucket) baseRows = buckets[filters.bucket] || baseRows
  // "overdue" is not a task status: links such as /work?status=overdue mean the Overdue box
  const status = sp.get('status') === 'overdue' ? null : sp.get('status')
  if (status) baseRows = baseRows.filter((t) => t.status === status)
  const search = (sp.get('q') || '').toLowerCase()
  const matches = (t) => (!sp.get('owner') || t.assigneeId === sp.get('owner')) && (!sp.get('entity') || t.entityId === sp.get('entity')) && (!search || `${t.title} ${entityName(db, t.entityId)}`.toLowerCase().includes(search))
  baseRows = baseRows.filter(matches)
  const showDone = sp.get('done') === '1'
  const work = workYear(scoped.filter(matches), today)
  // a link to one person's or one client's work means their open work, until a box is picked
  const state = filters.bucket || status ? null : sp.get('state') || (sp.get('status') === 'overdue' ? 'overdue' : (sp.get('owner') || sp.get('entity')) && !showDone ? 'open' : 'all')
  const rows = [...(showDone || status ? baseRows : baseRows.filter((t) => !['filed', 'completed', 'archived'].includes(t.status)))].sort((a, b) => (a.statutoryDue || a.dueDate).localeCompare(b.statutoryDue || b.dueDate))
  const kanbanRows = [...(showDone ? baseRows : baseRows.filter((t) => t.status !== 'archived'))].sort((a, b) => (a.statutoryDue || a.dueDate).localeCompare(b.statutoryDue || b.dueDate))
  const listRows = state ? work.rows.filter((r) => state === 'all' || (state === 'open' ? r.state !== 'completed' : r.state === state)).map((r) => r.task) : rows
  const pickState = (v) => { const n = new URLSearchParams(sp); for (const k of ['bucket', 'status', 'done']) n.delete(k); n.set('state', v); setSp(n) }
  const setParam = (k, v) => { const n = new URLSearchParams(sp); if (v == null || v === '') n.delete(k); else n.set(k, v); setSp(n) }

  const isApprover = can(user, 'tasks.approve')
  const isReviewer = can(user, 'tasks.review')
  const approvals = approvalsFor(db, user)
  const approvableTasks = useMemo(() => all.filter((t) => t.status === 'ready_for_review' && canApproveTask(t, user).ok).sort((a, b) => (a.statutoryDue || a.dueDate).localeCompare(b.statutoryDue || b.dueDate)), [all, user])
  const clientApprovalTasks = useMemo(() => isApprover && can(user, 'tasks.file') ? all.filter((t) => t.status === 'approved' && t.clientApproval === 'pending') : [], [all, isApprover, user])
  const otherApprovals = approvals.filter((a) => a.kind !== 'task')
  const approvalCount = isApprover ? approvableTasks.length + clientApprovalTasks.length + otherApprovals.length : approvals.length

  const VIEWS = [
    ['list', 'Tasks'],
    ['kanban', 'Kanban'],
    ...(can(user, 'tasks.assign') ? [['board', 'Team board']] : []),
    ...((isApprover || isReviewer) ? [['review', `${isApprover ? 'Approvals' : 'Review queue'} (${approvalCount})`]] : []),
  ]
  const qs = sp.toString() ? `?${sp}` : ''
  const scopeSeg = <Seg value={scope} onChange={(v) => setParam('scope', v)} options={[['me', 'Mine'], ...(can(user, 'tasks.view_team') || can(user, 'tasks.view_all') ? [['team', 'My team']] : []), ...(can(user, 'tasks.view_all') ? [['firm', 'Whole firm']] : [])]} />
  const searchBox = <input className="input" style={{ maxWidth: 220 }} placeholder="Filter tasks…" aria-label="Filter tasks" value={sp.get('q') || ''} onChange={(e) => setParam('q', e.target.value)} />
  const chips = <FilterChips filters={{ ...(view === 'list' && state === 'open' ? { show: 'open work' } : {}), bucket: filters.bucket && (BUCKETS.find(([k]) => k === filters.bucket)?.[1] || filters.bucket), status: status && (TASK_STATUS[status]?.label || status), owner: filters.owner, client: filters.entity }} onClear={(k) => (k === 'show' ? pickState('all') : setParam(k === 'client' ? 'entity' : k, null))} />
  const setBucket = (v) => { const n = new URLSearchParams(sp); for (const k of ['state', 'status']) n.delete(k); if (v) n.set('bucket', v); else n.delete('bucket'); setSp(n) }
  const listToolbar = (
    <>
      <div className="row wrap mb">
        {scopeSeg}
        {searchBox}
        <select className="select" style={{ width: 'auto' }} aria-label="More filters" value={filters.bucket || ''} onChange={(e) => setBucket(e.target.value)}>
          <option value="">More filters</option>
          {BUCKETS.filter(([k]) => k !== 'overdue').map(([k, l]) => <option key={k} value={k}>{l} ({buckets[k].length})</option>)}
          {['overdue', 'critical'].includes(filters.bucket) && <option value={filters.bucket}>{filters.bucket === 'overdue' ? 'Overdue' : 'Critical filings'}</option>}
        </select>
        <div className="grow" /><Updated />
      </div>
      {chips}
    </>
  )
  const toolbar = (
    <>
      <div className="row wrap mb">
        {scopeSeg}
        {BUCKETS.map(([k, l, tone]) => <button key={k} className={`chip t-${filters.bucket === k ? tone : 'neutral'}`} style={{ border: 0 }} onClick={() => setParam('bucket', filters.bucket === k ? null : k)}>{l} · {buckets[k].length}</button>)}
        {searchBox}
        <label className="row small muted"><input type="checkbox" checked={showDone} onChange={(e) => setParam('done', e.target.checked ? '1' : null)} />{view === 'kanban' ? 'Show archived' : 'Show finished'}</label>
        <div className="grow" /><Updated />
      </div>
      {chips}
    </>
  )
  return (
    <>
      <PageHeader title="Tasks Management" subtitle="Every engagement becomes tasks with checklists, SOPs and a review chain." actions={<>{can(user, 'tasks.assign') && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New task</Button>}</>} />
      <div className="tabs">{VIEWS.map(([v, l]) => <button key={v} className={view === v ? 'on' : ''} onClick={() => nav(v === 'list' ? `/work${qs}` : `/work/${v}${(v === 'kanban' || v === 'board') ? qs : ''}`)}>{l}</button>)}</div>
      <div className="page-enter" key={view}>
      {view === 'list' && (
        <>
          <WorkBoxes w={work} state={state} onPick={pickState} />
          {listToolbar}
          <div className="cw-split">
            <TasksTable key={`${state}|${filters.bucket}|${status}|${scope}`} rows={listRows} isApprover={isApprover} title={{ overdue: 'Overdue work', inprocess: 'Work in process', completed: 'Completed work', open: 'Open work' }[state] || (state ? 'All work' : 'Filtered work')} />
            <div className="col gap-l"><WorkProgress w={work} /><NextActions db={db} w={work} /></div>
          </div>
        </>
      )}
      {view === 'kanban' && (
        <>
          {toolbar}
          <div className="mt-s"><KanbanBoard tasks={kanbanRows} /></div>
        </>
      )}
      {view === 'board' && (
        <div className="col gap-l">
          {(can(user, 'tasks.assign')) && <Tile title="Team workload — next 5 working days"><CapacityHeatmap userIds={teamOf(db, user).filter((u) => u.billRate > 0 && u.active !== false).map((u) => u.id)} /></Tile>}
          {can(user, 'tasks.assign') && <Tile title="Allocation — drag tasks between people"><AllocationBoard members={teamOf(db, user).filter((u) => u.billRate > 0 && u.active !== false && u.role !== 'partner')} /></Tile>}
          <Tile title="Kanban status board"><KanbanBoard tasks={scoped.filter((t) => t.status !== 'archived')} /></Tile>
        </div>
      )}
      {view === 'review' && (
        <div className="col gap-l">
          {isApprover ? (
            <>
              <Tile title={`Task approvals · ${approvableTasks.length}`} action={<span className="tiny faint">Maker-checker enforced — you cannot approve work you prepared</span>}>
                {!approvableTasks.length && <Empty title="No tasks awaiting your approval" />}
                {approvableTasks.map((t) => <TaskLine key={t.id} task={t} showOwner allowApprove />)}
              </Tile>
              {clientApprovalTasks.length > 0 && (
                <Tile title={`Awaiting client OTP approval · ${clientApprovalTasks.length}`} action={<span className="tiny faint">Record offline confirmation or wait for client portal OTP</span>}>
                  {clientApprovalTasks.map((t) => <TaskLine key={t.id} task={t} showOwner allowApprove />)}
                </Tile>
              )}
              {otherApprovals.length > 0 && (
                <Tile title={`Other pending approvals · ${otherApprovals.length}`}>
                  {otherApprovals.map((a) => <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="info">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> <span className="muted">· {a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}
                </Tile>
              )}
            </>
          ) : (
            <Tile title="Waiting for your review" action={<span className="tiny faint">Designated reviewers first; maker cannot approve own work</span>}>
              {!approvals.length && <Empty title="Nothing waiting for you" />}
              {approvals.map((a) => a.kind === 'task' ? <TaskLine key={a.id} task={db.tasks.find((t) => t.id === a.id)} showOwner /> : <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="info">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> <span className="muted">· {a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}
            </Tile>
          )}
        </div>
      )}
      </div>
      {creating && <NewTask onClose={() => setCreating(false)} />}
    </>
  )
}
