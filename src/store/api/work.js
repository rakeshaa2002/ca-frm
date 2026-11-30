// Tasks & compliance (blueprint §7, §15 POST /api/tasks/{id}/transition, §18 "Approval workflow").
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can, LEVELS } from '../../domain/rbac.js'
import { transition as applyTransition, approveTask as applyApproveTask, moveStatus as applyMoveStatus, recordClientApproval, reassign as doReassign } from '../../domain/tasks.js'
import { assignmentWarnings } from '../../domain/people.js'
import { OPEN_REQ } from '../../domain/documents.js'
import { invoiceTotals, SAC } from '../../domain/billing.js'
import { addDays } from '../../lib/dates.js'
import { uid } from '../../lib/rng.js'
import { TEMPLATES } from '../../data/templates.js'
import { newTask } from './helpers.js'

export function workApi(ctx) {
  const { tx, done, now, today, notify, comm, db } = ctx
  const getTask = (d, id) => d.tasks.find((t) => t.id === id) || fail('NOT_FOUND', 'Task not found')
  const ent = (d, id) => d.entities.find((e) => e.id === id)
  const nameOf = (d, id) => d.users.find((u) => u.id === id)?.name || id

  function afterTransition(d, t, u, action) {
    const e = ent(d, t.entityId)
    if (t.status === 'ready_for_review') {
      const lvl = t.chain[t.level]; const rid = t.reviewers?.[lvl]
      notify(d, rid, { type: 'review', title: `${LEVELS[lvl].label}: ${t.title}`, body: `${e.tradeName} · ${action === 'approve' ? `previous level approved by ${u.name}` : `submitted by ${u.name}`}`, link: `/work/task/${t.id}` })
    }
    if (action === 'request_changes') notify(d, t.assigneeId, { type: 'changes', title: `Changes requested — ${t.title}`, body: t.events.at(-1)?.comment || '', link: `/work/task/${t.id}` })
    if (t.status === 'approved' && action !== 'resume') {
      if (t.clientApproval === 'pending') {
        const c = e.contacts?.[0]
        comm(d, { entityId: e.id, taskId: t.id, channel: c?.whatsappConsent?.given ? 'whatsapp' : 'email', from: u.id, body: `Hello ${c?.name?.split(' ')[0] || ''}, ${t.title} is ready. Please review the summary and approve with the OTP sent to your phone, using your secure link.`, template: 'approval_request', auto: true })
        notify(d, t.assigneeId, { type: 'approval', title: `Approved internally — awaiting client OTP`, body: t.title, link: `/work/task/${t.id}` })
      } else notify(d, t.assigneeId, { type: 'approval', title: `Approved — ready to ${t.statutory ? 'file' : 'complete'}`, body: t.title, link: `/work/task/${t.id}` })
    }
    if (t.status === 'filed' || t.status === 'completed') {
      const ob = t.obligationId && d.obligations.find((o) => o.id === t.obligationId)
      if (ob) Object.assign(ob, { status: 'filed', filedRef: t.ackRef || '', filedAt: now(), filedBy: u.id })
      if (t.status === 'filed') comm(d, { entityId: e.id, taskId: t.id, channel: 'email', from: u.id, subject: `${t.title} filed`, body: `${t.title} has been filed. ${t.evidenceLabel}: ${t.ackRef}. The acknowledgement is saved in your documents.`, template: 'filed', auto: true })
      for (const nx of d.tasks.filter((x) => x.dependsOn?.includes(t.id) && x.status === 'not_started')) notify(d, nx.assigneeId, { type: 'task', title: `Unblocked: ${nx.title}`, body: `${t.title} is done`, link: `/work/task/${nx.id}` })
      // milestone billing: incorporation filed → draft the balance invoice
      if (t.templateId === 'llp_fillip') {
        const g = d.engagements.find((x) => x.id === t.engagementId)
        if (g && !d.invoices.some((v) => v.lines.some((l) => l.refId === g.id && l.desc.includes('balance')))) {
          const amt = Math.round(g.fee * 0.5)
          const lines = [{ desc: `${g.name} — balance (50%) on incorporation`, sac: SAC, qty: 1, rate: amt, amount: amt, source: 'engagement', refId: g.id }]
          d.invoices.push({ id: uid('inv'), number: '', entityId: e.id, date: today(), dueDate: addDays(today(), 7), lines, ...invoiceTotals(lines, d.firm.stateCode, e.stateCode), status: 'draft', payments: [], createdBy: 'system', approvedBy: null, extraWorkIds: [], notes: 'Auto-drafted on milestone: FiLLiP filed' })
          notify(d, 'u_lakshmi', { type: 'billing', title: `Milestone reached — draft invoice for ${e.tradeName}`, body: 'Incorporation filed: balance 50% ready to send', link: '/billing?tab=invoices' })
        }
      }
    }
  }

  return {
    transition(actorId, taskId, action, opts = {}) {
      return tx(actorId, `task.${action}`, (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        if (action === 'start' && t.dependsOn?.length) {
          const open = t.dependsOn.map((id) => d.tasks.find((x) => x.id === id)).filter((x) => x && !['filed', 'completed', 'archived'].includes(x.status))
          if (open.length) fail('BLOCKED', `Waiting for: ${open.map((x) => x.title).join(', ')}`)
        }
        const before = { status: t.status, level: t.chain[t.level] || null }
        const docRequests = d.docRequests.filter((r) => t.docRequestIds.includes(r.id))
        applyTransition(t, action, u, { ...opts, now: now(), docRequests })
        afterTransition(d, t, u, action)
        const lvl = before.level && action === 'approve' ? ` (${LEVELS[before.level].label})` : ''
        return done(t.status, { target: { type: 'task', id: t.id, label: t.title }, entityId: t.entityId, summary: `${t.title} — ${action.replace('_', ' ')}${lvl}${opts.comment ? `: “${opts.comment}”` : ''}${opts.ackRef ? ` · ${t.evidenceLabel} ${opts.ackRef}` : ''}`, before, after: { status: t.status, level: t.chain[t.level] || null } })
      })
    },
    approveTask(actorId, taskId, opts = {}) {
      return tx(actorId, 'task.approve', (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        const before = { status: t.status, level: t.chain[t.level] || null, count: (t.approvals || []).length }
        applyApproveTask(t, u, { ...opts, now: now() })
        afterTransition(d, t, u, 'approve')
        const newlyApproved = (t.approvals || []).slice(before.count)
        const highest = newlyApproved.at(-1)?.level || before.level
        const lvl = highest && LEVELS[highest] ? ` (${LEVELS[highest].label})` : ''
        return done(t.status, { target: { type: 'task', id: t.id, label: t.title }, entityId: t.entityId, summary: `${t.title} — approved${lvl}${opts.comment ? `: “${opts.comment}”` : ''}`, before: { status: before.status, level: before.level }, after: { status: t.status, level: t.chain[t.level] || null } })
      })
    },
    moveStatus(actorId, taskId, targetStatus, opts = {}) {
      return tx(actorId, 'task.move', (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        if (t.status === 'not_started' && ['in_progress', 'waiting_client', 'ready_for_review'].includes(targetStatus) && t.dependsOn?.length) {
          const open = t.dependsOn.map((id) => d.tasks.find((x) => x.id === id)).filter((x) => x && !['filed', 'completed', 'archived'].includes(x.status))
          if (open.length) fail('BLOCKED', `Waiting for: ${open.map((x) => x.title).join(', ')}`)
        }
        const before = { status: t.status, level: t.chain[t.level] || null }
        const docRequests = d.docRequests.filter((r) => t.docRequestIds.includes(r.id))
        applyMoveStatus(t, targetStatus, u, { ...opts, now: now(), docRequests })
        const derivedAction = targetStatus === 'approved' ? 'approve' : targetStatus === 'changes_requested' ? 'request_changes' : targetStatus
        afterTransition(d, t, u, derivedAction)
        return done(t.status, { target: { type: 'task', id: t.id, label: t.title }, entityId: t.entityId, summary: `${t.title} — moved ${before.status.replace('_', ' ')} → ${t.status.replace('_', ' ')}${opts.comment ? `: “${opts.comment}”` : ''}${opts.ackRef ? ` · ${t.evidenceLabel} ${opts.ackRef}` : ''}`, before, after: { status: t.status, level: t.chain[t.level] || null } })
      })
    },
    toggleChecklist(actorId, taskId, itemId) {
      return tx(actorId, 'task.checklist', (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        if (!(t.assigneeId === u.id || Object.values(t.reviewers || {}).includes(u.id) || can(u, 'tasks.assign'))) fail('FORBIDDEN', 'Only the assignee or reviewers can update the checklist')
        if (['filed', 'completed', 'archived'].includes(t.status)) fail('IMMUTABLE', 'Finished work is locked')
        const c = t.checklist.find((x) => x.id === itemId) || fail('NOT_FOUND', 'Checklist item not found')
        c.done = !c.done; c.by = u.id; c.at = now()
        t.events.push({ id: uid('ev'), at: now(), by: u.id, type: 'checklist', comment: `${c.done ? '✓' : '✗'} ${c.text}` })
        return done(c.done, { target: { type: 'task', id: t.id }, entityId: t.entityId, summary: `${c.done ? 'Completed' : 'Reopened'} checklist item “${c.text}” on ${t.title}` })
      })
    },
    comment(actorId, taskId, text) {
      return tx(actorId, 'task.comment', (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        if (!text?.trim()) fail('VALIDATION', 'Comment is empty')
        t.comments.push({ id: uid('cmt'), at: now(), by: u.id, text: text.trim() })
        for (const m of text.matchAll(/@([A-Za-z]+)/g)) {
          const target = d.users.find((x) => x.role !== 'client' && x.name.replace(/^CA\s+/, '').split(' ')[0].toLowerCase() === m[1].toLowerCase())
          if (target && target.id !== u.id) notify(d, target.id, { type: 'mention', title: `${u.name} mentioned you`, body: `${t.title}: ${text.slice(0, 90)}`, link: `/work/task/${t.id}` })
        }
        return done(true, { target: { type: 'task', id: t.id }, entityId: t.entityId, summary: `Comment on ${t.title}` })
      })
    },
    checkAssignment(actorId, taskId, toUserId) {
      const d = db(); const t = getTask(d, taskId)
      return assignmentWarnings(d, t, d.users.find((x) => x.id === toUserId), today())
    },
    reassign(actorId, taskId, toUserId, { reason = '', force = false } = {}) {
      const warnings = this.checkAssignment(actorId, taskId, toUserId)
      if (warnings.some((w) => w.level === 'error')) fail('VALIDATION', warnings.filter((w) => w.level === 'error').map((w) => w.text).join('; '))
      if (warnings.length && !force) return { needsConfirm: true, warnings }
      return tx(actorId, 'task.reassign', (d, u) => {
        requirePerm(u, 'tasks.assign', 'reassign work')
        const t = getTask(d, taskId)
        const from = t.assigneeId
        doReassign(t, toUserId, u, { now: now(), reason: reason || (warnings.length ? `Assigned despite: ${warnings.map((w) => w.text).join('; ')}` : '') })
        notify(d, toUserId, { type: 'task', title: `Assigned to you: ${t.title}`, body: `${ent(d, t.entityId)?.tradeName} · by ${u.name}`, link: `/work/task/${t.id}` })
        return done({ ok: true, warnings }, { target: { type: 'task', id: t.id }, entityId: t.entityId, summary: `${t.title} reassigned ${nameOf(d, from)} → ${nameOf(d, toUserId)}`, before: { assigneeId: from }, after: { assigneeId: toUserId } })
      })
    },
    create(actorId, { entityId, templateId, title, dueDate, assigneeId, statutoryDue = null, priority = 'normal', fileReceivedOn = null, allocatedOn = null }) {
      return tx(actorId, 'task.create', (d, u) => {
        requirePerm(u, 'tasks.assign', 'create tasks')
        const e = ent(d, entityId) || fail('NOT_FOUND', 'Client not found')
        if (!TEMPLATES[templateId]) fail('VALIDATION', 'Pick a task template')
        const g = d.engagements.find((x) => x.entityId === entityId)
        const team = { ...(g?.team || {}), preparer: assigneeId || g?.team?.preparer || u.id }
        const t = newTask(d, { entity: e, engagement: g, templateId, title, team, dueDate: dueDate || addDays(today(), 7), statutoryDue, priority, fileReceivedOn: fileReceivedOn || null, allocatedOn: allocatedOn || null, now: now(), createdBy: u.id })
        notify(d, t.assigneeId, { type: 'task', title: `New task: ${t.title}`, body: e.tradeName, link: `/work/task/${t.id}` })
        return done(t.id, { target: { type: 'task', id: t.id }, entityId, summary: `Task created: ${t.title}` })
      })
    },
    update(actorId, taskId, patch = {}) {
      return tx(actorId, 'task.update', (d, u) => {
        const t = getTask(d, taskId)
        requireEntity(d, u, t.entityId)
        if (!(can(u, 'tasks.assign') || t.assigneeId === u.id)) fail('FORBIDDEN', 'You cannot edit this task')
        if (patch.title !== undefined) {
          const nextTitle = String(patch.title).trim()
          if (!nextTitle) fail('VALIDATION', 'Task title is required')
          t.title = nextTitle
        }
        if (patch.priority !== undefined && ['high', 'medium', 'normal', 'low'].includes(patch.priority)) t.priority = patch.priority
        if (patch.dueDate !== undefined && patch.dueDate) {
          if (t.statutoryDue && t.statutory) t.statutoryDue = patch.dueDate
          else t.dueDate = patch.dueDate
        }
        if (patch.fileReceivedOn !== undefined) t.fileReceivedOn = patch.fileReceivedOn || null
        if (patch.allocatedOn !== undefined) t.allocatedOn = patch.allocatedOn || null
        if (patch.completedOn !== undefined) t.completedOn = patch.completedOn || null
        if (patch.assigneeId !== undefined && patch.assigneeId && patch.assigneeId !== t.assigneeId) {
          requirePerm(u, 'tasks.assign', 'reassign work')
          doReassign(t, patch.assigneeId, u, { now: now(), reason: 'Updated from task list' })
          notify(d, patch.assigneeId, { type: 'task', title: `Assigned to you: ${t.title}`, body: `${ent(d, t.entityId)?.tradeName} · by ${u.name}`, link: `/work/task/${t.id}` })
        }
        if (patch.status !== undefined && patch.status !== t.status) {
          const docRequests = d.docRequests.filter((r) => t.docRequestIds.includes(r.id))
          if (patch.status === 'approved' && can(u, 'tasks.approve')) applyApproveTask(t, u, { comment: patch.comment || '', now: now() })
          else applyMoveStatus(t, patch.status, u, { comment: patch.comment || '', ackRef: patch.ackRef || '', now: now(), docRequests })
          afterTransition(d, t, u, patch.status === 'approved' ? 'approve' : patch.status === 'changes_requested' ? 'request_changes' : patch.status)
        }
        return done(t.id, { target: { type: 'task', id: t.id, label: t.title }, entityId: t.entityId, summary: `Updated task: ${t.title}` })
      })
    },
    remove(actorId, taskId) {
      return tx(actorId, 'task.delete', (d, u) => {
        requirePerm(u, 'tasks.assign', 'delete tasks')
        const idx = d.tasks.findIndex((t) => t.id === taskId)
        if (idx < 0) fail('NOT_FOUND', 'Task not found')
        const t = d.tasks[idx]
        requireEntity(d, u, t.entityId)
        d.tasks.splice(idx, 1)
        for (const o of d.obligations) if (o.taskId === taskId) o.taskId = null
        return done(true, { target: { type: 'task', id: taskId, label: t.title }, entityId: t.entityId, summary: `Deleted task: ${t.title}` })
      })
    },
    // Client approval recorded by staff (e.g. signed email) — the portal path uses portal.approveFiling
    recordClientApproval(actorId, taskId, { approved, evidence }) {
      return tx(actorId, 'task.client_approval', (d, u) => {
        requirePerm(u, 'tasks.file', 'record client approval')
        const t = getTask(d, taskId)
        if (!evidence?.trim()) fail('VALIDATION', 'Describe the client’s approval evidence')
        recordClientApproval(t, { approved, by: u.id, now: now(), note: `Recorded by staff — ${evidence}` })
        return done(true, { target: { type: 'task', id: t.id }, entityId: t.entityId, summary: `Client ${approved ? 'approval' : 'rejection'} recorded for ${t.title} (${evidence})` })
      })
    },
    overrideDue(actorId, obligationId, { dueDate, reason }) {
      return tx(actorId, 'compliance.override', (d, u) => {
        requirePerm(u, 'compliance.override', 'override statutory due dates')
        const ob = d.obligations.find((o) => o.id === obligationId) || fail('NOT_FOUND', 'Obligation not found')
        if (!dueDate) fail('VALIDATION', 'Pick the new due date')
        if (!reason?.trim()) fail('VALIDATION', 'Reference the notification / reason for the override')
        const before = ob.override?.dueDate || ob.dueDate
        ob.override = { dueDate, reason, by: u.id, at: now() }
        d.overrides.unshift({ id: uid('ov'), obligationId, from: before, to: dueDate, reason, by: u.id, at: now() })
        const t = ob.taskId && d.tasks.find((x) => x.id === ob.taskId)
        if (t) { t.statutoryDue = dueDate; t.events.push({ id: uid('ev'), at: now(), by: u.id, type: 'override', comment: `Statutory due date ${before} → ${dueDate}: ${reason}` }) }
        return done(true, { target: { type: 'obligation', id: obligationId, label: `${ob.name} ${ob.period.label}` }, entityId: ob.entityId, summary: `Due date override ${before} → ${dueDate} — ${reason}`, before: { dueDate: before }, after: { dueDate } })
      })
    },
    // A filing that does not apply to this client for this period (e.g. no TDS deducted, turnover below a limit).
    // Allowed only before work starts: its task is archived and client reminders stop. Reversible.
    setApplicable(actorId, obligationId, applicable, reason = '') {
      return tx(actorId, 'compliance.applicability', (d, u) => {
        requirePerm(u, 'compliance.override', 'mark filings as not applicable')
        const ob = d.obligations.find((o) => o.id === obligationId) || fail('NOT_FOUND', 'Obligation not found')
        requireEntity(d, u, ob.entityId)
        const t = ob.taskId ? d.tasks.find((x) => x.id === ob.taskId) : null
        const label = `${ob.name} ${ob.period.label}`
        const target = { type: 'obligation', id: ob.id, label }
        const log = (from, to, comment) => { t.status = to; t.events.push({ id: uid('ev'), at: now(), by: u.id, type: 'status', from, to, comment }) }
        if (!applicable) {
          if (ob.status === 'na') fail('INVALID_TRANSITION', 'Already marked not applicable')
          if (ob.status !== 'open' || ['filed', 'completed', 'archived'].includes(t?.status)) fail('INVALID_TRANSITION', 'This filing is already closed')
          if (t && t.status !== 'not_started') fail('CONFLICT', 'Work has already started on this filing')
          if (!reason?.trim()) fail('VALIDATION', 'Say why this filing does not apply')
          const why = reason.trim()
          // stop reminding the client for documents that are no longer needed
          const requests = t ? d.docRequests.filter((r) => r.taskId === t.id && OPEN_REQ.includes(r.status)).map((r) => ({ id: r.id, status: r.status })) : []
          for (const r of d.docRequests) if (requests.some((q) => q.id === r.id)) r.status = 'expired'
          ob.status = 'na'; ob.na = { reason: why, by: u.id, at: now(), archivedTask: !!t, requests }
          if (t) log('not_started', 'archived', `Not applicable: ${why}`)
          return done(true, { target, entityId: ob.entityId, summary: `${label} marked not applicable — ${why}`, before: { status: 'open' }, after: { status: 'na' } })
        }
        if (ob.status !== 'na') fail('INVALID_TRANSITION', 'This filing is not marked not applicable')
        if (t && ob.na?.archivedTask && t.status === 'archived') log('archived', 'not_started', 'Applies again')
        for (const q of ob.na?.requests || []) { const r = d.docRequests.find((z) => z.id === q.id); if (r?.status === 'expired') r.status = q.status }
        ob.status = 'open'; delete ob.na
        return done(true, { target, entityId: ob.entityId, summary: `${label} applies again`, before: { status: 'na' }, after: { status: 'open' } })
      })
    },
  }
}
