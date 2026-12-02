                                                                                                                                                                      // Derived, permission-aware data for dashboards and lists. Every KPI on screen comes from here so
// the number and its filtered drill-down list always agree (blueprint §12).
import { can, visibleEntityIds, LEVELS, canSeeEntity } from '../domain/rbac.js'
import { isOpen, riskOf } from '../domain/tasks.js'
import { invoiceBalance, invoiceState, invoicePaid, invoicePeriod, paidState, extraAmount } from '../domain/billing.js'
import { CHAT_CHANNELS, CLIENT_CHANNELS, channelMessages, unanswered, respondBy, queryWait } from '../domain/comms.js'
import { queryNo } from '../domain/queries.js'
import { canOpenChat, clientRoom, dmOther, getRoom, isDm, lastSeen } from '../domain/chat.js'
import { familyOf, fyOfKey, groupOf, itrForm } from '../domain/taxrecords.js'
import { obligationState, effectiveDue } from '../domain/compliance.js'
import { docStatus, homeFor, OPEN_REQ } from '../domain/documents.js'
import { diffDays, addDays, fyOf, monthKey, isSunday, isoOfMs, addMonths, monthStart } from '../lib/dates.js'
import { balances, profitAndLoss, accountsOf } from '../domain/ledger.js'
import { workload, nextWorkingDays } from '../domain/people.js'

export const userName = (db, id) => db.users.find((u) => u.id === id)?.name || (id === 'system' ? 'System' : id?.startsWith('c_') ? 'Client' : id || '—')
export const entityOf = (db, id) => db.entities.find((e) => e.id === id) || (db.firmEntity?.id === id ? db.firmEntity : null)
export const entityName = (db, id) => entityOf(db, id)?.tradeName || '—'

export function visibleTasks(db, user) {
  if (!user) return []
  const ents = visibleEntityIds(db, user)
  const team = new Set([user.id, ...db.users.filter((u) => u.managerId === user.id).map((u) => u.id)])
  return db.tasks.filter((t) => {
    if (!ents.has(t.entityId)) return false
    if (can(user, 'tasks.view_all')) return true
    const mine = t.assigneeId === user.id || Object.values(t.reviewers || {}).includes(user.id)
    if (can(user, 'tasks.view_team')) return mine || team.has(t.assigneeId) || Object.values(t.reviewers || {}).some((r) => team.has(r))
    return mine
  })
}
export function todayBuckets(tasks, today, userId = null) {
  const mine = userId ? tasks.filter((t) => t.assigneeId === userId) : tasks
  const open = mine.filter(isOpen)
  return {
    overdue: open.filter((t) => t.dueDate < today && t.status !== 'approved'),
    dueToday: open.filter((t) => t.dueDate === today),
    waitingClient: open.filter((t) => t.status === 'waiting_client' || t.clientApproval === 'pending'),
    waitingReview: open.filter((t) => t.status === 'ready_for_review'),
    next7: open.filter((t) => t.dueDate > today && diffDays(t.dueDate, today) <= 7),
    critical: open.filter((t) => ['critical', 'overdue'].includes(riskOf(t, today)) && t.statutory),
  }
}
export const BUCKETS = [['overdue', 'Overdue', 'bad'], ['dueToday', 'Due today', 'warn'], ['waitingClient', 'Waiting for client', 'warn'], ['waitingReview', 'Waiting for review', 'violet'], ['next7', 'Next 7 days', 'info']]

// Items this user can act on now.
export function approvalsFor(db, user) {
  if (!user) return []
  const out = []
  const ents = visibleEntityIds(db, user)
  for (const t of db.tasks) {
    if (t.status !== 'ready_for_review' || !ents.has(t.entityId)) continue
    const lvl = t.chain[t.level]
    if (!LEVELS[lvl]?.roles.includes(user.role) || t.assigneeId === user.id || (t.approvals || []).some((a) => a.by === user.id)) continue
    const designated = t.reviewers?.[lvl] === user.id
    if (designated || user.role === 'partner') out.push({ kind: 'task', id: t.id, title: t.title, entityId: t.entityId, sub: LEVELS[lvl].label, at: t.events.at(-1)?.at, link: `/work/task/${t.id}`, designated })
  }
  if (can(user, 'accounting.approve')) for (const j of db.books.journals) if (j.status === 'submitted' && j.createdBy !== user.id && (j.entityId === db.firm.entityId ? can(user, 'accounting.firm_books') : ents.has(j.entityId))) out.push({ kind: 'voucher', id: j.id, title: `${j.type} voucher · ₹${(j.lines.reduce((s, l) => s + (l.dr || 0), 0) / 100).toLocaleString('en-IN')}`, entityId: j.entityId, sub: `Maker: ${userName(db, j.createdBy)}`, at: j.submittedAt, link: `/accounting/${j.entityId}/daybook?status=submitted` })
  if (can(user, 'extrawork.approve')) for (const x of db.extraWork) if (x.status === 'logged' && x.loggedBy !== user.id && ents.has(x.entityId)) out.push({ kind: 'extra', id: x.id, title: x.description, entityId: x.entityId, sub: `Extra work · ₹${extraAmount(x).toLocaleString('en-IN')}`, at: x.loggedAt, link: '/billing?tab=extra' })
  if (can(user, 'leave.approve')) for (const l of db.leaves) if (l.status === 'pending' && l.userId !== user.id && (user.role === 'partner' || user.role === 'hr' || db.users.find((u) => u.id === l.userId)?.managerId === user.id)) out.push({ kind: 'leave', id: l.id, title: `${userName(db, l.userId)} — ${l.type}`, sub: `${l.days} day(s) from ${l.from}`, at: l.requestedAt, link: '/people/leave' })
  if (can(user, 'leave.approve')) for (const r of db.workRequests || []) if (r.status === 'pending' && r.userId !== user.id && (user.role === 'partner' || user.role === 'hr' || db.users.find((u) => u.id === r.userId)?.managerId === user.id)) out.push({ kind: 'workreq', id: r.id, title: `${userName(db, r.userId)} — ${r.mode === 'wfh' ? 'Work from home' : 'At client place'}`, sub: `${r.from} → ${r.to}`, at: r.requestedAt, link: '/people/leave' })
  return out.sort((a, b) => (a.at || 0) - (b.at || 0))
}

