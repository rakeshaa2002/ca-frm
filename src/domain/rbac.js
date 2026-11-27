// Role-based access control. Enforced in the service layer for every call (blueprint §2, §16).
import { fail } from './errors.js'

const STAFF_BASE = ['attendance.self', 'timesheet.self', 'notifications.self']
const P = {
  partner: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.manage', 'clients.reveal', 'vault.view',
    'tasks.view_all', 'tasks.assign', 'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'compliance.override',
    'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.post_direct', 'accounting.reverse', 'accounting.lock',
    'accounting.reopen', 'accounting.close', 'accounting.masters', 'accounting.firm_books',
    'documents.view', 'documents.request', 'documents.review', 'billing.view', 'billing.manage', 'extrawork.log', 'extrawork.approve',
    'people.view', 'people.manage', 'timesheet.approve', 'leave.approve', 'reports.view', 'reports.financial', 'settings.manage', 'settings.users',
    'audit.view', 'handover.manage', 'support.grant'],
  ca: ['firm.dashboard', 'leads.view', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_team', 'tasks.review', 'tasks.approve', 'tasks.file',
    'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.reverse', 'accounting.lock',
    'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve', 'reports.view', 'audit.view'],
  manager: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_team', 'tasks.assign',
    'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve',
    'accounting.post', 'accounting.reverse', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve',
    'people.view', 'timesheet.approve', 'leave.approve', 'reports.view', 'handover.manage'],
  senior: ['leads.view', 'clients.view', 'vault.view', 'tasks.view_own', 'tasks.review', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create',
    'accounting.approve', 'accounting.post', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log'],
  article: ['clients.view', 'tasks.view_own', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create', 'documents.view', 'documents.request', 'extrawork.log'],
  hr: ['people.view', 'people.manage', 'leave.approve', 'timesheet.approve', 'handover.manage', 'reports.view', 'settings.users'],
  billing: ['clients.view', 'billing.view', 'billing.manage', 'extrawork.view', 'accounting.view', 'accounting.create', 'accounting.firm_books', 'reports.view', 'reports.financial'],
  client: ['portal.use'],
  support: ['support.console'],
}

export const ROLES = {
  partner: { label: 'Partner / Owner', short: 'Partner', scope: 'firm', perms: [...P.partner, ...STAFF_BASE] },
  ca: { label: 'CA / Reviewer', short: 'CA reviewer', scope: 'assigned', perms: [...P.ca, ...STAFF_BASE] },
  manager: { label: 'Manager', short: 'Manager', scope: 'team', perms: [...P.manager, ...STAFF_BASE] },
  senior: { label: 'Senior', short: 'Senior', scope: 'assigned', perms: [...P.senior, ...STAFF_BASE] },
  article: { label: 'Article / Junior', short: 'Article', scope: 'assigned', perms: [...P.article, ...STAFF_BASE] },
  hr: { label: 'HR / Admin', short: 'HR', scope: 'none', perms: [...P.hr, ...STAFF_BASE] },
  billing: { label: 'Billing / Accounts', short: 'Billing', scope: 'firm-basic', perms: [...P.billing, ...STAFF_BASE] },
  client: { label: 'Client user', short: 'Client', scope: 'own', perms: P.client },
  support: { label: 'Arquette support', short: 'Support', scope: 'none', perms: P.support },
}
export const STAFF_ROLES = ['partner', 'ca', 'manager', 'senior', 'article', 'hr', 'billing']
export const ALL_PERMS = [...new Set(Object.values(ROLES).flatMap((r) => r.perms))].sort()

export const can = (user, perm) => !!user && user.active !== false && !!ROLES[user.role]?.perms.includes(perm)
export function requirePerm(user, perm, what) {
  if (!can(user, perm)) fail('FORBIDDEN', `${ROLES[user?.role]?.short || 'This role'} cannot ${what || perm}`)
}

// Review levels in a task chain and who may sign them off.
export const LEVELS = {
  senior: { label: 'Senior review', roles: ['senior', 'manager', 'ca', 'partner'] },
  manager: { label: 'Manager review', roles: ['manager', 'ca', 'partner'] },
  ca: { label: 'CA approval', roles: ['ca', 'partner'] },
}

function engagementMembers(g) {
  const t = g.team || {}
  return [t.preparer, t.senior, t.manager, t.approver, g.partnerId, ...(t.others || [])].filter(Boolean)
}

// Entities a user may see. Partner/billing: all. Staff: engagements they serve. Client: own entity.
export function visibleEntityIds(db, user) {
  if (!user || user.active === false) return new Set()
  const scope = ROLES[user.role]?.scope
  if (scope === 'firm' || scope === 'firm-basic') return new Set(db.entities.map((e) => e.id))
  if (scope === 'own') return new Set(user.entityId ? [user.entityId] : [])
  if (scope === 'none') return new Set()
  const team = new Set([user.id])
  if (scope === 'team') for (const u of db.users) if (u.managerId === user.id) team.add(u.id)
  const ids = new Set()
  for (const g of db.engagements) if (engagementMembers(g).some((m) => team.has(m))) ids.add(g.entityId)
  for (const t of db.tasks) {
    if (team.has(t.assigneeId) || Object.values(t.reviewers || {}).some((r) => team.has(r))) ids.add(t.entityId)
  }
  return ids
}

export function canSeeEntity(db, user, entityId) {
  if (!user) return false
  if (entityId === db.firm.entityId) return can(user, 'accounting.firm_books')
  return visibleEntityIds(db, user).has(entityId)
}
export function requireEntity(db, user, entityId) {
  if (!canSeeEntity(db, user, entityId)) fail('FORBIDDEN', 'You do not have access to this client')
}
// Team members a manager supervises (including self).
export function teamOf(db, user) {
  if (!user) return []
  if (user.role === 'partner') return db.users.filter((u) => u.role !== 'client' && u.role !== 'support')
  return db.users.filter((u) => u.id === user.id || u.managerId === user.id)
}
