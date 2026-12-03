// Service facade mirroring the blueprint's REST contract (§15). In production each method becomes an
// HTTP endpoint; the business rules stay in src/domain and are enforced server-side.
import { makeCtx } from '../ctx.js'
import { syncRoles } from '../../domain/rbac.js'
import { leadsApi } from './leads.js'
import { workApi } from './work.js'
import { docsApi } from './docs.js'
import { clientsApi } from './clients.js'
import { accountingApi } from './accounting.js'
import { billingApi } from './billing.js'
import { peopleApi } from './people.js'
import { adminApi } from './admin.js'
import { auditApi } from './audit.js'
import { taxApi } from './tax.js'
import { hrApi } from './hr.js'
import { hrLifeApi } from './hrlife.js'
import { practiceApi } from './practice.js'
import { esignApi } from './esign.js'
import { erpApi } from './erp.js'
import { stockApi } from './stock.js'
import { financeApi } from './finance.js'

export function createApi(store, opts = {}) {
  const ctx = makeCtx(store, opts)
  syncRoles(store.get()?.roles)
  store.subscribe(() => syncRoles(store.get()?.roles))
  const admin = adminApi(ctx)
  return {
    ctx,
    leads: leadsApi(ctx), work: workApi(ctx), docs: docsApi(ctx), clients: clientsApi(ctx),
    accounting: accountingApi(ctx), erp: erpApi(ctx), stock: stockApi(ctx), finance: financeApi(ctx), billing: billingApi(ctx), people: peopleApi(ctx), audit: auditApi(ctx), tax: taxApi(ctx), hr: hrApi(ctx), hrlife: hrLifeApi(ctx), practice: practiceApi(ctx), esign: esignApi(ctx),
    admin, session: admin.session, notifications: admin.notifications, portal: admin.portal,
  }
}

// Returns the same API with the acting user pre-filled for actor-first methods.
const NO_ACTOR = new Set(['createPublic', 'finishScan', 'runNudges', 'openLink', 'sendOtp', 'verifyOtp', 'needsMfa', 'login', 'switchTo', 'canManage', 'canReveal', 'canApproveLeave', 'canManageAssets', 'lastSeen', 'runScheduled'])
export function bindActor(api, actorId) {
  const out = {}
  for (const [k, group] of Object.entries(api)) {
    if (k === 'ctx' || typeof group !== 'object') { out[k] = group; continue }
    out[k] = {}
    for (const [m, fn] of Object.entries(group)) {
      if (typeof fn !== 'function') { out[k][m] = fn; continue }
      out[k][m] = NO_ACTOR.has(m) || m.startsWith('_') ? fn.bind(group) : (...args) => fn.call(group, actorId, ...args)
    }
  }
  return out
}
