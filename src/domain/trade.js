// Sales and purchase documents outside the ledger (estimates, orders, challans, requisitions, recurring templates),
// line and tax maths, bill-wise settlement, and the TDS register.
// Nothing here edits a posted journal: documents stay outside the ledger or become draft vouchers (see erp.js).
import { accountsOf, fyFor, findTagged, accountMap, openItems } from './ledger.js'
import { fail } from './errors.js'
import { fyOf, addDays, addMonths, diffDays, monthKey, monthEnd } from '../lib/dates.js'

// side: whose party; pull: what it can be made from; save: status given by "Save"; ready: statuses the next document
// can use; goods: stock items only, and goods move when it is confirmed; part / done: shown once its lines are used.
export const DOC_KINDS = {
  estimate: { route: 'estimates', label: 'Estimate', plural: 'Estimates', series: 'EST', side: 'sales', posts: 'sales', pull: [], save: 'sent', ready: ['draft', 'sent', 'accepted'], part: 'Part used', done: 'Converted', steps: { draft: ['sent', 'declined'], sent: ['accepted', 'declined', 'expired'], accepted: ['declined'] } },
  so: { route: 'sales-orders', label: 'Sales order', plural: 'Sales orders', series: 'SO', side: 'sales', posts: 'sales', pull: ['estimate'], save: 'confirmed', ready: ['confirmed'], part: 'Part delivered', done: 'Completed', steps: { draft: ['confirmed', 'cancelled'], confirmed: ['closed', 'cancelled'] } },
  dispatch: { route: 'dispatches', label: 'Dispatch', plural: 'Dispatches', series: 'DC', side: 'sales', posts: 'sales', pull: ['so'], goods: true, save: 'confirmed', ready: ['confirmed'], words: { confirmed: 'Dispatched' }, part: 'Part invoiced', done: 'Invoiced', steps: { draft: ['confirmed', 'cancelled'], confirmed: ['cancelled'] } },
  sales_rc: { route: 'sales-return-challans', label: 'Sales return challan', plural: 'Sales return challans', series: 'SRC', side: 'sales', posts: 'credit_note', pull: ['invoice', 'dispatch'], mustPull: true, goods: true, save: 'confirmed', ready: ['confirmed'], words: { confirmed: 'Goods received back' }, part: 'Part credited', done: 'Credit note made', steps: { draft: ['confirmed', 'cancelled'], confirmed: ['cancelled'] } },
  preq: { route: 'requisitions', label: 'Purchase requisition', plural: 'Purchase requisitions', series: 'PR', side: 'purchase', noParty: true, pull: [], save: 'submitted', ready: ['approved'], part: 'Part ordered', done: 'Ordered', steps: { draft: ['submitted', 'cancelled'], submitted: ['approved', 'rejected', 'cancelled'], approved: ['closed'] } },
  po: { route: 'purchase-orders', label: 'Purchase order', plural: 'Purchase orders', series: 'PO', side: 'purchase', posts: 'purchase', pull: ['preq'], save: 'sent', ready: ['sent'], part: 'Part received', done: 'Completed', steps: { draft: ['sent', 'cancelled'], sent: ['closed', 'cancelled'] } },
  grn: { route: 'grns', label: 'Goods receipt note', plural: 'Goods receipt notes', series: 'GRN', side: 'purchase', posts: 'purchase', pull: ['po'], goods: true, save: 'confirmed', ready: ['confirmed'], words: { confirmed: 'Received' }, part: 'Part billed', done: 'Billed', steps: { draft: ['confirmed', 'cancelled'], confirmed: ['cancelled'] } },
  purchase_rc: { route: 'purchase-return-challans', label: 'Purchase return challan', plural: 'Purchase return challans', series: 'PRC', side: 'purchase', posts: 'debit_note', pull: ['grn', 'bill'], mustPull: true, goods: true, save: 'confirmed', ready: ['confirmed'], words: { confirmed: 'Goods sent back' }, part: 'Part debited', done: 'Debit note made', steps: { draft: ['confirmed', 'cancelled'], confirmed: ['cancelled'] } },
  recurring: { label: 'Recurring invoice', series: 'REC', side: 'sales', posts: 'sales', steps: { active: ['paused', 'closed'], paused: ['active', 'closed'] } },
  recurring_jv: { label: 'Recurring journal', series: 'RJV', posts: 'journal', steps: { active: ['paused', 'closed'], paused: ['active', 'closed'] } },
}
export const isRecurringKind = (k) => k === 'recurring' || k === 'recurring_jv'
export const DOC_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' }, sent: { label: 'Sent', tone: 'info' }, accepted: { label: 'Accepted', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' }, expired: { label: 'Expired', tone: 'warn' }, confirmed: { label: 'Confirmed', tone: 'info' },
  submitted: { label: 'Waiting for approval', tone: 'violet' }, approved: { label: 'Approved', tone: 'ok' }, rejected: { label: 'Rejected', tone: 'bad' },
  closed: { label: 'Closed', tone: 'neutral' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
  active: { label: 'Active', tone: 'ok' }, paused: { label: 'Paused', tone: 'neutral' },
}
export const DEAD = ['cancelled', 'declined', 'rejected']
export const INV_STATUS = { paid: { label: 'Paid', tone: 'ok' }, partial: { label: 'Part-paid', tone: 'info' }, unpaid: { label: 'Unpaid', tone: 'neutral' }, overdue: { label: 'Overdue', tone: 'bad' } }

