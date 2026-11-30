// Versioned compliance rule sets → per-entity obligations (blueprint §9, §18 "Deadline rules").
// Due dates here are a DEMO rule set: every firm must verify against current notifications and
// record overrides (extensions) — overrides are audited.
import { addDays, addMonths, dateOf, fyMonths, fmtMonth, prevFy, diffDays } from '../lib/dates.js'
import { TEMPLATES } from '../data/templates.js'

const isCompany = (e) => e.type === 'Pvt Ltd' || e.type === 'Public Ltd'
const isLlp = (e) => e.type === 'LLP'
const isTrust = (e) => e.type === 'Trust'
const auditCase = (e) => isCompany(e) || isTrust(e) || !!e.flags?.taxAudit
const itrTemplate = (e) => (e.type === 'Individual' || e.type === 'Proprietorship' ? 'itr_ind' : 'itr_biz')

const R = (code, name, category, template, freq, due, applies, extra = {}) => ({ code, name, category, template, freq, due, applies, internalLead: 3, statutory: true, source: 'Demo rule — verify with current notification', ...extra })
const BASE_RULES = [
  R('gstr1_m', 'GSTR-1', 'GST', 'gst_r1', 'monthly', { type: 'next_month', day: 11 }, (e) => e.gstins?.some((g) => g.frequency === 'monthly'), { perGstin: 'monthly', internalLead: 2 }),
  R('gstr3b_m', 'GSTR-3B', 'GST', 'gst_3b', 'monthly', { type: 'next_month', day: 20 }, (e) => e.gstins?.some((g) => g.frequency === 'monthly'), { perGstin: 'monthly' }),
  R('gstr1_q', 'GSTR-1 (QRMP)', 'GST', 'gst_r1', 'quarterly', { type: 'after_quarter', day: 13 }, (e) => e.gstins?.some((g) => g.frequency === 'qrmp'), { perGstin: 'qrmp' }),
  R('gstr3b_q', 'GSTR-3B (QRMP)', 'GST', 'gst_3b', 'quarterly', { type: 'after_quarter', day: 22 }, (e) => e.gstins?.some((g) => g.frequency === 'qrmp'), { perGstin: 'qrmp' }),
  R('gstr9', 'GSTR-9', 'GST', 'gst_9', 'annual', { type: 'fy_date', m: 12, d: 31 }, (e) => !!e.gstins?.length && (e.turnoverCr || 0) >= 2, { perGstin: 'any', internalLead: 10 }),
  R('tds_pay', 'TDS payment', 'TDS', 'tds_pay', 'monthly', { type: 'tds_payment' }, (e) => !!e.tan, { internalLead: 2 }),
  R('tds_24q', 'TDS return 24Q', 'TDS', 'tds_return', 'quarterly', { type: 'quarter_dates' }, (e) => !!e.tan && !!e.flags?.employees, { internalLead: 5 }),
  R('tds_26q', 'TDS return 26Q', 'TDS', 'tds_return', 'quarterly', { type: 'quarter_dates' }, (e) => !!e.tan, { internalLead: 5 }),
  R('adv_tax', 'Advance tax', 'Income Tax', 'adv_tax', 'instalment', { type: 'instalments' }, (e) => !!e.flags?.advanceTax, { internalLead: 4 }),
  R('itr_nonaudit', 'ITR', 'Income Tax', itrTemplate, 'annual_prev', { type: 'fy_date', m: 7, d: 31 }, (e) => !auditCase(e), { internalLead: 7 }),
  R('itr_audit', 'ITR (audit case)', 'Income Tax', itrTemplate, 'annual_prev', { type: 'fy_date', m: 10, d: 31 }, (e) => auditCase(e), { internalLead: 7 }),
  R('tax_audit', 'Tax audit report (3CD)', 'Income Tax', 'tax_audit', 'annual_prev', { type: 'fy_date', m: 9, d: 30 }, (e) => !!e.flags?.taxAudit && !isCompany(e), { internalLead: 10 }),
  R('trust_10b', 'Audit report (Form 10B)', 'Income Tax', 'trust_10b', 'annual_prev', { type: 'fy_date', m: 9, d: 30 }, (e) => isTrust(e), { internalLead: 10 }),
  R('aoc4', 'AOC-4', 'ROC', 'roc_aoc4', 'annual_prev', { type: 'fy_date', m: 10, d: 30 }, (e) => isCompany(e), { internalLead: 7 }),
  R('mgt7', 'MGT-7', 'ROC', 'roc_mgt7', 'annual_prev', { type: 'fy_date', m: 11, d: 29 }, (e) => isCompany(e), { internalLead: 7 }),
  R('dir3kyc', 'DIR-3 KYC', 'ROC', 'dir3_kyc', 'annual_prev', { type: 'fy_date', m: 9, d: 30 }, (e) => isCompany(e), { internalLead: 5 }),
  R('llp_f11', 'LLP Form 11', 'LLP', 'llp_f11', 'annual_prev', { type: 'fy_date', m: 5, d: 30 }, (e) => isLlp(e), { internalLead: 5 }),
  R('llp_f8', 'LLP Form 8', 'LLP', 'llp_f8', 'annual_prev', { type: 'fy_date', m: 10, d: 30 }, (e) => isLlp(e), { internalLead: 5 }),
  R('pf_esi', 'PF / ESI', 'PF/ESI', 'pf_esi', 'monthly', { type: 'next_month', day: 15 }, (e) => !!e.flags?.pfEsi, { internalLead: 2 }),
  R('pt_ka', 'Professional tax (Karnataka)', 'Professional Tax', 'pt', 'monthly', { type: 'next_month', day: 20 }, (e) => e.stateCode === '29' && !!e.flags?.employees, { internalLead: 2 }),
]
const GSTR9C = R('gstr9c', 'GSTR-9C', 'GST', 'gst_9c', 'annual', { type: 'fy_date', m: 12, d: 31 }, (e) => !!e.gstins?.length && (e.turnoverCr || 0) >= 5, { perGstin: 'any', internalLead: 10 })

