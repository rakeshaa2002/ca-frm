// Sales & purchase documents on top of the posting engine (blueprint §8 Sales / Purchases / Inventory / Tax):
// invoice-level settlement (FIFO), estimates & purchase orders (non-posting), recurring invoice templates,
// stock adjustments for the periodic weighted-average method, and the TDS register / challan tracker.
// Nothing here edits a posted journal: documents either stay outside the ledger or become draft vouchers.
import { accountsOf, fyFor, findTagged, accountMap } from './ledger.js'
import { fail } from './errors.js'
import { fyOf, addDays, addMonths, diffDays, monthKey, monthEnd } from '../lib/dates.js'

export const DOC_KINDS = {
  estimate: { label: 'Estimate', series: 'EST', posts: 'sales' },
  po: { label: 'Purchase order', series: 'PO', posts: 'purchase' },
  recurring: { label: 'Recurring invoice', series: 'REC', posts: 'sales' },
  recurring_jv: { label: 'Recurring journal', series: 'RJV', posts: 'journal' },
}
export const isRecurringKind = (k) => k === 'recurring' || k === 'recurring_jv'
export const DOC_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' }, sent: { label: 'Sent', tone: 'info' }, accepted: { label: 'Accepted', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' }, converted: { label: 'Converted', tone: 'violet' }, expired: { label: 'Expired', tone: 'warn' },
  active: { label: 'Active', tone: 'ok' }, paused: { label: 'Paused', tone: 'neutral' }, closed: { label: 'Closed', tone: 'neutral' },
}
export const INV_STATUS = { paid: { label: 'Paid', tone: 'ok' }, partial: { label: 'Part-paid', tone: 'info' }, unpaid: { label: 'Unpaid', tone: 'neutral' }, overdue: { label: 'Overdue', tone: 'bad' } }

export const lineTaxable = (l) => Math.round((Number(l.qty) || 0) * (Number(l.rate) || 0))
export function docTotals(lines = []) {
  let taxable = 0, tax = 0
  for (const l of lines) { const t = lineTaxable(l); taxable += t; tax += Math.round((t * (Number(l.taxRate) || 0)) / 100) }
  return { taxable, tax, total: taxable + tax }
}

// Sales/Purchase ledger used for an item or a GST rate (mirrors the voucher screen's mapping).
export function tradeAccount(books, entityId, kind, rate) {
  const accs = accountsOf(books, entityId)
  const isSale = kind === 'sales'
  const named = accs.find((a) => a.name.startsWith(isSale ? 'Sales' : 'Purchases') && a.name.includes(`${rate}%`))
  return named || accs.find((a) => a.group === (isSale ? 'sales' : 'purchases')) || accs.find((a) => a.group === (isSale ? 'direct_incomes' : 'direct_expenses'))
}

// Turn a document into the form the voucher builders expect (amounts in paise).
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

