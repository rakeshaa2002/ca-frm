// Employee and articleship lifecycle: shift rules, salary breakup, stipend, payroll checks, statutory dues,
// reimbursement claims, joining, exit with full-and-final, and the HR reports. Pure rules.
// DEMO RULES — shift timings, due days, leave encashment and settlement arithmetic are firm settings or sample
// values. Validate them with the firm's payroll advisor and the current ICAI articleship requirements.
import { payslip, overtimeFor, lopDays } from './hr.js'
import { addDays, addMonths, monthEnd, diffDays, isoOfMs } from '../lib/dates.js'

export const HR_DEFAULTS = {
  shift: { start: '09:30', end: '18:00', grace: 15, halfDayHours: 4 },
  leaveYear: { casual: 12, earned: 18, sick: 7 },
  stipend: { deductUnpaidLeave: false },
  statutoryDueDay: { tds: 7, pf: 15, esi: 15, pt: 20 }, // of the month after the pay month
  noticeDays: 60,
  encashDaysPerMonth: 30,
}
export const hrConfig = (db) => ({ ...HR_DEFAULTS, ...(db.hrConfig || {}) })

export const isStaff = (u) => !['client', 'support'].includes(u.role)
export const activeStaff = (db) => db.users.filter((u) => isStaff(u) && u.active !== false)
// An article is whoever has a live articleship record, whatever their access role.
export const articleOf = (db, userId) => (db.articles || []).find((a) => a.userId === userId && a.status === 'active') || null

// ───────────── attendance against the shift ─────────────
const minutesOf = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m }
const clockMinutes = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes() }
export const breakHours = (a) => (a?.breaks || []).reduce((s, b) => s + (b.to ? (b.to - b.from) / 3600000 : 0), 0)
export const onBreak = (a) => !!a?.breaks?.some((b) => !b.to)
export function dayFacts(att, cfg = HR_DEFAULTS) {
  const s = cfg.shift
  if (!att?.in) return { worked: 0, breaks: 0, late: false, early: false, halfDay: false, missedOut: false }
  const breaks = breakHours(att)
  const worked = att.out ? Math.max(0, (att.out - att.in) / 3600000 - breaks) : 0
  return {
    worked, breaks,
    late: clockMinutes(att.in) > minutesOf(s.start) + Number(s.grace),
    early: !!att.out && new Date(att.in).getDay() !== 6 && clockMinutes(att.out) < minutesOf(s.end), // Saturdays are short days
    halfDay: !!att.out && worked < Number(s.halfDayHours),
    missedOut: !att.out && att.date < isoOfMs(Date.now()),
  }
}

// ───────────── salary ─────────────
// A month with full attendance: what the structure means before any leave, overtime or adjustment.
export function salaryBreakup(structure) {
  const none = { salaries: { x: structure }, attendance: [], holidays: [], leaves: [], advances: [] }
  const p = payslip(none, { id: 'x', name: '' }, '2026-04')
  const employer = p.employer.pf + p.employer.esi
  return {
    basic: p.earnings.basic, hra: p.earnings.hra, special: p.earnings.special, gross: p.gross,
    deductions: p.deductions, totalDeductions: p.totalDeductions, net: p.net,
    employer: p.employer, ctcMonthly: p.gross + employer, ctcAnnual: structure.ctcAnnual,
  }
}

// ───────────── stipend (kept apart from salary) ─────────────
export function stipendLine(db, userId, month) {
  const s = db.stipends?.[userId]; const u = db.users.find((x) => x.id === userId)
  if (!s || !u) return null
  const amount = Math.round(s.amount)
  const unpaid = lopDays(db, userId, month)
  const deduction = hrConfig(db).stipend.deductUnpaidLeave ? Math.round((amount / 26) * unpaid) : 0
  return { userId, name: u.name, month, amount, unpaid, deduction, net: Math.max(0, amount - deduction) }
}
export const stipendRun = (db, month) => (db.articles || []).filter((a) => a.status === 'active' && a.start <= monthEnd(`${month}-01`)).map((a) => stipendLine(db, a.userId, month)).filter(Boolean)

