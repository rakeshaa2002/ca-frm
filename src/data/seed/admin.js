// Portal magic links, support access, backups, settings, conflicts and audit history. ALL FICTIONAL.
import { addDays, msOf } from '../../lib/dates.js'
import { fakeSha256 } from '../../lib/rng.js'

export const INTEGRATIONS = [
  { id: 'whatsapp', name: 'WhatsApp Business (approved provider)', cat: 'Messaging', status: 'connected', note: 'Sandbox in this demo — templates, delivery receipts and opt-outs tracked' },
  { id: 'email', name: 'Email (Microsoft 365 / SMTP)', cat: 'Messaging', status: 'connected', note: 'Daily digest + instant alerts; PAN/bank masked in previews' },
  { id: 'upi', name: 'Payment gateway (UPI / cards)', cat: 'Payments', status: 'sandbox', note: 'Client portal “Pay now” uses a simulated gateway' },
  { id: 'bankfeed', name: 'Bank statement feeds', cat: 'Banking', status: 'csv', note: 'CSV/Excel import with preview live; API feeds via supported banks later' },
  { id: 'gsp', name: 'GST suvidha provider (GSP)', cat: 'Statutory', status: 'not_connected', note: 'Filing happens on the GST portal; ARN recorded as evidence. No direct filing claimed.' },
  { id: 'mca', name: 'MCA data (where permitted)', cat: 'Statutory', status: 'not_connected', note: 'Company master lookup — future phase' },
  { id: 'tally', name: 'TallyPrime import', cat: 'Accounting', status: 'available', note: 'Masters & vouchers via XML/Excel import with validation preview' },
  { id: 'zoho', name: 'Zoho Books migration', cat: 'Accounting', status: 'available', note: 'CSV migration toolkit; parity checklist before replacement claims' },
  { id: 'gdrive', name: 'Google Drive / OneDrive', cat: 'Storage', status: 'not_connected', note: 'Optional mirror of client folders' },
  { id: 'biometric', name: 'Biometric attendance', cat: 'People', status: 'excluded', note: 'Excluded from the first MVP (blueprint §20) — adapter planned' },
]

export function seedAdmin(db, { today }) {
  const now = Date.now()
  const link = (token, entityId, userId, by) => ({ token, entityId, userId, createdAt: now - 3 * 86400000, expiresAt: now + 27 * 86400000, createdBy: by, lastUsedAt: null, channel: 'whatsapp' })
  db.portalLinks = [link('demo-sharma', 'e_sharma', 'c_vinod', 'u_meera'), link('demo-sundaram', 'e_sundaram', 'c_ramesh', 'u_vikram'), link('demo-bluepeak', 'e_bluepeak', 'c_vivek', 'u_prakash')]
  db.supportGrants = [
    { id: 'sg1', requestedBy: 's_neha', reason: 'Investigate WhatsApp delivery failures reported for 2 clients', scope: ['Integration logs', 'Audit log'], hours: 2, requestedAt: now - 3600000, status: 'pending' },
    { id: 'sg0', requestedBy: 's_neha', reason: 'Verify release 1.3 data migration', scope: ['Settings'], hours: 2, requestedAt: now - 35 * 86400000, status: 'expired', approvedBy: 'u_rajiv', approvedAt: now - 35 * 86400000 + 600000, expiresAt: now - 35 * 86400000 + 7800000 },
  ]
  db.backups = Array.from({ length: 7 }, (_, i) => ({ id: `bk_${i}`, at: msOf(addDays(today, -i), 2, 0), sizeMb: 412 - i * 3, location: 'Encrypted object storage (primary) + offsite copy', status: 'completed', checksum: fakeSha256(`backup-${i}`).slice(0, 16) }))
  db.restoreDrills = [{ id: 'rd1', at: msOf(addDays(today, -36), 15, 0), by: 'u_rajiv', target: 'Isolated test environment', rpoHours: 24, rtoMinutes: 42, result: 'passed', note: 'Full restore verified: record counts and checksums matched' }]
  db.settings = {
    security: { mfaRoles: ['partner', 'ca'], sessionTimeoutMin: 30, lockoutAttempts: 5, passwordMin: 12 },
    notifications: { digest: 'Daily at 8:30 am', instant: ['Statutory deadline at risk', 'Client upload', 'Review requested', 'Approval needed'], maskPreviews: true },
    integrations: INTEGRATIONS,
    maskPanInSearch: true,
    demoGuide: true,
  }
  db.conflicts = [{ userId: 'u_sandeep', entityId: 'e_aarav', reason: 'Relative is a designated partner', declaredOn: addDays(today, -200) }]
  db.handovers = []
  db.overrides = []
  const A = (daysAgo, hh, actorId, action, target, summary, entityId = null) => ({ id: `au_seed_${daysAgo}_${hh}_${action}`, at: msOf(addDays(today, -daysAgo), hh, 12), actorId, actorRole: db.users.find((u) => u.id === actorId)?.role || 'system', tenantId: db.firm.id, entityId, action, target, summary, ip: `10.20.${hh}.${daysAgo % 250}`, device: 'Chrome · Windows' })
  db.audit = [
    A(0, 9, 'u_rajiv', 'auth.login', { type: 'user', id: 'u_rajiv' }, 'Signed in with MFA (authenticator app)'),
    A(1, 18, 'u_prakash', 'task.approve', { type: 'task', id: db.tasks.find((t) => t.entityId === 'e_orbit')?.id }, 'Senior review approved — Orbit Logistics GSTR-3B', 'e_orbit'),
    A(2, 12, 'u_arun', 'vault.reveal', { type: 'vault', id: 'v_e_orbit_gst' }, 'Revealed GST portal credential (Orbit Logistics) — reason: file GSTR-1', 'e_orbit'),
    A(3, 16, 'u_meera', 'docs.request', { type: 'docRequest', id: 'rq' }, 'Requested bank statement from Sharma Traders via portal + WhatsApp', 'e_sharma'),
    A(8, 11, 'u_prakash', 'books.lock', { type: 'books', id: 'e_sharma' }, 'Locked Sharma Traders books up to 30 Sep after half-year review', 'e_sharma'),
    A(12, 10, 'u_rajiv', 'rules.activate', { type: 'ruleSet', id: 'current' }, 'Activated compliance rule set (GSTR-3B internal lead 4 days; GSTR-9C added)'),
    A(20, 15, 'u_rajiv', 'settings.brand', { type: 'firm', id: db.firm.id }, 'Updated firm branding (logo, accent colour)'),
    A(30, 17, 'u_rajiv', 'data.export', { type: 'firm', id: db.firm.id }, 'Exported full firm data (JSON) for offline archive'),
    A(35, 11, 'u_rajiv', 'support.grant', { type: 'supportGrant', id: 'sg0' }, 'Approved 2-hour support access for Arquette support (expired automatically)'),
    A(36, 15, 'u_rajiv', 'backup.restore_drill', { type: 'backup', id: 'rd1' }, 'Restore drill passed — RPO 24 h, RTO 42 min'),
    A(180, 12, 'u_sunita', 'books.close_year', { type: 'books', id: 'e_sundaram' }, 'Closed previous financial year; opening balances carried forward', 'e_sundaram'),
    A(190, 12, 'u_arun', 'books.close_year', { type: 'books', id: 'e_bluepeak' }, 'Closed previous financial year; opening balances carried forward', 'e_bluepeak'),
    A(200, 12, 'u_prakash', 'books.close_year', { type: 'books', id: 'e_sharma' }, 'Closed previous financial year; opening balances carried forward', 'e_sharma'),
  ].sort((a, b) => b.at - a.at)
}
