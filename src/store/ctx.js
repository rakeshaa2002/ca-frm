// Shared helpers for service modules: actor resolution, audit trail, notifications, communications.
import { fail } from '../domain/errors.js'
import { syncRoles } from '../domain/rbac.js'
import { uid } from '../lib/rng.js'
import { todayIso } from '../lib/dates.js'

export function makeCtx(store, { now = () => Date.now(), today = () => todayIso(), device = 'Chrome · Windows' } = {}) {
  syncRoles(store.get()?.roles)
  const db = () => store.get()
  const userOf = (d, id) => d.users.find((u) => u.id === id)
  function actor(d, id) {
    const u = userOf(d, id)
    if (!u) fail('UNAUTHENTICATED', 'Unknown user')
    if (u.active === false) fail('UNAUTHENTICATED', 'This account has been deactivated')
    return u
  }
  function audit(d, u, action, { target = null, summary = '', entityId = null, before = null, after = null } = {}) {
    d.audit.unshift({ id: uid('au'), at: now(), actorId: u?.id || 'system', actorRole: u?.role || 'system', tenantId: d.firm.id, entityId, action, target, summary, before, after, ip: u?.role === 'client' ? '106.51.x.x (mobile)' : '10.20.4.17', device: u?.role === 'client' ? 'Mobile browser' : device })
    if (d.audit.length > 1500) d.audit.length = 1500
  }
  function notify(d, userId, { type = 'info', title, body = '', link = '' }) {
    if (!userId) return
    d.notifications.unshift({ id: uid('nt'), userId, at: now(), type, title, body, link, read: false })
    if (d.notifications.length > 400) d.notifications.length = 400
  }
  function comm(d, { entityId = null, leadId = null, taskId = null, channel, direction = 'out', from, body, subject = '', status, auto = false, template = null }) {
    const c = { id: uid('cm'), entityId, leadId, taskId, channel, direction, at: now(), body, subject, from, status: status || (direction === 'out' ? 'sent' : 'received'), auto, template }
    d.communications.push(c)
    return c
  }
  // Runs fn inside an atomic transaction as the given actor, recording one audit event.
  function tx(actorId, action, fn) {
    try {
      return store.transact((d) => {
        syncRoles(d.roles)
        const u = actorId === 'system' ? null : actor(d, actorId)
        const res = fn(d, u)
        if (res && res.__audit) { audit(d, u, action, res.__audit); return res.result }
        audit(d, u, action, { summary: action })
        return res
      })
    } finally {
      syncRoles(store.get()?.roles)
    }
  }
  const done = (result, a) => ({ result, __audit: a })
  return { db, store, now, today, actor, userOf, audit, notify, comm, tx, done }
}
