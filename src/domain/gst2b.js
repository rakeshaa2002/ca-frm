// GSTR-2B vs purchase register reconciliation (blueprint §9 GST: 2B imports/reconciliation).
import { registers } from './ledger.js'
import { monthEnd } from '../lib/dates.js'

const norm = (s = '') => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
export function reconcile2b(books, entityId, month) {
  const data = books.gst2b?.[entityId]?.[month]
  const from = `${month}-01`, to = monthEnd(from)
  const book = registers(books, entityId, { from, to, kind: 'purchase' }).filter((r) => r.taxable > 0 && r.gstin && !r.rcm)
  if (!data) return { available: false, rows: book.map((b) => ({ status: 'no_2b', book: b })), summary: null }
  const used = new Set(); const rows = []
  for (const b of book) {
    const m = data.rows.find((x) => !used.has(x.id) && x.gstin === b.gstin && norm(x.invoiceNo) === norm(b.invoiceNo))
    if (!m) { rows.push({ status: 'missing_in_2b', book: b }); continue }
    used.add(m.id)
    const tb = b.cgst + b.sgst + b.igst, t2 = m.cgst + m.sgst + m.igst
    rows.push({ status: Math.abs(b.taxable - m.taxable) <= 100 && Math.abs(tb - t2) <= 100 ? 'matched' : 'mismatch', book: b, twob: m, diff: t2 - tb })
  }
  for (const m of data.rows) if (!used.has(m.id)) rows.push({ status: 'missing_in_books', twob: m })
  const tax = (x) => (x ? x.cgst + x.sgst + x.igst : 0)
  const itcBooks = book.filter((b) => b.itc).reduce((s, b) => s + tax(b), 0)
  const itc2b = data.rows.reduce((s, r) => s + tax(r), 0)
  const atRisk = rows.filter((r) => r.status === 'missing_in_2b').reduce((s, r) => s + tax(r.book), 0) + rows.filter((r) => r.status === 'mismatch' && r.diff < 0).reduce((s, r) => s - r.diff, 0)
  return { available: true, importedOn: data.importedOn, source: data.source, rows, summary: { itcBooks, itc2b, atRisk, matched: rows.filter((r) => r.status === 'matched').length, exceptions: rows.filter((r) => r.status !== 'matched').length } }
}
export const R2B = { matched: ['Matched', 'ok'], mismatch: ['Amount mismatch', 'warn'], missing_in_2b: ['Not in 2B — ITC at risk', 'bad'], missing_in_books: ['In 2B, not in books', 'info'], no_2b: ['2B not imported', 'neutral'] }
