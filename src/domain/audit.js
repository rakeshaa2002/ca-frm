// Audit engagement files (blueprint §9 Audit: engagement planning, audit checklist, workpapers, findings,
// sampling notes, reviewer sign-offs). Programmes below are illustrative — the firm adapts them to SA requirements.
import { fail } from './errors.js'

const S = (text) => ({ text })
export const AUDIT_TEMPLATES = {
  statutory: {
    label: 'Statutory audit (company)',
    areas: [
      ['A', 'Planning & acceptance', [S('Engagement letter signed and filed'), S('Independence & ethics declaration by team'), S('Understanding of entity, controls and IT environment documented'), S('Materiality computed and approved'), S('Risk assessment & audit plan approved')]],
      ['B', 'Cash & bank', [S('Bank confirmations received for all accounts'), S('Bank reconciliations reviewed; old items followed up'), S('Cash count at year end attended / verified')]],
      ['C', 'Revenue & receivables', [S('Revenue cut-off tested (5 days either side)'), S('Debtor balance confirmations sent and followed up'), S('Credit notes after year end reviewed'), S('Ageing reviewed and provision for doubtful debts assessed')]],
      ['D', 'Inventory', [S('Physical verification attended / results reviewed'), S('Valuation tested (weighted average, lower of cost and NRV)'), S('Slow-moving and damaged stock identified')]],
      ['E', 'Purchases, expenses & payables', [S('Expense vouching on sample'), S('Vendor confirmations / subsequent payments checked'), S('Unrecorded liabilities search performed')]],
      ['F', 'Fixed assets', [S('Additions vouched to invoices and capitalisation policy'), S('Depreciation recomputed'), S('Physical existence verified on sample')]],
      ['G', 'Statutory dues & taxes', [S('GST returns reconciled with books (GSTR-1/3B vs sales/ITC)'), S('TDS deducted and deposited on time; interest provided'), S('Income-tax provision and deferred tax reviewed')]],
      ['H', 'Completion & reporting', [S('Subsequent events reviewed'), S('Going-concern assessment documented'), S('Management representation letter obtained'), S('CARO 2020 reporting matrix completed'), S('Draft audit report and financial statements reviewed')]],
    ],
  },
  internal: {
    label: 'Internal audit (process review)',
    areas: [
      ['A', 'Scope & planning', [S('Scope agreed with management / audit committee'), S('Process walkthroughs documented'), S('Risk & control matrix prepared')]],
      ['B', 'Procurement & stores', [S('Purchase requisition → PO → GRN → invoice match tested'), S('Vendor master changes reviewed'), S('Stores issue slips and stock registers tested')]],
      ['C', 'Payments & approvals', [S('Delegation of authority complied with'), S('Duplicate payment check run'), S('Advances to vendors aged and followed up')]],
      ['D', 'Reporting', [S('Observations discussed with process owners'), S('Management responses and target dates obtained'), S('Report issued to audit committee')]],
    ],
  },
  tax: {
    label: 'Tax audit (Form 3CD)',
    areas: [
      ['A', 'Planning', [S('Applicability of section 44AB confirmed'), S('Engagement letter & independence')]],
      ['B', 'Clause-wise verification', [S('Clause 21 — disallowances (40(a), 40A(3), 43B) verified'), S('Clause 26 — 43B payments verified with challans'), S('Clause 34 — TDS/TCS compliance statement prepared'), S('Clause 44 — GST expenditure break-up prepared')]],
      ['C', 'Completion', [S('Form 3CA/3CB and 3CD reviewed'), S('UDIN generated and report uploaded')]],
    ],
  },
}
export const FINDING_SEVERITY = { low: { label: 'Low', tone: 'neutral' }, medium: { label: 'Medium', tone: 'warn' }, high: { label: 'High', tone: 'bad' } }
export const FINDING_STATUS = { open: { label: 'Open', tone: 'warn' }, resolved: { label: 'Resolved', tone: 'ok' }, reported: { label: 'Reported in report / letter', tone: 'info' } }
export const SIGNOFF_LEVELS = [['senior', 'Prepared — audit senior'], ['manager', 'Reviewed — manager'], ['partner', 'Approved — engagement partner (UDIN)']]
// UDIN: 18 characters — 2-digit year, 6-digit membership no., 6 alphanumeric, 4 digits (format check only).
export const isUdin = (s = '') => /^\d{8}[A-Z0-9]{6}\d{4}$/.test(String(s).trim().toUpperCase())

