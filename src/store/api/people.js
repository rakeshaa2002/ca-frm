// People: attendance, leave, timesheets and the staff-exit handover (blueprint §11, §18 "Staff exit").
import { fail } from '../../domain/errors.js'
import { requirePerm, can, visibleEntityIds } from '../../domain/rbac.js'
import { WORK_MODES, REQUEST_MODES, LATE_AFTER_MINUTES, requestFor, EMPLOYEE_DOC_TYPES, EMPLOYMENT_TYPES, PERF_MAX } from '../../domain/hrms.js'
import { reassign as doReassign, isOpen } from '../../domain/tasks.js'
import { uid } from '../../lib/rng.js'
import { diffDays, isoOfMs, msOf, addDays } from '../../lib/dates.js'

export function peopleApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const userById = (d, id) => d.users.find((u) => u.id === id) || fail('NOT_FOUND', 'User not found')
  const isManagerOf = (d, mgr, uid2) => mgr.role === 'partner' || mgr.role === 'hr' || userById(d, uid2).managerId === mgr.id
  const checkPlace = (d, u, clientId, place) => {
    if (clientId) { const e = d.entities.find((x) => x.id === clientId) || fail('NOT_FOUND', 'Client not found'); if (!visibleEntityIds(d, u).has(clientId)) fail('FORBIDDEN', 'You are not assigned to this client — type the place instead'); return e.tradeName }
    if (!place?.trim()) fail('VALIDATION', 'Choose the client or type the place')
    return place.trim()
  }
  // partners have no approver, so their requests are recorded as approved
  const addWorkRequest = (d, u, { mode, from, to, clientId = '', place = '', reason }) => {
    const self = u.role === 'partner'
    const r = { id: uid('wr'), userId: u.id, mode, from, to, days: diffDays(to, from) + 1, clientId: mode === 'client' ? clientId : '', place: mode === 'client' ? place.trim() : '', reason, status: self ? 'approved' : 'pending', requestedAt: now(), ...(self ? { decidedBy: u.id, decidedAt: now() } : {}) }
    d.workRequests ||= []; d.workRequests.unshift(r)
    if (!self) notify(d, u.managerId || 'u_anitha', { type: 'attendance', title: `${WORK_MODES[mode].label} request — ${u.name}`, body: `${from} → ${to}: ${reason}`, link: '/people/leave' })
    return r
  }
  const resolveWorkMode = (d, u, t, { mode, clientId = '', place = '', note = '' }) => {
    let approval = null, requestId = null
    const client = mode === 'client' ? checkPlace(d, u, clientId, place) : null
    if (mode !== 'office') {
      const approved = requestFor(d, u.id, mode, t, { clientId })
      const pending = approved ? null : requestFor(d, u.id, mode, t, { status: ['pending'], clientId })
      if (approved) { approval = 'approved'; requestId = approved.id }
      else if (pending) { approval = 'pending'; requestId = pending.id }
      else {
        if (u.role !== 'partner' && note.trim().length < 3) fail('VALIDATION', mode === 'wfh' ? 'Add a short reason for working from home' : 'Say what the client visit is for')
        const r = addWorkRequest(d, u, { mode, from: t, to: t, clientId, place, reason: note.trim() || WORK_MODES[mode].label })
        approval = r.status === 'approved' ? 'approved' : 'pending'; requestId = r.id
      }
    }
    const where = mode === 'client' ? `client place — ${client}` : WORK_MODES[mode].label.toLowerCase()
    return { approval, requestId, where }
  }
  return {
    // mode: office | wfh | client. WFH and client-place check-ins without an approved request raise one for approval.
    checkIn(actorId, { mode = 'office', clientId = '', place = '', note = '', coords = null } = {}) {
      return tx(actorId, 'attendance.in', (d, u) => {
        requirePerm(u, 'attendance.self', 'mark attendance')
        if (!WORK_MODES[mode]) fail('VALIDATION', 'Choose where you are working from')
        const t = today(); let a = d.attendance.find((x) => x.userId === u.id && x.date === t)
        if (a?.in) fail('CONFLICT', 'Already checked in today')
        if (d.leaves.some((l) => l.userId === u.id && l.status === 'approved' && t >= l.from && t <= l.to)) fail('CONFLICT', 'You are on approved leave today')
        const { approval, requestId, where } = resolveWorkMode(d, u, t, { mode, clientId, place, note })
        const mins = new Date(now()).getHours() * 60 + new Date(now()).getMinutes()
        if (!a) { a = { id: uid('at'), userId: u.id, date: t, in: null, out: null, status: 'present' }; d.attendance.push(a) }
        Object.assign(a, { in: now(), status: mins > LATE_AFTER_MINUTES ? 'late' : 'present', source: 'web', mode, clientId: mode === 'client' ? clientId : '', place: mode === 'client' ? place.trim() : '', note: note.trim(), approval, requestId, location: coords ? { lat: Math.round(coords.lat * 1e4) / 1e4, lng: Math.round(coords.lng * 1e4) / 1e4 } : null })
        return done(a.status, { entityId: mode === 'client' && clientId ? clientId : null, summary: `Checked in (${a.status}) · ${where}${approval === 'pending' ? ' · awaiting approval' : ''}` })
      })
    },
    switchWorkMode(actorId, { mode = 'office', clientId = '', place = '', note = '', coords = null } = {}) {
      return tx(actorId, 'attendance.in', (d, u) => {
        requirePerm(u, 'attendance.self', 'mark attendance')
        if (!WORK_MODES[mode]) fail('VALIDATION', 'Choose where you are working from')
        const t = today(); let a = d.attendance.find((x) => x.userId === u.id && x.date === t)
        if (d.leaves.some((l) => l.userId === u.id && l.status === 'approved' && t >= l.from && t <= l.to)) fail('CONFLICT', 'You are on approved leave today')
        const { approval, requestId, where } = resolveWorkMode(d, u, t, { mode, clientId, place, note })
        const mins = new Date(now()).getHours() * 60 + new Date(now()).getMinutes()
        if (!a) { a = { id: uid('at'), userId: u.id, date: t, in: null, out: null, status: 'present' }; d.attendance.push(a) }
        Object.assign(a, { in: a.in || now(), out: null, status: a.in ? a.status : (mins > LATE_AFTER_MINUTES ? 'late' : 'present'), source: 'web', mode, clientId: mode === 'client' ? clientId : '', place: mode === 'client' ? place.trim() : '', note: note.trim(), approval, requestId, location: coords ? { lat: Math.round(coords.lat * 1e4) / 1e4, lng: Math.round(coords.lng * 1e4) / 1e4 } : (a.location || null) })
        return done(a.status, { entityId: mode === 'client' && clientId ? clientId : null, summary: `Checked in (${a.status}) · ${where}${approval === 'pending' ? ' · awaiting approval' : ''}` })
      })
    },
    requestWork(actorId, { mode, from, to, clientId = '', place = '', reason = '' }) {
      return tx(actorId, 'attendance.work_request', (d, u) => {
        requirePerm(u, 'attendance.self', 'request work from home or client place')
        if (!REQUEST_MODES.includes(mode)) fail('VALIDATION', 'Choose work from home or client place')
        if (!from || !to || to < from) fail('VALIDATION', 'Choose a valid date range')
        if (from < addDays(today(), -7)) fail('VALIDATION', 'Requests can go back at most 7 days — use "Fix attendance" for older days')
        if (diffDays(to, from) > 30) fail('VALIDATION', 'Request at most 31 days at a time')
        if (!reason.trim()) fail('VALIDATION', 'Give a reason')
        if (mode === 'client') checkPlace(d, u, clientId, place)
        const clash = (x) => x.userId === u.id && ['pending', 'approved'].includes(x.status) && x.from <= to && x.to >= from
        if ((d.workRequests || []).some(clash)) fail('CONFLICT', 'You already have a work-from-home or client request for these dates')
        if (d.leaves.some(clash)) fail('CONFLICT', 'You have leave on these dates')
        const r = addWorkRequest(d, u, { mode, from, to, clientId, place, reason: reason.trim() })
        return done(r.id, { entityId: clientId || null, summary: `${WORK_MODES[mode].label} requested ${from} → ${to}${r.status === 'approved' ? ' (self-approved: partner)' : ''}` })
      })
    },
    decideWork(actorId, id, approve, note = '') {
      return tx(actorId, 'attendance.work_decide', (d, u) => {
        requirePerm(u, 'leave.approve', 'approve work requests')
        const r = (d.workRequests || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Request not found')
        if (r.userId === u.id) fail('MAKER_CHECKER', 'You cannot approve your own request')
        if (!isManagerOf(d, u, r.userId)) fail('FORBIDDEN', 'Only the reporting manager, HR or a partner can decide this request')
        if (r.status !== 'pending') fail('INVALID_TRANSITION', 'This request is already decided')
        r.status = approve ? 'approved' : 'rejected'; r.decidedBy = u.id; r.decidedAt = now(); r.note = note
        for (const x of d.attendance) if (x.userId === r.userId && x.mode === r.mode && x.date >= r.from && x.date <= r.to) { x.approval = r.status; x.requestId = r.id }
        notify(d, r.userId, { type: 'attendance', title: `${WORK_MODES[r.mode].label} ${r.status}`, body: `${r.from} → ${r.to}${note ? ` — ${note}` : ''}`, link: '/people/leave' })
        return done(r.status, { summary: `${WORK_MODES[r.mode].label} ${r.status} for ${userById(d, r.userId).name} (${r.from} → ${r.to})` })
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
        const kind = /earned/i.test(type) ? 'earned' : /sick/i.test(type) ? 'sick' : /casual/i.test(type) ? 'casual' : null
        if (kind && u.leaveBalance && days > u.leaveBalance[kind]) fail('VALIDATION', `Only ${u.leaveBalance[kind]} ${kind} leave left — use unpaid leave for the rest`)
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
        if (approve) { const p = userById(d, l.userId); const k = /earned/i.test(l.type) ? 'earned' : /sick/i.test(l.type) ? 'sick' : /casual/i.test(l.type) ? 'casual' : null; if (k && p.leaveBalance) p.leaveBalance[k] = Math.max(0, p.leaveBalance[k] - l.days) }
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
        notify(d, u.managerId, { type: 'timesheet', title: `Timesheet submitted — ${u.name}`, body: `${list.reduce((s, x) => s + x.hours, 0)} h`, link: '/people' })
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
        notify(d, userId, { type: 'timesheet', title: `Timesheet ${approve ? 'approved' : 'returned'}`, body: `${list.length} entries`, link: '/people' })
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
    // ── Employees module: master details, documents and performance updates ──
    addEmployee(actorId, { userId, code, designation, department, managerId, employedOn, employment, status, notes } = {}) {
      return tx(actorId, 'people.employee_add', (d, u) => {
        requirePerm(u, 'people.manage', 'manage employee records')
        if (!userId) fail('VALIDATION', 'Choose the staff member this employee record belongs to')
        const emp = userById(d, userId)
        if (['client', 'support'].includes(emp.role)) fail('VALIDATION', 'Employee records are for internal staff only')
        const cleanCode = String(code || '').trim().toUpperCase() || `IM-${String(100 + (d.employees?.length || 0)).padStart(3, '0')}`
        const cleanDesignation = String(designation || '').trim()
        if (!cleanDesignation) fail('VALIDATION', 'Designation is required')
        if (!EMPLOYMENT_TYPES.includes(employment)) fail('VALIDATION', 'Choose an employment type')
        if ((d.employees || []).some((x) => x.userId === userId)) fail('DUPLICATE', 'An employee record already exists for this staff member')
        const e = { id: uid('em'), userId, code: cleanCode, designation: cleanDesignation, department: String(department || '').trim(), managerId: managerId || '', employedOn: employedOn || '', employment, status: status || 'active', notes: String(notes || '').trim(), createdAt: now(), updatedAt: now() }
        d.employees ||= []; d.employees.unshift(e)
        return done(e.id, { target: { type: 'employee', id: e.id, label: `${e.code} · ${e.designation}` }, summary: `Added employee ${e.code} — ${e.designation} (${emp.name})`, before: null, after: { code: e.code, designation: e.designation, userId: e.userId } })
      })
    },
    updateEmployee(actorId, id, patch = {}) {
      return tx(actorId, 'people.employee_update', (d, u) => {
        requirePerm(u, 'people.manage', 'update employee records')
        d.employees ||= []
        const e = d.employees.find((x) => x.id === id) || fail('NOT_FOUND', 'Employee not found')
        const before = { code: e.code, designation: e.designation, department: e.department, managerId: e.managerId, employedOn: e.employedOn, employment: e.employment, status: e.status, notes: e.notes }
        if ('designation' in patch) { const v = String(patch.designation || '').trim(); if (!v) fail('VALIDATION', 'Designation is required'); e.designation = v }
        if ('department' in patch) e.department = String(patch.department || '').trim()
        if ('managerId' in patch) { const m = patch.managerId || ''; if (m === e.userId) fail('VALIDATION', 'An employee cannot report to themselves'); e.managerId = m }
        if ('employedOn' in patch) e.employedOn = patch.employedOn || ''
        if ('employment' in patch) { if (!EMPLOYMENT_TYPES.includes(patch.employment)) fail('VALIDATION', 'Invalid employment type'); e.employment = patch.employment }
        if ('status' in patch) { if (!['active', 'inactive'].includes(patch.status)) fail('VALIDATION', 'Invalid employee status'); e.status = patch.status }
        if ('notes' in patch) e.notes = String(patch.notes || '').trim()
        e.updatedAt = now()
        const after = { code: e.code, designation: e.designation, department: e.department, managerId: e.managerId, employedOn: e.employedOn, employment: e.employment, status: e.status, notes: e.notes }
        return done(true, { target: { type: 'employee', id: e.id, label: `${e.code} · ${e.designation}` }, summary: `Updated employee ${e.code} — ${e.designation}`, before, after })
      })
    },
    addEmployeeDoc(actorId, { employeeId, type, title, number, issuedOn, expiryOn, status, note } = {}) {
      return tx(actorId, 'people.empdoc_add', (d, u) => {
        requirePerm(u, 'people.manage', 'manage employee documents')
        const e = (d.employees || []).find((x) => x.id === employeeId) || fail('NOT_FOUND', 'Employee not found')
        if (!EMPLOYEE_DOC_TYPES.some(([k]) => k === type)) fail('VALIDATION', 'Choose a valid document type')
        const doc = { id: uid('ed'), employeeId, type, title: String(title || '').trim(), number: String(number || '').trim(), issuedOn: issuedOn || '', expiryOn: expiryOn || '', status: status || 'current', note: String(note || '').trim(), uploadedBy: u.id, uploadedAt: now() }
        d.employeeDocs ||= []; d.employeeDocs.unshift(doc)
        return done(doc.id, { target: { type: 'employee_doc', id: doc.id, label: doc.title }, summary: `Added ${doc.type.replace(/_/g, ' ')} for ${userById(d, e.userId).name}: ${doc.title}`, before: null, after: { ...doc } })
      })
    },
    updateEmployeeDoc(actorId, id, patch = {}) {
      return tx(actorId, 'people.empdoc_update', (d, u) => {
        requirePerm(u, 'people.manage', 'update employee documents')
        d.employeeDocs ||= []
        const doc = d.employeeDocs.find((x) => x.id === id) || fail('NOT_FOUND', 'Employee document not found')
        if ('title' in patch) doc.title = String(patch.title || '').trim()
        if ('number' in patch) doc.number = String(patch.number || '').trim()
        if ('issuedOn' in patch) doc.issuedOn = patch.issuedOn || ''
        if ('expiryOn' in patch) doc.expiryOn = patch.expiryOn || ''
        if ('status' in patch) doc.status = patch.status || 'current'
        if ('note' in patch) doc.note = String(patch.note || '').trim()
        doc.updatedAt = now()
        return done(true, { target: { type: 'employee_doc', id: doc.id, label: doc.title }, summary: `Updated employee document ${doc.title}`, before: { ...doc }, after: { ...doc } })
      })
    },
    addPerformance(actorId, { employeeId, period, productivity, rating, note, source } = {}) {
      return tx(actorId, 'people.perf_add', (d, u) => {
        requirePerm(u, 'appraisal.manage', 'update performance')
        const e = (d.employees || []).find((x) => x.id === employeeId) || fail('NOT_FOUND', 'Employee not found')
        const prod = Number(productivity)
        if (!(prod >= 0 && prod <= PERF_MAX)) fail('VALIDATION', `Productivity must be between 0 and ${PERF_MAX}`)
        const rec = { id: uid('pf'), employeeId, period: String(period || '').trim(), productivity: Math.round(prod * 10) / 10, rating: rating ? Number(rating) : null, note: String(note || '').trim(), source: source || 'manager', updatedBy: u.id, updatedAt: now() }
        d.performance ||= []; d.performance.unshift(rec)
        notify(d, e.userId, { type: 'review', title: `Performance update — ${userById(d, e.userId).name}`, body: `${rec.period} · productivity ${rec.productivity}${rec.rating ? ` · rated ${rec.rating}` : ''}${rec.note ? ` — ${rec.note}` : ''}`, link: '/people/employees' })
        return done(rec.id, { target: { type: 'performance', id: rec.id, label: userById(d, e.userId).name }, summary: `Performance update for ${userById(d, e.userId).name}: productivity ${rec.productivity}` })
      })
    },
    updatePerformance(actorId, id, patch = {}) {
      return tx(actorId, 'people.perf_update', (d, u) => {
        requirePerm(u, 'appraisal.manage', 'update performance')
        const rec = (d.performance || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Performance update not found')
        const e = (d.employees || []).find((x) => x.id === rec.employeeId) || fail('NOT_FOUND', 'Employee not found')
        if ('productivity' in patch) { const prod = Number(patch.productivity); if (!(prod >= 0 && prod <= PERF_MAX)) fail('VALIDATION', `Productivity must be between 0 and ${PERF_MAX}`); rec.productivity = Math.round(prod * 10) / 10 }
        if ('rating' in patch) rec.rating = patch.rating ? Number(patch.rating) : null
        if ('period' in patch) rec.period = String(patch.period || '').trim()
        if ('source' in patch) rec.source = patch.source || 'manager'
        if ('note' in patch) rec.note = String(patch.note || '').trim()
        rec.updatedAt = now(); rec.updatedBy = u.id
        return done(true, { target: { type: 'performance', id: rec.id, label: userById(d, e.userId).name }, summary: `Performance update for ${userById(d, e.userId).name}: productivity ${rec.productivity}` })
      })
    },
    lastSeen: (d, userId) => isoOfMs(d.attendance.filter((a) => a.userId === userId && a.in).map((a) => a.in).sort().pop() || now()),
    canApproveLeave: (u) => can(u, 'leave.approve'),
    canManageAssets: (u) => can(u, 'people.manage') || can(u, 'settings.users'),
    addAsset(actorId, { tag = '', name, category = 'laptop', serialNo = '', assignedTo = null, assignedOn = '', condition = 'good', status = '', notes = '' } = {}) {
      return tx(actorId, 'people.asset_add', (d, u) => {
        if (!can(u, 'people.manage') && !can(u, 'settings.users')) fail('FORBIDDEN', 'Only HR, Admin or Partner can add staff assets')
        const cleanName = String(name || '').trim()
        if (!cleanName) fail('VALIDATION', 'Asset name is required')
        d.staffAssets ||= []
        const CATS = ['laptop', 'monitor', 'mobile', 'dsc_token', 'access_card', 'accessory', 'other']
        const CONDS = ['good', 'fair', 'damaged']
        const STATS = ['assigned', 'available', 'repair', 'retired']
        if (!CATS.includes(category)) fail('VALIDATION', 'Invalid asset category')
        if (!CONDS.includes(condition)) fail('VALIDATION', 'Invalid asset condition')
        let cleanTag = String(tag || '').trim().toUpperCase()
        if (!cleanTag) {
          let idx = d.staffAssets.length + 1
          while (d.staffAssets.some((x) => x.tag === `AST-${String(idx).padStart(3, '0')}`)) idx++
          cleanTag = `AST-${String(idx).padStart(3, '0')}`
        } else if (d.staffAssets.some((x) => x.tag.toLowerCase() === cleanTag.toLowerCase())) {
          fail('DUPLICATE', 'An asset with this tag already exists')
        }
        let ownerId = assignedTo || null
        if (ownerId) {
          const staff = userById(d, ownerId)
          if (['client', 'support'].includes(staff.role) || staff.active === false) fail('VALIDATION', 'Assign assets to active staff only')
        }
        let nextStatus = status || (ownerId ? 'assigned' : 'available')
        if (!STATS.includes(nextStatus)) fail('VALIDATION', 'Invalid asset status')
        if (nextStatus === 'assigned' && !ownerId) fail('VALIDATION', 'Select a staff member to mark as assigned')
        if (['available', 'retired'].includes(nextStatus)) ownerId = null
        const issuedDate = ownerId ? (assignedOn || today()) : ''
        const a = {
          id: uid('sa'),
          tag: cleanTag,
          name: cleanName,
          category,
          serialNo: String(serialNo || '').trim(),
          assignedTo: ownerId,
          assignedOn: issuedDate,
          condition,
          status: ownerId && nextStatus === 'available' ? 'assigned' : nextStatus,
          notes: String(notes || '').trim(),
          updatedAt: now(),
        }
        d.staffAssets.unshift(a)
        if (ownerId && ownerId !== u.id) notify(d, ownerId, { type: 'info', title: `Asset issued: ${a.name}`, body: a.tag, link: '/people/assets' })
        return done(a.id, { target: { type: 'asset', id: a.id, label: `${a.tag} ${a.name}` }, summary: `Added asset ${a.tag} (${a.name})${ownerId ? ` — assigned to ${userById(d, ownerId).name}` : ''}` })
      })
    },
    updateAsset(actorId, id, patch = {}) {
      return tx(actorId, 'people.asset_update', (d, u) => {
        if (!can(u, 'people.manage') && !can(u, 'settings.users')) fail('FORBIDDEN', 'Only HR, Admin or Partner can update staff assets')
        d.staffAssets ||= []
        const a = d.staffAssets.find((x) => x.id === id) || fail('NOT_FOUND', 'Asset not found')
        const CATS = ['laptop', 'monitor', 'mobile', 'dsc_token', 'access_card', 'accessory', 'other']
        const CONDS = ['good', 'fair', 'damaged']
        const STATS = ['assigned', 'available', 'repair', 'retired']
        if ('name' in patch) {
          const clean = String(patch.name || '').trim()
          if (!clean) fail('VALIDATION', 'Asset name is required')
          a.name = clean
        }
        if ('tag' in patch) {
          const cleanTag = String(patch.tag || '').trim().toUpperCase()
          if (!cleanTag) fail('VALIDATION', 'Asset tag is required')
          if (d.staffAssets.some((x) => x.id !== id && x.tag.toLowerCase() === cleanTag.toLowerCase())) fail('DUPLICATE', 'An asset with this tag already exists')
          a.tag = cleanTag
        }
        if ('category' in patch) {
          if (!CATS.includes(patch.category)) fail('VALIDATION', 'Invalid asset category')
          a.category = patch.category
        }
        if ('condition' in patch) {
          if (!CONDS.includes(patch.condition)) fail('VALIDATION', 'Invalid asset condition')
          a.condition = patch.condition
        }
        if ('serialNo' in patch) a.serialNo = String(patch.serialNo || '').trim()
        if ('notes' in patch) a.notes = String(patch.notes || '').trim()
        if ('assignedTo' in patch) {
          const nextOwner = patch.assignedTo || null
          if (nextOwner) {
            const staff = userById(d, nextOwner)
            if (['client', 'support'].includes(staff.role) || staff.active === false) fail('VALIDATION', 'Assign assets to active staff only')
            a.assignedTo = nextOwner
            a.assignedOn = patch.assignedOn || a.assignedOn || today()
            if (!('status' in patch) && a.status === 'available') a.status = 'assigned'
          } else {
            a.assignedTo = null
            a.assignedOn = ''
            if (!('status' in patch) && a.status === 'assigned') a.status = 'available'
          }
        }
        if ('assignedOn' in patch && !('assignedTo' in patch)) a.assignedOn = patch.assignedOn || ''
        if ('status' in patch) {
          if (!STATS.includes(patch.status)) fail('VALIDATION', 'Invalid asset status')
          if (patch.status === 'assigned' && !a.assignedTo) fail('VALIDATION', 'Select a staff member to mark as assigned')
          a.status = patch.status
          if (['available', 'retired'].includes(a.status)) { a.assignedTo = null; a.assignedOn = '' }
        }
        a.updatedAt = now()
        const who = a.assignedTo ? ` — ${userById(d, a.assignedTo).name}` : ` (${a.status})`
        return done(true, { target: { type: 'asset', id: a.id, label: `${a.tag} ${a.name}` }, summary: `Updated asset ${a.tag} (${a.name})${who}` })
      })
    },
    removeAsset(actorId, id) {
      return tx(actorId, 'people.asset_remove', (d, u) => {
        if (!can(u, 'people.manage') && !can(u, 'settings.users')) fail('FORBIDDEN', 'Only HR, Admin or Partner can remove staff assets')
        d.staffAssets ||= []
        const idx = d.staffAssets.findIndex((x) => x.id === id)
        if (idx < 0) fail('NOT_FOUND', 'Asset not found')
        const [removed] = d.staffAssets.splice(idx, 1)
        return done(true, { target: { type: 'asset', id }, summary: `Removed asset ${removed.tag} (${removed.name})` })
      })
    },
  }
}
