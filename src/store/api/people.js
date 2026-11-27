// People: attendance, leave, timesheets and the staff-exit handover (blueprint §11, §18 "Staff exit").
import { fail } from '../../domain/errors.js'
import { requirePerm, can } from '../../domain/rbac.js'
import { reassign as doReassign, isOpen } from '../../domain/tasks.js'
import { uid } from '../../lib/rng.js'
import { diffDays, isoOfMs, msOf } from '../../lib/dates.js'

export function peopleApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const userById = (d, id) => d.users.find((u) => u.id === id) || fail('NOT_FOUND', 'User not found')
  const isManagerOf = (d, mgr, uid2) => mgr.role === 'partner' || mgr.role === 'hr' || userById(d, uid2).managerId === mgr.id
  return {
    checkIn(actorId) {
      return tx(actorId, 'attendance.in', (d, u) => {
        requirePerm(u, 'attendance.self', 'mark attendance')
        const t = today(); let a = d.attendance.find((x) => x.userId === u.id && x.date === t)
        if (a?.in) fail('CONFLICT', 'Already checked in today')
        const mins = new Date(now()).getHours() * 60 + new Date(now()).getMinutes()
        if (!a) { a = { id: uid('at'), userId: u.id, date: t, in: null, out: null, status: 'present', source: 'web' }; d.attendance.push(a) }
        a.in = now(); a.status = mins > 9 * 60 + 45 ? 'late' : 'present'
        return done(a.status, { summary: `Checked in (${a.status})` })
      })
    },
    checkOut(actorId) {
      return tx(actorId, 'attendance.out', (d, u) => {
        const a = d.attendance.find((x) => x.userId === u.id && x.date === today())
        if (!a?.in) fail('VALIDATION', 'Check in first')
        if (a.out) fail('CONFLICT', 'Already checked out')
        a.out = now()
        return done(true, { summary: 'Checked out' })
      })
    },
    requestCorrection(actorId, { date, field, time, reason }) {
      return tx(actorId, 'attendance.correction', (d, u) => {
        if (!reason?.trim()) fail('VALIDATION', 'Give a reason')
        if (!/^\d{2}:\d{2}$/.test(time || '')) fail('VALIDATION', 'Enter time as HH:MM')
        const c = { id: uid('ac'), userId: u.id, date, field, requested: time, reason, status: 'pending', requestedAt: now() }
        d.attendanceCorrections.unshift(c)
        notify(d, u.managerId || 'u_anitha', { type: 'attendance', title: `Attendance correction — ${u.name}`, body: `${date} ${field} ${time}: ${reason}`, link: '/people/attendance' })
        return done(c.id, { summary: `Attendance correction requested for ${date}` })
      })
    },
    decideCorrection(actorId, id, approve) {
      return tx(actorId, 'attendance.correction_decide', (d, u) => {
        requirePerm(u, 'leave.approve', 'approve corrections')
        const c = d.attendanceCorrections.find((x) => x.id === id) || fail('NOT_FOUND', 'Request not found')
        if (c.userId === u.id) fail('MAKER_CHECKER', 'You cannot approve your own correction')
        c.status = approve ? 'approved' : 'rejected'; c.decidedBy = u.id; c.decidedAt = now()
        if (approve) {
          let a = d.attendance.find((x) => x.userId === c.userId && x.date === c.date)
          if (!a) { a = { id: uid('at'), userId: c.userId, date: c.date, in: null, out: null, status: 'present', source: 'manual' }; d.attendance.push(a) }
          const [hh, mm] = c.requested.split(':').map(Number)
          a[c.field] = msOf(c.date, hh, mm); a.source = 'manual (approved correction)'
        }
        notify(d, c.userId, { type: 'attendance', title: `Correction ${c.status}`, body: c.date, link: '/people/attendance' })
        return done(c.status, { summary: `Attendance correction ${c.status} for ${userById(d, c.userId).name} (${c.date})`, before: null, after: { [c.field]: c.requested } })
      })
    },
    requestLeave(actorId, { type, from, to, reason }) {
      return tx(actorId, 'leave.request', (d, u) => {
        if (!from || !to || to < from) fail('VALIDATION', 'Choose a valid date range')
        const days = diffDays(to, from) + 1
        const l = { id: uid('lv'), userId: u.id, type, from, to, days, reason: reason || '', status: 'pending', requestedAt: now() }
        d.leaves.unshift(l)
        notify(d, u.managerId || 'u_anitha', { type: 'leave', title: `Leave request — ${u.name}`, body: `${type}: ${from} → ${to} (${days} d)`, link: '/people/leave' })
        if (u.managerId !== 'u_anitha') notify(d, 'u_anitha', { type: 'leave', title: `Leave request — ${u.name}`, body: `${type}: ${days} d`, link: '/people/leave' })
        return done(l.id, { summary: `Leave requested: ${type} ${from} → ${to}` })
      })
    },
    decideLeave(actorId, id, approve, note = '') {
      return tx(actorId, 'leave.decide', (d, u) => {
        requirePerm(u, 'leave.approve', 'approve leave')
        const l = d.leaves.find((x) => x.id === id) || fail('NOT_FOUND', 'Leave request not found')
        if (l.userId === u.id) fail('MAKER_CHECKER', 'You cannot approve your own leave')
        if (!isManagerOf(d, u, l.userId)) fail('FORBIDDEN', 'Only the reporting manager or HR can decide this leave')
        l.status = approve ? 'approved' : 'rejected'; l.decidedBy = u.id; l.decidedAt = now(); l.note = note
        if (approve) { const p = userById(d, l.userId); const k = /earned/i.test(l.type) ? 'earned' : /sick/i.test(l.type) ? 'sick' : 'casual'; if (p.leaveBalance) p.leaveBalance[k] = Math.max(0, p.leaveBalance[k] - l.days) }
        notify(d, l.userId, { type: 'leave', title: `Leave ${l.status}`, body: `${l.type} ${l.from} → ${l.to}`, link: '/people/leave' })
        return done(l.status, { summary: `Leave ${l.status} for ${userById(d, l.userId).name} (${l.from} → ${l.to})` })
      })
    },
    logTime(actorId, { date, entityId = null, taskId = null, hours, billable = true, notes = '', outOfScope = false }) {
      return tx(actorId, 'timesheet.log', (d, u) => {
        requirePerm(u, 'timesheet.self', 'log time')
        const h = Number(hours)
        if (!(h > 0 && h <= 16)) fail('VALIDATION', 'Hours must be between 0 and 16')
        if (!entityId && billable) fail('VALIDATION', 'Billable time needs a client')
        const e = { id: uid('ts'), userId: u.id, date: date || today(), entityId, hours: Math.round(h * 4) / 4, billable: !!billable, status: 'draft' }
        if (taskId) e.taskId = taskId
        if (notes) e.notes = notes
        if (outOfScope) e.outOfScope = true
        d.timesheets.push(e)
        return done(e.id, { summary: `Logged ${e.hours} h${outOfScope ? ' (out of scope)' : ''}` })
      })
    },
    deleteTime(actorId, id) {
      return tx(actorId, 'timesheet.delete', (d, u) => {
        const e = d.timesheets.find((x) => x.id === id) || fail('NOT_FOUND', 'Entry not found')
        if (e.userId !== u.id) fail('FORBIDDEN', 'Not your entry')
        if (e.status !== 'draft') fail('IMMUTABLE', 'Submitted entries cannot be deleted')
        d.timesheets = d.timesheets.filter((x) => x.id !== id)
        return done(true, { summary: 'Timesheet entry deleted' })
      })
    },
    submitWeek(actorId, from, to) {
      return tx(actorId, 'timesheet.submit', (d, u) => {
        const list = d.timesheets.filter((x) => x.userId === u.id && x.status === 'draft' && x.date >= from && x.date <= to)
        if (!list.length) fail('VALIDATION', 'No draft entries in this week')
        list.forEach((x) => { x.status = 'submitted' })
        notify(d, u.managerId, { type: 'timesheet', title: `Timesheet submitted — ${u.name}`, body: `${list.reduce((s, x) => s + x.hours, 0)} h`, link: '/people/timesheets' })
        return done(list.length, { summary: `Timesheet submitted: ${list.length} entries` })
      })
    },
    approveTime(actorId, userId, from, to, approve = true) {
      return tx(actorId, 'timesheet.approve', (d, u) => {
        requirePerm(u, 'timesheet.approve', 'approve timesheets')
        if (userId === u.id) fail('MAKER_CHECKER', 'You cannot approve your own timesheet')
        if (!isManagerOf(d, u, userId)) fail('FORBIDDEN', 'Only the reporting manager can approve')
        const list = d.timesheets.filter((x) => x.userId === userId && x.status === 'submitted' && x.date >= from && x.date <= to)
        list.forEach((x) => { x.status = approve ? 'approved' : 'draft'; if (approve) x.approvedBy = u.id })
        notify(d, userId, { type: 'timesheet', title: `Timesheet ${approve ? 'approved' : 'returned'}`, body: `${list.length} entries`, link: '/people/timesheets' })
        return done(list.length, { summary: `Timesheet ${approve ? 'approved' : 'returned'} for ${userById(d, userId).name} (${list.length} entries)` })
      })
    },
    // Exit handover: transfer open work, revoke access, keep history, flag shared credentials for rotation.
    handover(actorId, userId, { assignments = {}, defaultTo, notes = '', exitDate }) {
      return tx(actorId, 'people.handover', (d, u) => {
        requirePerm(u, 'handover.manage', 'run handovers')
        const leaver = userById(d, userId)
        if (leaver.id === u.id) fail('VALIDATION', 'You cannot hand over your own access')
        if (['partner'].includes(leaver.role)) fail('FORBIDDEN', 'Partner exits need a separate process')
        const open = d.tasks.filter((t) => t.assigneeId === userId && isOpen(t))
        const missing = open.filter((t) => !assignments[t.id] && !defaultTo)
        if (missing.length) fail('VALIDATION', `Choose a new owner for ${missing.length} open task(s)`)
        const moved = []
        for (const t of open) { const to = assignments[t.id] || defaultTo; doReassign(t, to, u, { now: now(), reason: `Handover — ${leaver.name} leaving` }); moved.push({ taskId: t.id, to }); notify(d, to, { type: 'task', title: `Handed over to you: ${t.title}`, body: `From ${leaver.name}`, link: `/work/task/${t.id}` }) }
        for (const t of d.tasks) for (const k of Object.keys(t.reviewers || {})) if (t.reviewers[k] === userId) t.reviewers[k] = defaultTo || moved[0]?.to || u.id
        for (const g of d.engagements) for (const k of Object.keys(g.team || {})) if (g.team[k] === userId) g.team[k] = defaultTo || u.id
        for (const l of d.leads) if (l.ownerId === userId && !['won', 'lost'].includes(l.stage)) { l.ownerId = defaultTo || u.id; l.events.push({ at: now(), type: 'assigned', by: u.id, text: `Reassigned on handover from ${leaver.name}` }) }
        for (const r of d.docRequests) if (r.requestedBy === userId && ['requested', 'uploaded', 'rejected'].includes(r.status)) r.requestedBy = defaultTo || u.id
        const touched = new Set(open.map((t) => t.entityId))
        let rotate = 0
        for (const e of d.entities) if (touched.has(e.id)) for (const v of e.vault || []) { v.rotateDue = true; rotate++ }
        leaver.active = false; leaver.status = 'exited'; leaver.exitedOn = exitDate || today()
        const h = { id: uid('ho'), userId, by: u.id, at: now(), exitDate: exitDate || today(), moved, leads: d.leads.filter((l) => l.events.some((e) => e.text?.includes(`handover from ${leaver.name}`))).length, credentialsToRotate: rotate, notes, checklist: { accessRevoked: true, tasksTransferred: true, devicesCollected: false, documentsVerified: false }, signoff: null, status: 'pending_signoff' }
        d.handovers.unshift(h)
        return done(h.id, { target: { type: 'user', id: userId, label: leaver.name }, summary: `Handover for ${leaver.name}: ${moved.length} task(s) transferred, access revoked, ${rotate} shared credential(s) flagged for rotation; history retained`, before: { active: true }, after: { active: false } })
      })
    },
    updateHandoverChecklist(actorId, id, key, value) {
      return tx(actorId, 'people.handover_check', (d, u) => {
        requirePerm(u, 'handover.manage', 'update handovers')
        const h = d.handovers.find((x) => x.id === id) || fail('NOT_FOUND', 'Handover not found')
        h.checklist[key] = !!value
        return done(true, { summary: `Handover checklist: ${key} = ${value}` })
      })
    },
    signoffHandover(actorId, id) {
      return tx(actorId, 'people.handover_signoff', (d, u) => {
        requirePerm(u, 'handover.manage', 'sign off handovers')
        const h = d.handovers.find((x) => x.id === id) || fail('NOT_FOUND', 'Handover not found')
        if (h.by === u.id && u.role !== 'partner') fail('MAKER_CHECKER', 'A different manager or partner must sign off')
        if (Object.values(h.checklist).some((v) => !v)) fail('VALIDATION', 'Complete the checklist before sign-off')
        h.signoff = { by: u.id, at: now() }; h.status = 'completed'
        return done(true, { summary: `Handover signed off for ${userById(d, h.userId).name}` })
      })
    },
    lastSeen: (d, userId) => isoOfMs(d.attendance.filter((a) => a.userId === userId && a.in).map((a) => a.in).sort().pop() || now()),
    canApproveLeave: (u) => can(u, 'leave.approve'),
  }
}
