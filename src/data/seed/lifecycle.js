// HR lifecycle: contact and bank details, articleship records and stipend, claims, candidates, one exit,
// statutory dues of last month and HR requests. ALL DATA IS FICTIONAL.
import { runPayroll } from '../../domain/hr.js'
import { statutoryDues, stipendRun, HR_DEFAULTS } from '../../domain/hrlife.js'
import { addDays, addMonths, msOf, monthKey, fmtMonth, dateOf } from '../../lib/dates.js'

export function seedLifecycle(db, { today }) {
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const y = Number(today.slice(0, 4))
  const ago = (n, h = 11) => msOf(addDays(today, -n), h)
  db.hrConfig = structuredClone(HR_DEFAULTS)

  // everyone has bank and tax details except one, so the payroll check has something to find
  db.hrProfiles = Object.fromEntries(staff.map((u, i) => [u.id, {
    phone: u.phone, personalEmail: `${u.id.slice(2)}@example.com`, address: 'Bengaluru',
    emergencyName: 'Family contact', emergencyPhone: `90000 ${String(10000 + i * 137).slice(0, 5)}`,
    ...(u.id === 'u_sandeep' ? {} : { bankAccount: `50100${String(1000000 + i * 7919)}`, ifsc: 'HDFC0001234', pan: `ABCPS${String(1000 + i * 37)}K` }),
  }]))
  db.hrProfiles.u_fatima.probationEnds = addDays(today, 18)

  const milestone = (text, done, date = '') => ({ text, done, date })
  const article = (id, userId, principalId, regNo, start, extra = {}) => ({
    id, userId, principalId, regNo, start, expectedEnd: addDays(addMonths(start, 24), -1), status: 'active',
    milestones: [milestone('Orientation and ICAI registration', true, start), milestone('GST and TDS return preparation', true, addMonths(start, 5)), milestone('Statutory audit fieldwork', false), milestone('Income-tax computation and filing', false)],
    log: [{ date: addDays(today, -21), text: 'Half-yearly practical training review — working papers need indexing', by: principalId }], exams: [], ...extra,
  })
  db.articles = [
    article('ar_1', 'u_meera', 'u_sunita', 'SRO0000001 (demo)', dateOf(y - 1, 9, 1), { exams: [{ name: 'CA Final — Group I', date: addDays(today, 160) }] }),
    article('ar_2', 'u_karthik', 'u_rajiv', 'SRO0000002 (demo)', dateOf(y - 2, 1, 15)),
  ]
  db.stipends = { u_meera: { amount: 15000, from: dateOf(y, 4, 1) }, u_karthik: { amount: 15000, from: dateOf(y, 4, 1) } }

  const last = monthKey(addMonths(`${monthKey(today)}-01`, -1))
  db.advances = [{ id: 'av_1', userId: 'u_prakash', amount: 30000, monthly: 5000, recovered: 10000, from: last, reason: 'Medical', by: 'u_anitha', at: ago(70) }]
  // the payroll waiting for approval was prepared before articles moved to stipend and the advance was recorded
  const run = db.payrollRuns[0]
  const fresh = runPayroll(db, run.month, { u_prakash: 5000, u_sandeep: 3000 })
  run.lines = fresh.lines
  run.totals = Object.fromEntries(Object.entries(fresh.totals).map(([k, v]) => [k, v * 100]))

  // last month: payroll and stipend approved and paid, statutory dues part paid
  const old = runPayroll(db, last)
  const paid = (lines) => Object.fromEntries(lines.map((l) => [l.userId, { status: 'paid', date: `${monthKey(today)}-01`, ref: `NEFT-DEMO-${last}`, by: 'u_lakshmi' }]))
  const prior = { id: 'pr_prev', month: last, label: fmtMonth(last), lines: old.lines, totals: Object.fromEntries(Object.entries(old.totals).map(([k, v]) => [k, v * 100])), status: 'approved', preparedBy: 'u_anitha', approvedBy: 'u_rajiv', preparedAt: ago(32), approvedAt: ago(31), payments: paid(old.lines) }
  db.payrollRuns.push(prior)
  db.statutory = statutoryDues(db, prior)
  Object.assign(db.statutory[0] || {}, { status: 'paid', paidOn: today, ref: 'CHALLAN-DEMO-001', by: 'u_lakshmi' })
  const stipends = stipendRun(db, last)
  db.stipendRuns = [{ id: 'sp_prev', month: last, label: fmtMonth(last), lines: stipends, total: stipends.reduce((s, l) => s + l.net, 0), status: 'approved', preparedBy: 'u_anitha', approvedBy: 'u_rajiv', preparedAt: ago(32), approvedAt: ago(31), payments: paid(stipends) }]

  db.salaryRevisions = [{ id: 'rv_1', userId: 'u_vikram', kind: 'salary', amount: 920000, previous: db.salaries.u_vikram?.ctcAnnual || null, basicPct: 0.4, pf: true, otEligible: true, from: `${monthKey(addMonths(`${monthKey(today)}-01`, 1))}-01`, reason: 'Annual increment after appraisal', status: 'proposed', proposedBy: 'u_anitha', proposedAt: ago(2) }]

  const claim = (id, userId, n, category, amount, purpose, status, entityId = '') => ({
    id, userId, date: addDays(today, -n), category, amount, purpose, entityId, notes: '', receipt: { name: `receipt-${id}.pdf` }, status, submittedAt: ago(n),
    history: [{ at: ago(n), by: userId, text: 'Submitted' }],
  })
  db.claims = [
    claim('cl_1', 'u_meera', 3, 'travel', 640, 'Auto fare to client stock count', 'submitted', db.entities.find((e) => e.id === 'e_sharma')?.id || ''),
    claim('cl_2', 'u_vikram', 6, 'meals', 1180, 'Team dinner during audit fieldwork', 'reviewed'),
    claim('cl_3', 'u_sandeep', 12, 'office', 450, 'Printing and binding of reports', 'approved'),
  ]

  const candidate = (id, name, position, kind, stage, extra = {}) => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: '', position, kind, stage, joinDate: '', note: '', checklist: {}, history: [{ at: ago(14), by: 'u_anitha', text: 'Application added' }], ...extra })
  db.candidates = [
    candidate('cd_1', 'Rahul Verma', 'Article Assistant', 'article', 'joining', { joinDate: addDays(today, 9), checklist: { id_proof: true, pan_bank: true, qualification: true, principal: true } }),
    candidate('cd_2', 'Sneha Pillai', 'Audit Associate', 'employee', 'interview'),
    candidate('cd_3', 'Imran Khan', 'Accounts Executive', 'employee', 'applied'),
  ]
  db.exits = []
  db.hrRequests = [{ id: 'hq_1', userId: 'u_prakash', kind: 'Salary certificate', note: 'Needed for a home loan application', status: 'open', at: ago(1) }]
}
