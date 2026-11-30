// Task state machine (blueprint §7): Not started → In progress → Waiting for client / Blocked →
// Ready for review → Changes requested → Approved → Filed/Completed → Archived.
// Overdue is a calculated flag, never a stored status. Filed is distinct from Completed.
import { LEVELS, can } from './rbac.js'
import { fail } from './errors.js'
import { diffDays } from '../lib/dates.js'
import { uid } from '../lib/rng.js'

export const TASK_STATUS = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'info' },
  waiting_client: { label: 'Waiting for client', tone: 'warn' },
  blocked: { label: 'Blocked', tone: 'risk' },
  ready_for_review: { label: 'Ready for review', tone: 'violet' },
  changes_requested: { label: 'Changes requested', tone: 'risk' },
  approved: { label: 'Approved', tone: 'ok' },
  filed: { label: 'Filed', tone: 'ok' },
  completed: { label: 'Completed', tone: 'ok' },
  archived: { label: 'Archived', tone: 'neutral' },
}
export const BOARD_COLUMNS = ['not_started', 'in_progress', 'waiting_client', 'ready_for_review', 'changes_requested', 'approved', 'filed']
export const KANBAN_COLUMNS = ['not_started', 'in_progress', 'waiting_client', 'blocked', 'ready_for_review', 'changes_requested', 'approved', 'filed']
export const DONE = ['filed', 'completed', 'archived']
export const isOpen = (t) => !DONE.includes(t.status)
export const isOverdue = (t, today) => isOpen(t) && !!t.dueDate && t.dueDate < today

// critical = statutory deadline within 48 hours and not yet filed (pulsing red in the UI)
export function riskOf(t, today) {
  if (!isOpen(t)) return 'done'
  const statDays = t.statutoryDue ? diffDays(t.statutoryDue, today) : null
  if (statDays != null && statDays < 0) return 'overdue'
  if (t.dueDate && t.dueDate < today) return 'late'
  if (t.statutory && statDays != null && statDays <= 2) return 'critical'
  if (t.dueDate && diffDays(t.dueDate, today) <= 2) return 'soon'
  return 'normal'
}
export const levelName = (t) => (t.status === 'ready_for_review' ? t.chain?.[t.level] : null)
export const levelLabel = (t) => LEVELS[levelName(t)]?.label || ''

const ev = (by, type, data, now) => ({ id: uid('ev'), at: now, by, type, ...data })

function docsPending(task, docRequests = []) {
  return docRequests.filter((r) => (task.docRequestIds || []).includes(r.id) && r.status !== 'accepted')
}

function canReview(task, user) {
  const lvl = task.chain?.[task.level]
  if (!lvl || !LEVELS[lvl]) return { ok: false, why: 'No review level pending' }
  if (!LEVELS[lvl].roles.includes(user.role)) return { ok: false, why: `${LEVELS[lvl].label} needs ${LEVELS[lvl].roles.join(' / ')}` }
  if (!can(user, 'tasks.review') && !can(user, 'tasks.approve')) return { ok: false, why: 'Your role cannot review work' }
  if (user.id === task.assigneeId) return { ok: false, why: 'Maker-checker: you prepared this work' }
  if ((task.approvals || []).some((a) => a.by === user.id)) return { ok: false, why: 'You already approved an earlier level' }
  return { ok: true }
}
const isAssignee = (task, user) => task.assigneeId === user.id
const canActForAssignee = (task, user) => isAssignee(task, user) || can(user, 'tasks.assign')

export function canApproveTask(task, user) {
  if (!user || !can(user, 'tasks.approve')) return { ok: false, why: 'Only managers and partners can approve tasks' }
  if (DONE.includes(task.status)) return { ok: false, why: 'Finished work cannot be approved' }
  if (task.status === 'approved') return { ok: false, why: 'Task is already approved' }
  if (user.id === task.assigneeId) return { ok: false, why: 'Maker-checker: you prepared this work' }
  if ((task.approvals || []).some((a) => a.by === user.id)) return { ok: false, why: 'You already approved an earlier level' }
  const lvl = task.status === 'ready_for_review' ? task.chain?.[task.level] : task.chain?.[0]
  if (lvl && LEVELS[lvl] && !LEVELS[lvl].roles.includes(user.role)) return { ok: false, why: `${LEVELS[lvl].label} needs ${LEVELS[lvl].roles.join(' / ')}` }
  return { ok: true }
}

