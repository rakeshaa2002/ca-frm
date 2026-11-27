// Lead capture rules (blueprint §6): validation, spam controls, duplicates, assignment, SLA.
import { isMobile, normalizePhone, isEmail } from '../lib/validate.js'
import { isoOfMs } from '../lib/dates.js'

export const LEAD_STAGES = [
  { key: 'new', label: 'New', tone: 'info' }, { key: 'contacted', label: 'Contacted', tone: 'info' },
  { key: 'consultation', label: 'Consultation', tone: 'violet' }, { key: 'proposal', label: 'Proposal sent', tone: 'warn' },
  { key: 'won', label: 'Converted', tone: 'ok' }, { key: 'lost', label: 'Lost', tone: 'neutral' },
]
export const OPEN_STAGES = ['new', 'contacted', 'consultation', 'proposal']
export const stageLabel = (k) => LEAD_STAGES.find((s) => s.key === k)?.label || k
export const SOURCES = {
  website: 'Website form', chatbot: 'Website chatbot', whatsapp: 'WhatsApp', google_ads: 'Google Ads',
  referral: 'Referral', walkin: 'Walk-in', instagram: 'Instagram', linkedin: 'LinkedIn',
}
export const SERVICE_TEAM = { llp_registration: 'roc', company_incorporation: 'roc', roc_annual: 'roc', gst_monthly: 'gst', bookkeeping: 'gst', itr: 'tax', tds: 'tax', stat_audit: 'audit', vcfo: 'advisory' }
export const ENTITY_TYPES = ['Proprietorship', 'Partnership', 'LLP', 'Pvt Ltd', 'Public Ltd', 'Trust', 'Individual', 'Not yet registered']

export function validatePublicLead(p) {
  const errors = {}
  if (!p.name || p.name.trim().length < 2) errors.name = 'Please enter your name'
  if (!isMobile(p.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number'
  if (p.email && !isEmail(p.email)) errors.email = 'Email address looks incomplete'
  if (!p.service) errors.service = 'Choose a service'
  if (!p.consent) errors.consent = 'Consent is required so we can contact you'
  return errors
}
// Spam signals — honeypot is decisive; others only flag for review.
export function spamSignals(p, meta = {}) {
  const reasons = []
  if (p.website || p.company_url) reasons.push('Honeypot field filled')
  if (meta.elapsedMs != null && meta.elapsedMs < 1500) reasons.push('Form submitted too fast')
  if (/https?:\/\//i.test(p.message || '')) reasons.push('Links in message')
  if (/(mailinator|tempmail|10minutemail)\./i.test(p.email || '')) reasons.push('Disposable email domain')
  return reasons
}
export function findDuplicate(leads, p, nowMs, windowDays = 30) {
  const phone = normalizePhone(p.phone); const email = (p.email || '').trim().toLowerCase()
  return leads.find((l) => l.stage !== 'lost' && nowMs - l.createdAt <= windowDays * 86400000 &&
    ((phone && normalizePhone(l.phone) === phone) || (email && (l.email || '').toLowerCase() === email))) || null
}
// Round-robin within the service team, skipping inactive staff and anyone on approved leave today.
export function pickOwner(db, service, nowMs) {
  const team = SERVICE_TEAM[service] || 'gst'
  const pool = db.firm.leadRouting?.[team] || db.firm.leadRouting?.gst || []
  const today = isoOfMs(nowMs)
  const onLeave = (uid) => db.leaves.some((l) => l.userId === uid && l.status === 'approved' && today >= l.from && today <= l.to)
  const available = pool.filter((uid) => { const u = db.users.find((x) => x.id === uid); return u && u.active !== false && !onLeave(uid) })
  const list = available.length ? available : pool
  if (!list.length) return { ownerId: null, team, skipped: [] }
  db.firm.routingCursor ||= {}
  const cur = db.firm.routingCursor[team] || 0
  const ownerId = list[cur % list.length]
  db.firm.routingCursor[team] = cur + 1
  return { ownerId, team, skipped: pool.filter((u) => !available.includes(u)) }
}
export const conversionReady = (lead) => {
  const issues = []
  if (lead.convertedEntityId) issues.push('Already converted')
  if (lead.proposal?.status !== 'accepted') issues.push('Proposal not yet accepted')
  if (!lead.consent?.given) issues.push('Contact consent not recorded')
  return issues
}
