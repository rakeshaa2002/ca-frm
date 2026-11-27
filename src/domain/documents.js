// Document requests, upload safety and automated chasing (blueprint §10, §18 "Document portal").
import { diffDays, addDays } from '../lib/dates.js'

export const REQ_STATUS = {
  requested: { label: 'Requested', tone: 'warn' },
  uploaded: { label: 'Uploaded — to review', tone: 'violet' },
  accepted: { label: 'Accepted', tone: 'ok' },
  rejected: { label: 'Rejected — re-requested', tone: 'risk' },
  expired: { label: 'Expired', tone: 'neutral' },
}
export const OPEN_REQ = ['requested', 'rejected']
export const ALLOWED_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'webp', 'xlsx', 'xls', 'csv', 'docx']
export const MAX_MB = 25
export const FOLDERS = ['KYC & registrations', 'Financials', 'GST', 'Income tax', 'TDS', 'ROC / MCA', 'Audit', 'Agreements', 'Bank statements', 'Correspondence']
export const SENSITIVITY = { normal: 'Normal', confidential: 'Confidential', restricted: 'Restricted (ID / bank)' }

export function checkUpload({ name = '', size = 0 }) {
  const ext = name.split('.').pop().toLowerCase()
  if (!ALLOWED_EXT.includes(ext)) return { ok: false, reason: `.${ext} files are not accepted — use PDF, image, Excel, CSV or Word` }
  if (size > MAX_MB * 1024 * 1024) return { ok: false, reason: `File is larger than ${MAX_MB} MB` }
  return { ok: true }
}
// Simulated malware scan: the EICAR test string/name or script-like files are quarantined.
export const scanVerdict = (name = '', sample = '') => (/eicar|virus|malware/i.test(name) || sample.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'infected' : 'clean')

// Nudge plan: portal request on day 0, WhatsApp day 2, email day 4, then alternate every 3 days.
export const NUDGE_PLAN = [{ day: 0, channel: 'portal' }, { day: 2, channel: 'whatsapp' }, { day: 4, channel: 'email' }, { day: 7, channel: 'whatsapp' }, { day: 10, channel: 'email' }, { day: 13, channel: 'whatsapp' }]

// Returns nudges due on `today` that have not been sent (deduplicated per request/channel/day),
// plus whether to escalate to a human (deadline at risk) — blueprint UX: "Automated chasing".
export function dueNudges(req, today, { whatsappConsent = true, deadline = null } = {}) {
  if (!OPEN_REQ.includes(req.status)) return { nudges: [], escalate: false }
  const age = diffDays(today, req.requestedOn)
  const sent = new Set((req.nudges || []).map((n) => `${n.on}|${n.channel}`))
  const sentToday = (req.nudges || []).some((n) => n.on === today)
  const nudges = []
  const step = [...NUDGE_PLAN].reverse().find((p) => p.day <= age)
  if (step && !sentToday) {
    let channel = step.channel
    if (channel === 'whatsapp' && !whatsappConsent) channel = 'email'
    const dueOn = addDays(req.requestedOn, step.day)
    const already = (req.nudges || []).some((n) => n.step === step.day)
    if (!already && !sent.has(`${today}|${channel}`)) nudges.push({ on: today, channel, step: step.day, dueOn })
  }
  const atRisk = deadline ? diffDays(deadline, today) <= 3 : false
  const overdue = req.dueDate && req.dueDate < today
  const left = deadline ? diffDays(deadline, today) : Infinity
  return { nudges, escalate: !req.escalatedAt && (overdue || (atRisk && (age >= 2 || left <= 1))) }
}
export function nextNudge(req, today) {
  if (!OPEN_REQ.includes(req.status)) return null
  const age = diffDays(today, req.requestedOn)
  const upcoming = NUDGE_PLAN.find((p) => p.day > age)
  return upcoming ? { on: addDays(req.requestedOn, upcoming.day), channel: upcoming.channel } : null
}