// ───────────── payroll checks ─────────────
export function payrollFlags(db, run) {
  const previous = (db.payrollRuns || []).filter((r) => r.month < run.month && r.status === 'approved').sort((a, b) => b.month.localeCompare(a.month))[0]
  return run.lines.map((l) => {
    const p = db.hrProfiles?.[l.userId] || {}; const flags = []
    if (!p.bankAccount || !p.ifsc) flags.push('No bank details')
    if (!p.pan) flags.push('No PAN')
    if (l.net <= 0) flags.push('Net pay is zero or negative')
    if (l.lop) flags.push(`${l.lop} unpaid day(s)`)
    if (l.deductions.advance) flags.push('Advance recovery')
    const before = previous?.lines.find((x) => x.userId === l.userId)
    if (before && Math.abs(l.net - before.net) > before.net * 0.2) flags.push('Net changed by over 20%')
    if (!before && previous) flags.push('New on payroll')
    return { userId: l.userId, name: l.name, flags }
  }).filter((x) => x.flags.length)
}

// ───────────── statutory dues from an approved run ─────────────
export const STATUTORY = { tds: 'Salary TDS', pf: 'Provident fund', esi: 'ESI', pt: 'Professional tax' }
export function statutoryDues(db, run) {
  const days = hrConfig(db).statutoryDueDay
  const next = addMonths(`${run.month}-01`, 1).slice(0, 7)
  return Object.keys(STATUTORY).filter((k) => run.totals[k] > 0).map((k) => ({
    id: `st_${run.month}_${k}`, month: run.month, type: k, amount: run.totals[k] / 100, due: `${next}-${String(days[k]).padStart(2, '0')}`, status: 'due',
  }))
}

// ───────────── reimbursement claims ─────────────
// ledger = firm expense account the approved claim is booked to
export const CLAIM_CATS = {
  travel: { label: 'Travel & conveyance', ledger: 'travel' },
  meals: { label: 'Meals', ledger: 'welfare' },
  office: { label: 'Office supplies', ledger: 'office' },
  client: { label: 'Client expense', ledger: 'office' },
  software: { label: 'Software', ledger: 'software' },
  training: { label: 'Training & exams', ledger: 'cpe' },
}
export const CLAIM_STAGE = {
  submitted: { label: 'With manager', tone: 'warn' },
  reviewed: { label: 'With finance', tone: 'info' },
  approved: { label: 'Approved, to pay', tone: 'violet' },
  paid: { label: 'Paid', tone: 'ok' },
  returned: { label: 'Returned', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'bad' },
}

// ───────────── recruitment and joining ─────────────
export const CANDIDATE_STAGES = { applied: 'Applied', shortlisted: 'Shortlisted', interview: 'Interview', offered: 'Offer sent', joining: 'Joining', joined: 'Joined', rejected: 'Not selected' }
export const JOIN_CHECKLIST = {
  id_proof: 'Identity and address proof', pan_bank: 'PAN and bank details', emergency: 'Emergency contact', qualification: 'Qualification certificates',
  letter: 'Signed appointment / engagement letter', policy: 'Policy acknowledgement', orientation: 'Orientation done', assets: 'Assets issued', access: 'System access given',
}
export const ARTICLE_JOIN_ITEMS = { articleship_reg: 'ICAI articleship registration filed', principal: 'Principal assigned' }
export const joinItems = (candidate) => (candidate.kind === 'article' ? { ...JOIN_CHECKLIST, ...ARTICLE_JOIN_ITEMS } : JOIN_CHECKLIST)

// ───────────── exit, completion and full-and-final ─────────────
export const EXIT_TYPES = {
  employee: { resignation: 'Resignation', termination: 'Termination' },
  article: { completion: 'Articleship completion', transfer: 'Transfer to another principal', termination: 'Termination' },
}
export const EXIT_CHECKLIST = {
  handover: 'Work handed over', assets: 'Assets returned', access: 'Access removed', interview: 'Exit interview', letters: 'Experience / relieving letter issued',
}
export const ARTICLE_EXIT_ITEMS = { diary: 'Work diary and training record complete', icai: 'ICAI form filed', certificate: 'Completion / service certificate' }
export const exitItems = (exit) => (exit.kind === 'article' ? { ...EXIT_CHECKLIST, ...ARTICLE_EXIT_ITEMS } : EXIT_CHECKLIST)

