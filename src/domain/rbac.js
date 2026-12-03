// Role-based access control. Enforced in the service layer for every call (blueprint §2, §16).
import { fail } from './errors.js'

const STAFF_BASE = ['attendance.self', 'timesheet.self', 'notifications.self', 'chat.use', 'knowledge.view', 'payslip.self', 'appraisal.self']
const P = {
  partner: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.manage', 'clients.reveal', 'vault.view',
    'tasks.view_all', 'tasks.assign', 'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'compliance.override',
    'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.post_direct', 'accounting.reverse', 'accounting.lock',
    'accounting.reopen', 'accounting.close', 'accounting.masters', 'accounting.firm_books',
    'documents.view', 'documents.request', 'documents.review', 'billing.view', 'billing.manage', 'extrawork.log', 'extrawork.approve',
    'people.view', 'people.manage', 'timesheet.approve', 'leave.approve', 'reports.view', 'reports.financial', 'settings.manage', 'settings.users',
    'audit.view', 'handover.manage', 'support.grant', 'comms.view', 'knowledge.manage', 'payroll.view', 'payroll.manage', 'appraisal.manage', 'itr.edit', 'licence.manage', 'data.delete', 'esign.use', 'esign.manage'],
  ca: ['firm.dashboard', 'leads.view', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_team', 'tasks.review', 'tasks.approve', 'tasks.file',
    'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.reverse', 'accounting.lock',
    'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve', 'reports.view', 'audit.view', 'comms.view', 'itr.edit', 'esign.use'],
  manager: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_team', 'tasks.assign',
    'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve',
    'accounting.post', 'accounting.reverse', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve',
    'people.view', 'timesheet.approve', 'leave.approve', 'reports.view', 'handover.manage', 'comms.view', 'knowledge.manage', 'appraisal.manage', 'itr.edit', 'esign.use'],
  senior: ['leads.view', 'clients.view', 'vault.view', 'tasks.view_own', 'tasks.review', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create',
    'accounting.approve', 'accounting.post', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'comms.view', 'itr.edit', 'esign.use'],
  article: ['clients.view', 'tasks.view_own', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create', 'documents.view', 'documents.request', 'extrawork.log', 'comms.view', 'itr.edit'],
  hr: ['people.view', 'people.manage', 'leave.approve', 'timesheet.approve', 'handover.manage', 'reports.view', 'settings.users', 'payroll.view', 'payroll.manage', 'appraisal.manage', 'knowledge.manage'],
  admin: ['clients.view', 'leads.view', 'documents.view', 'documents.request', 'people.view', 'reports.view', 'settings.users', 'audit.view', 'comms.view', 'knowledge.manage', 'data.delete', 'esign.use'],
  billing: ['clients.view', 'billing.view', 'billing.manage', 'extrawork.view', 'accounting.view', 'accounting.create', 'accounting.firm_books', 'reports.view', 'reports.financial', 'payroll.view', 'comms.view'],
  client: ['portal.use'],
  support: ['support.console'],
}

export const BASE_ROLES = {
  partner: { label: 'Owner / Managing Partner', short: 'Managing Partner', scope: 'firm', perms: [...P.partner, ...STAFF_BASE], system: true },
  ca: { label: 'Partner (CA reviewer)', short: 'Partner', scope: 'assigned', perms: [...P.ca, ...STAFF_BASE], system: true },
  manager: { label: 'Tax / Audit Manager', short: 'Manager', scope: 'team', perms: [...P.manager, ...STAFF_BASE], system: true },
  senior: { label: 'Accountant / Executive', short: 'Executive', scope: 'assigned', perms: [...P.senior, ...STAFF_BASE], system: true },
  article: { label: 'Junior Staff / Article', short: 'Junior', scope: 'assigned', perms: [...P.article, ...STAFF_BASE], system: true },
  hr: { label: 'HR Manager', short: 'HR', scope: 'none', perms: [...P.hr, ...STAFF_BASE], system: true },
  admin: { label: 'Admin Manager', short: 'Admin', scope: 'firm-basic', perms: [...P.admin, ...STAFF_BASE], system: true },
  billing: { label: 'Accounts Manager', short: 'Accounts', scope: 'firm-basic', perms: [...P.billing, ...STAFF_BASE], system: true },
  client: { label: 'Client user', short: 'Client', scope: 'own', perms: P.client, system: true },
  support: { label: 'Arquette support', short: 'Support', scope: 'none', perms: P.support, system: true },
}
export { STAFF_BASE }
export const ROLE_SCOPES = [
  ['assigned', 'Assigned clients only'],
  ['team', 'Own team’s clients'],
  ['firm-basic', 'All clients (basic view)'],
  ['firm', 'Whole firm (full access)'],
  ['none', 'Internal only (no clients)'],
]
export const PARTNER_LOCKED_PERMS = ['settings.users', 'audit.view']
export const PARTNER_ONLY_PERMS = ['settings.users', 'settings.manage', 'licence.manage', 'data.delete', 'accounting.firm_books', 'esign.manage']
export const ROLES = {}
export const STAFF_ROLES = []
export const ALL_PERMS = [...new Set(Object.values(BASE_ROLES).flatMap((r) => r.perms))].sort()

export function cloneRoles(source = BASE_ROLES) {
  const out = {}
  for (const [k, v] of Object.entries(source)) {
    out[k] = { label: v.label, short: v.short, scope: v.scope, perms: [...(v.perms || [])], ...(v.system ? { system: true } : {}), ...(v.custom ? { custom: true } : {}) }
  }
  return out
}

export function syncRoles(dbRoles) {
  const merged = cloneRoles(BASE_ROLES)
  if (dbRoles && typeof dbRoles === 'object') {
    for (const [k, v] of Object.entries(dbRoles)) {
      if (!v || ['client', 'support'].includes(k)) continue
      const base = BASE_ROLES[k]
      const cleanPerms = [...new Set((v.perms || []).filter((p) => ALL_PERMS.includes(p)))]
      if (k === 'partner') {
        for (const p of PARTNER_LOCKED_PERMS) if (!cleanPerms.includes(p)) cleanPerms.push(p)
      }
      merged[k] = {
        label: v.label || base?.label || k,
        short: v.short || base?.short || v.label || k,
        scope: v.scope || base?.scope || 'assigned',
        perms: cleanPerms,
        ...(base ? { system: true } : { custom: true }),
      }
    }
  }
  for (const k of Object.keys(ROLES)) delete ROLES[k]
  Object.assign(ROLES, merged)
  STAFF_ROLES.length = 0
  STAFF_ROLES.push(...Object.keys(ROLES).filter((k) => !['client', 'support'].includes(k)))
}
syncRoles()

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
