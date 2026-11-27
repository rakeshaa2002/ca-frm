// Audit engagement files at different stages. ALL DATA IS FICTIONAL.
import { newAuditFile } from '../../domain/audit.js'
import { addDays, msOf, fyOf, prevFy } from '../../lib/dates.js'

export function seedAudit(db, { today }) {
  const fy = prevFy(fyOf(today)).label
  const at = (daysAgo, hh = 11) => msOf(addDays(today, -daysAgo), hh)
  const file = (id, entityId, type, by, daysAgo) => {
    const g = db.engagements.find((x) => x.entityId === entityId && x.service === 'stat_audit')
    return newAuditFile({ id, entityId, engagementId: g?.id || null, type, fyLabel: fy, by, at: at(daysAgo) })
  }
  const doneSteps = (f, keys, by, daysAgo) => { for (const a of f.areas) for (const s of a.steps) if (keys === 'all' || keys.includes(s.id) || keys.includes(a.key)) Object.assign(s, { done: true, by, at: at(daysAgo) }) }
  const wp = (f, key, title, conclusion, prep, daysAgo, review) => {
    const a = f.areas.find((x) => x.key === key); f.wpCounter[key] = (f.wpCounter[key] || 0) + 1
    a.workpapers.push({ id: `${f.id}_wp${key}${f.wpCounter[key]}`, ref: `${key}${f.wpCounter[key]}`, title, conclusion, docId: null, preparedBy: prep, preparedAt: at(daysAgo), status: review ? 'reviewed' : 'prepared', reviewedBy: review || null, reviewedAt: review ? at(daysAgo - 1, 17) : null, reviewNotes: [] })
  }
  const files = []

  // Bluepeak — fieldwork under way
  const bp = file('af_bluepeak', 'e_bluepeak', 'statutory', 'u_deepa', 40)
  bp.planning = { materiality: 2550000 * 100, performanceMateriality: 1900000 * 100, basis: '0.5% of revenue (₹51 Cr) — revenue is the key benchmark for a growth-stage software company', risks: [{ area: 'Revenue recognition — multi-year subscriptions', level: 'high', response: 'Contract-level testing of deferral; cut-off testing' }, { area: 'Capitalisation of development cost', level: 'medium', response: 'Review of time records and Ind AS 38 criteria' }], approvedBy: 'u_deepa', approvedAt: at(38) }
  doneSteps(bp, ['A', 'B', 'C1', 'C2'], 'u_vikram', 20)
  wp(bp, 'A', 'Materiality & risk assessment memo', 'Approved by manager; two significant risks identified.', 'u_vikram', 37, 'u_deepa')
  wp(bp, 'B', 'Bank confirmations & BRS review', 'All 3 confirmations received; 2 reconciling items cleared after year end.', 'u_karthik', 25, 'u_vikram')
  wp(bp, 'C', 'Revenue cut-off testing', '5 days either side tested; one invoice of ₹4.2 L for April services booked in March — see finding.', 'u_karthik', 6)
  bp.areas.find((a) => a.key === 'C').samples.push({ id: 'sm_bp_1', population: 412, populationValue: 51_40_00_000 * 100, size: 40, method: 'Monetary unit sampling', exceptions: 1, notes: 'Invoices above performance materiality selected 100%; balance by MUS.', by: 'u_karthik', at: at(6) })
  bp.findings.push({ id: 'fd_bp_1', areaKey: 'C', severity: 'medium', title: 'Revenue cut-off error — ₹4.2 L recognised early', detail: 'Invoice KST/0342 for April support services recorded in March.', recommendation: 'Pass adjustment; add month-end cut-off checklist for subscription invoicing.', managementResponse: '', status: 'open', raisedBy: 'u_karthik', at: at(6) })
  files.push(bp)

  // Greenfield — just opened, planning
  const gf = file('af_greenfield', 'e_greenfield', 'statutory', 'u_deepa', 3)
  doneSteps(gf, ['A1'], 'u_vikram', 2)
  files.push(gf)

  // Sundaram — internal audit with senior sign-off, waiting for manager review
  const sd = file('af_sundaram', 'e_sundaram', 'internal', 'u_vikram', 20)
  sd.title = `Internal audit — stores & purchase cycle (Q2 ${fyOf(today).short})`
  sd.planning = { materiality: 500000 * 100, performanceMateriality: 375000 * 100, basis: 'Process review — threshold for reporting control exceptions', risks: [{ area: 'Split purchase orders to avoid approval limits', level: 'high', response: 'Data analytics on PO values per vendor per week' }], approvedBy: 'u_deepa', approvedAt: at(19) }
  doneSteps(sd, 'all', 'u_karthik', 4)
  wp(sd, 'A', 'Risk & control matrix — procurement', 'RCM agreed with CFO.', 'u_karthik', 15, 'u_vikram')
  wp(sd, 'B', 'P2P three-way match testing', '60 transactions tested; 3 POs raised after invoice date.', 'u_karthik', 9, 'u_vikram')
  wp(sd, 'C', 'Duplicate payment analytics', 'No duplicates; 2 vendors with same bank account flagged and explained.', 'u_karthik', 7)
  sd.areas.find((a) => a.key === 'B').samples.push({ id: 'sm_sd_1', population: 1860, populationValue: 0, size: 60, method: 'Random (systematic)', exceptions: 3, notes: 'Every 31st PO from the register.', by: 'u_karthik', at: at(9) })
  sd.findings.push({ id: 'fd_sd_1', areaKey: 'B', severity: 'high', title: 'POs raised after the vendor invoice (3 of 60)', detail: 'Approvals obtained retrospectively for yarn purchases.', recommendation: 'Block GRN without an approved PO in the ERP.', managementResponse: 'Agreed — ERP control to be enabled from next month (owner: Purchase head).', status: 'reported', raisedBy: 'u_karthik', at: at(9), closedBy: 'u_vikram', closedAt: at(5) })
  sd.signoffs.senior = { by: 'u_vikram', at: at(3) }
  files.push(sd)

  // Zenith Trust — previous-year file signed and locked
  const zn = file('af_zenith', 'e_zenith', 'statutory', 'u_deepa', 120)
  zn.title = `Statutory audit — ${fy} (Trust)`
  zn.planning = { materiality: 300000 * 100, performanceMateriality: 225000 * 100, basis: '1% of total receipts', risks: [], approvedBy: 'u_deepa', approvedAt: at(118) }
  doneSteps(zn, 'all', 'u_karthik', 70)
  for (const k of ['A', 'B', 'C', 'G', 'H']) wp(zn, k, `Area ${k} — summary workpaper`, 'No exceptions.', 'u_karthik', 72, 'u_vikram')
  zn.signoffs = { senior: { by: 'u_vikram', at: at(68) }, manager: { by: 'u_deepa', at: at(65) }, partner: { by: 'u_sunita', at: at(62), udin: `${String(fyOf(today).startYear).slice(2)}045612BKQRTZ4821` } }
  zn.signedAt = at(62)
  files.push(zn)

  db.auditFiles = files
}
