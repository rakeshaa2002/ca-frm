// Shared helpers for seeded books. Every seeded voucher goes through the real posting engine
// (create → submit → approve by a different user → post) so the books obey the same rules as the UI.
import { createJournal, submitJournal, approveJournal, postJournal, balances, findTagged, ensureFy } from '../../domain/ledger.js'
import { makeGstin } from '../../lib/validate.js'
import { monthEnd, msOf, fmtMonth, addDays, isSunday, weekday } from '../../lib/dates.js'

export const P = (rupees) => Math.round(rupees * 100)
export const acc = (entityId, code, name, group, tags = [], extra = {}) => ({ id: `${entityId}:${code}`, entityId, code, name, group, tags, ...extra })
export const party = (entityId, code, name, group, stateCode, pan, extra = {}) =>
  acc(entityId, code, name, group, extra.tags || [], { stateCode, gstin: pan ? makeGstin(stateCode, pan, '1') : '', partyType: group === 'sundry_debtors' ? 'customer' : 'vendor', ...extra })

export function commonAccounts(eid, bankName) {
  return [
    acc(eid, 'cash', 'Cash-in-hand', 'cash_in_hand', ['cash']),
    acc(eid, 'bank', `${bankName} — current account`, 'bank_accounts', ['bank']),
    acc(eid, 'ocgst', 'Output CGST', 'duties_taxes', ['output_cgst']), acc(eid, 'osgst', 'Output SGST', 'duties_taxes', ['output_sgst']), acc(eid, 'oigst', 'Output IGST', 'duties_taxes', ['output_igst']),
    acc(eid, 'icgst', 'Input CGST', 'loans_advances', ['input_cgst']), acc(eid, 'isgst', 'Input SGST', 'loans_advances', ['input_sgst']), acc(eid, 'iigst', 'Input IGST', 'loans_advances', ['input_igst']),
    acc(eid, 'rcm', 'GST payable — reverse charge', 'duties_taxes', ['rcm_payable']),
    acc(eid, 'tdsp', 'TDS payable', 'duties_taxes', ['tds_payable']), acc(eid, 'tdsr', 'TDS receivable', 'loans_advances', ['tds_receivable']),
    acc(eid, 'susp', 'Suspense account', 'suspense'),
    acc(eid, 'bchg', 'Bank charges', 'indirect_expenses', ['finance']), acc(eid, 'rent', 'Rent', 'indirect_expenses'),
    acc(eid, 'sal', 'Salaries & wages', 'indirect_expenses', ['employee']), acc(eid, 'welfare', 'Staff welfare', 'indirect_expenses', ['employee', 'blocked_itc']),
    acc(eid, 'elec', 'Electricity charges', 'indirect_expenses'), acc(eid, 'tel', 'Telephone & internet', 'indirect_expenses'),
    acc(eid, 'prof', 'Professional & legal fees', 'indirect_expenses'), acc(eid, 'office', 'Office & general expenses', 'indirect_expenses'),
    acc(eid, 'repairs', 'Repairs & maintenance', 'indirect_expenses'), acc(eid, 'dep', 'Depreciation', 'indirect_expenses', ['depreciation']),
    acc(eid, 'int', 'Interest on loans', 'indirect_expenses', ['finance']), acc(eid, 'intinc', 'Interest income', 'indirect_incomes'),
    acc(eid, 'travel', 'Travelling & conveyance', 'indirect_expenses'), acc(eid, 'salpay', 'Salaries payable', 'current_liabilities'),
    acc(eid, 'prov', 'Provision for expenses', 'provisions'),
  ]
}
export function setupBooks(db, entity, { inventory = false, fys, lockedUpTo = null }) {
  db.books.settings[entity.id] = { entityId: entity.id, name: entity.legalName, stateCode: entity.stateCode, inventory, makerChecker: true, allowPartnerDirectPost: true, lockedUpTo, fys: [], currency: 'INR' }
  for (const fy of fys) ensureFy(db.books, entity.id, fy)
}
// Real lifecycle: maker creates/submits, checker approves and posts.
export function makePoster(books, maker, checker) {
  return (input, date, hh = 11) => {
    const at = msOf(date, hh, 5)
    const j = createJournal(books, input, { by: maker, now: at })
    submitJournal(books, j.id, { by: maker, now: at + 60000 })
    approveJournal(books, j.id, { by: checker, now: at + 2 * 3600000 })
    postJournal(books, j.id, { by: checker, now: at + 2 * 3600000 + 60000 })
    delete j.history // trail is kept in createdBy / submittedBy / approvedBy / postedBy fields
    return j
  }
}
export const line = (accountId, dr, cr, memo = '') => ({ accountId, dr: Math.round(dr || 0), cr: Math.round(cr || 0), memo })
const id = (eid, code) => `${eid}:${code}`

// GSTR-3B style monthly settlement: ITC set off against output tax; balance and RCM paid in cash.
export function gstSettlement(books, eid, month, payDate, post) {
  const end = monthEnd(`${month}-01`)
  const bal = balances(books, eid, { to: end })
  const v = (tag) => { const a = findTagged(books, eid, tag); return { a, c: bal.get(a.id)?.closing || 0 } }
  const outs = ['output_igst', 'output_cgst', 'output_sgst'].map(v)
  const rcm = v('rcm_payable')
  const ins = ['input_igst', 'input_cgst', 'input_sgst'].map(v)
  const O = outs.reduce((s, o) => s + Math.max(0, -o.c), 0)
  const I = ins.reduce((s, i) => s + Math.max(0, i.c), 0)
  const R = Math.max(0, -rcm.c)
  if (O + R <= 0) return null
  const use = Math.min(O, I)
  const lines = []
  for (const o of outs) if (-o.c > 0) lines.push(line(o.a.id, -o.c, 0))
  if (R) lines.push(line(rcm.a.id, R, 0))
  let left = use
  for (const i of ins) { if (left <= 0) break; const take = Math.min(left, Math.max(0, i.c)); if (take) { lines.push(line(i.a.id, 0, take)); left -= take } }
  const cash = O - use + R
  if (cash) lines.push(line(id(eid, 'bank'), 0, cash))
  return post({ entityId: eid, type: 'journal', date: payDate, narration: `GST for ${fmtMonth(month)} — ITC set-off ₹${(use / 100).toLocaleString('en-IN')}, cash paid ₹${(cash / 100).toLocaleString('en-IN')} (GSTR-3B)`, ref: `GST-${month}`, lines }, payDate, 16)
}
export function tdsDeposit(books, eid, month, payDate, post) {
  const end = monthEnd(`${month}-01`)
  const a = findTagged(books, eid, 'tds_payable')
  const c = balances(books, eid, { to: end }).get(a.id)?.closing || 0
  if (c >= 0) return null
  return post({ entityId: eid, type: 'payment', date: payDate, narration: `TDS deposited for ${fmtMonth(month)} (challan ITNS 281)`, ref: `TDS-${month}`, lines: [line(a.id, -c, 0), line(id(eid, 'bank'), 0, -c)] }, payDate, 15)
}
// Nearest working day on/after a date (Mon–Sat)
export const workday = (d) => (isSunday(d) ? addDays(d, 1) : d)
export const lastWorkday = (d) => (isSunday(d) ? addDays(d, -1) : d)
export const isSun = (d) => weekday(d) === 0
