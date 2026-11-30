// Workload, capacity and assignment checks (blueprint §7 assignment rules, §11 workload).
import { workingDays, isSunday, diffDays, addDays } from '../lib/dates.js'
import { isOpen, levelName } from './tasks.js'
import { LEVELS } from './rbac.js'

const REMAINING = { not_started: 1, in_progress: 0.6, waiting_client: 0.5, blocked: 0.6, changes_requested: 0.4, ready_for_review: 0.15, approved: 0.1 }
export const remainingHours = (t) => Math.round((t.estHours || 2) * (REMAINING[t.status] ?? 0) * 10) / 10

export const onLeave = (db, userId, day) => db.leaves.some((l) => l.userId === userId && l.status === 'approved' && day >= l.from && day <= l.to)
export const isHoliday = (db, day) => db.holidays.some((h) => h.date === day)

// Spread each open task's remaining hours across working days until its due date.
export function workload(db, userIds, days, today) {
  const grid = {}
  for (const uid of userIds) {
    const u = db.users.find((x) => x.id === uid)
    grid[uid] = Object.fromEntries(days.map((d) => {
      const leave = onLeave(db, uid, d), holiday = isHoliday(db, d) || isSunday(d)
      return [d, { hours: 0, capacity: leave || holiday ? 0 : u?.capacity || 8, leave, holiday, tasks: [] }]
    }))
  }
  for (const t of db.tasks) {
    if (!isOpen(t) || !grid[t.assigneeId]) continue
    const hrs = remainingHours(t)
    if (!hrs) continue
    // spread over every working day up to the due date (also beyond the window shown), so a long task due
    // weeks from now is not squeezed into the next few days; overdue work lands on the first working day
    const end = t.dueDate < today ? today : t.dueDate
    const works = (d) => !isSunday(d) && !isHoliday(db, d) && !onLeave(db, t.assigneeId, d)
    const span = []
    for (let d = today; d <= end && span.length < 250; d = addDays(d, 1)) if (works(d)) span.push(d)
    if (!span.length) { let d = today; for (let i = 0; i < 60 && !works(d); i++) d = addDays(d, 1); span.push(d) }
    const per = hrs / span.length
    for (const d of span) { const c = grid[t.assigneeId][d]; if (!c) continue; c.hours += per; c.tasks.push(t.id) }
  }
  // reviewers carry ~45 minutes per item awaiting their level today
  for (const t of db.tasks) {
    const lvl = levelName(t)
    const rid = lvl && t.reviewers?.[lvl]
    if (rid && grid[rid] && grid[rid][today]) grid[rid][today].hours += 0.75
  }
  for (const uid of Object.keys(grid)) for (const d of days) { const c = grid[uid][d]; c.util = c.capacity ? c.hours / c.capacity : c.hours ? 2 : 0 }
  return grid
}
export const nextWorkingDays = (db, today, n) => workingDays(today, n, db.holidays.map((h) => h.date))

export function assignmentWarnings(db, task, user, today) {
  const out = []
  if (!user || user.active === false) return [{ level: 'error', text: 'User is inactive' }]
  if (task.category && user.skills && !user.skills.includes(task.category)) out.push({ level: 'warn', text: `${user.name} has no ${task.category} skill on record` })
  const windowEnd = task.dueDate > today ? task.dueDate : today
  for (let d = today; d <= windowEnd; d = addDays(d, 1)) if (onLeave(db, user.id, d)) { out.push({ level: 'warn', text: `${user.name} is on leave on ${d} — before the due date` }); break }
  const days = nextWorkingDays(db, today, Math.max(1, Math.min(10, diffDays(windowEnd, today) + 1)))
  const grid = workload(db, [user.id], days, today)[user.id]
  const cap = days.reduce((s, d) => s + grid[d].capacity, 0)
  const load = days.reduce((s, d) => s + grid[d].hours, 0)
  if (cap && (load + (task.estHours || 2)) / cap > 1) out.push({ level: 'warn', text: `Capacity: ${Math.round(((load + (task.estHours || 2)) / cap) * 100)}% booked until due date` })
  if (db.conflicts.some((c) => c.userId === user.id && c.entityId === task.entityId)) out.push({ level: 'error', text: 'Conflict of interest declared for this client' })
  const lvlRoles = (task.chain || []).map((l) => LEVELS[l]?.label)
  if (lvlRoles.length && Object.values(task.reviewers || {}).includes(user.id)) out.push({ level: 'warn', text: 'This person is also a reviewer on the task — maker-checker will block their own approval' })
  return out
}
export function utilization(db, userId, from, to) {
  const ts = db.timesheets.filter((t) => t.userId === userId && t.date >= from && t.date <= to)
  const logged = ts.reduce((s, t) => s + t.hours, 0)
  const billable = ts.filter((t) => t.billable).reduce((s, t) => s + t.hours, 0)
  const u = db.users.find((x) => x.id === userId)
  let capacity = 0
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isSunday(d) && !isHoliday(db, d) && !onLeave(db, userId, d)) capacity += u?.capacity || 8
  return { logged, billable, capacity, util: capacity ? billable / capacity : 0, billablePct: logged ? billable / logged : 0 }
}
