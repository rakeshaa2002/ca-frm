// One client's tax record: which returns there are, the year and period each one is for, and records added for
// returns filed outside the app. Pure rules. Forms, periods and due dates come from the DEMO compliance rules.
import { ruleSetsFor, periodsOf, dueDateOf } from './compliance.js'
import { FORM_FOR, RULESET, computeTax } from './itax.js'
import { addMonths, fmtMonth, fyMonths, fyOf, nextFy } from '../lib/dates.js'

export const TAX_GROUPS = { it: 'Income tax', gst: 'GST', tds: 'TDS', other: 'Other' }
export const groupOf = (category) => ({ 'Income Tax': 'it', GST: 'gst', TDS: 'tds' })[category] || 'other'
export const CUSTOM = 'custom' // a return that is not in the rules; it has its own name
// monthly / quarterly and audit / non-audit versions of a rule are the same return
export const familyOf = (code) => (code.startsWith('itr_') ? 'itr' : code.replace(/_(m|q)$/, ''))
export const itrForm = (entity) => FORM_FOR[entity?.type] || 'ITR'

// Period keys are "2026-10", "FY2026-27", "FY2026-27-Q1" or "FY2026-27-I1" (advance-tax instalment).
export const fyOfKey = (key) => fyOf(key.startsWith('FY') ? `${key.slice(2, 6)}-04-01` : `${key}-01`)
export function periodStart(key) {
  if (!key.startsWith('FY')) return `${key}-01`
  const q = key.match(/-Q(\d)$/)
  return addMonths(fyOfKey(key).start, q ? (Number(q[1]) - 1) * 3 : 0)
}

const allRules = (fy) => [...new Map(ruleSetsFor(fy).flatMap((s) => s.rules).map((r) => [r.code, r])).values()]
export function taxForms(today) {
  const forms = new Map()
  for (const r of allRules(fyOf(today))) if (!forms.has(familyOf(r.code))) forms.set(familyOf(r.code), { id: familyOf(r.code), name: r.name, category: r.category, group: groupOf(r.category) })
  return [...forms.values(), { id: CUSTOM, name: 'Another return', category: 'Other', group: 'other' }]
}

// The periods of a return that belong to a financial year and have started, with the usual due date of each. A yearly return
// is for the year before the one it is due in. The rule that applies to this client comes first.
export function formPeriods(form, fy, entity, today) {
  const list = new Map()
  const add = (p, due) => { if (!list.has(p.key) && periodStart(p.key) <= today) list.set(p.key, { key: p.key, label: p.label, due }) }
  if (form === CUSTOM) {
    add({ key: fy.id, label: fy.label }, '')
    for (const q of [1, 2, 3, 4]) add({ key: `${fy.id}-Q${q}`, label: `Q${q} ${fy.short}` }, '')
    for (const m of fyMonths(fy)) add({ key: m, label: fmtMonth(m) }, '')
    return [...list.values()]
  }
  const rules = allRules(fy).filter((r) => familyOf(r.code) === form).sort((a, b) => !!b.applies(entity) - !!a.applies(entity))
  for (const r of rules) {
    const dueFy = r.freq.startsWith('annual') ? nextFy(fy) : fy
    for (const p of periodsOf(r, dueFy)) add(p, dueDateOf(r, p, dueFy))
  }
  return [...list.values()]
}

// Where the same return is already recorded for this client: 'compliance', 'na' (marked not applicable), 'itr', 'added' or ''.
export function alreadyRecorded(db, entityId, { form, periodKey, gstin = '', name = '' }, exceptId = null) {
  const same = (f, key, g) => f === form && key === periodKey && (!g || !gstin || g === gstin)
  const ob = db.obligations.find((o) => o.entityId === entityId && same(familyOf(o.ruleCode), o.period.key, o.gstin))
  if (ob) return ob.status === 'na' ? 'na' : 'compliance'
  if (form === 'itr' && (db.itrRecords || []).some((r) => r.entityId === entityId && !r.estimate && r.fyLabel === fyOfKey(periodKey).label)) return 'itr'
  return (db.taxRecords || []).some((r) => r.id !== exceptId && r.entityId === entityId && same(r.form, r.period.key, r.gstin) && (form !== CUSTOM || r.name.toLowerCase() === name.trim().toLowerCase())) ? 'added' : ''
}

// Tax summary of one ITR record. A filed return keeps the figures it was filed with.
// liability − TDS − other tax paid = net (negative = refund).
const REFUND = { issued: 'Refund received', adjusted: 'Refund adjusted', failed: 'Refund failed' }
export function taxSummary(rec, entityType) {
  const filed = ['filed', 'processed'].includes(rec.status)
  const c = (filed && rec.computation) || computeTax(rec, entityType)
  const tds = Number(c.paid?.tds) || 0
  const netLabel = c.net >= 0 ? 'Net tax payable' : filed ? REFUND[rec.refund?.status] || 'Refund due' : 'Estimated refund'
  return { turnover: Number(rec.turnover) || 0, taxable: c.taxable, liability: c.total, tds, otherPaid: c.paidTotal - tds, net: c.net, netLabel, kind: rec.estimate ? 'projection' : filed ? 'filed' : 'draft', ruleset: c.ruleset || RULESET }
}
