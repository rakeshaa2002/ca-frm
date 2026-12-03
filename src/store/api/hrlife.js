// Employee and articleship lifecycle: records, salary and stipend revisions, stipend runs, payments, statutory
// dues, reimbursement claims, joining, exit with full-and-final, HR requests and HR settings.
import { fail } from '../../domain/errors.js'
import { requirePerm, can, ROLES, STAFF_ROLES } from '../../domain/rbac.js'
import * as H from '../../domain/hrlife.js'
import * as L from '../../domain/ledger.js'
import { isOpen } from '../../domain/tasks.js'
import { uid } from '../../lib/rng.js'
import { monthEnd, addDays, addMonths, fmtMonth } from '../../lib/dates.js'

const PAN = /^[A-Z]{5}\d{4}[A-Z]$/
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/
const RECEIPT = /\.(pdf|jpe?g|png|webp)$/i
const SELF_FIELDS = ['phone', 'personalEmail', 'address', 'emergencyName', 'emergencyPhone']
const HR_FIELDS = [...SELF_FIELDS, 'bankAccount', 'ifsc', 'pan', 'uan', 'probationEnds', 'confirmedOn']

// firm finance: whoever may keep the firm's own books
export const isFinance = (u) => can(u, 'accounting.firm_books')
export const isHr = (u) => can(u, 'people.manage')

// Approved revisions take effect in the first month on or after their date.
export function applyRevisions(d, month) {
  for (const r of [...(d.salaryRevisions || [])].sort((a, b) => a.from.localeCompare(b.from))) {
    if (r.status !== 'approved' || r.applied || r.from.slice(0, 7) > month) continue
    if (r.kind === 'stipend') (d.stipends ||= {})[r.userId] = { amount: r.amount, from: r.from }
    else (d.salaries ||= {})[r.userId] = { ...(d.salaries[r.userId] || { hraPct: 0.5 }), ctcAnnual: r.amount, basicPct: r.basicPct, pf: r.pf, otEligible: r.otEligible, revisedOn: r.from, revisedBy: r.decidedBy }
    r.applied = true
  }
}