export function approveTask(task, user, { comment = '', now = Date.now() } = {}) {
  const check = canApproveTask(task, user)
  if (!check.ok) fail(check.why.startsWith('Maker-checker') ? 'MAKER_CHECKER' : 'FORBIDDEN', check.why)
  const from = task.status
  if (from !== 'ready_for_review') {
    task.level = 0
    task.approvals = []
    task.blockedReason = ''
    task.status = 'ready_for_review'
    task.events.push(ev(user.id, 'status', { from, to: 'ready_for_review', comment }, now))
  }
  const chain = task.chain || []
  while (task.level < chain.length && LEVELS[chain[task.level]]?.roles.includes(user.role)) {
    const lvl = chain[task.level]
    task.approvals = [...(task.approvals || []), { level: lvl, by: user.id, at: now }]
    task.events.push(ev(user.id, 'level_approved', { level: lvl, comment }, now))
    task.level += 1
  }
  if (task.level >= chain.length) {
    if (task.clientApprovalRequired) task.clientApproval = 'pending'
    task.status = 'approved'
    const e = ev(user.id, 'status', { from: 'ready_for_review', to: 'approved', comment }, now)
    task.events.push(e)
    return e
  }
  return task.events.at(-1)
}

export function moveStatus(task, targetStatus, user, { comment = '', ackRef = '', evidenceDocId = null, now = Date.now(), docRequests = [] } = {}) {
  const from = task.status
  if (DONE.includes(from)) fail('IMMUTABLE', 'Finished work is locked')
  if (from === targetStatus || (targetStatus === 'filed' && (from === 'filed' || from === 'completed'))) fail('INVALID_TRANSITION', 'Task is already in this status')
  const pushStatus = (to, extra = {}) => { task.status = to; const e = ev(user.id, 'status', { from, to, comment, ...extra }, now); task.events.push(e); return e }
  const mine = canActForAssignee(task, user)

  switch (targetStatus) {
    case 'not_started':
      if (!mine && !(from === 'approved' && can(user, 'tasks.approve'))) fail('FORBIDDEN', 'Only the assignee or a manager can move this task back')
      if (from === 'approved' && !can(user, 'tasks.approve')) fail('FORBIDDEN', 'Only managers or partners can reopen approved work')
      task.blockedReason = ''; task.level = 0; task.approvals = []; task.clientApproval = null
      return pushStatus('not_started')
    case 'in_progress':
      if (from === 'not_started') return transition(task, 'start', user, { comment, now, docRequests })
      if (['waiting_client', 'blocked', 'changes_requested'].includes(from)) return transition(task, 'resume', user, { comment, now, docRequests })
      if (from === 'ready_for_review' && !(mine || can(user, 'tasks.review') || can(user, 'tasks.approve'))) fail('FORBIDDEN', 'Only the assignee or a reviewer can move this back to In progress')
      if (from === 'approved' && !can(user, 'tasks.approve')) fail('FORBIDDEN', 'Only managers or partners can reopen approved work')
      task.blockedReason = ''; task.level = 0; task.approvals = []; task.clientApproval = null
      return pushStatus('in_progress')
    case 'waiting_client':
      if (from === 'in_progress') return transition(task, 'wait_client', user, { comment, now, docRequests })
      if (!mine && !(from === 'ready_for_review' && (can(user, 'tasks.review') || can(user, 'tasks.approve')))) fail('FORBIDDEN', 'Only the assignee or a manager can change this status')
      if (from === 'approved' && !can(user, 'tasks.approve')) fail('FORBIDDEN', 'Only managers or partners can move approved work')
      task.blockedReason = ''; task.level = 0; task.approvals = []; task.clientApproval = null
      return pushStatus('waiting_client')
    case 'blocked':
      if (from === 'in_progress') return transition(task, 'block', user, { comment, now, docRequests })
      if (!mine && !(from === 'ready_for_review' && (can(user, 'tasks.review') || can(user, 'tasks.approve')))) fail('FORBIDDEN', 'Only the assignee or a manager can mark this blocked')
      if (from === 'approved' && !can(user, 'tasks.approve')) fail('FORBIDDEN', 'Only managers or partners can block approved work')
      if (!comment.trim()) fail('VALIDATION', 'Say what is blocking the work')
      task.blockedReason = comment; task.level = 0; task.approvals = []; task.clientApproval = null
      return pushStatus('blocked')
    case 'ready_for_review':
      if (from === 'approved') {
        if (!can(user, 'tasks.approve')) fail('FORBIDDEN', 'Only managers or partners can reopen approved work')
        task.level = 0; task.approvals = []; task.clientApproval = null
        return pushStatus('ready_for_review', { level: task.chain?.[0] })
      }
      if (!mine) fail('FORBIDDEN', 'Only the assignee or a manager can submit for review')
      task.blockedReason = ''; task.level = 0; task.approvals = []
      if (!task.chain?.length) { if (task.clientApprovalRequired) task.clientApproval = 'pending'; return pushStatus('approved') }
      return pushStatus('ready_for_review', { level: task.chain[0] })
    case 'changes_requested':
      if (from === 'ready_for_review') return transition(task, 'request_changes', user, { comment, now, docRequests })
      if (from === 'approved' && can(user, 'tasks.approve') && user.id !== task.assigneeId) {
        if (!comment.trim()) fail('VALIDATION', 'Add a comment so the assignee knows what to change')
        task.approvals = []; task.level = 0; task.clientApproval = null
        return pushStatus('changes_requested')
      }
      fail('INVALID_TRANSITION', 'Move the task to Ready for review before requesting changes')
    case 'approved':
      if (can(user, 'tasks.approve')) return approveTask(task, user, { comment, now })
      return transition(task, 'approve', user, { comment, now, docRequests })
    case 'filed':
    case 'completed':
      return transition(task, task.statutory ? 'file' : 'complete', user, { ackRef, evidenceDocId, comment, now, docRequests })
    default:
      return fail('INVALID_TRANSITION', `Unknown status ${targetStatus}`)
  }
}

