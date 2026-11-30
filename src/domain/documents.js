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
// Standard folders. The firm's own folders (db.docFolders) are listed before "Other".
export const FOLDERS = ['Client onboarding', 'GST', 'TDS', 'Income tax', 'Statutory & ROC', 'Financials', 'Other']
export const folderList = (db) => [...FOLDERS.slice(0, -1), ...(db.docFolders || []).map((f) => f.name), 'Other']
export const CATEGORIES = ['PAN', 'Identity proof', 'GST registration', 'Incorporation / deed', 'DSC certificate', 'Agreement', 'Engagement letter', 'Sales register', 'Purchase register', 'Bills', 'Salary register', 'Vendor payments', 'Challan', 'Filing acknowledgement', 'Tax papers', 'Notice / order', 'Bank statement', 'Financial statement', 'Schedules & confirmations', 'Board / AGM minutes', 'PF / ESI', 'Other']
export const RESTRICTED_CATEGORIES = ['PAN', 'Identity proof']
// folder and category for each type of document a client can be asked for
export const TYPE_HOME = {
  sales_register: ['GST', 'Sales register'], purchase_register: ['GST', 'Purchase register'], expense_bills: ['GST', 'Bills'],
  salary_register: ['TDS', 'Salary register'], vendor_payments: ['TDS', 'Vendor payments'],
  form16: ['Income tax', 'Tax papers'], ais_26as: ['Income tax', 'Tax papers'], bank_interest: ['Income tax', 'Tax papers'], capital_gains: ['Income tax', 'Tax papers'],
  rent_receipts: ['Income tax', 'Tax papers'], donation_receipts: ['Income tax', 'Tax papers'],
  board_resolution: ['Statutory & ROC', 'Board / AGM minutes'], agm_minutes: ['Statutory & ROC', 'Board / AGM minutes'], pf_ecr: ['Statutory & ROC', 'PF / ESI'],
  bank_statement: ['Financials', 'Bank statement'], financials: ['Financials', 'Financial statement'], fixed_assets: ['Financials', 'Schedules & confirmations'],
  stock_statement: ['Financials', 'Schedules & confirmations'], confirmations: ['Financials', 'Schedules & confirmations'], loan_statement: ['Financials', 'Schedules & confirmations'],
  partner_pan: ['Client onboarding', 'PAN'], partner_aadhaar: ['Client onboarding', 'Identity proof'], partner_photo: ['Client onboarding', 'Identity proof'],
  address_proof: ['Client onboarding', 'Identity proof'], office_proof: ['Client onboarding', 'Agreement'], owner_noc: ['Client onboarding', 'Agreement'], dsc_docs: ['Client onboarding', 'DSC certificate'],
}
export const homeFor = (docType) => { const [folder, category] = TYPE_HOME[docType] || ['Other', 'Other']; return { folder, category } }

export const DOC_STATUS = {
  verified: { label: 'Verified', tone: 'ok' }, pending: { label: 'Pending review', tone: 'violet' }, scanning: { label: 'Virus scan running', tone: 'warn' },
  rejected: { label: 'Needs a new copy', tone: 'risk' }, blocked: { label: 'Blocked by virus scan', tone: 'bad' }, missing: { label: 'Requested', tone: 'warn' },
}
// Verification belongs to one version: a newer file has to be reviewed again.
export function docStatus(doc, request) {
  const v = doc.versions.at(-1)
  if (v.scan === 'infected') return 'blocked'
  if (v.scan === 'pending') return 'scanning'
  if (doc.verified?.v === v.v) return 'verified'
  return request?.status === 'rejected' ? 'rejected' : 'pending'
}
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
