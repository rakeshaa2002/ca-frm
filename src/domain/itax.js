// Income-tax engine (Practice OS: Tax calculation engine; ITR records with AY, return type, income, deductions,
// computation, advance tax, AIS/26AS review, refunds, notices and prior-year comparison).
// DEMO RULE SET for FY 2025-26 / AY 2026-27 — rates, limits and relief must be validated by a qualified CA before use.
// Marginal relief on surcharge/rebate is not computed; the screen says so.
const L = (n) => n * 100000
export const RULESET = 'IT-DEMO-FY2025-26'
const NEW_SLABS = [[L(4), 0], [L(8), 5], [L(12), 10], [L(16), 15], [L(20), 20], [L(24), 25], [Infinity, 30]]
const OLD_SLABS = [[L(2.5), 0], [L(5), 5], [L(10), 20], [Infinity, 30]]
export const HEADS = [['salary', 'Salary (gross)'], ['houseProperty', 'House property (net)'], ['business', 'Business / profession'], ['stcg111A', 'STCG on listed equity (111A)'], ['ltcg112A', 'LTCG on listed equity (112A)'], ['otherCg', 'Other capital gains (slab)'], ['otherSources', 'Other sources (interest, dividend)']]
export const DEDUCTIONS = [['c80C', '80C (PF, ELSS, LIC, principal)', L(1.5)], ['d80D', '80D health insurance', 75000], ['ccd1B', '80CCD(1B) NPS', 50000], ['hlInterest', '24(b) home-loan interest (self-occupied)', L(2)], ['g80G', '80G donations (eligible amount)', Infinity], ['tta', '80TTA/80TTB interest', 50000]]
export const FORM_FOR = { Individual: 'ITR-2', HUF: 'ITR-2', Proprietorship: 'ITR-3', Partnership: 'ITR-5', LLP: 'ITR-5', 'Pvt Ltd': 'ITR-6', 'Public Ltd': 'ITR-6', Trust: 'ITR-7' }
export const isPersonal = (type) => ['Individual', 'HUF', 'Proprietorship'].includes(type)

function slabTax(income, slabs) {
  let tax = 0, prev = 0
  for (const [upto, rate] of slabs) { if (income <= prev) break; tax += ((Math.min(income, upto) - prev) * rate) / 100; prev = upto }
  return Math.round(tax)
}
const surchargeRate = (total, regime) => (total > L(500) ? (regime === 'new' ? 25 : 37) : total > L(200) ? 25 : total > L(100) ? 15 : total > L(50) ? 10 : 0)