// Actions the given user can see on a task, with disabled reasons (UI renders them; service re-checks).
export function availableActions(task, user, { docRequests = [] } = {}) {
  const out = []
  const add = (key, label, opts = {}) => out.push({ key, label, ...opts })
  const mine = canActForAssignee(task, user)
  const s = task.status
  if (s === 'not_started') add('start', 'Start work', { primary: true, disabled: !mine, reason: mine ? '' : 'Only the assignee can start' })
  if (s === 'in_progress') {
    const pending = docsPending(task, docRequests)
    const missing = (task.checklist || []).filter((c) => c.required && !c.done)
    const why = !mine ? 'Only the assignee can submit' : pending.length ? `${pending.length} client document(s) not yet accepted` : missing.length ? `${missing.length} required checklist item(s) open` : ''
    add('submit', task.chain?.length ? 'Submit for review' : 'Mark approved', { primary: true, disabled: !!why, reason: why })
    add('wait_client', 'Waiting for client', { disabled: !mine })
    add('block', 'Blocked', { disabled: !mine, needsComment: true })
  }
  if (['waiting_client', 'blocked', 'changes_requested'].includes(s)) add('resume', 'Resume work', { primary: true, disabled: !mine, reason: mine ? '' : 'Only the assignee can resume' })
  if (s === 'ready_for_review') {
    const r = canReview(task, user)
    add('approve', `Approve — ${levelLabel(task)}`, { primary: true, disabled: !r.ok, reason: r.why || '' })
    add('request_changes', 'Request changes', { disabled: !r.ok, reason: r.why || '', needsComment: true })
  }
  if (s === 'approved') {
    const filer = isAssignee(task, user) || can(user, 'tasks.file')
    const waitingClient = task.clientApproval === 'pending'
    const why = !filer ? 'Your role cannot record filing' : waitingClient ? 'Awaiting client OTP approval' : ''
    if (task.statutory) add('file', 'Record filing', { primary: true, disabled: !!why, reason: why, needsAck: true })
    else add('complete', 'Mark completed', { primary: true, disabled: !!why, reason: why })
  }
  if ((s === 'filed' || s === 'completed') && can(user, 'tasks.archive')) add('archive', 'Archive')
  return out
}

