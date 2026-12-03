// People & HRMS (Practice OS 06): payroll with statutory deductions, overtime from attendance, QR attendance tokens,
// appraisals and training. DEMO STATUTORY VALUES — PF wage ceiling, ESI threshold, PT slabs and TDS must be
// validated with the firm's payroll advisor before use. Amounts in rupees unless noted.
import { computeTax } from './itax.js'
import { addDays, isSunday, monthEnd, fmtMonth, diffDays } from '../lib/dates.js'
import { hashStr } from '../lib/rng.js'

export const PAYROLL_RULES = { pfCeiling: 15000, pfRate: 0.12, epsCap: 1250, esiLimit: 21000, esiEmp: 0.0075, esiEr: 0.0325, ptThreshold: 25000, pt: 200, ptFeb: 300, otMultiplier: 1.5, standardHours: 9, otCapPerDay: 4 }

export function workingDaysIn(db, month) {
  const end = monthEnd(`${month}-01`); let n = 0
  for (let d = `${month}-01`; d <= end; d = addDays(d, 1)) if (!isSunday(d) && !db.holidays.some((h) => h.date === d)) n++
  return n
}
// Overtime hours: time beyond the standard day on working days, capped per day; only for eligible staff.
export function overtimeFor(db, userId, month) {
  const R = PAYROLL_RULES; let hours = 0; const days = []
  for (const a of db.attendance.filter((x) => x.userId === userId && x.date.startsWith(month) && x.in && x.out)) {
    const h = (a.out - a.in - (a.breaks || []).reduce((s, b) => s + (b.to ? b.to - b.from : 0), 0)) / 3600000
    if (h > R.standardHours + 0.25) { const ot = Math.min(R.otCapPerDay, Math.round((h - R.standardHours) * 4) / 4); hours += ot; days.push({ date: a.date, hours: ot }) }
  }
  return { hours: Math.round(hours * 100) / 100, days }
}
// Loss-of-pay days: marked absent, plus working days of approved unpaid leave.
export function lopDays(db, userId, month) {
  const days = new Set(db.attendance.filter((x) => x.userId === userId && x.date.startsWith(month) && x.status === 'absent').map((x) => x.date))
  for (const l of db.leaves || []) {
    if (l.userId !== userId || l.status !== 'approved' || l.type !== 'Unpaid leave') continue
    for (let d = l.from; d <= l.to; d = addDays(d, 1)) if (d.startsWith(month) && !isSunday(d) && !db.holidays.some((h) => h.date === d)) days.add(d)
  }
  return days.size
}