// One line in paise. `inclusive`: the rate already includes GST. Charges (packing, freight…) are part of the taxable value.
export function calcLine(l, { inclusive = false } = {}) {
  const taxRate = Number(l.taxRate) || 0
  const gross = Math.round((Number(l.qty) || 0) * (Number(l.rate) || 0))
  const disc = Math.round((gross * (Number(l.discPct) || 0)) / 100)
  const charge = Math.round(((gross - disc) * (Number(l.chargePct) || 0)) / 100)
  const net = gross - disc + charge
  const taxable = inclusive ? Math.round((net * 100) / (100 + taxRate)) : net
  const tax = inclusive ? net - taxable : Math.round((taxable * taxRate) / 100)
  return { gross, disc, charge, taxable, tax, total: taxable + tax }
}
export const lineTaxable = (l, opts) => calcLine(l, opts).taxable
export function docTotals(lines = [], opts) {
  const t = { gross: 0, disc: 0, charge: 0, taxable: 0, tax: 0, total: 0 }
  for (const l of lines) { const c = calcLine(l, opts); for (const k of Object.keys(t)) t[k] += c[k] }
  return t
}

// Sales/Purchase ledger used for an item or a GST rate (mirrors the voucher screen's mapping).
export function tradeAccount(books, entityId, kind, rate) {
  const accs = accountsOf(books, entityId).filter((a) => !a.tags?.includes('stock_issue')) // a contra ledger, never a default
  const isSale = kind === 'sales'
  const named = accs.find((a) => a.name.startsWith(isSale ? 'Sales' : 'Purchases') && new RegExp(`(^|\\D)${rate}%`).test(a.name))
  return named || accs.find((a) => a.group === (isSale ? 'sales' : 'purchases')) || accs.find((a) => a.group === (isSale ? 'direct_incomes' : 'direct_expenses'))
}

// Turn a recurring template into the form the voucher builders expect (amounts in paise).
export function docToVoucherForm(books, doc, { date, invoiceNo } = {}) {
  if (doc.kind === 'recurring_jv') return { date, ref: invoiceNo || doc.number, narration: `${doc.notes || 'Recurring journal'} (${doc.number})`, lines: doc.jvLines.map((l) => ({ accountId: l.accountId, dr: l.dr || 0, cr: l.cr || 0 })) }
  const kind = DOC_KINDS[doc.kind].posts
  const items = books.items || []
  const lines = doc.lines.filter((l) => lineTaxable(l) > 0).map((l) => {
    const it = l.itemId ? items.find((i) => i.id === l.itemId) : null
    const rate = it ? it.rate : Number(l.taxRate) || 0
    return { accountId: l.accountId || tradeAccount(books, doc.entityId, kind, rate)?.id, itemId: it ? it.id : '', qty: it ? Number(l.qty) : '', taxable: lineTaxable(l), rate }
  })
  if (!lines.length) fail('VALIDATION', 'The document has no lines with a value')
  return { date, partyId: doc.partyId, invoiceNo: invoiceNo || doc.number, narration: `${DOC_KINDS[doc.kind].label} ${doc.number}${doc.notes ? ` — ${doc.notes}` : ''}`, lines }
}

export function nextDocNumber(books, entityId, kind, date) {
  books.docCounters ||= {}
  const fy = fyOf(date)
  const k = `${entityId}|${kind}|${fy.id}`
  books.docCounters[k] = (books.docCounters[k] || 0) + 1
  return `${DOC_KINDS[kind].series}/${fy.short}/${String(books.docCounters[k]).padStart(3, '0')}`
}

// Recurring schedule
export const FREQ = { monthly: 1, quarterly: 3, yearly: 12 }
export const advance = (date, freq) => addMonths(date, FREQ[freq] || 1)
export function dueRuns(tpl, today) {
  if (tpl.status !== 'active') return []
  const out = []; let d = tpl.nextDate
  while (d && d <= today && (!tpl.endDate || d <= tpl.endDate) && out.length < 12) { out.push(d); d = advance(d, tpl.frequency) }
  return out
}