// Filings that apply. Ones marked "not applicable" are left out of every count and list unless { withNa: true }.
export function obligationRows(db, today, user, { withNa = false } = {}) {
  const ents = user ? visibleEntityIds(db, user) : null
  const tasks = new Map(db.tasks.map((t) => [t.id, t]))
  return db.obligations.filter((o) => (withNa || o.status !== 'na') && (!ents || ents.has(o.entityId))).map((o) => {
    const t = o.taskId ? tasks.get(o.taskId) : null
    const state = obligationState(o, t, today)
    const due = effectiveDue(o)
    return { ...o, task: t, state, due, overdue: state !== 'filed' && state !== 'na' && due < today, days: diffDays(due, today), entity: entityOf(db, o.entityId) }
  })
}
export function complianceHealth(rows, today) {
  const past = rows.filter((r) => r.due <= today)
  const filedOnTime = past.filter((r) => r.state === 'filed' && !r.filedLate && (!r.filedAt || new Date(r.filedAt).toISOString().slice(0, 10) <= r.due || r.task)).length
  const overdue = rows.filter((r) => r.overdue).length
  return { onTime: past.length ? filedOnTime / past.length : 1, overdue, total: rows.length, filed: rows.filter((r) => r.state === 'filed').length }
}
export function entityHealth(db, entityId, today) {
  const rows = obligationRows(db, today).filter((r) => r.entityId === entityId)
  const h = complianceHealth(rows, today)
  const pendingDocs = db.docRequests.filter((r) => r.entityId === entityId && ['requested', 'rejected'].includes(r.status)).length
  return { ...h, pendingDocs, score: Math.max(0, Math.min(1, h.onTime - h.overdue * 0.08 - pendingDocs * 0.02)) }
}