export function hrLifeApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const find = (list, id, what) => (list || []).find((x) => x.id === id) || fail('NOT_FOUND', `${what} not found`)
  const person = (d, id) => d.users.find((u) => u.id === id && H.isStaff(u)) || fail('NOT_FOUND', 'Staff member not found')
  const ref = (u) => ({ type: 'user', id: u.id, label: u.name })
  const hrPeople = (d) => d.users.filter((u) => u.active !== false && H.isStaff(u) && isHr(u))
  const tellHr = (d, n, but) => hrPeople(d).filter((u) => u.id !== but).forEach((u) => notify(d, u.id, n))
  const need = (ok, message) => { if (!ok) fail('FORBIDDEN', message) }
  const ledger = (d, code, name, group) => {
    const eid = d.firm.entityId
    let a = d.books.accounts.find((x) => x.entityId === eid && (x.code === code || x.id === `${eid}:${code}`))
    if (!a) { a = { id: `${eid}:${code}`, entityId: eid, code, name, group, tags: [] }; d.books.accounts.push(a) }
    return a
  }
  // one posted journal in the firm's own books: prepared by one person, approved by another
  const post = (d, { date, narration, lines, meta, preparer, approver, reference }) => {
    const eid = d.firm.entityId
    const fy = L.fyFor(d.books, eid, date) || fail('VALIDATION', 'Firm books have no open year for this date')
    if (fy.status === 'closed') fail('LOCKED_PERIOD', 'That financial year is closed')
    const j = L.createJournal(d.books, { entityId: eid, type: 'journal', date, ref: reference, narration, lines, meta }, { by: preparer, now: now() })
    L.submitJournal(d.books, j.id, { by: preparer, now: now() }); L.approveJournal(d.books, j.id, { by: approver, now: now() }); L.postJournal(d.books, j.id, { by: approver, now: now() })
    return j
  }
  const act = (action, fn) => (actorId, ...args) => tx(actorId, action, (d, u) => fn(d, u, ...args))

  return {
    // ── records ──
    saveProfile: act('hr.profile', (d, u, userId, patch = {}) => {
      const t = person(d, userId)
      need(isHr(u) || u.id === userId, 'You can only edit your own details')
      const allowed = isHr(u) ? HR_FIELDS : SELF_FIELDS
      const clean = {}
      for (const k of Object.keys(patch)) {
        if (!allowed.includes(k)) fail('FORBIDDEN', 'HR updates bank, tax and employment details')
        clean[k] = String(patch[k] ?? '').trim()
      }
      if (clean.pan) { clean.pan = clean.pan.toUpperCase(); if (!PAN.test(clean.pan)) fail('VALIDATION', 'PAN looks wrong — 5 letters, 4 digits, 1 letter') }
      if (clean.ifsc) { clean.ifsc = clean.ifsc.toUpperCase(); if (!IFSC.test(clean.ifsc)) fail('VALIDATION', 'IFSC looks wrong — e.g. HDFC0001234') }
      if (clean.bankAccount && !/^\d{9,18}$/.test(clean.bankAccount)) fail('VALIDATION', 'Bank account must be 9 to 18 digits')
      d.hrProfiles ||= {}; d.hrProfiles[userId] = { ...(d.hrProfiles[userId] || {}), ...clean }
      return done(true, { target: ref(t), summary: `Updated ${Object.keys(clean).join(', ')} for ${t.name}` })
    }),
    revealField: act('hr.reveal', (d, u, userId, field) => {
      const t = person(d, userId)
      need(u.id === userId || isHr(u) || can(u, 'payroll.manage'), 'You cannot see this detail')
      if (!['bankAccount', 'pan', 'uan'].includes(field)) fail('VALIDATION', 'Unknown field')
      return done(d.hrProfiles?.[userId]?.[field] || '', { target: ref(t), summary: `Revealed ${field} of ${t.name}` })
    }),
    acknowledgePolicy: act('hr.policy_ack', (d, u, articleId) => {
      const k = find(d.knowledge, articleId, 'Policy')
      d.hrProfiles ||= {}; const p = (d.hrProfiles[u.id] ||= {}); (p.policyAck ||= {})[articleId] = today()
      return done(true, { summary: `Acknowledged “${k.title}”` })
    }),

    // ── salary and stipend revisions, advances ──
    proposeRevision: act('payroll.revision', (d, u, userId, { kind = 'salary', amount, basicPct = 0.4, pf = true, otEligible = false, from, reason } = {}) => {
      requirePerm(u, 'payroll.manage', 'change pay')
      const t = person(d, userId)
      if (userId === u.id) fail('MAKER_CHECKER', 'You cannot change your own pay')
      const value = Math.round(Number(amount))
      if (kind === 'salary' && !(value >= 100000)) fail('VALIDATION', 'Annual CTC looks too low — enter the yearly amount in rupees')
      if (kind === 'stipend' && !(value >= 1000)) fail('VALIDATION', 'Enter the monthly stipend in rupees')
      if (!from) fail('VALIDATION', 'Choose the date it applies from')
      if (!reason?.trim()) fail('VALIDATION', 'Give a reason')
      d.salaryRevisions ||= []
      if (d.salaryRevisions.some((r) => r.userId === userId && r.status === 'proposed')) fail('DUPLICATE', 'A change for this person is already waiting for approval')
      const before = kind === 'stipend' ? d.stipends?.[userId]?.amount : d.salaries?.[userId]?.ctcAnnual
      const r = { id: uid('rv'), userId, kind, amount: value, previous: before || null, basicPct: Number(basicPct) || 0.4, pf: !!pf, otEligible: !!otEligible, from, reason: reason.trim(), status: 'proposed', proposedBy: u.id, proposedAt: now() }
      d.salaryRevisions.unshift(r)
      d.users.filter((x) => x.id !== u.id && x.active !== false && can(x, 'payroll.manage')).forEach((x) => notify(d, x.id, { type: 'approval', title: `Pay change to approve — ${t.name}`, body: r.reason, link: '/people/pay/salary' }))
      return done(r.id, { target: ref(t), summary: `Proposed ${kind} change for ${t.name} from ${from}`, before: { amount: before || null }, after: { amount: value } })
    }),
    decideRevision: act('payroll.revision_decide', (d, u, id, approve) => {
      requirePerm(u, 'payroll.manage', 'approve pay changes')
      const r = find(d.salaryRevisions, id, 'Pay change'); const t = person(d, r.userId)
      if (r.status !== 'proposed') fail('INVALID_TRANSITION', 'Already decided')
      if (r.proposedBy === u.id || r.userId === u.id) fail('MAKER_CHECKER', 'Someone else must approve this pay change')
      r.status = approve ? 'approved' : 'rejected'; r.decidedBy = u.id; r.decidedAt = now()
      if (approve) applyRevisions(d, today().slice(0, 7))
      notify(d, r.proposedBy, { type: 'approval', title: `Pay change ${r.status} — ${t.name}`, body: r.reason, link: '/people/pay/salary' })
      return done(r.status, { target: ref(t), summary: `Pay change ${r.status} for ${t.name} (from ${r.from})` })
    }),
    addAdvance: act('payroll.advance', (d, u, userId, { amount, monthly, reason } = {}) => {
      requirePerm(u, 'payroll.manage', 'record advances')
      const t = person(d, userId)
      if (userId === u.id) fail('MAKER_CHECKER', 'You cannot record your own advance')
      const a = Math.round(Number(amount)); const m = Math.round(Number(monthly))
      if (!(a > 0 && m > 0 && m <= a)) fail('VALIDATION', 'Enter the advance and a monthly recovery no larger than it')
      if (!d.salaries?.[userId]) fail('VALIDATION', 'Advances are recovered from salary — this person has none')
      d.advances ||= []; d.advances.unshift({ id: uid('av'), userId, amount: a, monthly: m, recovered: 0, from: today().slice(0, 7), reason: String(reason || '').trim(), by: u.id, at: now() })
      return done(true, { target: ref(t), summary: `Salary advance recorded for ${t.name}: ₹${a.toLocaleString('en-IN')}, ₹${m.toLocaleString('en-IN')} a month` })
    }),

    // ── stipend run ──
    prepareStipend: act('stipend.prepare', (d, u, month) => {
      requirePerm(u, 'payroll.manage', 'prepare stipend')
      if (!/^\d{4}-\d{2}$/.test(month) || month > today().slice(0, 7)) fail('VALIDATION', 'Choose this month or an earlier one')
      d.stipendRuns ||= []
      if (d.stipendRuns.some((r) => r.month === month && r.status !== 'rejected')) fail('DUPLICATE', 'Stipend for this month already exists')
      applyRevisions(d, month)
      const lines = H.stipendRun(d, month)
      if (!lines.length) fail('VALIDATION', 'No articles with a stipend')
      const r = { id: uid('sp'), month, label: fmtMonth(month), lines, total: lines.reduce((s, l) => s + l.net, 0), status: 'submitted', preparedBy: u.id, preparedAt: now(), payments: {} }
      d.stipendRuns.unshift(r)
      d.users.filter((x) => x.id !== u.id && x.active !== false && can(x, 'payroll.manage')).forEach((x) => notify(d, x.id, { type: 'approval', title: `Stipend ${r.label} ready for approval`, body: `${lines.length} article(s)`, link: '/people/pay/stipend' }))
      return done(r.id, { target: { type: 'stipend', id: r.id, label: r.label }, summary: `Stipend prepared for ${r.label}: ${lines.length} article(s)` })
    }),
    decideStipend: act('stipend.decide', (d, u, id, approve, note = '') => {
      requirePerm(u, 'payroll.manage', 'approve stipend')
      const r = find(d.stipendRuns, id, 'Stipend run')
      if (r.status !== 'submitted') fail('INVALID_TRANSITION', 'Not awaiting approval')
      if (r.preparedBy === u.id) fail('MAKER_CHECKER', 'The person who prepared the stipend cannot approve it')
      if (!approve) {
        if (!note.trim()) fail('VALIDATION', 'Say what needs correcting')
        r.status = 'rejected'; r.note = note.trim()
        return done('rejected', { summary: `Stipend ${r.label} returned: ${r.note}` })
      }
      const j = post(d, { date: monthEnd(`${r.month}-01`), reference: `STIP-${r.month}`, narration: `Article stipend for ${r.label}`, meta: { stipendRun: r.id }, preparer: r.preparedBy, approver: u.id, lines: [{ accountId: ledger(d, 'stipend', 'Article stipend', 'indirect_expenses').id, dr: r.total * 100, cr: 0 }, { accountId: ledger(d, 'stippay', 'Stipend payable', 'current_liabilities').id, dr: 0, cr: r.total * 100 }] })
      r.status = 'approved'; r.approvedBy = u.id; r.approvedAt = now(); r.journalId = j.id
      r.lines.forEach((l) => notify(d, l.userId, { type: 'payslip', title: `Stipend statement for ${r.label}`, body: `₹${l.net.toLocaleString('en-IN')}`, link: '/people/pay' }))
      return done(j.number, { entityId: d.firm.entityId, summary: `Stipend ${r.label} approved and posted as ${j.number}` })
    }),

    // ── payment of an approved payroll or stipend run ──
    recordPayment: act('payroll.payment', (d, u, kind, runId, userIds, { status = 'paid', date, reference = '' } = {}) => {
      need(isFinance(u) || can(u, 'payroll.manage'), 'Only finance or HR can record payments')
      const r = find(kind === 'stipend' ? d.stipendRuns : d.payrollRuns, runId, 'Run')
      if (r.status !== 'approved') fail('INVALID_TRANSITION', 'Approve the run before recording payment')
      if (!['paid', 'failed', 'returned'].includes(status)) fail('VALIDATION', 'Unknown payment status')
      if (status === 'paid' && !reference.trim()) fail('VALIDATION', 'Enter the bank reference')
      const ids = userIds.filter((id) => r.lines.some((l) => l.userId === id))
      if (!ids.length) fail('VALIDATION', 'Choose who was paid')
      r.payments ||= {}
      ids.forEach((id) => { r.payments[id] = { status, date: date || today(), ref: reference.trim(), by: u.id } })
      return done(ids.length, { summary: `${r.label}: ${ids.length} payment(s) marked ${status}${reference ? ` · ${reference.trim()}` : ''}` })
    }),
    // full account numbers leave the screen here, so the export itself is logged
    bankExport: act('payroll.bank_export', (d, u, kind, runId) => {
      need(isFinance(u) || can(u, 'payroll.manage'), 'Only finance or HR can export bank files')
      const r = find(kind === 'stipend' ? d.stipendRuns : d.payrollRuns, runId, 'Run')
      if (r.status !== 'approved') fail('INVALID_TRANSITION', 'Approve the run first')
      const rows = r.lines.filter((l) => r.payments?.[l.userId]?.status !== 'paid').map((l) => { const p = d.hrProfiles?.[l.userId] || {}; return [l.name, p.bankAccount || '', p.ifsc || '', l.net, `${kind === 'stipend' ? 'Stipend' : 'Salary'} ${r.label}`] })
      return done({ head: ['Name', 'Account', 'IFSC', 'Amount', 'Narration'], rows }, { summary: `Bank transfer file exported for ${r.label} (${rows.length} payments, full account numbers)` })
    }),
    payStatutory: act('payroll.statutory', (d, u, id, { paidOn, reference, evidence = '' } = {}) => {
      need(isFinance(u) || can(u, 'payroll.manage'), 'Only finance or HR can record statutory payments')
      const s = find(d.statutory, id, 'Statutory due')
      if (s.status === 'paid') fail('CONFLICT', 'Already marked paid')
      if (!reference?.trim()) fail('VALIDATION', 'Enter the challan or reference number')
      Object.assign(s, { status: 'paid', paidOn: paidOn || today(), ref: reference.trim(), evidence: String(evidence).trim(), by: u.id })
      return done(true, { summary: `${H.STATUTORY[s.type]} for ${fmtMonth(s.month)} marked paid · ${s.ref}` })
    }),

    // ── reimbursement claims (never part of salary) ──
    submitClaim: act('claim.submit', (d, u, { id = null, date, category, amount, purpose, entityId = '', notes = '', receipt = null } = {}) => {
      requirePerm(u, 'attendance.self', 'claim expenses')
      const value = Math.round(Number(amount))
      if (!H.CLAIM_CATS[category]) fail('VALIDATION', 'Choose a category')
      if (!(value > 0)) fail('VALIDATION', 'Enter the amount')
      if (!date || date > today()) fail('VALIDATION', 'Enter the date you spent it')
      if (!purpose?.trim()) fail('VALIDATION', 'Say what it was for')
      const old = id ? find(d.claims, id, 'Claim') : null
      if (old && (old.userId !== u.id || old.status !== 'returned')) fail('INVALID_TRANSITION', 'Only your returned claims can be sent again')
      const file = receipt || old?.receipt
      if (!file?.name) fail('VALIDATION', 'Attach the receipt')
      if (!RECEIPT.test(file.name)) fail('VALIDATION', 'Receipt must be a PDF or a photo')
      if (entityId) find(d.entities, entityId, 'Client')
      d.claims ||= []
      if (d.claims.some((c) => c !== old && c.userId === u.id && c.date === date && c.amount === value && c.category === category && c.status !== 'rejected')) fail('DUPLICATE', 'You already claimed this amount for that date and category')
      const c = old || { id: uid('cl'), userId: u.id, history: [] }
      Object.assign(c, { date, category, amount: value, purpose: purpose.trim(), entityId: entityId || '', notes: notes.trim(), receipt: file, status: u.managerId ? 'submitted' : 'reviewed', submittedAt: now() })
      c.history.push({ at: now(), by: u.id, text: old ? 'Sent again' : 'Submitted' })
      if (!old) d.claims.unshift(c)
      notify(d, u.managerId, { type: 'approval', title: `Expense claim — ${u.name}`, body: `₹${value.toLocaleString('en-IN')} · ${c.purpose}`, link: '/people/claims' })
      return done(c.id, { entityId: c.entityId || null, summary: `Expense claim ₹${value.toLocaleString('en-IN')}: ${c.purpose}` })
    }),
    decideClaim: act('claim.decide', (d, u, id, decision, note = '') => {
      const c = find(d.claims, id, 'Claim'); const t = person(d, c.userId)
      if (c.userId === u.id) fail('MAKER_CHECKER', 'You cannot decide your own claim')
      if (!['approve', 'return', 'reject'].includes(decision)) fail('VALIDATION', 'Unknown decision')
      if (!['submitted', 'reviewed'].includes(c.status)) fail('INVALID_TRANSITION', 'This claim is not waiting for a decision')
      const managerStep = c.status === 'submitted'
      if (managerStep) need(t.managerId === u.id || can(u, 'settings.manage'), 'The reporting manager reviews this claim first')
      else need(isFinance(u), 'Finance approves this claim')
      if (decision !== 'approve' && !note.trim()) fail('VALIDATION', 'Say why')
      if (decision === 'approve' && !managerStep) {
        const cat = H.CLAIM_CATS[c.category]
        const j = post(d, { date: today(), reference: `CLM-${c.id.slice(-6)}`, narration: `Reimbursement — ${t.name}: ${c.purpose}`, meta: { claim: c.id }, preparer: c.userId, approver: u.id, lines: [{ accountId: ledger(d, cat.ledger, cat.label, 'indirect_expenses').id, dr: c.amount * 100, cr: 0 }, { accountId: ledger(d, 'reimbpay', 'Reimbursements payable', 'current_liabilities').id, dr: 0, cr: c.amount * 100 }] })
        c.journalId = j.id
      }
      c.status = decision === 'reject' ? 'rejected' : decision === 'return' ? 'returned' : managerStep ? 'reviewed' : 'approved'
      c.history.push({ at: now(), by: u.id, text: `${H.CLAIM_STAGE[c.status].label}${note.trim() ? ` — ${note.trim()}` : ''}` })
      notify(d, c.userId, { type: 'approval', title: `Claim ${H.CLAIM_STAGE[c.status].label.toLowerCase()}`, body: note.trim() || c.purpose, link: '/people/claims' })
      if (c.status === 'reviewed') d.users.filter((x) => x.active !== false && isFinance(x) && x.id !== u.id).forEach((x) => notify(d, x.id, { type: 'approval', title: `Claim for finance — ${t.name}`, body: c.purpose, link: '/people/claims' }))
      return done(c.status, { target: { type: 'claim', id: c.id, label: t.name }, summary: `Claim of ${t.name}: ${H.CLAIM_STAGE[c.status].label}` })
    }),
    payClaim: act('claim.pay', (d, u, id, { date, reference } = {}) => {
      need(isFinance(u), 'Finance records reimbursement payments')
      const c = find(d.claims, id, 'Claim')
      if (c.userId === u.id) fail('MAKER_CHECKER', 'You cannot pay your own claim')
      if (c.status !== 'approved') fail('INVALID_TRANSITION', 'Only approved claims can be paid')
      if (!reference?.trim()) fail('VALIDATION', 'Enter the payment reference')
      Object.assign(c, { status: 'paid', paidOn: date || today(), ref: reference.trim() })
      c.history.push({ at: now(), by: u.id, text: `Paid · ${c.ref}` })
      notify(d, c.userId, { type: 'approval', title: 'Claim paid', body: `₹${c.amount.toLocaleString('en-IN')} · ${c.ref}`, link: '/people/claims' })
      return done(true, { target: { type: 'claim', id: c.id }, summary: `Claim paid ₹${c.amount.toLocaleString('en-IN')} · ${c.ref}` })
    }),

    // ── recruitment and joining ──
    addCandidate: act('hr.candidate_add', (d, u, { name, email, phone = '', position, kind = 'employee', joinDate = '', note = '' } = {}) => {
      requirePerm(u, 'people.manage', 'manage recruitment')
      if (!name?.trim() || !position?.trim()) fail('VALIDATION', 'Enter the name and position')
      if (!/^\S+@\S+\.\S+$/.test(email || '')) fail('VALIDATION', 'Enter an email address')
      d.candidates ||= []
      const c = { id: uid('cd'), name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim(), position: position.trim(), kind: kind === 'article' ? 'article' : 'employee', joinDate, note: note.trim(), stage: 'applied', checklist: {}, history: [{ at: now(), by: u.id, text: 'Application added' }] }
      d.candidates.unshift(c)
      return done(c.id, { summary: `Candidate added: ${c.name} — ${c.position}` })
    }),
    moveCandidate: act('hr.candidate_stage', (d, u, id, stage, { joinDate } = {}) => {
      requirePerm(u, 'people.manage', 'manage recruitment')
      const c = find(d.candidates, id, 'Candidate')
      if (!H.CANDIDATE_STAGES[stage] || stage === 'joined') fail('VALIDATION', 'Choose a stage')
      if (c.stage === 'joined') fail('IMMUTABLE', 'This person has already joined')
      if (stage === 'joining' && !(joinDate || c.joinDate)) fail('VALIDATION', 'Enter the joining date')
      c.stage = stage; if (joinDate) c.joinDate = joinDate
      c.history.push({ at: now(), by: u.id, text: H.CANDIDATE_STAGES[stage] })
      return done(true, { summary: `${c.name}: ${H.CANDIDATE_STAGES[stage]}` })
    }),
    tickJoining: act('hr.joining_item', (d, u, id, key, value) => {
      requirePerm(u, 'people.manage', 'manage onboarding')
      const c = find(d.candidates, id, 'Candidate')
      if (!H.joinItems(c)[key]) fail('VALIDATION', 'Unknown checklist item')
      c.checklist[key] = !!value
      return done(true, { summary: `${c.name}: ${H.joinItems(c)[key]} — ${value ? 'done' : 'pending'}` })
    }),
    // the approved joining record becomes a staff login plus an employee or article profile
    convertCandidate: act('hr.candidate_join', (d, u, id, { email, role, designation, department = '', managerId = '', ctcAnnual = 0, stipend = 0, principalId = '' } = {}) => {
      requirePerm(u, 'people.manage', 'create staff records')
      requirePerm(u, 'settings.users', 'create staff logins')
      const c = find(d.candidates, id, 'Candidate')
      if (c.stage !== 'joining') fail('INVALID_TRANSITION', 'Move the candidate to Joining first')
      const items = H.joinItems(c)
      const left = Object.keys(items).filter((k) => !c.checklist[k])
      if (left.length) fail('VALIDATION', `Finish the joining checklist first (${left.length} left)`)
      if (!STAFF_ROLES.includes(role) || ROLES[role].perms.some((p) => ['settings.users', 'settings.manage'].includes(p))) fail('VALIDATION', 'Choose an access role without administration rights')
      const mail = String(email || '').trim().toLowerCase()
      if (!/^\S+@\S+\.\S+$/.test(mail)) fail('VALIDATION', 'Enter the work email')
      if (d.users.some((x) => x.email?.toLowerCase() === mail)) fail('DUPLICATE', 'A user with this email already exists')
      const manager = managerId ? person(d, managerId) : null
      if (c.kind === 'article') { person(d, principalId || fail('VALIDATION', 'Choose the principal')); if (!(Number(stipend) >= 1000)) fail('VALIDATION', 'Enter the monthly stipend') }
      const title = String(designation || c.position).trim()
      const staff = { id: uid('u'), name: c.name, role, title, team: department.trim() || 'Tax', managerId: manager?.id || null, skills: [], costRate: 0, billRate: 0, joinedOn: c.joinDate || today(), email: mail, phone: c.phone, active: true, status: 'active', mfa: !!d.settings.security?.mfaRoles?.includes(role), capacity: 8, branchId: d.firm.branches[0]?.id || 'br_blr', leaveBalance: { ...H.hrConfig(d).leaveYear } }
      d.users.push(staff)
      d.employees ||= []; d.employees.unshift({ id: uid('em'), userId: staff.id, code: `IM-${String(100 + d.users.length)}`, designation: title, department: staff.team, managerId: staff.managerId || '', employedOn: staff.joinedOn, employment: c.kind === 'article' ? 'intern' : 'probation', status: 'active', notes: '', createdAt: now(), updatedAt: now() })
      d.hrProfiles ||= {}; d.hrProfiles[staff.id] = { phone: c.phone, personalEmail: c.email, ...(c.kind === 'employee' ? { probationEnds: addMonths(staff.joinedOn, 6) } : {}) }
      d.salaryRevisions ||= []
      const first = (kind, amount, basicPct, pf) => d.salaryRevisions.unshift({ id: uid('rv'), userId: staff.id, kind, amount: Math.round(Number(amount)), previous: null, basicPct, pf, otEligible: false, from: staff.joinedOn, reason: 'Joining offer', status: 'proposed', proposedBy: u.id, proposedAt: now() })
      if (c.kind === 'article') {
        d.articles ||= []; d.articles.unshift({ id: uid('ar'), userId: staff.id, principalId, regNo: '', start: staff.joinedOn, expectedEnd: addDays(addMonths(staff.joinedOn, 24), -1), status: 'active', milestones: [], log: [], exams: [] })
        first('stipend', stipend, 1, false)
      } else if (Number(ctcAnnual) > 0) first('salary', ctcAnnual, 0.4, true)
      c.stage = 'joined'; c.userId = staff.id; c.history.push({ at: now(), by: u.id, text: `Joined as ${title}` })
      return done(staff.id, { target: ref(staff), summary: `${staff.name} joined as ${title}; profile and login created, pay waiting for approval` })
    }),

    // ── articleship ──
    saveArticle: act('hr.article', (d, u, userId, patch = {}) => {
      requirePerm(u, 'people.manage', 'update articleship records')
      const t = person(d, userId)
      const a = H.articleOf(d, userId) || fail('NOT_FOUND', 'No live articleship record')
      for (const k of ['principalId', 'regNo', 'start', 'expectedEnd']) if (k in patch) a[k] = String(patch[k] || '').trim()
      if (a.expectedEnd && a.expectedEnd <= a.start) fail('VALIDATION', 'Expected completion must be after the start date')
      return done(true, { target: ref(t), summary: `Updated articleship record of ${t.name}` })
    }),
    addTraining: act('hr.training_note', (d, u, userId, { text, date, milestone = false } = {}) => {
      const t = person(d, userId)
      const a = H.articleOf(d, userId) || fail('NOT_FOUND', 'No live articleship record')
      need(isHr(u) || u.id === a.principalId || u.id === t.managerId, 'The principal, manager or HR records training')
      if (!text?.trim()) fail('VALIDATION', 'Describe the training or review')
      if (milestone) a.milestones.push({ text: text.trim(), done: false, date: date || '' })
      else a.log.unshift({ date: date || today(), text: text.trim(), by: u.id })
      return done(true, { target: ref(t), summary: `${milestone ? 'Training milestone' : 'Training review'} added for ${t.name}` })
    }),
    tickMilestone: act('hr.milestone', (d, u, userId, index, value) => {
      const t = person(d, userId)
      const a = H.articleOf(d, userId) || fail('NOT_FOUND', 'No live articleship record')
      need(isHr(u) || u.id === a.principalId || u.id === t.managerId, 'The principal, manager or HR signs off training')
      const m = a.milestones[index] || fail('NOT_FOUND', 'Milestone not found')
      m.done = !!value; m.date = value ? today() : ''; m.by = value ? u.id : null
      return done(true, { target: ref(t), summary: `${m.text}: ${value ? 'completed' : 'reopened'} (${t.name})` })
    }),

    // ── exit, completion, transfer; full-and-final ──
    startExit: act('hr.exit_start', (d, u, userId, { type, noticeDate, lastDay, reason } = {}) => {
      const t = person(d, userId)
      const article = H.articleOf(d, userId)
      const kind = article ? 'article' : 'employee'
      need(isHr(u) || (u.id === userId && type === 'resignation'), 'HR records exits; you can submit your own resignation')
      if (!H.EXIT_TYPES[kind][type]) fail('VALIDATION', 'Choose the kind of exit')
      if (can(t, 'settings.manage')) fail('FORBIDDEN', 'Partner exits need a separate process')
      const notice = noticeDate || today()
      if (!lastDay || lastDay < notice) fail('VALIDATION', 'Choose the last working day')
      if (!reason?.trim()) fail('VALIDATION', 'Give a reason')
      d.exits ||= []
      if (d.exits.some((x) => x.userId === userId && x.status !== 'closed')) fail('DUPLICATE', 'An exit is already open for this person')
      const x = { id: uid('ex'), userId, kind, type, noticeDate: notice, lastDay, reason: reason.trim(), status: 'requested', requestedBy: u.id, requestedAt: now(), checklist: {}, settlement: null }
      d.exits.unshift(x)
      tellHr(d, { type: 'approval', title: `${H.EXIT_TYPES[kind][type]} — ${t.name}`, body: `Last day ${lastDay}`, link: '/people/team/exits' }, u.id)
      return done(x.id, { target: ref(t), summary: `${H.EXIT_TYPES[kind][type]} recorded for ${t.name}, last day ${lastDay}` })
    }),
    approveExit: act('hr.exit_approve', (d, u, id) => {
      requirePerm(u, 'people.manage', 'approve exits')
      const x = find(d.exits, id, 'Exit')
      if (x.status !== 'requested') fail('INVALID_TRANSITION', 'Already approved')
      if (x.userId === u.id || x.requestedBy === u.id) fail('MAKER_CHECKER', 'Someone else must approve this exit')
      x.status = 'notice'; x.approvedBy = u.id
      notify(d, x.userId, { type: 'attendance', title: 'Exit approved', body: `Last working day ${x.lastDay}`, link: '/people/profile' })
      return done(true, { summary: `Exit approved for ${person(d, x.userId).name}` })
    }),
    tickExit: act('hr.exit_item', (d, u, id, key, value) => {
      requirePerm(u, 'people.manage', 'run exits')
      const x = find(d.exits, id, 'Exit')
      if (x.status !== 'notice') fail('INVALID_TRANSITION', 'Approve the exit first')
      if (!H.exitItems(x)[key]) fail('VALIDATION', 'Unknown checklist item')
      if (value && key === 'handover') { const n = d.tasks.filter((t) => t.assigneeId === x.userId && isOpen(t)).length; if (n) fail('VALIDATION', `${n} open task(s) still belong to this person — hand them over first`) }
      if (value && key === 'assets') { const n = (d.staffAssets || []).filter((a) => a.assignedTo === x.userId).length; if (n) fail('VALIDATION', `${n} asset(s) still issued to this person`) }
      x.checklist[key] = !!value
      return done(true, { summary: `${person(d, x.userId).name}: ${H.exitItems(x)[key]} — ${value ? 'done' : 'pending'}` })
    }),
    prepareSettlement: act('hr.settlement', (d, u, id, { adjustment = 0, note = '' } = {}) => {
      requirePerm(u, 'payroll.manage', 'prepare full-and-final')
      const x = find(d.exits, id, 'Exit')
      if (x.status !== 'notice') fail('INVALID_TRANSITION', 'Approve the exit first')
      if (x.settlement?.status === 'paid') fail('IMMUTABLE', 'Settlement is already paid')
      if (x.userId === u.id) fail('MAKER_CHECKER', 'You cannot prepare your own settlement')
      const s = H.settlement(d, x)
      const extra = Math.round(Number(adjustment)) || 0
      if (extra && !note.trim()) fail('VALIDATION', 'Explain the adjustment')
      x.settlement = { lines: extra ? [...s.lines, [note.trim(), extra]] : s.lines, total: s.total + extra, status: 'prepared', preparedBy: u.id }
      return done(x.settlement.total, { summary: `Full-and-final prepared for ${person(d, x.userId).name}: ₹${x.settlement.total.toLocaleString('en-IN')}` })
    }),
    approveSettlement: act('hr.settlement_approve', (d, u, id) => {
      need(can(u, 'payroll.manage') || isFinance(u), 'Finance or HR approves settlements')
      const x = find(d.exits, id, 'Exit')
      if (x.settlement?.status !== 'prepared') fail('INVALID_TRANSITION', 'Nothing to approve')
      if (x.settlement.preparedBy === u.id || x.userId === u.id) fail('MAKER_CHECKER', 'Someone else must approve this settlement')
      x.settlement.status = 'approved'; x.settlement.approvedBy = u.id
      return done(true, { summary: `Full-and-final approved for ${person(d, x.userId).name}` })
    }),
    paySettlement: act('hr.settlement_pay', (d, u, id, { date, reference } = {}) => {
      need(isFinance(u) || can(u, 'payroll.manage'), 'Finance or HR records the payment')
      const x = find(d.exits, id, 'Exit')
      if (x.settlement?.status !== 'approved') fail('INVALID_TRANSITION', 'Approve the settlement first')
      if (!reference?.trim()) fail('VALIDATION', 'Enter the payment reference (or "nil" when nothing is due)')
      Object.assign(x.settlement, { status: 'paid', paidOn: date || today(), ref: reference.trim() })
      return done(true, { summary: `Full-and-final paid for ${person(d, x.userId).name} · ${reference.trim()}` })
    }),
    closeExit: act('hr.exit_close', (d, u, id) => {
      requirePerm(u, 'people.manage', 'close records')
      const x = find(d.exits, id, 'Exit'); const t = person(d, x.userId)
      if (x.status !== 'notice') fail('INVALID_TRANSITION', 'Approve the exit first')
      if (x.userId === u.id) fail('MAKER_CHECKER', 'You cannot close your own record')
      if (x.lastDay > today()) fail('VALIDATION', `The last working day (${x.lastDay}) has not passed`)
      const left = Object.keys(H.exitItems(x)).filter((k) => !x.checklist[k])
      if (left.length) fail('VALIDATION', `Finish the exit checklist (${left.length} left)`)
      if (x.settlement?.status !== 'paid') fail('VALIDATION', 'Record the full-and-final payment first')
      x.status = 'closed'; x.closedBy = u.id; x.closedAt = now()
      t.active = false; t.status = 'exited'; t.exitedOn = x.lastDay
      const a = H.articleOf(d, x.userId)
      if (a) { a.status = x.type === 'completion' ? 'completed' : x.type === 'transfer' ? 'transferred' : 'terminated'; a.endedOn = x.lastDay }
      const e = (d.employees || []).find((y) => y.userId === x.userId); if (e) e.status = 'inactive'
      return done(true, { target: ref(t), summary: `Record closed for ${t.name}; access removed, history kept` })
    }),

    // ── self-service requests to HR ──
    askHr: act('hr.request', (d, u, { kind, note } = {}) => {
      if (!note?.trim() || !kind?.trim()) fail('VALIDATION', 'Say what you need')
      d.hrRequests ||= []; d.hrRequests.unshift({ id: uid('hq'), userId: u.id, kind: kind.trim(), note: note.trim(), status: 'open', at: now() })
      tellHr(d, { type: 'approval', title: `${kind} — ${u.name}`, body: note.trim(), link: '/people/team' }, u.id)
      return done(true, { summary: `HR request: ${kind}` })
    }),
    answerHr: act('hr.request_answer', (d, u, id, reply) => {
      requirePerm(u, 'people.manage', 'answer HR requests')
      const r = find(d.hrRequests, id, 'Request')
      if (r.userId === u.id) fail('MAKER_CHECKER', 'Someone else answers your request')
      if (!reply?.trim()) fail('VALIDATION', 'Write the reply')
      Object.assign(r, { status: 'done', reply: reply.trim(), by: u.id, doneAt: now() })
      notify(d, r.userId, { type: 'attendance', title: `HR replied — ${r.kind}`, body: r.reply, link: '/people/profile' })
      return done(true, { summary: `Answered HR request of ${person(d, r.userId).name}` })
    }),

    // ── attendance and leave extras ──
    toggleBreak: act('attendance.break', (d, u) => {
      const a = d.attendance.find((x) => x.userId === u.id && x.date === today())
      if (!a?.in || a.out) fail('VALIDATION', 'Check in first')
      const open = (a.breaks ||= []).find((b) => !b.to)
      if (open) open.to = now(); else a.breaks.push({ from: now(), to: null })
      return done(!open, { summary: open ? 'Break ended' : 'Break started' })
    }),
    returnRequest: act('leave.return', (d, u, kind, id, note) => {
      requirePerm(u, 'leave.approve', 'return requests')
      const list = kind === 'leave' ? d.leaves : kind === 'work' ? d.workRequests : d.attendanceCorrections
      const r = find(list, id, 'Request'); const t = person(d, r.userId)
      if (r.userId === u.id) fail('MAKER_CHECKER', 'You cannot decide your own request')
      need(t.managerId === u.id || can(u, 'people.manage') || can(u, 'settings.manage'), 'Only the reporting manager or HR can return this')
      if (r.status !== 'pending') fail('INVALID_TRANSITION', 'Already decided')
      if (!note?.trim()) fail('VALIDATION', 'Say what to change')
      r.status = 'returned'; r.note = note.trim(); r.decidedBy = u.id; r.decidedAt = now()
      notify(d, r.userId, { type: 'changes', title: 'Request returned', body: r.note, link: '/people/leave' })
      return done(true, { summary: `Request of ${t.name} returned: ${r.note}` })
    }),

    // ── settings ──
    saveRules: act('hr.settings', (d, u, patch = {}) => {
      requirePerm(u, 'people.manage', 'change HR rules')
      const cfg = H.hrConfig(d); const next = { ...cfg }
      for (const k of Object.keys(patch)) {
        if (!(k in H.HR_DEFAULTS)) fail('VALIDATION', 'Unknown setting')
        next[k] = typeof H.HR_DEFAULTS[k] === 'object' ? { ...cfg[k], ...patch[k] } : patch[k]
      }
      if (!(next.shift.start < next.shift.end)) fail('VALIDATION', 'Shift must end after it starts')
      if (Object.values(next.statutoryDueDay).some((x) => !(x >= 1 && x <= 28))) fail('VALIDATION', 'Due days must be between 1 and 28')
      d.hrConfig = next
      return done(true, { summary: `HR rules updated: ${Object.keys(patch).join(', ')}`, before: cfg, after: next })
    }),
    addHoliday: act('hr.holiday_add', (d, u, { date, name } = {}) => {
      requirePerm(u, 'people.manage', 'change the holiday calendar')
      if (!date || !name?.trim()) fail('VALIDATION', 'Enter the date and name')
      if (d.holidays.some((h) => h.date === date)) fail('DUPLICATE', 'That date is already a holiday')
      d.holidays.push({ date, name: name.trim() }); d.holidays.sort((a, b) => a.date.localeCompare(b.date))
      return done(true, { summary: `Holiday added: ${name.trim()} (${date})` })
    }),
    removeHoliday: act('hr.holiday_remove', (d, u, date) => {
      requirePerm(u, 'people.manage', 'change the holiday calendar')
      const h = d.holidays.find((x) => x.date === date) || fail('NOT_FOUND', 'Holiday not found')
      d.holidays = d.holidays.filter((x) => x !== h)
      return done(true, { summary: `Holiday removed: ${h.name} (${date})` })
    }),
  }
}
