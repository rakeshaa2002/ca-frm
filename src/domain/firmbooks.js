// The firm's own accounting entity (blueprint §3: the firm's invoices belong to its own books,
// never to a client's). Approved invoices and receipts post automatically through the ledger engine.
import { postDirect, accountMap } from './ledger.js'
import { fail } from './errors.js'

export const FIRM_ENTITY = 'e_firm'
export const firmAcc = (code) => `${FIRM_ENTITY}:${code}`
export const clientAccId = (entityId) => `${FIRM_ENTITY}:cl_${entityId}`

export function ensureClientAccount(db, entity) {
  const id = clientAccId(entity.id)
  let a = db.books.accounts.find((x) => x.id === id)
  if (!a) {
    a = { id, entityId: FIRM_ENTITY, code: `cl_${entity.id}`, name: entity.tradeName || entity.legalName, group: 'sundry_debtors', tags: [], stateCode: entity.stateCode, gstin: entity.gstins?.[0]?.gstin || '', partyType: 'customer', linkedEntityId: entity.id }
    db.books.accounts.push(a)
  }
  return a
}
const P = (r) => Math.round(r * 100)

export function invoiceJournal(db, inv) {
  const entity = db.entities.find((e) => e.id === inv.entityId) || fail('NOT_FOUND', 'Client not found')
  const party = ensureClientAccount(db, entity)
  const lines = [{ accountId: party.id, dr: P(inv.total), cr: 0 }, { accountId: firmAcc('fees'), dr: 0, cr: P(inv.taxable) }]
  if (inv.cgst) lines.push({ accountId: firmAcc('ocgst'), dr: 0, cr: P(inv.cgst) })
  if (inv.sgst) lines.push({ accountId: firmAcc('osgst'), dr: 0, cr: P(inv.sgst) })
  if (inv.igst) lines.push({ accountId: firmAcc('oigst'), dr: 0, cr: P(inv.igst) })
  const dr = lines.reduce((s, l) => s + l.dr, 0); const cr = lines.reduce((s, l) => s + l.cr, 0)
  if (dr !== cr) lines[1].cr += dr - cr // absorb paise rounding into fees
  return {
    entityId: FIRM_ENTITY, type: 'sales', date: inv.date, partyId: party.id, ref: inv.number, narration: `Professional fees — ${inv.number} — ${entity.tradeName}`, lines, source: 'billing',
    meta: { invoiceId: inv.id, gst: { kind: 'sales', partyGstin: party.gstin, pos: entity.stateCode, intra: !inv.igst, lines: [{ accountId: firmAcc('fees'), taxable: P(inv.taxable), rate: 18, cgst: P(inv.cgst), sgst: P(inv.sgst), igst: P(inv.igst) }], taxable: P(inv.taxable), cgst: P(inv.cgst), sgst: P(inv.sgst), igst: P(inv.igst), total: P(inv.total), invoiceNo: inv.number } },
  }
}
export function receiptJournal(db, inv, payment) {
  const party = db.books.accounts.find((a) => a.id === clientAccId(inv.entityId)) || fail('NOT_FOUND', 'Client ledger missing in firm books')
  const lines = [{ accountId: firmAcc('bank'), dr: P(payment.amount), cr: 0 }]
  if (payment.tds) lines.push({ accountId: firmAcc('tdsr'), dr: P(payment.tds), cr: 0, memo: 'TDS u/s 194J deducted by client' })
  lines.push({ accountId: party.id, dr: 0, cr: P(payment.amount) + P(payment.tds || 0) })
  return { entityId: FIRM_ENTITY, type: 'receipt', date: payment.date, partyId: party.id, ref: payment.ref || inv.number, narration: `Receipt against ${inv.number} (${payment.mode})`, lines, source: 'billing', meta: { invoiceId: inv.id, tdsDeducted: P(payment.tds || 0) } }
}
export function postInvoice(db, inv, { by, now }) {
  const j = postDirect(db.books, invoiceJournal(db, inv), { by, now })
  j.history = [{ at: now, by, action: 'auto-posted from billing (approved invoice)', note: j.number }]
  inv.journalId = j.id
  return j
}
export function postReceipt(db, inv, payment, { by, now }) {
  const j = postDirect(db.books, receiptJournal(db, inv, payment), { by, now })
  j.history = [{ at: now, by, action: 'auto-posted from billing (payment recorded)', note: j.number }]
  payment.journalId = j.id
  return j
}
export const firmLedgerName = (db, code) => accountMap(db.books).get(firmAcc(code))?.name