// Apply a transition. Mutates the task and returns the event. Throws ApiError on any rule breach.
export function transition(task, action, user, { comment = '', ackRef = '', evidenceDocId = null, now = Date.now(), docRequests = [] } = {}) {
  const from = task.status
  const pushStatus = (to, extra = {}) => { task.status = to; const e = ev(user.id, 'status', { from, to, comment, ...extra }, now); task.events.push(e); return e }
  const mine = canActForAssignee(task, user)
  switch (action) {
    case 'start':
      if (from !== 'not_started') fail('INVALID_TRANSITION', 'Task already started')
      if (!mine) fail('FORBIDDEN', 'Only the assignee can start this task')
      return pushStatus('in_progress')
    case 'resume':
      if (!['waiting_client', 'blocked', 'changes_requested'].includes(from)) fail('INVALID_TRANSITION', 'Nothing to resume')
      if (!mine) fail('FORBIDDEN', 'Only the assignee can resume this task')
      task.blockedReason = ''
      return pushStatus('in_progress')
    case 'wait_client':
      if (from !== 'in_progress') fail('INVALID_TRANSITION', 'Only in-progress work can wait for the client')
      if (!mine) fail('FORBIDDEN', 'Only the assignee can change this task')
      return pushStatus('waiting_client')
    case 'block':
      if (from !== 'in_progress') fail('INVALID_TRANSITION', 'Only in-progress work can be blocked')
      if (!mine) fail('FORBIDDEN', 'Only the assignee can change this task')
      if (!comment.trim()) fail('VALIDATION', 'Say what is blocking the work')
      task.blockedReason = comment
      return pushStatus('blocked')
    case 'submit': {
      if (from !== 'in_progress') fail('INVALID_TRANSITION', 'Only in-progress work can be submitted')
      if (!mine) fail('FORBIDDEN', 'Only the assignee can submit this task')
      const pending = docsPending(task, docRequests)
      if (pending.length) fail('VALIDATION', `${pending.length} client document(s) not yet accepted`)
      const missing = (task.checklist || []).filter((c) => c.required && !c.done)
      if (missing.length) fail('VALIDATION', `Complete required checklist items: ${missing.map((m) => m.text).join('; ')}`)
      task.level = 0; task.approvals = []
      if (!task.chain?.length) { if (task.clientApprovalRequired) task.clientApproval = 'pending'; return pushStatus('approved') }
      return pushStatus('ready_for_review', { level: task.chain[0] })
    }
    case 'approve': {
      if (from !== 'ready_for_review') fail('INVALID_TRANSITION', 'Task is not awaiting review')
      const r = canReview(task, user)
      if (!r.ok) fail(r.why.startsWith('Maker-checker') ? 'MAKER_CHECKER' : 'FORBIDDEN', r.why)
      const lvl = task.chain[task.level]
      task.approvals = [...(task.approvals || []), { level: lvl, by: user.id, at: now }]
      const e = ev(user.id, 'level_approved', { level: lvl, comment }, now)
      task.events.push(e)
      if (task.level + 1 < task.chain.length) { task.level += 1; return e }
      if (task.clientApprovalRequired) task.clientApproval = 'pending'
      return pushStatus('approved')
    }
    case 'request_changes': {
      if (from !== 'ready_for_review') fail('INVALID_TRANSITION', 'Task is not awaiting review')
      const r = canReview(task, user)
      if (!r.ok) fail(r.why.startsWith('Maker-checker') ? 'MAKER_CHECKER' : 'FORBIDDEN', r.why)
      if (!comment.trim()) fail('VALIDATION', 'Add a comment so the assignee knows what to change')
      task.approvals = []; task.level = 0
      return pushStatus('changes_requested', { level: task.chain[task.level] })
    }
    case 'file':
    case 'complete': {
      if (from !== 'approved') fail('INVALID_TRANSITION', 'Only approved work can be filed or completed')
      if (!(isAssignee(task, user) || can(user, 'tasks.file'))) fail('FORBIDDEN', 'Your role cannot record filing')
      if (task.clientApproval === 'pending') fail('VALIDATION', 'Client approval (OTP) is still pending')
      if (action === 'file') {
        if (!task.statutory) fail('VALIDATION', 'Non-statutory work is completed, not filed')
        if (!ackRef.trim()) fail('VALIDATION', `Enter the ${task.evidenceLabel || 'acknowledgement'} reference`)
        task.ackRef = ackRef.trim(); task.filedAt = now; task.filedBy = user.id; task.evidenceDocId = evidenceDocId
        return pushStatus('filed', { ackRef: task.ackRef })
      }
      task.completedAt = now
      return pushStatus('completed')
    }
    case 'archive':
      if (!['filed', 'completed'].includes(from)) fail('INVALID_TRANSITION', 'Only finished work can be archived')
      if (!can(user, 'tasks.archive')) fail('FORBIDDEN', 'Your role cannot archive tasks')
      return pushStatus('archived')
    default:
      return fail('INVALID_TRANSITION', `Unknown action ${action}`)
  }
}

export function recordClientApproval(task, { approved, by, now = Date.now(), note = '' }) {
  if (task.clientApproval !== 'pending') fail('INVALID_TRANSITION', 'No client approval pending')
  task.clientApproval = approved ? 'approved' : 'rejected'
  const e = ev(by, 'client_approval', { approved, comment: note }, now)
  task.events.push(e)
  if (!approved) { task.status = 'changes_requested'; task.approvals = []; task.level = 0 }
  return e
}

export function reassign(task, toUserId, byUser, { now = Date.now(), reason = '' } = {}) {
  if (task.assigneeId === toUserId) return null
  const e = ev(byUser.id, 'assign', { from: task.assigneeId, to: toUserId, comment: reason }, now)
  task.assigneeId = toUserId
  task.events.push(e)
  return e
}

export const progressOf = (t) => {
  const order = { not_started: 0, in_progress: 0.3, waiting_client: 0.35, blocked: 0.3, changes_requested: 0.45, ready_for_review: 0.6, approved: 0.85, filed: 1, completed: 1, archived: 1 }
  let p = order[t.status] ?? 0
  if (t.status === 'ready_for_review' && t.chain?.length) p = 0.6 + 0.25 * (t.level / t.chain.length)
  return p
}