// Bill-wise settlement for the Sales and Purchase screens, from the same open items as the ageing report.
// A bill is due on its own due date, or after the party's credit days counted from the bill date.
const BILL_TYPES = ['sales', 'sales_debit_note', 'purchase', 'purchase_credit_note', 'expense', 'opening', 'journal']
export const billDateOf = (j) => j.meta?.billDate || j.date
export const dueDateOf = (j, party) => j.meta?.dueDate || addDays(billDateOf(j), party?.creditDays ?? 30)
export function settlement(books, entityId, { asOf, kind = 'sales' }) {
  const fy = fyFor(books, entityId, asOf) || fyOf(asOf)
  const receivable = kind === 'sales'
  const docs = [], parties = []
  for (const row of openItems(books, entityId, { asOf, kind: receivable ? 'receivable' : 'payable' })) {
    const p = row.party
    let overdue = 0
    for (const b of row.bills) {
      const due = dueDateOf(b.j, p)
      const status = b.open === 0 ? 'paid' : due < asOf ? 'overdue' : b.open < b.amt ? 'partial' : 'unpaid'
      if (status === 'overdue') overdue += b.open
      if (b.open || (BILL_TYPES.includes(b.j.type) && !b.j.reversedById)) docs.push({ j: b.j, party: p, date: b.j.date, number: b.j.number, invoiceNo: b.j.meta?.gst?.invoiceNo || b.j.ref || '', dueDate: due, total: b.amt, settled: b.amt - b.open, open: b.open, status, days: diffDays(asOf, due), isOpening: b.j.type === 'opening' || !!b.carried, items: b.j.meta?.items || [], by: b.by })
    }
    const notes = row.credits.filter((c) => c.j.type === (receivable ? 'credit_note' : 'debit_note')).map((c) => c.j)
    const dates = [...row.bills, ...row.credits].map((x) => x.j.date).sort()
    parties.push({ party: p, outstanding: row.outstanding, overdue, advance: row.advance, net: row.net, notes, terms: p.creditDays ?? 30, invoices: row.bills.length, lastActivity: dates.at(-1) || null, credits: row.credits })
  }
  docs.sort((a, b) => b.date.localeCompare(a.date))
  const sum = (k) => parties.reduce((t, x) => t + x[k], 0)
  return { fy, docs, parties, totals: { outstanding: sum('outstanding'), overdue: sum('overdue'), advance: sum('advance') } }
}

// TDS: deductions (payments with a section), deposits (payments debiting TDS payable), monthly due = 7th of next
// month (30 April for March). Receivable side: TDS deducted by customers on receipts.
export function tdsDueDate(month) { const [y, m] = month.split('-').map(Number); return m === 3 ? `${y}-04-30` : `${monthKey(addMonths(`${month}-01`, 1))}-07` }
export function tdsRegister(books, entityId, { from, to }) {
  const payable = findTagged(books, entityId, 'tds_payable'); const receivable = findTagged(books, entityId, 'tds_receivable')
  const accs = accountMap(books)
  const deductions = [], deposits = [], received = []
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date < from || j.date > to || j.type === 'opening') continue
    for (const l of j.lines) {
      if (payable && l.accountId === payable.id && l.cr) {
        const payee = j.lines.find((x) => x.dr && x.accountId !== payable.id)
        deductions.push({ j, date: j.date, month: monthKey(j.date), section: j.meta?.tds?.section || (l.memo || '').split(' ')[0] || '—', rate: j.meta?.tds?.rate || null, base: j.meta?.tds?.base ?? payee?.dr ?? 0, tds: l.cr, payee: accs.get(j.partyId || payee?.accountId)?.name || j.narration })
      }
      if (payable && l.accountId === payable.id && l.dr) deposits.push({ j, date: j.date, amount: l.dr, ref: j.ref || j.number, month: /TDS-(\d{4}-\d{2})/.exec(j.ref || '')?.[1] || monthKey(addMonths(`${monthKey(j.date)}-01`, -1)) })
      if (receivable && l.accountId === receivable.id && l.dr) received.push({ j, date: j.date, amount: l.dr, from: accs.get(j.partyId)?.name || j.narration })
    }
  }
  const months = [...new Set(deductions.map((d) => d.month))].sort()
  const byMonth = months.map((m) => {
    const ded = deductions.filter((d) => d.month === m).reduce((s, d) => s + d.tds, 0)
    const dep = deposits.filter((d) => d.month === m)
    const paid = dep.reduce((s, d) => s + d.amount, 0)
    const due = tdsDueDate(m)
    const paidOn = dep.map((d) => d.date).sort().at(-1) || null
    const late = paidOn ? paidOn > due : false
    return { month: m, deducted: ded, paid, short: Math.max(0, ded - paid), due, paidOn, late, monthsLate: late ? Math.max(1, Math.ceil(diffDays(paidOn, due) / 30)) : 0 }
  })
  const bySection = {}
  for (const d of deductions) { const s = (bySection[d.section] ||= { section: d.section, count: 0, base: 0, tds: 0 }); s.count++; s.base += d.base; s.tds += d.tds }
  return { deductions: deductions.sort((a, b) => b.date.localeCompare(a.date)), deposits, received, byMonth, bySection: Object.values(bySection).sort((a, b) => b.tds - a.tds), monthEnd }
}