// Sample arithmetic: pay for the last month up to the last day, earned leave encashed, approved claims,
// less outstanding advances and any notice not served.
export function settlement(db, exit) {
  const cfg = hrConfig(db)
  const u = db.users.find((x) => x.id === exit.userId)
  const salary = db.salaries?.[exit.userId]
  const monthlyPay = exit.kind === 'article' ? db.stipends?.[exit.userId]?.amount || 0 : salary ? salaryBreakup(salary).gross : 0
  const basic = salary ? salaryBreakup(salary).basic : 0
  const month = exit.lastDay.slice(0, 7)
  const alreadyPaid = (exit.kind === 'article' ? db.stipendRuns : db.payrollRuns || [])?.some((r) => r.month === month && r.status === 'approved' && r.lines.some((l) => l.userId === exit.userId))
  const daysInMonth = Number(monthEnd(`${month}-01`).slice(8))
  const lastPay = alreadyPaid ? 0 : Math.round((monthlyPay * Number(exit.lastDay.slice(8))) / daysInMonth)
  const encashDays = exit.kind === 'article' ? 0 : u?.leaveBalance?.earned || 0
  const encash = Math.round((basic / cfg.encashDaysPerMonth) * encashDays)
  const claims = (db.claims || []).filter((c) => c.userId === exit.userId && c.status === 'approved').reduce((s, c) => s + c.amount, 0)
  const advance = (db.advances || []).filter((a) => a.userId === exit.userId).reduce((s, a) => s + (a.amount - a.recovered), 0)
  const shortDays = exit.type === 'resignation' ? Math.max(0, cfg.noticeDays - diffDays(exit.lastDay, exit.noticeDate)) : 0
  const noticeRecovery = Math.round((monthlyPay / 30) * shortDays)
  const lines = [
    [exit.kind === 'article' ? 'Stipend for the last month' : 'Salary for the last month', lastPay],
    [`Leave encashment (${encashDays} days)`, encash],
    ['Approved reimbursements', claims],
    ['Advance still to recover', -advance],
    [`Notice not served (${shortDays} days)`, -noticeRecovery],
  ].filter(([, v]) => v)
  return { lines, total: lines.reduce((s, [, v]) => s + v, 0) }
}
export const lastDayFor = (db, noticeDate) => addDays(noticeDate, hrConfig(db).noticeDays)