export function receivables(db, today) {
  const rows = db.invoices.filter((v) => v.status === 'sent').map((v) => ({ inv: v, bal: invoiceBalance(v), state: invoiceState(v, today), age: diffDays(today, v.date), overdueDays: diffDays(today, v.dueDate) })).filter((r) => r.bal > 0.5)
  const buckets = [0, 0, 0, 0]
  for (const r of rows) buckets[r.overdueDays <= 0 ? 0 : r.overdueDays <= 30 ? 1 : r.overdueDays <= 60 ? 2 : 3] += r.bal
  const byClient = {}
  for (const r of rows) byClient[r.inv.entityId] = (byClient[r.inv.entityId] || 0) + r.bal
  return { rows, total: rows.reduce((s, r) => s + r.bal, 0), overdue: rows.filter((r) => r.overdueDays > 0).reduce((s, r) => s + r.bal, 0), buckets, top: Object.entries(byClient).sort((a, b) => b[1] - a[1]).slice(0, 5) }
}
// Revenue leakage: value of work done but not (yet) billed.
export function leakage(db, today) {
  const rate = (uid) => db.users.find((u) => u.id === uid)?.billRate || 1500
  const stale = db.extraWork.filter((x) => x.status === 'logged').map((x) => ({ kind: 'Awaiting review', item: x, value: extraAmount(x), days: diffDays(today, x.date) }))
  const pendingClient = db.extraWork.filter((x) => x.status === 'client_approval').map((x) => ({ kind: 'Awaiting client approval', item: x, value: extraAmount(x), days: diffDays(today, x.date) }))
  const billable = db.extraWork.filter((x) => x.status === 'billable').map((x) => ({ kind: 'Approved, not invoiced', item: x, value: extraAmount(x), days: diffDays(today, x.date) }))
  const oos = db.timesheets.filter((t) => t.outOfScope && !t.extraWorkId).map((t) => ({ kind: 'Out-of-scope hours not logged as extra work', ts: t, value: t.hours * rate(t.userId), days: diffDays(today, t.date) }))
  const all = [...stale, ...pendingClient, ...billable, ...oos]
  return { items: all, total: all.reduce((s, x) => s + x.value, 0), byKind: Object.fromEntries(['Awaiting review', 'Awaiting client approval', 'Approved, not invoiced', 'Out-of-scope hours not logged as extra work'].map((k) => [k, all.filter((x) => x.kind === k).reduce((s, x) => s + x.value, 0)])) }
}
export function unbilled(db) {
  return db.extraWork.filter((x) => x.status === 'billable').reduce((s, x) => s + extraAmount(x), 0)
}
// Realisation on tracked clients: billed fees ÷ standard value of time logged (last N days).
export function realization(db, today, days = 42) {
  const from = addDays(today, -days)
  const rate = new Map(db.users.map((u) => [u.id, u.billRate || 0]))
  const ts = db.timesheets.filter((t) => t.date >= from && t.date < today && t.entityId && t.billable)
  const std = ts.reduce((s, t) => s + t.hours * (rate.get(t.userId) || 0), 0)
  const billed = db.invoices.filter((v) => v.status !== 'draft' && v.status !== 'void' && v.date >= from).reduce((s, v) => s + v.taxable, 0)
  const byEntity = {}
  for (const t of ts) { const e = (byEntity[t.entityId] ||= { hours: 0, std: 0, cost: 0, billed: 0 }); e.hours += t.hours; e.std += t.hours * (rate.get(t.userId) || 0); e.cost += t.hours * (db.users.find((u) => u.id === t.userId)?.costRate || 0) }
  for (const v of db.invoices) if (v.status !== 'draft' && v.status !== 'void' && v.date >= from) (byEntity[v.entityId] ||= { hours: 0, std: 0, cost: 0, billed: 0 }).billed += v.taxable
  return { value: std ? billed / std : 0, std, billed, hours: ts.reduce((s, t) => s + t.hours, 0), byEntity }
}
export function utilizationOf(db, today, days = 28) {
  const from = addDays(today, -days)
  const staff = db.users.filter((u) => u.billRate > 0 && u.active !== false)
  const per = staff.map((u) => {
    const ts = db.timesheets.filter((t) => t.userId === u.id && t.date >= from && t.date < today)
    const logged = ts.reduce((s, t) => s + t.hours, 0), billable = ts.filter((t) => t.billable).reduce((s, t) => s + t.hours, 0)
    // capacity = working days in the window (no Sundays, holidays or approved leave) × daily capacity
    let workdays = 0
    for (let d = from; d < today; d = addDays(d, 1)) if (!isSunday(d) && !db.holidays.some((h) => h.date === d) && !db.leaves.some((l) => l.userId === u.id && l.status === 'approved' && d >= l.from && d <= l.to)) workdays++
    const capacity = Math.max(1, workdays) * (u.capacity || 8)
    return { user: u, logged, billable, capacity, util: billable / capacity }
  })
  const cap = per.reduce((s, p) => s + p.capacity, 0)
  return { per, value: cap ? per.reduce((s, p) => s + p.billable, 0) / cap : 0 }
}
export function leadFunnel(db, today, days = 90) {
  const from = Date.now() - days * 86400000
  const leads = db.leads.filter((l) => l.createdAt >= from)
  const order = ['new', 'contacted', 'consultation', 'proposal', 'won']
  const reached = (l, s) => l.stage === 'won' || (l.stage !== 'lost' && order.indexOf(l.stage) >= order.indexOf(s)) || (l.stage === 'lost' && l.events.some((e) => e.text?.toLowerCase().includes(s)))
  const won = leads.filter((l) => l.stage === 'won')
  const cycle = won.filter((l) => l.convertedAt).map((l) => (l.convertedAt - l.createdAt) / 86400000)
  const bySource = {}
  for (const l of leads) { const s = (bySource[l.source.channel] ||= { leads: 0, won: 0 }); s.leads++; if (l.stage === 'won') s.won++ }
  return {
    total: leads.length, won: won.length, lost: leads.filter((l) => l.stage === 'lost').length, open: leads.filter((l) => !['won', 'lost'].includes(l.stage)).length,
    rate: leads.length ? won.length / leads.length : 0, cycleDays: cycle.length ? cycle.reduce((a, b) => a + b, 0) / cycle.length : null,
    steps: [['Enquiries', leads.length], ['Contacted', leads.filter((l) => reached(l, 'contacted')).length], ['Proposal', leads.filter((l) => reached(l, 'proposal') || l.proposal).length], ['Converted', won.length]].map(([label, value]) => ({ label, value })),
    bySource, slaBreached: db.leads.filter((l) => l.stage === 'new' && l.slaDueAt < Date.now()).length,
  }
}
export function partnerRevenue(db, today) {
  const fy = fyOf(today)
  const out = {}
  for (const v of db.invoices) {
    if (v.status === 'draft' || v.status === 'void' || v.date < fy.start) continue
    const p = entityOf(db, v.entityId)?.partnerId || 'u_rajiv'
    out[p] = (out[p] || 0) + v.taxable
  }
  return Object.entries(out).map(([id, value]) => ({ id, name: userName(db, id), value })).sort((a, b) => b.value - a.value)
}
export function monthlyBilled(db, today, months = 7) {
  const keys = []; let d = today
  for (let i = 0; i < months; i++) { keys.unshift(monthKey(d)); d = addDays(`${monthKey(d)}-01`, -1) }
  return keys.map((k) => ({ key: k, value: db.invoices.filter((v) => v.status !== 'draft' && v.status !== 'void' && monthKey(v.date) === k).reduce((s, v) => s + v.taxable, 0) }))
}
export function bottlenecks(db, today, user) {
  const tasks = visibleTasks(db, user)
  const out = []
  const byReviewer = {}
  for (const t of tasks) if (t.status === 'ready_for_review') { const r = t.reviewers?.[t.chain[t.level]]; const age = diffDays(today, new Date(t.events.at(-1)?.at || Date.now()).toISOString().slice(0, 10)); if (age >= 1) (byReviewer[r] ||= []).push(t) }
  for (const [r, list] of Object.entries(byReviewer)) out.push({ tone: list.length > 2 ? 'bad' : 'warn', text: `${list.length} item(s) waiting on ${userName(db, r)}’s review for 1+ day`, link: '/work/review' })
  const waitingDocs = {}
  for (const rq of db.docRequests) if (['requested', 'rejected'].includes(rq.status) && diffDays(today, rq.requestedOn) >= 4 && canSeeEntity(db, user, rq.entityId)) (waitingDocs[rq.entityId] ||= []).push(rq)
  for (const [e, list] of Object.entries(waitingDocs)) out.push({ tone: 'warn', text: `${entityName(db, e)}: ${list.length} document(s) pending 4+ days`, link: '/documents?view=requests&status=open' })
  const unassigned = tasks.filter((t) => isOpen(t) && !t.assigneeId).length
  if (unassigned) out.push({ tone: 'bad', text: `${unassigned} unassigned task(s)`, link: '/work/board' })
  const blocked = tasks.filter((t) => t.status === 'blocked')
  for (const t of blocked) out.push({ tone: 'risk', text: `Blocked: ${t.title} — ${t.blockedReason}`, link: `/work/task/${t.id}` })
  return out
}
export const docsPending = (db, user, today) => db.docRequests.filter((r) => ['requested', 'rejected', 'uploaded'].includes(r.status) && canSeeEntity(db, user, r.entityId)).map((r) => ({ ...r, age: diffDays(today, r.requestedOn), overdue: r.dueDate && r.dueDate < today }))
export const unreadFor = (db, userId) => db.notifications.filter((n) => n.userId === userId && !n.read)

// ── Partner dashboard: client movement, yearly filings, team attendance, money and client care ──
export const isFormer = (e) => ['former', 'offboarded'].includes(e.status)
export const joinedOn = (e) => e.onboardedOn || isoOfMs(e.createdAt)
export const annualFee = (g) => g.fee * (g.frequency === 'monthly' ? 12 : g.frequency === 'quarterly' ? 4 : 1)

// the last day of a financial year that has already happened (today for the current year)
export const fyAsOf = (fy, today) => (today < fy.end ? today : fy.end)
const activeOn = (e, day) => joinedOn(e) <= day && !(isFormer(e) && (e.leftOn || '') <= day)

