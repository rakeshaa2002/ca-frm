// Client queries: questions a client asks the firm, and questions the firm asks a client. Pure rules.
import { STAFF_ROLES, can, visibleEntityIds } from './rbac.js'

// 'answered' means the firm has written and the next move is the client's.
export const QUERY_STATUS = { open: ['Open', 'warn'], answered: ['Awaiting client', 'info'], closed: ['Resolved', 'ok'] }
export const QUERY_CATEGORIES = ['GST', 'Income tax', 'TDS', 'Audit', 'Accounts', 'Payroll', 'ROC / company law', 'Billing', 'Documents', 'Other']
export const queryNo = (q) => `Q-${String(q.no || 0).padStart(3, '0')}`
export const nextQueryNo = (queries) => Math.max(0, ...queries.map((q) => q.no || 0)) + 1

// Staff who can open a query: they handle client messages and can see that client.
export const queryStaff = (db) => db.users.filter((u) => STAFF_ROLES.includes(u.role) && can(u, 'comms.view')).map((u) => ({ id: u.id, name: u.name, role: u.role, ids: visibleEntityIds(db, u) }))
export const queryAssignees = (db, entityId, staff = queryStaff(db)) => staff.filter((s) => s.ids.has(entityId))

// Why a query cannot be resolved yet ('' = it can). A client's question needs our reply; ours needs the client's
// answer, or a note of what they said.
export function resolveBlock(q) {
  if (q.fromFirm) return q.replies.some((r) => r.client || r.internal) ? '' : 'Wait for the client’s answer, or add an internal note of what they said'
  return q.replies.some((r) => !r.internal && !r.client) ? '' : 'Reply to the client before resolving'
}