export function newAuditFile({ id, entityId, engagementId = null, type, fyLabel, title, by, at }) {
  const tpl = AUDIT_TEMPLATES[type] || fail('VALIDATION', 'Unknown audit type')
  return {
    id, entityId, engagementId, type, fyLabel, title: title || `${tpl.label} — ${fyLabel}`, createdBy: by, createdAt: at,
    planning: { materiality: 0, performanceMateriality: 0, basis: '', risks: [] },
    areas: tpl.areas.map(([key, label, steps]) => ({ key, label, steps: steps.map((s, i) => ({ id: `${key}${i + 1}`, text: s.text, done: false, by: null, at: null })), workpapers: [], samples: [] })),
    findings: [], signoffs: {}, wpCounter: {},
  }
}

export function auditProgress(f) {
  const steps = f.areas.flatMap((a) => a.steps)
  const wps = f.areas.flatMap((a) => a.workpapers)
  return {
    steps: steps.length, done: steps.filter((s) => s.done).length,
    workpapers: wps.length, reviewed: wps.filter((w) => w.status === 'reviewed').length, toReview: wps.filter((w) => w.status === 'prepared').length,
    openFindings: f.findings.filter((x) => x.status === 'open').length, openHigh: f.findings.filter((x) => x.status === 'open' && x.severity === 'high').length,
    samples: f.areas.reduce((s, a) => s + a.samples.length, 0),
  }
}
export function auditStage(f) {
  if (f.signoffs.partner) return 'signed'
  if (f.signoffs.senior) return 'review'
  if (!f.planning.materiality) return 'planning'
  return 'fieldwork'
}
export const STAGE = { planning: { label: 'Planning', tone: 'neutral' }, fieldwork: { label: 'Fieldwork', tone: 'info' }, review: { label: 'Review', tone: 'violet' }, signed: { label: 'Signed', tone: 'ok' } }

// What blocks each sign-off level (empty array = allowed).
export function signoffBlockers(f, level, user, { udin = '' } = {}) {
  const p = auditProgress(f); const out = []
  const so = f.signoffs
  if (so[level]) out.push('Already signed at this level')
  if (level === 'senior') {
    if (!f.planning.materiality) out.push('Materiality is not set')
    if (p.done < p.steps) out.push(`${p.steps - p.done} programme step(s) not complete`)
    if (!p.workpapers) out.push('No workpapers on file')
  }
  if (level === 'manager') {
    if (!so.senior) out.push('Senior sign-off pending')
    if (p.toReview) out.push(`${p.toReview} workpaper(s) not yet reviewed`)
    if (p.openHigh) out.push(`${p.openHigh} high-severity finding(s) still open`)
    if (so.senior?.by === user.id) out.push('Maker-checker: the preparer cannot review their own file')
    if (!['manager', 'ca', 'partner'].includes(user.role)) out.push('Only a manager, CA or partner can review')
  }
  if (level === 'partner') {
    if (!so.manager) out.push('Manager review pending')
    if (!['ca', 'partner'].includes(user.role)) out.push('Only the engagement partner / CA can approve')
    if (so.manager?.by === user.id || so.senior?.by === user.id) out.push('Maker-checker: approver must differ from preparer and reviewer')
    if (!isUdin(udin)) out.push('Enter a valid 18-character UDIN')
  }
  return out
}