export function clientMovement(db, today, user, fy = fyOf(today)) {
  const asOf = fyAsOf(fy, today)
  const ids = user ? visibleEntityIds(db, user) : new Set(db.entities.map((e) => e.id))
  const all = db.entities.filter((e) => ids.has(e.id))
  const active = all.filter((e) => activeOn(e, asOf))
  const added = all.filter((e) => joinedOn(e) >= fy.start && joinedOn(e) <= asOf)
  const left = all.filter((e) => isFormer(e) && (e.leftOn || '') >= fy.start && e.leftOn <= asOf)
  const fees = (list, status) => list.reduce((s, e) => s + db.engagements.filter((g) => g.entityId === e.id && g.status === status).reduce((t, g) => t + annualFee(g), 0), 0)
  return { fy, total: all.length, active, added, left, net: added.length - left.length, feeAdded: fees(added.filter((e) => !isFormer(e)), 'active'), feeLost: fees(left, 'ended') }
}

// Every statutory filing whose due date falls in the financial year
export function filingYear(db, today, user, fy = fyOf(today)) {
  const rows = obligationRows(db, today, user).filter((r) => r.due >= fy.start && r.due <= fy.end)
  const done = rows.filter((r) => r.state === 'filed')
  return { fy, total: rows.length, done: done.length, remaining: rows.length - done.length, overdue: rows.filter((r) => r.overdue).length, late: done.filter((r) => r.filedLate).length, dueToday: rows.filter((r) => r.state !== 'filed' && r.due === today).length, next7: rows.filter((r) => r.state !== 'filed' && r.days >= 0 && r.days <= 7).length }
}

export function teamToday(db, today) {
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  const rec = new Map(db.attendance.filter((a) => a.date === today).map((a) => [a.userId, a]))
  const closed = isSunday(today) || db.holidays.some((h) => h.date === today)
  const status = (u) => {
    if (db.leaves.some((l) => l.userId === u.id && l.status === 'approved' && today >= l.from && today <= l.to)) return 'leave'
    const a = rec.get(u.id)
    if (a?.in) return 'present'
    return closed ? 'closed' : 'absent'
  }
  const list = staff.map((u) => ({ user: u, status: status(u), late: rec.get(u.id)?.status === 'late', in: rec.get(u.id)?.in || null, rec: rec.get(u.id) || null, mode: rec.get(u.id)?.mode || 'office' }))
  const of = (s) => list.filter((x) => x.status === s)
  const at = (m) => of('present').filter((x) => x.mode === m)
  return { total: staff.length, list, closed, present: of('present'), leave: of('leave'), absent: of('absent'), office: at('office'), wfh: at('wfh'), client: at('client'), late: list.filter((x) => x.status === 'present' && x.late), pendingLeave: db.leaves.filter((l) => l.status === 'pending').length, pendingWork: (db.workRequests || []).filter((r) => r.status === 'pending').length }
}

export function firmMoney(db, today) {
  const fy = fyOf(today)
  const issued = db.invoices.filter((v) => !['draft', 'void'].includes(v.status))
  const billedIn = (k) => issued.filter((v) => monthKey(v.date) === k).reduce((s, v) => s + v.taxable, 0)
  const thisMonth = monthKey(today), lastMonth = monthKey(addMonths(monthStart(today), -1))
  const pays = issued.flatMap((v) => v.payments || [])
  const eid = db.firm.entityId
  const bal = balances(db.books, eid, { to: today })
  const cash = accountsOf(db.books, eid).filter((a) => a.group === 'bank_accounts' || a.group === 'cash_in_hand').reduce((s, a) => s + (bal.get(a.id)?.closing || 0), 0)
  const pl = profitAndLoss(db.books, eid, { from: fy.start, to: today })
  return {
    fy, thisMonth: billedIn(thisMonth), lastMonth: billedIn(lastMonth), billedYtd: issued.filter((v) => v.date >= fy.start).reduce((s, v) => s + v.taxable, 0),
    collectedMonth: pays.filter((p) => monthKey(p.date) === thisMonth).reduce((s, p) => s + p.amount, 0), collectedYtd: pays.filter((p) => p.date >= fy.start).reduce((s, p) => s + p.amount, 0),
    cash: cash / 100, profitYtd: pl.profit / 100,
  }
}

export function pipelineValue(db) {
  const open = db.leads.filter((l) => l.proposal && !['won', 'lost'].includes(l.stage))
  return { count: open.length, value: open.reduce((s, l) => s + (l.proposal.fee || 0), 0) }
}