export const CATEGORIES = ['GST', 'TDS', 'Income Tax', 'ROC', 'LLP', 'PF/ESI', 'Professional Tax']

// Two versions per FY to demonstrate versioned rule sets with effective dates.
export function ruleSetsFor(fy) {
  const v2 = addMonths(fy.start, 6)
  return [
    { version: `IN-${fy.startYear}.04`, effectiveFrom: fy.start, effectiveTo: addDays(v2, -1), status: 'superseded', reviewedBy: 'u_rajiv', notes: 'Baseline calendar for the financial year.', rules: BASE_RULES },
    { version: `IN-${fy.startYear}.10`, effectiveFrom: v2, effectiveTo: null, status: 'current', reviewedBy: 'u_rajiv', notes: 'GSTR-3B internal lead time raised from 3 to 4 days; GSTR-9C rule added for turnover above ₹5 Cr.', rules: BASE_RULES.map((r) => (r.code === 'gstr3b_m' ? { ...r, internalLead: 4 } : r)).concat([GSTR9C]) },
  ]
}
export const setEffectiveOn = (sets, date) => [...sets].reverse().find((s) => date >= s.effectiveFrom && (!s.effectiveTo || date <= s.effectiveTo)) || sets[0]

const fyDate = (fy, m, d) => dateOf(m >= 4 ? fy.startYear : fy.startYear + 1, m, d)
export function periodsOf(rule, fy) {
  if (rule.freq === 'monthly') return fyMonths(fy).map((k) => ({ key: k, label: fmtMonth(k) }))
  if (rule.freq === 'quarterly') return [1, 2, 3, 4].map((q) => ({ key: `${fy.id}-Q${q}`, label: `Q${q} ${fy.short}`, q }))
  if (rule.freq === 'instalment') return [1, 2, 3, 4].map((q) => ({ key: `${fy.id}-I${q}`, label: `Instalment ${q} · ${fy.label}`, q }))
  const p = prevFy(fy)
  return [{ key: p.id, label: p.label }] // annual returns relate to the previous FY
}
export function dueDateOf(rule, period, fy) {
  const d = rule.due
  if (d.type === 'next_month') { const [y, m] = period.key.split('-').map(Number); return dateOf(y, m + 1, d.day) }
  if (d.type === 'after_quarter') { const [y, m] = [[fy.startYear, 7], [fy.startYear, 10], [fy.startYear + 1, 1], [fy.startYear + 1, 4]][period.q - 1]; return dateOf(y, m, d.day) }
  if (d.type === 'tds_payment') { const [y, m] = period.key.split('-').map(Number); return m === 3 ? dateOf(y, 4, 30) : dateOf(y, m + 1, 7) }
  if (d.type === 'quarter_dates') { const md = [[7, 31], [10, 31], [1, 31], [5, 31]][period.q - 1]; return md[0] === 5 ? dateOf(fy.startYear + 1, 5, 31) : fyDate(fy, md[0], md[1]) }
  if (d.type === 'instalments') { const md = [[6, 15], [9, 15], [12, 15], [3, 15]][period.q - 1]; return fyDate(fy, md[0], md[1]) }
  if (d.type === 'fy_date') return fyDate(fy, d.m, d.d)
  return fy.end
}
const fixAnnualPeriod = (rule, fy) => periodsOf(rule, fy)

