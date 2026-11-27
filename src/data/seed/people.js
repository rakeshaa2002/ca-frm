// Attendance, leave, corrections and timesheets. Timesheets split time between tracked clients,
// the summarised portfolio and internal work so realisation/profitability have real signal.
import { rng } from '../../lib/rng.js'
import { addDays, isSunday, msOf, workingDays, monthKey, fyMonths, diffDays, weekday } from '../../lib/dates.js'

export function seedPeople(db, { curFy, today }) {
  const r = rng('people-v2')
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const hol = db.holidays.map((h) => h.date)
  const wd = (n) => workingDays(addDays(today, 1), n, hol).at(-1)
  db.leaves = [
    { id: 'lv1', userId: 'u_karthik', type: 'Casual leave', from: today, to: addDays(today, 1), days: 2, reason: 'Family function in Thanjavur', status: 'approved', decidedBy: 'u_deepa', requestedAt: msOf(addDays(today, -6), 10) },
    { id: 'lv2', userId: 'u_meera', type: 'Casual leave', from: wd(4), to: wd(5), days: 2, reason: 'Sister’s wedding', status: 'pending', requestedAt: msOf(addDays(today, -1), 17) },
    { id: 'lv3', userId: 'u_vikram', type: 'Earned leave', from: addDays(today, 15), to: addDays(today, 17), days: 3, reason: 'Travel', status: 'pending', requestedAt: msOf(addDays(today, -2), 12) },
    { id: 'lv4', userId: 'u_anitha', type: 'Sick leave', from: addDays(today, -12), to: addDays(today, -11), days: 2, reason: 'Fever', status: 'approved', decidedBy: 'u_rajiv', requestedAt: msOf(addDays(today, -12), 8) },
    { id: 'lv5', userId: 'u_sandeep', type: 'Casual leave', from: addDays(today, -20), to: addDays(today, -20), days: 1, reason: 'Personal', status: 'approved', decidedBy: 'u_arun', requestedAt: msOf(addDays(today, -23), 9) },
  ]
  for (const u of staff) u.leaveBalance = { casual: 12 - (u.id === 'u_karthik' ? 6 : r.int(1, 5)), earned: 18 - r.int(0, 6), sick: 7 - (u.id === 'u_anitha' ? 2 : r.int(0, 2)) }
  const onLeave = (uid, d) => db.leaves.some((l) => l.userId === uid && l.status === 'approved' && d >= l.from && d <= l.to)

  // Attendance — last 30 days including today (only check-ins that have already happened today)
  const att = []; const nowMs = Date.now()
  for (const u of staff) {
    for (let d = addDays(today, -30); d <= today; d = addDays(d, 1)) {
      if (isSunday(d) || hol.includes(d)) continue
      if (onLeave(u.id, d)) { att.push({ id: `at_${u.id}_${d}`, userId: u.id, date: d, in: null, out: null, status: 'leave', source: 'system' }); continue }
      if (r.chance(0.015) && d !== today) { att.push({ id: `at_${u.id}_${d}`, userId: u.id, date: d, in: null, out: null, status: 'absent', source: 'system' }); continue }
      const inMin = 9 * 60 + r.int(0, u.role === 'article' ? 75 : 55)
      const outMin = 18 * 60 + r.int(0, 95)
      const inMs = msOf(d, Math.floor(inMin / 60), inMin % 60), outMs = msOf(d, Math.floor(outMin / 60), outMin % 60)
      if (d === today && inMs > nowMs) continue
      const sat = weekday(d) === 6
      att.push({ id: `at_${u.id}_${d}`, userId: u.id, date: d, in: inMs, out: d === today && outMs > nowMs ? null : sat ? msOf(d, 14, r.int(0, 50)) : outMs, status: inMin > 9 * 60 + 45 ? 'late' : 'present', source: r.chance(0.9) ? 'web' : 'mobile' })
    }
  }
  const corrDay = workingDays(addDays(today, -4), 1, hol)[0]
  const c = att.find((a) => a.userId === 'u_sandeep' && a.date === corrDay); if (c) c.out = null
  db.attendance = att
  db.attendanceCorrections = [{ id: 'ac1', userId: 'u_sandeep', date: corrDay, field: 'out', requested: '19:15', reason: 'Forgot to check out — client meeting at Bluepeak ran late', status: 'pending', requestedAt: msOf(addDays(today, -2), 10) }]

  // Timesheets — last 6 weeks
  const entsOf = (uid) => {
    const ids = new Set()
    for (const g of db.engagements) if (Object.values(g.team).includes(uid) || g.partnerId === uid) ids.add(g.entityId)
    return [...ids]
  }
  const weight = (eid) => db.engagements.filter((g) => g.entityId === eid).reduce((s, g) => s + (g.frequency === 'monthly' ? g.fee : g.fee / 12), 0)
  const startLastWeek = (() => { let d = today; while (weekday(d) !== 1) d = addDays(d, -1); return addDays(d, -7) })()
  const startThisWeek = addDays(startLastWeek, 7)
  const ts = []; let n = 0
  const add = (u, d, entityId, hours, o = {}) => {
    const status = d < startLastWeek ? 'approved' : d < startThisWeek ? 'submitted' : 'draft'
    const e = { id: `ts_${++n}`, userId: u.id, date: d, entityId, hours: Math.round(hours * 4) / 4, billable: o.billable !== false, status }
    if (o.taskId) e.taskId = o.taskId
    if (o.outOfScope) e.outOfScope = true
    if (o.notes) e.notes = o.notes
    if (status === 'approved') e.approvedBy = u.managerId || 'u_rajiv'
    if (o.extraWorkId) e.extraWorkId = o.extraWorkId
    if (o.portfolio) e.portfolio = true
    ts.push(e)
  }
  for (const u of staff.filter((x) => x.billRate > 0)) {
    const ents = entsOf(u.id)
    const tasksOf = (eid) => db.tasks.filter((t) => t.entityId === eid && (t.assigneeId === u.id || Object.values(t.reviewers).includes(u.id)))
    for (let d = addDays(today, -42); d < today; d = addDays(d, 1)) {
      if (isSunday(d) || hol.includes(d) || onLeave(u.id, d)) continue
      const day = weekday(d) === 6 ? 4.5 : 7.5 + r.next()
      let left = day
      const tracked = Math.min(left, (u.role === 'partner' || u.role === 'ca' ? 0.75 : 1) + r.next() * 0.75)
      if (ents.length) {
        const pick = () => { const tot = ents.reduce((s, e) => s + weight(e), 0); let x = r.next() * tot; for (const e of ents) { x -= weight(e); if (x <= 0) return e } return ents[0] }
        const e1 = pick(), e2 = pick()
        const t1 = tasksOf(e1); add(u, d, e1, tracked * 0.6, { taskId: t1.length ? r.pick(t1).id : null, notes: t1.length ? '' : 'Client work' })
        if (e2 !== e1) { const t2 = tasksOf(e2); add(u, d, e2, tracked * 0.4, { taskId: t2.length ? r.pick(t2).id : null }) } else add(u, d, e1, tracked * 0.4)
        left -= tracked
      }
      if (u.id === 'u_meera') { add(u, d, 'e_sharma', 1.25, { notes: 'Data clean-up & follow-ups', taskId: db.tasks.find((t) => t.entityId === 'e_sharma' && t.assigneeId === 'u_meera')?.id }); left -= 1.25 }
      const internal = r.chance(0.35) ? r.pick([0.5, 1, 1.5]) : 0
      if (internal) { add(u, d, null, internal, { billable: false, notes: r.pick(['Training — GST updates', 'Firm meeting', 'Admin & filing', 'CPE webinar']) }); left -= internal }
      if (left > 0.25) add(u, d, null, left, { portfolio: true })
    }
  }
  // out-of-scope work that never became an extra-work item → revenue leakage signal
  for (const k of [9, 16, 23]) { const d = workingDays(addDays(today, -k), 1, hol)[0]; add(db.users.find((u) => u.id === 'u_vikram'), d, 'e_greenfield', 3, { outOfScope: true, notes: 'Additional plant visit — inventory count not in audit scope' }) }
  add(db.users.find((u) => u.id === 'u_prakash'), workingDays(addDays(today, -9), 1, hol)[0], 'e_bluepeak', 4, { outOfScope: true, extraWorkId: 'x2', notes: 'ESOP valuation discussions' })
  db.timesheets = ts
  // monthly trend for sparklines (earlier months summarised; recent months computed live)
  db.metricsHistory = fyMonths(curFy).filter((mk) => mk < monthKey(addDays(today, -42))).map((mk, i) => ({ month: mk, realization: 0.58 + ((i * 7) % 11) / 100, utilization: 0.71 + ((i * 5) % 9) / 100, onTime: 0.9 + ((i * 3) % 7) / 100 }))
  return { startLastWeek }
}
export const daysBetween = (a, b) => diffDays(a, b)