// open statutory filings in the next `days`, grouped by due date
export function upcomingDeadlines(db, today, user, days = 14) {
  const rows = obligationRows(db, today, user).filter((r) => r.state !== 'filed' && r.days >= 0 && r.days <= days)
  const by = {}
  for (const r of rows) (by[r.due] ||= []).push(r)
  return Object.keys(by).sort().map((date) => {
    const list = by[date]
    const names = Object.entries(list.reduce((m, r) => { m[r.name] = (m[r.name] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1])
    return { date, days: list[0].days, count: list.length, waiting: list.filter((r) => r.state === 'waiting_client').length, notStarted: list.filter((r) => !r.task || r.task.status === 'not_started').length, names }
  })
}

// booked hours on open tasks ÷ capacity over the next working days, busiest first (partners excluded)
export function teamLoad(db, today, count = 5) {
  const days = nextWorkingDays(db, today, count)
  const team = db.users.filter((u) => u.billRate > 0 && u.active !== false && u.role !== 'partner')
  const grid = workload(db, team.map((u) => u.id), days, today)
  return team.map((user) => {
    const cap = days.reduce((s, d) => s + grid[user.id][d].capacity, 0)
    const hours = days.reduce((s, d) => s + grid[user.id][d].hours, 0)
    return { user, hours, capacity: cap, util: cap ? hours / cap : 0 }
  }).sort((a, b) => b.util - a.util)
}

// ── Dashboard Action Centre: open tasks that need attention, each in one bucket ──
export const TASK_ACTION_BUCKETS = [['overdue', 'Overdue', 'bad'], ['due', 'Due soon', 'warn'], ['approval', 'Approval', 'violet'], ['blocked', 'Blocked', 'risk']]
// which attention bucket an open task is in (null = nothing needs doing yet)
export function taskBucket(t, today, soon) {
  if (t.status === 'ready_for_review') return 'approval'
  if (t.status === 'blocked') return 'blocked'
  if (t.dueDate && t.dueDate < today && t.status !== 'approved') return 'overdue'
  if (t.dueDate && t.dueDate >= today && t.dueDate <= soon) return 'due'
  return null
}
const RANK = { overdue: 0, due: 1, approval: 2, blocked: 3, open: 4 }
function taskRows(tasks, today, soonDays, keepAll) {
  const soon = addDays(today, soonDays)
  const rows = []
  for (const t of tasks) {
    if (!isOpen(t)) continue
    const bucket = taskBucket(t, today, soon) || (keepAll ? 'open' : null)
    if (!bucket) continue
    const lvl = bucket === 'approval' ? t.chain?.[t.level] : null
    rows.push({ task: t, bucket, days: t.dueDate ? diffDays(t.dueDate, today) : null, ownerId: t.assigneeId, reviewerId: lvl ? t.reviewers?.[lvl] || null : null, step: lvl ? LEVELS[lvl]?.label : '' })
  }
  rows.sort((a, b) => RANK[a.bucket] - RANK[b.bucket] || (a.days ?? 999) - (b.days ?? 999))
  return { rows, counts: Object.fromEntries(TASK_ACTION_BUCKETS.map(([k]) => [k, rows.filter((r) => r.bucket === k).length])) }
}
// tasks that need attention across everything this user can see
export const taskActions = (db, today, user, soonDays = 3) => taskRows(visibleTasks(db, user), today, soonDays, false)
// every open task of one client; the ones not needing attention yet are in the 'open' bucket
export const clientWork = (db, today, entityId, soonDays = 3) => taskRows(db.tasks.filter((t) => t.entityId === entityId), today, soonDays, true)

// ── Client & business growth over a financial year ──
export function clientGrowth(db, today, user, fy = fyOf(today)) {
  const asOf = fyAsOf(fy, today)
  const ids = user ? visibleEntityIds(db, user) : new Set(db.entities.map((e) => e.id))
  const all = db.entities.filter((e) => ids.has(e.id))
  const months = []
  for (let m = fy.start; m <= asOf; m = addMonths(m, 1)) {
    const last = addDays(addMonths(m, 1), -1)
    const end = last < asOf ? last : asOf
    months.push({ key: monthKey(m), active: all.filter((e) => activeOn(e, end)).length, added: all.filter((e) => monthKey(joinedOn(e)) === monthKey(m)).length, left: all.filter((e) => isFormer(e) && monthKey(e.leftOn || '') === monthKey(m)).length })
  }
  return { fy, start: all.filter((e) => activeOn(e, addDays(fy.start, -1))).length, months }
}

// ── Client risk (lowest health first) and dependency on the largest clients ──
export function clientRiskDependency(db, today, user, healthOf) {
  const ids = user ? visibleEntityIds(db, user) : new Set(db.entities.map((e) => e.id))
  const active = db.entities.filter((e) => ids.has(e.id) && !isFormer(e))
  const risk = active.map((e) => { const h = healthOf(db, e.id, today); const weakest = [...h.factors].sort((a, b) => a.score - b.score)[0]; return { entity: e, score: h.score, band: h.band, reason: weakest ? `${weakest.label}: ${weakest.detail}` : '' } }).sort((a, b) => a.score - b.score)
  const fees = active.map((e) => ({ entity: e, fee: db.engagements.filter((g) => g.entityId === e.id && g.status === 'active').reduce((s, g) => s + annualFee(g), 0) })).filter((x) => x.fee > 0).sort((a, b) => b.fee - a.fee)
  const total = fees.reduce((s, x) => s + x.fee, 0)
  const share = (n) => (total ? fees.slice(0, n).reduce((s, x) => s + x.fee, 0) / total : 0)
  return { risk, atRisk: risk.filter((r) => r.band === 'at_risk').length, watch: risk.filter((r) => r.band === 'watch').length, fees: fees.map((x) => ({ ...x, share: total ? x.fee / total : 0 })), totalFees: total, top1: share(1), top3: share(3) }
}

// ── Revenue & collection over a financial year (rupees, GST included; TDS deducted by the client counts as collected) ──
export function revenueYear(db, today, fy = fyOf(today)) {
  const asOf = fyAsOf(fy, today)
  const live = db.invoices.filter((v) => !['draft', 'void'].includes(v.status))
  const issued = live.filter((v) => v.date >= fy.start && v.date <= asOf)
  const pays = live.flatMap((v) => v.payments || []).filter((p) => p.date >= fy.start && p.date <= asOf)
  const settled = (p) => p.amount + (p.tds || 0)
  const months = []
  for (let m = fy.start; m <= asOf; m = addMonths(m, 1)) { const k = monthKey(m); months.push({ key: k, billed: issued.filter((v) => monthKey(v.date) === k).reduce((s, v) => s + v.total, 0), collected: pays.filter((p) => monthKey(p.date) === k).reduce((s, p) => s + settled(p), 0) }) }
  const billed = issued.reduce((s, v) => s + v.total, 0), collected = pays.reduce((s, p) => s + settled(p), 0)
  return { fy, months, billed, collected, rate: billed ? collected / billed : 0 }
}

// ── Compliance page: each filing is in exactly one bucket, so the boxes add up ──
export const SOON_DAYS = 7
export function obligationBucket(r) {
  if (r.state === 'na') return 'na'
  if (r.state === 'filed') return 'filed'
  if (r.overdue) return 'overdue'
  if (r.days <= SOON_DAYS) return 'soon'
  return ['upcoming', 'not_started'].includes(r.state) ? 'not_started' : 'in_progress'
}
// rows must include the not-applicable filings; they are counted on their own and left out of the total
export function complianceCounts(rows) {
  const n = { filed: 0, soon: 0, overdue: 0, not_started: 0, in_progress: 0, na: 0 }
  for (const r of rows) n[obligationBucket(r)]++
  return { ...n, total: rows.length - n.na }
}

// ── Tasks page: work due in the financial year, plus anything still open from before ──
export function workState(t, today) {
  if (!isOpen(t)) return 'completed'
  return t.dueDate && t.dueDate < today && t.status !== 'approved' ? 'overdue' : 'inprocess' // same overdue rule as todayBuckets
}
export function workYear(tasks, today, fy = fyOf(today)) {
  const rows = tasks.filter((t) => t.status !== 'archived' && (isOpen(t) || (t.dueDate >= fy.start && t.dueDate <= fy.end))).map((t) => ({ task: t, state: workState(t, today) }))
  const by = (x, y) => (x.task.dueDate || '').localeCompare(y.task.dueDate || '')
  // open work first, oldest due date on top; then completed work, latest first
  const open = rows.filter((r) => r.state !== 'completed').sort(by)
  const done = rows.filter((r) => r.state === 'completed').sort((x, y) => by(y, x))
  const cats = {}
  for (const r of rows) { const c = (cats[r.task.category || 'Other'] ||= { total: 0, done: 0 }); c.total++; if (r.state === 'completed') c.done++ }
  return {
    fy, rows: [...open, ...done], all: rows.length, open: open.length, completed: done.length,
    overdue: open.filter((r) => r.state === 'overdue').length, inprocess: open.filter((r) => r.state === 'inprocess').length,
    byCategory: Object.entries(cats).map(([name, v]) => ({ name, ...v })).sort((x, y) => y.total - x.total),
  }
}
// the next thing to do on an open task, in plain words
export function nextActionOf(db, t) {
  if (t.status === 'waiting_client') { const r = db.docRequests.find((x) => t.docRequestIds?.includes(x.id) && ['requested', 'rejected'].includes(x.status)); return r ? `Get from client: ${r.title}` : 'Check what the client has sent' }
  if (t.status === 'blocked') return `Unblock: ${t.blockedReason || 'see task'}`
  if (t.status === 'ready_for_review') { const lvl = t.chain?.[t.level]; return `${LEVELS[lvl]?.label || 'Review'}${t.reviewers?.[lvl] ? ` by ${userName(db, t.reviewers[lvl])}` : ''}` }
  if (t.status === 'changes_requested') return 'Fix the reviewer’s comments and resubmit'
  if (t.status === 'approved') return t.clientApproval === 'pending' ? 'Get the client’s OTP approval' : `File and record the ${t.evidenceLabel || 'acknowledgement'}`
  const step = (t.checklist || []).find((c) => !c.done)
  return step ? step.text : 'Submit for review'
}

// ── Documents page: files, plus one row for each document still missing from a client ──
export const EXPIRY_DAYS = 30
export function documentRows(db, user) {
  const ids = visibleEntityIds(db, user)
  const requests = new Map(db.docRequests.map((r) => [r.id, r]))
  const files = db.documents.filter((d) => ids.has(d.entityId)).map((d) => {
    const v = d.versions.at(-1)
    return { kind: 'file', id: d.id, entityId: d.entityId, title: d.title, folder: d.folder, category: d.category, period: d.period || '', fileName: v.fileName, at: v.at, by: v.by, byType: v.byType, expiresOn: d.expiresOn, status: docStatus(d, requests.get(d.requestId)) }
  })
  const missing = db.docRequests.filter((r) => ids.has(r.entityId) && OPEN_REQ.includes(r.status))
    .map((r) => ({ kind: 'request', id: r.id, entityId: r.entityId, title: r.title, ...homeFor(r.docType), period: r.period || '', fileName: '', at: null, expiresOn: null, dueDate: r.dueDate, status: r.status === 'rejected' ? 'rejected' : 'missing' }))
  return [...files, ...missing]
}
// which rows each box on the Documents page shows
export function inDocBox(r, box, today) {
  if (box === 'missing') return r.kind === 'request'
  if (r.kind !== 'file') return false
  if (box === 'verified') return r.status === 'verified'
  if (box === 'pending') return r.status === 'pending' || r.status === 'scanning'
  if (box === 'expiring') return !!r.expiresOn && diffDays(r.expiresOn, today) <= EXPIRY_DAYS // includes the ones already expired
  return true
}

// ── Communication: one conversation per client and channel, plus client queries and internal team channels ──
export function conversations(db, user, nowMs = Date.now()) {
  const ids = visibleEntityIds(db, user)
  const out = []
  const add = (c, wait) => out.push({ ...c, lastAt: c.messages.at(-1)?.at || 0, awaiting: !!wait, since: wait?.since || null, dueAt: wait?.dueAt || null, overdue: !!wait && wait.dueAt < nowMs })
  if (can(user, 'comms.view')) {
    const groups = new Map()
    for (const m of db.communications) {
      if (!m.entityId || !ids.has(m.entityId) || m.template === 'query_reply') continue
      const channel = CHAT_CHANNELS.includes(m.channel) ? 'portal' : CLIENT_CHANNELS.includes(m.channel) ? m.channel : 'note'
      groups.set(`${channel}:${m.entityId}`, { channel, entityId: m.entityId })
    }
    for (const [id, { channel, entityId }] of groups) {
      const list = channel === 'note' ? db.communications.filter((m) => m.entityId === entityId && !CLIENT_CHANNELS.includes(m.channel)).sort((a, b) => a.at - b.at) : channelMessages(db, entityId, channel)
      const waiting = channel === 'note' ? [] : unanswered(list)
      const open = new Set(waiting)
      const room = channel === 'portal' ? getRoom(db, clientRoom(entityId)) : null
      const seen = room ? lastSeen(db, room, user) : 0
      add({
        channelId: room?.id, unread: room ? list.filter((m) => m.direction === 'in' && !m.auto && m.at > seen).length : 0,
        id, kind: channel === 'note' ? 'note' : 'client', channel: channel === 'note' ? 'internal' : channel, entityId, title: entityName(db, entityId), sub: channel === 'note' ? 'Internal notes' : '', subject: list.filter((m) => m.subject).at(-1)?.subject || '',
        messages: list.map((m) => ({ id: m.id, at: m.at, side: channel === 'note' ? 'note' : m.direction === 'in' ? 'in' : 'out', by: m.direction === 'in' ? null : m.from, text: m.body, subject: m.subject, auto: m.auto, status: m.status, waiting: open.has(m), via: m.channel === 'whatsapp' ? 'WhatsApp' : '', file: m.file, replyTo: m.replyTo, call: m.call })),
      }, waiting.length ? { since: waiting[0].at, dueAt: respondBy(waiting[0].at) } : null)
    }
    for (const q of db.queries || []) {
      if (!ids.has(q.entityId)) continue
      add({
        id: `query:${q.id}`, kind: 'query', channel: 'portal', entityId: q.entityId, title: entityName(db, q.entityId), sub: `${queryNo(q)}: ${q.subject}`, query: q,
        messages: [{ id: q.id, at: q.createdAt, side: q.fromFirm ? 'out' : 'in', by: q.raisedByClient ? null : q.raisedBy, text: q.body || q.subject, logged: !q.raisedByClient && !q.fromFirm },
          ...q.replies.map((r, i) => ({ id: `${q.id}-${i}`, at: r.at, side: r.internal ? 'note' : r.client ? 'in' : 'out', by: r.client ? null : r.by, text: r.text }))],
      }, queryWait(q))
    }
  }
  if (can(user, 'chat.use')) {
    for (const c of db.chat?.channels || []) {
      if (!canOpenChat(db, user, c)) continue
      const list = (db.chat.messages || []).filter((m) => m.channelId === c.id).sort((a, b) => a.at - b.at).map((m) => ({ id: m.id, at: m.at, side: m.by === user.id ? 'out' : 'in', by: m.by, text: m.text, call: m.call, file: m.file, replyTo: m.replyTo, deleted: m.deleted }))
      const seen = lastSeen(db, c, user)
      const unread = list.filter((m) => m.by !== user.id && !m.deleted && m.at > seen).length
      if (isDm(c)) {
        if (!list.length && !c.openedBy?.includes(user.id)) continue // only the other person has opened it, and nothing has been sent
        const other = dmOther(c, user.id)
        add({ id: `team:${c.id}`, kind: 'dm', channel: 'direct', channelId: c.id, entityId: null, otherId: other, title: userName(db, other), sub: '', messages: list, unread }, null)
        continue
      }
      add({ id: `team:${c.id}`, kind: 'team', channel: 'internal', channelId: c.id, unread, entityId: c.entityId || null, title: `#${c.name}`, sub: c.entityId ? 'Team chat about this client' : 'Team chat',
        messages: list }, null)
    }
  }
  return out.sort((a, b) => b.lastAt - a.lastAt)
}

// ── Queries: newest first. The menu screen, the client page tab and its count share these rows. ──
export function queryRows(db, user, entityId = '', nowMs = Date.now()) {
  if (!can(user, 'comms.view')) return []
  const ids = visibleEntityIds(db, user)
  return (db.queries || []).filter((q) => ids.has(q.entityId) && (!entityId || q.entityId === entityId)).map((q) => {
    const wait = queryWait(q)
    return { q, id: q.id, no: queryNo(q), entityId: q.entityId, client: entityName(db, q.entityId), status: q.status, category: q.category || 'Other', assigneeId: q.assigneeId, dueAt: wait?.dueAt || null, overdue: !!wait && wait.dueAt < nowMs }
  }).sort((a, b) => b.q.createdAt - a.q.createdAt)
}

// ── Client page → Tax records: every return once, under the year it is for ──
// Compliance filings (joined to their ITR record), ITR records from before Compliance starts, and records added for
// returns filed outside the app. A return counts as filed once either Compliance or its ITR record says so.
export function taxRows(db, today, entityId) {
  const entity = entityOf(db, entityId)
  const itrs = (db.itrRecords || []).filter((r) => r.entityId === entityId && !r.estimate)
  const joined = new Set(); const out = []
  const itrDone = (r) => !!r && ['filed', 'processed'].includes(r.status)
  const add = (r) => out.push({ gstin: null, task: null, itr: null, record: null, ruleCode: null, overdue: false, note: '', ...r, late: r.filed && !!r.due && !!r.filedOn && (r.late || r.filedOn > r.due) })
  for (const o of obligationRows(db, today)) {
    if (o.entityId !== entityId) continue
    const form = familyOf(o.ruleCode); const fy = fyOfKey(o.period.key)
    const itr = (form === 'itr' && itrs.find((r) => r.fyLabel === fy.label)) || null
    if (itr) joined.add(itr.id)
    const inCompliance = o.state === 'filed'; const filed = inCompliance || itrDone(itr)
    const at = o.filedAt || o.task?.filedAt
    add({
      id: o.id, form, name: form === 'itr' ? itr?.form || itrForm(entity) : o.name, sub: form === 'itr' ? 'Income tax return' : '', group: groupOf(o.category), fy, periodKey: o.period.key, period: o.period.label, due: o.due,
      filed, filedOn: inCompliance ? (at ? isoOfMs(at) : itr?.filedOn || null) : filed ? itr.filedOn : null, ackNo: inCompliance ? o.filedRef || o.task?.ackRef || itr?.ackNo || '' : filed ? itr.ackNo : '', late: !!o.filedLate,
      state: filed ? 'filed' : o.state, overdue: !filed && o.overdue, gstin: o.gstin || null, task: o.task, itr, ruleCode: o.ruleCode,
      note: filed && !inCompliance ? 'Still open in Compliance' : inCompliance && itr && !itrDone(itr) ? 'ITR record not updated' : '',
    })
  }
  for (const r of itrs) {
    if (joined.has(r.id)) continue
    const fy = fyOf(`${r.fyLabel.slice(3, 7)}-04-01`); const filed = itrDone(r)
    add({ id: r.id, form: 'itr', name: r.form, sub: 'Income tax return', group: 'it', fy, periodKey: fy.id, period: fy.label, due: null, filed, filedOn: filed ? r.filedOn : null, ackNo: filed ? r.ackNo : '', state: filed ? 'filed' : 'in_progress', itr: r })
  }
  for (const r of db.taxRecords || []) {
    if (r.entityId !== entityId) continue
    add({ id: r.id, form: r.form, name: r.form === 'itr' ? itrForm(entity) : r.name, sub: r.form === 'itr' ? 'Income tax return' : '', group: groupOf(r.category), fy: fyOfKey(r.period.key), periodKey: r.period.key, period: r.period.label, due: r.dueDate || null, filed: true, filedOn: r.filedOn, ackNo: r.ackNo, state: 'filed', gstin: r.gstin, record: r, note: 'Added record' })
  }
  // still to file first, earliest due date on top; then the filed ones, latest first
  return out.sort((a, b) => a.filed - b.filed || (a.filed ? (b.filedOn || '').localeCompare(a.filedOn || '') : (a.due || '9').localeCompare(b.due || '9')) || a.name.localeCompare(b.name))
}
// The latest year's income tax return, and the monthly or quarterly GST returns that fell due last (or are due next).
export function taxStatus(rows, today) {
  const itr = rows.filter((r) => r.form === 'itr').sort((a, b) => b.fy.start.localeCompare(a.fy.start))[0] || null
  const gst = rows.filter((r) => ['gstr1', 'gstr3b'].includes(r.form) && r.due).sort((a, b) => a.due.localeCompare(b.due))
  const pick = gst.filter((r) => r.due <= today).at(-1) || gst[0]
  const returns = pick ? gst.filter((r) => r.periodKey === pick.periodKey) : []
  return { itr, gst: pick ? { period: pick.period, fy: pick.fy, returns, state: returns.every((r) => r.filed) ? 'filed' : returns.some((r) => r.overdue) ? 'overdue' : 'pending' } : null }
}
// Income tax, GST and TDS filings still to be done, and tax notices waiting for our reply: overdue, then the next 60 days.
// When there are none, only the next one.
export const DEADLINE_DAYS = 60
export function taxDeadlines(db, rows, entityId, today) {
  const filings = rows.filter((r) => !r.filed && r.due && r.group !== 'other').map((r) => ({ id: r.id, kind: 'filing', title: r.name, sub: r.period, date: r.due, row: r }))
  const notices = (db.notices || []).filter((n) => n.entityId === entityId && n.dept !== 'MCA' && ['received', 'drafting'].includes(n.status)).map((n) => ({ id: n.id, kind: 'notice', title: `Reply to ${n.dept} notice`, sub: n.section, date: n.replyBy, notice: n }))
  const all = [...filings, ...notices].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
  const near = all.filter((x) => x.date <= addDays(today, DEADLINE_DAYS))
  return near.length ? near : all.slice(0, 1)
}
const TAX_FOLDERS = ['Income tax', 'GST', 'TDS']
const usable = (db, d) => d.versions.at(-1).scan === 'clean' && docStatus(d, db.docRequests.find((r) => r.id === d.requestId)) !== 'rejected'
// PAN, GST certificate, and the latest filing acknowledgements.
export function keyTaxDocs(db, entityId, acks = 4) {
  const docs = db.documents.filter((d) => d.entityId === entityId && usable(db, d)).sort((a, b) => b.versions.at(-1).at - a.versions.at(-1).at)
  const first = ['PAN', 'GST registration'].map((c) => docs.find((d) => d.category === c)).filter(Boolean)
  return [...first, ...docs.filter((d) => TAX_FOLDERS.includes(d.folder) && d.category === 'Filing acknowledgement').slice(0, acks)]
}
// The acknowledgement file of a filed return: the one chosen for it, or the one saved for its task, or for its name and period.
export function ackDoc(db, row) {
  if (!row.filed) return null
  const entityId = row.record?.entityId || row.itr?.entityId || row.task?.entityId || db.obligations.find((o) => o.id === row.id)?.entityId
  const docs = db.documents.filter((d) => d.entityId === entityId && usable(db, d))
  if (row.record?.docId) return docs.find((d) => d.id === row.record.docId) || null
  const acks = docs.filter((d) => d.category === 'Filing acknowledgement')
  const name = row.form === 'itr' ? 'ITR' : row.name.replace(/ \(.*\)$/, '')
  return (row.task && (docs.find((d) => d.id === row.task.evidenceDocId) || acks.find((d) => d.taskId === row.task.id))) || acks.find((d) => d.period === row.period && (d.title === name || d.title.startsWith(`${name} `) || (row.form === 'itr' && d.title.startsWith('ITR')))) || null
}

// ── Billing page: the boxes, the invoice table and the payment history share these rows ──
export function invoiceRows(db, today) {
  return db.invoices.map((inv) => {
    const state = paidState(inv); const live = !['draft', 'void'].includes(state)
    const balance = live ? invoiceBalance(inv) : 0
    return { inv, id: inv.id, entityId: inv.entityId, client: entityName(db, inv.entityId), state, live, paid: live ? invoicePaid(inv) : 0, balance, overdue: ['unpaid', 'part'].includes(state) && inv.dueDate < today, period: invoicePeriod(inv) }
  }).sort((a, b) => (a.state === 'draft' ? 0 : 1) - (b.state === 'draft' ? 0 : 1) || (b.inv.date || '').localeCompare(a.inv.date || '') || (b.inv.number || '').localeCompare(a.inv.number || ''))
}
// Every payment on the given invoice rows, newest first, with its posting in the firm's books.
export function paymentRows(db, rows) {
  const journals = new Map(db.books.journals.map((j) => [j.id, j]))
  return rows.filter((r) => r.live).flatMap((r) => (r.inv.payments || []).map((p) => {
    const j = journals.get(p.journalId)
    return { ...p, inv: r.inv, client: r.client, settled: p.amount + (p.tds || 0), status: !j || j.status !== 'posted' ? 'missing' : j.reversedById ? 'reversed' : 'posted' }
  })).sort((a, b) => b.date.localeCompare(a.date) || (b.inv.number || '').localeCompare(a.inv.number || ''))
}
export function billingTotals(rows) {
  const live = rows.filter((r) => r.live)
  const sum = (f, list = live) => Math.round(list.reduce((t, r) => t + f(r), 0) * 100) / 100
  const count = (k) => live.filter((r) => r.state === k).length
  return {
    billed: sum((r) => r.inv.total), received: sum((r) => r.paid), outstanding: sum((r) => r.balance), overdue: sum((r) => r.balance, live.filter((r) => r.overdue)),
    tds: sum((r) => (r.inv.payments || []).reduce((t, p) => t + (p.tds || 0), 0)), invoices: live.length, paid: count('paid'), part: count('part'), unpaid: count('unpaid'),
  }
}
