// Derived, permission-aware data for dashboards and lists. Every KPI on screen comes from here so
// the number and its filtered drill-down list always agree (blueprint §12).
import { can, visibleEntityIds, LEVELS, canSeeEntity } from '../domain/rbac.js'
import { isOpen, riskOf } from '../domain/tasks.js'
import { invoiceBalance, invoiceState, extraAmount } from '../domain/billing.js'
import { obligationState, effectiveDue } from '../domain/compliance.js'
import { diffDays, addDays, fyOf, monthKey, isSunday } from '../lib/dates.js'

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
  if (can(user, 'support.grant')) for (const g of db.supportGrants) if (g.status === 'pending') out.push({ kind: 'support', id: g.id, title: 'Support access request', sub: g.reason, at: g.requestedAt, link: '/settings/support' })
  return out.sort((a, b) => (a.at || 0) - (b.at || 0))
}

export function obligationRows(db, today, user) {
  const ents = user ? visibleEntityIds(db, user) : null
  const tasks = new Map(db.tasks.map((t) => [t.id, t]))
  return db.obligations.filter((o) => !ents || ents.has(o.entityId)).map((o) => {
    const t = o.taskId ? tasks.get(o.taskId) : null
    const state = obligationState(o, t, today)
    const due = effectiveDue(o)
    return { ...o, task: t, state, due, overdue: state !== 'filed' && due < today, days: diffDays(due, today), entity: entityOf(db, o.entityId) }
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