// Invoice-level settlement for the financial year containing `asOf`: party credits (receipts, credit notes,
// journals) are applied FIFO to party debits (opening balance, invoices). Unapplied credit = advance.
export function settlement(books, entityId, { asOf, kind = 'sales' }) {
  const fy = fyFor(books, entityId, asOf) || fyOf(asOf)
  const receivable = kind === 'sales'
  const group = receivable ? 'sundry_debtors' : 'sundry_creditors'
  const docType = receivable ? 'sales' : 'purchase'
  const parties = accountsOf(books, entityId).filter((a) => a.group === group)
  const pIds = new Set(parties.map((p) => p.id))
  const per = new Map(parties.map((p) => [p.id, []]))
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date < fy.start || j.date > asOf) continue
    for (const l of j.lines) {
      if (!pIds.has(l.accountId)) continue
      const amt = receivable ? (l.dr || 0) - (l.cr || 0) : (l.cr || 0) - (l.dr || 0)
      if (amt) per.get(l.accountId).push({ j, amt })
    }
  }
  const docs = []; const parties2 = []
  for (const p of parties) {
    const items = per.get(p.id).sort((a, b) => a.j.date.localeCompare(b.j.date) || (a.j.postedAt || 0) - (b.j.postedAt || 0))
    const debits = items.filter((i) => i.amt > 0).map((i) => ({ ...i, open: i.amt }))
    let pool = items.filter((i) => i.amt < 0).reduce((s, i) => s - i.amt, 0)
    for (const d of debits) { const use = Math.min(d.open, pool); d.open -= use; pool -= use }
    const terms = p.creditDays || 30
    let outstanding = 0, overdue = 0
    for (const d of debits) {
      const due = addDays(d.j.date, terms)
      const status = d.open === 0 ? 'paid' : due < asOf ? 'overdue' : d.open < d.amt ? 'partial' : 'unpaid'
      outstanding += d.open; if (status === 'overdue') overdue += d.open
      if (d.j.type === docType || d.j.type === 'opening' || d.j.type === 'journal') docs.push({ j: d.j, party: p, date: d.j.date, number: d.j.number, invoiceNo: d.j.meta?.gst?.invoiceNo || d.j.ref || '', dueDate: due, total: d.amt, settled: d.amt - d.open, open: d.open, status, days: diffDays(asOf, due), isOpening: d.j.type === 'opening', items: d.j.meta?.items || [] })
    }
    const notes = items.filter((i) => i.amt < 0 && (i.j.type === (receivable ? 'credit_note' : 'debit_note'))).map((i) => i.j)
    parties2.push({ party: p, outstanding, overdue, advance: pool, net: outstanding - pool, notes, terms, invoices: debits.length, lastActivity: items.at(-1)?.j.date || null })
  }
  docs.sort((a, b) => b.date.localeCompare(a.date))
  return { fy, docs, parties: parties2, totals: { outstanding: parties2.reduce((s, x) => s + x.outstanding, 0), overdue: parties2.reduce((s, x) => s + x.overdue, 0), advance: parties2.reduce((s, x) => s + x.advance, 0) } }
}

// Item movement ledger (posted vouchers + stock adjustments), weighted average running balance.
export function itemLedger(books, entityId, itemId, { to }) {
  const it = (books.items || []).find((i) => i.id === itemId && i.entityId === entityId) || fail('NOT_FOUND', 'Item not found')
  const mv = []
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date > to || !j.meta?.items?.length) continue
    const kind = j.type === 'reversal' ? j.meta.reversalOfType : j.type
    for (const m of j.meta.items) if (m.itemId === itemId) mv.push({ date: j.date, at: j.postedAt || 0, kind, qty: Math.abs(m.qty), amount: Math.abs(m.amount), ref: j.number, journalId: j.id, reversal: j.type === 'reversal' })
  }
  for (const a of books.stockAdj || []) if (a.entityId === entityId && a.itemId === itemId && a.date <= to) mv.push({ date: a.date, at: a.at, kind: a.qty > 0 ? 'adjust_in' : 'adjust_out', qty: Math.abs(a.qty), ref: a.number, reason: a.reason, adjId: a.id })
  mv.sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at)
  let qty = it.opening?.qty || 0, value = it.opening?.value || 0
  const rows = [{ date: it.opening?.date || '', kind: 'opening', qty: qty, inQty: qty, outQty: 0, balQty: qty, balValue: value, ref: 'Opening' }]
  for (const m of mv) {
    const avg = qty > 0 ? value / qty : it.cost || 0
    const inward = m.kind === 'adjust_in' || (m.kind !== 'adjust_out' && (m.kind === 'purchase' || m.kind === 'credit_note') !== !!m.reversal)
    const val = m.kind === 'purchase' && !m.reversal ? m.amount : Math.round(avg * m.qty)
    if (inward) { qty += m.qty; value += val } else { qty -= m.qty; value -= val }
    if (qty <= 0) { qty = Math.max(0, qty); if (qty === 0) value = 0 }
    rows.push({ ...m, inQty: inward ? m.qty : 0, outQty: inward ? 0 : m.qty, value: val, balQty: qty, balValue: value })
  }
  return { item: it, rows, qty, value, avgCost: qty ? Math.round(value / qty) : 0 }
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
        deductions.push({ j, date: j.date, month: monthKey(j.date), section: j.meta?.tds?.section || (l.memo || '').split(' ')[0] || '—', rate: j.meta?.tds?.rate || null, base: payee?.dr || 0, tds: l.cr, payee: accs.get(payee?.accountId)?.name || j.narration })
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