export function payslip(db, user, month, { incentive = 0 } = {}) {
  const R = PAYROLL_RULES
  const s = db.salaries?.[user.id]; if (!s) return null
  const monthly = s.ctcAnnual / 12
  const basic = Math.round(monthly * (s.basicPct ?? 0.4))
  const hra = Math.round(basic * (s.hraPct ?? 0.5))
  const employerPfFull = s.pf ? Math.round(Math.min(basic, R.pfCeiling) * R.pfRate) : 0
  const special = Math.max(0, Math.round(monthly - basic - hra - employerPfFull))
  const wd = workingDaysIn(db, month); const lop = lopDays(db, user.id, month)
  const fixed = basic + hra + special
  const lopAmt = wd ? Math.round((fixed / wd) * lop) : 0
  const ot = s.otEligible ? overtimeFor(db, user.id, month) : { hours: 0, days: [] }
  const otPay = Math.round((basic / wd / R.standardHours) * R.otMultiplier * ot.hours)
  const gross = fixed - lopAmt + otPay + Math.round(incentive)
  const pfWage = Math.min(Math.round(basic * (1 - (wd ? lop / wd : 0))), R.pfCeiling)
  const pf = s.pf ? Math.round(pfWage * R.pfRate) : 0
  const erPf = s.pf ? Math.round(pfWage * R.pfRate) : 0
  const esi = gross <= R.esiLimit ? Math.ceil(gross * R.esiEmp) : 0
  const erEsi = gross <= R.esiLimit ? Math.ceil(gross * R.esiEr) : 0
  const pt = gross >= R.ptThreshold ? (month.endsWith('-02') ? R.ptFeb : R.pt) : 0
  const annual = computeTax({ income: { salary: (fixed + otPay) * 12 + Math.round(incentive) }, deductions: {}, taxesPaid: {} }, 'Individual', 'new').total
  const tds = Math.round(annual / 12)
  // salary advances are recovered in instalments, never below zero pay
  const owed = (db.advances || []).filter((a) => a.userId === user.id && a.from <= month).reduce((s2, a) => s2 + Math.min(a.monthly, a.amount - a.recovered), 0)
  const advance = Math.max(0, Math.min(owed, gross - pf - esi - pt - tds))
  const deductions = pf + esi + pt + tds + advance
  return { userId: user.id, name: user.name, month, workingDays: wd, lop, earnings: { basic, hra, special, overtime: otPay, incentive: Math.round(incentive), lopDeduction: -lopAmt }, otHours: ot.hours, gross, deductions: { pf, esi, pt, tds, ...(advance ? { advance } : {}) }, totalDeductions: deductions, net: gross - deductions, employer: { pf: erPf, esi: erEsi }, ctcMonthly: Math.round(monthly) }
}
export function runPayroll(db, month, incentives = {}) {
  // articles are paid a stipend in its own run
  const articles = new Set((db.articles || []).filter((a) => a.status === 'active').map((a) => a.userId))
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false && db.salaries?.[u.id] && !articles.has(u.id))
  const lines = staff.map((u) => payslip(db, u, month, { incentive: incentives[u.id] || 0 })).filter(Boolean)
  const sum = (f) => lines.reduce((s, l) => s + f(l), 0)
  return { month, label: fmtMonth(month), lines, totals: { gross: sum((l) => l.gross), net: sum((l) => l.net), pf: sum((l) => l.deductions.pf + l.employer.pf), esi: sum((l) => l.deductions.esi + l.employer.esi), pt: sum((l) => l.deductions.pt), tds: sum((l) => l.deductions.tds), employer: sum((l) => l.employer.pf + l.employer.esi), ot: sum((l) => l.earnings.overtime), advance: sum((l) => l.deductions.advance || 0) } }
}

// QR attendance: a rotating token per 10-minute slot (shown on the office screen) — scanning proves presence.
export const qrToken = (date, ms, secret = 'office-qr') => { const slot = Math.floor(ms / 600000); return Math.abs(hashStr(`${secret}|${date}|${slot}`)).toString(36).toUpperCase().slice(0, 6) }
export const qrValid = (token, date, ms, secret) => [0, -1].some((k) => qrToken(date, ms + k * 600000, secret) === String(token || '').toUpperCase())
// Geofence (optional): haversine distance in metres.
export function distanceM(a, b) {
  const R = 6371000, t = (x) => (x * Math.PI) / 180
  const dLat = t(b.lat - a.lat), dLng = t(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(h)))
}

// Appraisals: weighted goals rated 1–5 by self and manager; final rating is the manager's weighted score.
export const RATING = { 1: 'Needs improvement', 2: 'Below expectations', 3: 'Meets expectations', 4: 'Exceeds expectations', 5: 'Outstanding' }
export function weightedRating(goals, key) {
  const w = goals.reduce((s, g) => s + (Number(g.weight) || 0), 0)
  if (!w || goals.some((g) => !g[key])) return null
  return Math.round((goals.reduce((s, g) => s + (Number(g.weight) || 0) * g[key], 0) / w) * 10) / 10
}
export const APPRAISAL_STAGE = { goals: { label: 'Goals set', tone: 'neutral' }, self: { label: 'Self-review due', tone: 'warn' }, manager: { label: 'Manager review', tone: 'info' }, hr: { label: 'HR calibration', tone: 'violet' }, closed: { label: 'Closed', tone: 'ok' } }

// Training: course completion with a short knowledge check (pass mark 2 of 3).
export function trainingStatus(db, userId, today) {
  const u = db.users.find((x) => x.id === userId)
  return (db.courses || []).filter((c) => !c.roles?.length || c.roles.includes(u?.role)).map((c) => {
    const p = db.trainingProgress?.[userId]?.[c.id]
    const due = c.dueDate || null
    return { course: c, done: !!p?.passedAt, score: p?.score ?? null, attempts: p?.attempts || 0, due, overdue: !p?.passedAt && due && due < today, days: due ? diffDays(due, today) : null }
  })
}