// ───────────── reports: one shape ({ head, rows }) for the screen and the CSV ─────────────
const nameOf = (db, id) => db.users.find((u) => u.id === id)?.name || '—'
const clientOf = (db, id) => db.entities.find((e) => e.id === id)?.tradeName || 'Internal'
export const REPORTS = {
  attendance: { label: 'Attendance, lateness and overtime', perm: 'people', monthly: true },
  leave: { label: 'Leave', perm: 'people', monthly: true },
  timesheets: { label: 'Timesheets by person and client', perm: 'people', monthly: true },
  payroll: { label: 'Payroll register and CTC cost', perm: 'pay', monthly: true },
  stipend: { label: 'Stipend', perm: 'pay', monthly: true },
  statutory: { label: 'Statutory dues', perm: 'pay' },
  claims: { label: 'Reimbursement claims', perm: 'pay', monthly: true },
  lifecycle: { label: 'Joining, confirmation and exits', perm: 'people' },
}
export function report(db, key, month) {
  const cfg = hrConfig(db)
  const inMonth = (d) => String(d).startsWith(month)
  if (key === 'attendance') {
    return {
      head: ['Name', 'Days present', 'Late', 'Left early', 'Half days', 'Missed check-out', 'Absent', 'On leave', 'Hours', 'Overtime hours', 'Corrections'],
      rows: activeStaff(db).map((u) => {
        const days = db.attendance.filter((a) => a.userId === u.id && inMonth(a.date))
        const facts = days.map((a) => dayFacts(a, cfg))
        const n = (f) => facts.filter((x) => x[f]).length
        return [u.name, days.filter((a) => a.in).length, n('late'), n('early'), n('halfDay'), n('missedOut'), days.filter((a) => a.status === 'absent').length,
          days.filter((a) => a.status === 'leave').length, Math.round(facts.reduce((s, x) => s + x.worked, 0) * 10) / 10, overtimeFor(db, u.id, month).hours,
          db.attendanceCorrections.filter((c) => c.userId === u.id && inMonth(c.date)).length]
      }),
    }
  }
  if (key === 'leave') {
    return { head: ['Name', 'Type', 'From', 'To', 'Days', 'Status', 'Decided by'], rows: db.leaves.filter((l) => inMonth(l.from) || inMonth(l.to)).map((l) => [nameOf(db, l.userId), l.type, l.from, l.to, l.days, l.status, l.decidedBy ? nameOf(db, l.decidedBy) : '']) }
  }
  if (key === 'timesheets') {
    const sum = new Map()
    for (const t of db.timesheets.filter((x) => inMonth(x.date))) {
      const k = `${t.userId}|${t.entityId || ''}`
      const row = sum.get(k) || { userId: t.userId, entityId: t.entityId, hours: 0, billable: 0, approved: 0 }
      row.hours += t.hours; if (t.billable) row.billable += t.hours; if (t.status === 'approved') row.approved += t.hours
      sum.set(k, row)
    }
    return { head: ['Name', 'Client', 'Hours', 'Billable', 'Approved'], rows: [...sum.values()].map((r) => [nameOf(db, r.userId), clientOf(db, r.entityId), r.hours, r.billable, r.approved]).sort((a, b) => a[0].localeCompare(b[0]) || b[2] - a[2]) }
  }
  if (key === 'payroll') {
    const run = (db.payrollRuns || []).find((r) => r.month === month && r.status !== 'rejected')
    return { head: ['Name', 'Gross', 'PF', 'ESI', 'PT', 'TDS', 'Advance', 'Net', 'Employer PF & ESI', 'Cost to firm', 'Run status'], rows: (run?.lines || []).map((l) => [l.name, l.gross, l.deductions.pf, l.deductions.esi, l.deductions.pt, l.deductions.tds, l.deductions.advance || 0, l.net, l.employer.pf + l.employer.esi, l.gross + l.employer.pf + l.employer.esi, run.status]) }
  }
  if (key === 'stipend') {
    const run = (db.stipendRuns || []).find((r) => r.month === month && r.status !== 'rejected')
    return { head: ['Name', 'Stipend', 'Unpaid days', 'Deduction', 'Net', 'Run status', 'Payment'], rows: (run?.lines || []).map((l) => [l.name, l.amount, l.unpaid, l.deduction, l.net, run.status, run.payments?.[l.userId]?.status || 'not paid']) }
  }
  if (key === 'statutory') {
    return { head: ['Month', 'Due head', 'Amount', 'Due date', 'Status', 'Paid on', 'Reference'], rows: (db.statutory || []).map((s) => [s.month, STATUTORY[s.type], s.amount, s.due, s.status, s.paidOn || '', s.ref || '']) }
  }
  if (key === 'claims') {
    return { head: ['Claimant', 'Date', 'Category', 'Client', 'Purpose', 'Amount', 'Status', 'Paid on', 'Reference'], rows: (db.claims || []).filter((c) => inMonth(c.date)).map((c) => [nameOf(db, c.userId), c.date, CLAIM_CATS[c.category]?.label, c.entityId ? clientOf(db, c.entityId) : '', c.purpose, c.amount, CLAIM_STAGE[c.status].label, c.paidOn || '', c.ref || '']) }
  }
  if (key === 'lifecycle') {
    const joining = (db.candidates || []).filter((c) => !['joined', 'rejected'].includes(c.stage)).map((c) => [c.name, 'Candidate', CANDIDATE_STAGES[c.stage], c.joinDate || ''])
    const confirm = activeStaff(db).filter((u) => db.hrProfiles?.[u.id]?.probationEnds && !db.hrProfiles[u.id].confirmedOn).map((u) => [u.name, 'Confirmation', 'On probation', db.hrProfiles[u.id].probationEnds])
    const exits = (db.exits || []).map((x) => [nameOf(db, x.userId), EXIT_TYPES[x.kind][x.type], x.status === 'closed' ? 'Closed' : 'In progress', x.lastDay])
    return { head: ['Name', 'Event', 'Status', 'Date'], rows: [...joining, ...confirm, ...exits] }
  }
  return { head: [], rows: [] }
}
