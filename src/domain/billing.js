// Firm billing (the firm's own entity — never a client's books) and the extra-work flow
// (blueprint §11 "Extra work", §18: unapproved work cannot be silently invoiced).
import { fail } from './errors.js'

export const SAC = '9982'
export const GST_ON_FEES = 18
const r2 = (n) => Math.round(n * 100) / 100

export function invoiceTotals(lines, firmStateCode, clientStateCode) {
  const taxable = r2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  const intra = firmStateCode === clientStateCode
  const tax = r2((taxable * GST_ON_FEES) / 100)
  const cgst = intra ? r2(tax / 2) : 0
  const sgst = intra ? r2(tax - cgst) : 0
  const igst = intra ? 0 : tax
  return { taxable, cgst, sgst, igst, total: r2(taxable + tax), intra }
}
export const invoicePaid = (inv) => r2((inv.payments || []).reduce((s, p) => s + p.amount + (p.tds || 0), 0))
export const invoiceBalance = (inv) => (inv.status === 'void' ? 0 : r2(inv.total - invoicePaid(inv)))
export function invoiceState(inv, today) {
  if (inv.status === 'void') return 'void'
  if (inv.status === 'draft') return 'draft'
  const bal = invoiceBalance(inv)
  if (bal <= 0.5) return 'paid'
  if (inv.dueDate < today) return 'overdue'
  return invoicePaid(inv) > 0 ? 'partially_paid' : 'sent'
}
// Paid, part paid or unpaid, whatever the due date (overdue is shown separately).
export function paidState(inv) {
  if (inv.status === 'draft' || inv.status === 'void') return inv.status
  if (invoiceBalance(inv) <= 0.5) return 'paid'
  return invoicePaid(inv) > 0 ? 'part' : 'unpaid'
}
export const PAID_STATE = { paid: ['Paid', 'ok'], part: ['Part paid', 'warn'], unpaid: ['Unpaid', 'info'], draft: ['Draft', 'neutral'], void: ['Void', 'neutral'] }
// The period an invoice covers: what was entered, or the month, quarter or year named in its lines.
const PERIOD = /Q[1-4]\s+FY\s*\d{4}-\d{2}|FY\s*\d{4}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}/g
export const invoicePeriod = (inv) => inv.period || [...new Set(inv.lines.flatMap((l) => l.desc.match(PERIOD) || []))].join(', ')
export const INV_STATE = {
  draft: ['Draft', 'neutral'], sent: ['Sent', 'info'], partially_paid: ['Part paid', 'warn'], paid: ['Paid', 'ok'], overdue: ['Overdue', 'bad'], void: ['Void', 'neutral'],
}

export const EXTRA_STATUS = {
  logged: { label: 'Awaiting manager review', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  in_scope: { label: 'In scope — not billable', tone: 'neutral' },
  client_approval: { label: 'Awaiting client approval', tone: 'warn' },
  billable: { label: 'Billable — ready to invoice', tone: 'ok' },
  invoiced: { label: 'Invoiced', tone: 'info' },
}
export const extraAmount = (x) => r2((x.hours || 0) * (x.rate || 0))

export function reviewExtraWork(item, user, { approve, outOfScope, note = '' }, now = Date.now()) {
  if (item.status !== 'logged') fail('INVALID_TRANSITION', 'Only newly logged work can be reviewed')
  if (item.loggedBy === user.id) fail('MAKER_CHECKER', 'You cannot approve extra work you logged')
  item.reviewedBy = user.id; item.reviewedAt = now; item.reviewNote = note
  if (!approve) { item.status = 'rejected'; item.history.push({ at: now, by: user.id, action: 'rejected', note }); return item }
  item.outOfScope = !!outOfScope
  item.status = outOfScope ? 'client_approval' : 'in_scope'
  item.history.push({ at: now, by: user.id, action: outOfScope ? 'approved — sent for client approval' : 'approved — within scope', note })
  return item
}
export function clientDecision(item, approved, by, { evidence = '', now = Date.now() } = {}) {
  if (item.status !== 'client_approval') fail('INVALID_TRANSITION', 'No client approval pending for this item')
  item.status = approved ? 'billable' : 'rejected'
  item.clientApproval = { approved, by, at: now, evidence }
  item.history.push({ at: now, by, action: approved ? 'client approved fee' : 'client declined', note: evidence })
  return item
}
export function assertInvoiceable(item) {
  if (item.status !== 'billable') fail('NOT_BILLABLE', `Extra work "${item.description}" is ${EXTRA_STATUS[item.status]?.label.toLowerCase() || item.status} — only client-approved, billable work can be invoiced`)
}