export function generateObligations(entity, fy, sets = ruleSetsFor(fy)) {
  const codes = new Map()
  for (const s of sets) for (const r of s.rules) codes.set(r.code, r)
  const out = []
  for (const base of codes.values()) {
    for (const period of fixAnnualPeriod(base, fy)) {
      const due0 = dueDateOf(base, period, fy)
      const set = setEffectiveOn(sets, due0)
      const rule = set.rules.find((r) => r.code === base.code)
      if (!rule || !rule.applies(entity)) continue
      const regs = rule.perGstin ? entity.gstins.filter((g) => rule.perGstin === 'any' || g.frequency === rule.perGstin) : [null]
      for (const g of regs) {
        const template = typeof rule.template === 'function' ? rule.template(entity) : rule.template
        const ob = {
          id: `ob_${entity.id}_${rule.code}_${period.key}${g ? `_${g.gstin.slice(-3)}` : ''}`,
          entityId: entity.id, ruleCode: rule.code, ruleVersion: set.version, category: rule.category, name: rule.name,
          template, period, dueDate: due0, internalDue: addDays(due0, -rule.internalLead), evidenceLabel: TEMPLATES[template]?.evidenceLabel || 'Reference', status: 'open',
        }
        if (g) ob.gstin = g.gstin
        out.push(ob)
      }
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}

export const effectiveDue = (ob) => ob.override?.dueDate || ob.dueDate
// Display status of an obligation, derived from its task (single source of truth for work state).
export function obligationState(ob, task, today) {
  if (ob.status === 'na') return 'na'
  if (ob.status === 'filed' || task?.status === 'filed' || task?.status === 'archived') return 'filed'
  let s = 'upcoming'
  if (task) s = task.status === 'approved' && task.clientApproval === 'pending' ? 'client_otp' : task.status
  return s
}
export const OB_LABEL = {
  filed: ['Filed', 'ok'], na: ['Not applicable', 'neutral'], upcoming: ['Upcoming', 'neutral'], not_started: ['Not started', 'neutral'],
  in_progress: ['In progress', 'info'], waiting_client: ['Waiting for client', 'warn'], blocked: ['Blocked', 'risk'], ready_for_review: ['In review', 'violet'],
  changes_requested: ['Changes requested', 'risk'], approved: ['Approved — to file', 'ok'], client_otp: ['Awaiting client OTP', 'warn'], completed: ['Completed', 'ok'],
}
export const isObOverdue = (ob, task, today) => !['filed', 'na'].includes(obligationState(ob, task, today)) && effectiveDue(ob) < today
export const daysToDue = (ob, today) => diffDays(effectiveDue(ob), today)