// Amounts in rupees. Returns the full computation for one regime.
export function computeTax(rec, entityType, regime = rec.regime || 'new') {
  const inc = rec.income || {}; const ded = rec.deductions || {}; const paid = rec.taxesPaid || {}
  const notes = []
  if (!isPersonal(entityType)) {
    const raw = Object.values(inc).reduce((s, v) => s + (Number(v) || 0), 0)
    const total = Math.max(0, raw)
    if (raw < 0) notes.push('Loss for the year — no tax; carry forward the business loss (file the return by the due date to preserve it).')
    const company = ['Pvt Ltd', 'Public Ltd'].includes(entityType)
    if (entityType === 'Trust') { notes.push('Charitable trust: income exempt u/s 11 subject to application & registration conditions — computed as nil; verify Form 10B / ITR-7 conditions.'); return finish({ gross: total, taxable: 0, slab: 0, special: 0, rebate: 0, surcharge: 0, regime: 'trust', notes, paid }) }
    const base = Math.round(total * (company ? 0.22 : 0.30))
    const sur = company ? Math.round(base * 0.10) : total > L(100) ? Math.round(base * 0.12) : 0
    notes.push(company ? 'Domestic company u/s 115BAA: 22% + 10% surcharge + 4% cess.' : 'Firm / LLP: 30% + surcharge 12% above ₹1 Cr + 4% cess.')
    return finish({ gross: total, taxable: total, slab: base, special: 0, rebate: 0, surcharge: sur, regime: company ? '115BAA' : 'firm', notes, paid })
  }
  const salary = Number(inc.salary) || 0
  const stdDed = salary ? Math.min(salary, regime === 'new' ? 75000 : 50000) : 0
  const hp = Number(inc.houseProperty) || 0
  const hlAllowed = regime === 'old' ? Math.min(Number(ded.hlInterest) || 0, L(2)) : 0
  const normal = salary - stdDed + hp - hlAllowed + (Number(inc.business) || 0) + (Number(inc.otherCg) || 0) + (Number(inc.otherSources) || 0)
  let chapterVI = 0
  if (regime === 'old') for (const [k, , cap] of DEDUCTIONS) if (k !== 'hlInterest') chapterVI += Math.min(Number(ded[k]) || 0, cap)
  else if ((Number(ded.c80C) || 0) + (Number(ded.d80D) || 0) > 0) notes.push('Chapter VI-A deductions (80C, 80D…) are not available under the new regime.')
  if (normal < 0) notes.push('Normal income is a loss — set-off / carry-forward rules apply; computed as nil.')
  const normalTaxable = Math.max(0, normal - chapterVI)
  const stcg = Number(inc.stcg111A) || 0, ltcg = Number(inc.ltcg112A) || 0
  const taxable = normalTaxable + stcg + ltcg
  const slab = slabTax(normalTaxable, regime === 'new' ? NEW_SLABS : OLD_SLABS)
  const special = Math.round(stcg * 0.20 + Math.max(0, ltcg - 125000) * 0.125)
  let rebate = 0
  if (regime === 'new' && normalTaxable + stcg <= L(12)) rebate = Math.min(slab, 60000)
  if (regime === 'old' && taxable <= L(5)) rebate = Math.min(slab + special, 12500)
  if (rebate) notes.push(`Rebate u/s 87A of ₹${rebate.toLocaleString('en-IN')} applied.`)
  const before = slab + special - rebate
  const surcharge = Math.round(before * surchargeRate(taxable, regime) / 100)
  if (surcharge) notes.push('Surcharge applied without marginal relief — check marginal relief manually.')
  return finish({ gross: salary + hp + (Number(inc.business) || 0) + (Number(inc.otherCg) || 0) + (Number(inc.otherSources) || 0) + stcg + ltcg, stdDed, chapterVI: chapterVI + hlAllowed, taxable, slab, special, rebate, surcharge, regime, notes, paid })
}
function finish(x) {
  const pre = Math.max(0, x.slab + x.special - x.rebate) + x.surcharge
  const cess = Math.round(pre * 0.04)
  const total = pre + cess
  const p = x.paid || {}
  const paidTotal = (Number(p.tds) || 0) + (Number(p.tcs) || 0) + (Number(p.advanceTax) || 0) + (Number(p.selfAssessment) || 0)
  return { ...x, cess, total, paidTotal, net: total - paidTotal, payable: Math.max(0, total - paidTotal), refund: Math.max(0, paidTotal - total) }
}
export function bestRegime(rec, type) {
  if (!isPersonal(type)) return null
  const n = computeTax(rec, type, 'new'), o = computeTax(rec, type, 'old')
  return { new: n, old: o, better: o.total < n.total ? 'old' : 'new', saving: Math.abs(o.total - n.total) }
}

// AIS / 26AS reconciliation — differences above ₹1,000 are flagged for explanation before filing.
export function aisDifferences(rec) {
  const a = rec.ais || {}; const i = rec.income || {}; const p = rec.taxesPaid || {}
  const rows = [
    ['Salary', Number(a.salary) || 0, Number(i.salary) || 0],
    ['Interest & dividend', Number(a.interest) || 0, Number(i.otherSources) || 0],
    ['Securities sold (gains)', Number(a.securities) || 0, (Number(i.stcg111A) || 0) + (Number(i.ltcg112A) || 0)],
    ['Business receipts', Number(a.businessReceipts) || 0, Number(rec.turnover) || Number(a.businessReceipts) || 0],
    ['TDS / TCS credit', Number(a.tds) || 0, (Number(p.tds) || 0) + (Number(p.tcs) || 0)],
  ]
  return rows.map(([label, ais, returned]) => ({ label, ais, returned, diff: returned - ais, flag: Math.abs(returned - ais) > 1000 })).filter((r) => r.ais || r.returned)
}
export function priorYearDiff(cur, prev, type) {
  if (!prev) return []
  const c = computeTax(cur, type), p = computeTax(prev, type)
  const keys = [['Gross total income', c.gross, p.gross], ['Taxable income', c.taxable, p.taxable], ['Tax liability', c.total, p.total], ['Taxes paid', c.paidTotal, p.paidTotal]]
  return keys.map(([label, now, before]) => ({ label, now, before, change: before ? (now - before) / before : null }))
}
// Advance-tax instalments (cumulative 15/45/75/100% by 15 Jun / Sep / Dec / Mar) for an estimated liability.
export function advanceTaxPlan(estimate, fyStartYear) {
  const due = [[`${fyStartYear}-06-15`, 0.15], [`${fyStartYear}-09-15`, 0.45], [`${fyStartYear}-12-15`, 0.75], [`${fyStartYear + 1}-03-15`, 1]]
  let prev = 0
  return due.map(([date, cum]) => { const amt = Math.round(estimate * cum) - prev; prev += amt; return { date, cumulative: cum, amount: amt } })
}
export const ITR_STATUS = { draft: { label: 'Data collection', tone: 'neutral' }, computed: { label: 'Computed', tone: 'info' }, reviewed: { label: 'Reviewed', tone: 'violet' }, filed: { label: 'Filed', tone: 'ok' }, processed: { label: 'Processed (143(1))', tone: 'ok' } }
