// Counter sales (point of sale) and marketplace (e-commerce) sales.
// Counter bills move goods at once but reach the ledger as one sales voucher per day, so maker-checker still applies.
// Prices include GST. Marketplace orders become one sales voucher each; settlements book the marketplace's charges.
// TCS, TDS and cash limits are demo rules: check current law.
import { accountMap, findTagged, settingsOf } from './ledger.js'
import { buildSales, splitTax } from './gst.js'
import { tradeAccount, calcLine } from './trade.js'
import { PLACE } from './stock.js'
import { fail } from './errors.js'

const num = (v) => Number(v) || 0
export const PAY_MODES = { cash: 'Cash', upi: 'UPI', card: 'Card' }
export const CASH_LIMIT = 20000000 // ₹2,00,000: cash of this much or more from one person is not allowed (s.269ST)
export const NAME_LIMIT = 5000000 // ₹50,000: an unregistered buyer's name and address must be on the invoice (rule 46)
export const MARKETPLACE = { tcs: 0.5, tds: 0.1, gstOnCharges: 18 } // % of net taxable sales, % of gross sales, GST on the marketplace's fees

// ───────────────────────── counter sales ─────────────────────────
// A counter line's rate includes GST. Returns the bill with its totals; the amount to pay is in whole rupees.
export function counterTotals(books, lines, { discount = 0 } = {}) {
  const rows = lines.filter((l) => l.itemId && num(l.qty) > 0).map((l) => {
    const item = books.items.find((i) => i.id === l.itemId)
    return { itemId: l.itemId, qty: num(l.qty), rate: Math.round(num(l.rate)), discPct: Math.min(100, num(l.discPct) + num(discount)), taxRate: item?.rate || 0 }
  })
  const t = rows.reduce((s, l) => { const c = calcLine(l, { inclusive: true }); return { gross: s.gross + c.gross, disc: s.disc + c.disc, taxable: s.taxable + c.taxable, tax: s.tax + c.tax, total: s.total + c.total } }, { gross: 0, disc: 0, taxable: 0, tax: 0, total: 0 })
  return { lines: rows, ...t, payable: Math.round(t.total / 100) * 100 }
}
// Price including GST for the counter.
export const counterPrice = (item) => Math.round(((item.price || 0) * (100 + (item.rate || 0))) / 100)
export function counterProblems(books, entityId, f) {
  const errors = []
  const t = counterTotals(books, f.lines || [], f)
  if (!t.lines.length) errors.push('Add at least one item')
  if (t.lines.some((l) => l.rate < 0 || l.discPct < 0)) errors.push('Check the prices and discount')
  if (!(t.payable > 0) && t.lines.length) errors.push('The bill total is zero')
  const paid = Object.values(f.payments || {}).reduce((s, v) => s + Math.round(num(v)), 0)
  if (Object.values(f.payments || {}).some((v) => num(v) < 0) || Object.keys(f.payments || {}).some((m) => !PAY_MODES[m])) errors.push('Check the payment amounts')
  if (t.lines.length && paid !== t.payable) errors.push(paid < t.payable ? 'The payment is less than the bill' : 'The payment is more than the bill')
  if (num(f.payments?.cash) >= CASH_LIMIT) errors.push('Cash of ₹2,00,000 or more from one person is not allowed (section 269ST)')
  if (t.payable >= NAME_LIMIT && (!(f.customer?.name || '').trim() || !(f.customer?.address || '').trim())) errors.push('Bills of ₹50,000 or more need the customer’s name and address')
  return errors
}
const liveEntry = (books, b) => { const j = b.journalId && books.journals.find((x) => x.id === b.journalId); return j && !j.reversedById ? j : null }
export function billStage(books, b) {
  if (b.cancelled) return { key: 'cancelled', label: 'Cancelled', tone: 'neutral' }
  const j = liveEntry(books, b)
  if (!j) return { key: 'open', label: 'Day not closed', tone: 'warn' }
  return j.status === 'posted' ? { key: 'done', label: 'In the books', tone: 'ok' } : { key: 'entry', label: 'Entry waiting for approval', tone: 'violet' }
}
export const openBills = (books, entityId, date) => (books.posBills || []).filter((b) => b.entityId === entityId && (!date || b.date === date) && billStage(books, b).key === 'open')
// One sales voucher for a day's counter bills: cash, UPI and card debited, sales and GST credited by rate.
export function buildCounterDay(books, entityId, date) {
  const bills = openBills(books, entityId, date)
  if (!bills.length) fail('VALIDATION', 'There are no open counter bills for this day')
  const st = settingsOf(books, entityId)
  const cash = books.accounts.find((a) => a.entityId === entityId && a.group === 'cash_in_hand') || fail('VALIDATION', 'Add a cash ledger first')
  const digital = findTagged(books, entityId, 'upi_card') || fail('VALIDATION', 'The UPI and card ledger is missing')
  const sum = new Map()
  for (const b of bills) for (const l of b.lines) {
    const c = calcLine(l, { inclusive: true })
    const s = sum.get(l.itemId) || { itemId: l.itemId, qty: 0, taxable: 0, rate: l.taxRate }
    s.qty = Math.round((s.qty + l.qty) * 1e6) / 1e6; s.taxable += c.taxable
    sum.set(l.itemId, s)
  }
  // the sales builder needs a party; counter sales have none, so a cash line takes its place
  const v = buildSales(books, {
    entityId, date, partyId: cash.id, placeOfSupply: st.stateCode, invoiceNo: `${bills[0].number}${bills.length > 1 ? ` to ${bills.at(-1).number}` : ''}`, narration: `Counter sales: ${bills.length} bill${bills.length === 1 ? '' : 's'}`,
    lines: [...sum.values()].map((l) => ({ ...l, accountId: tradeAccount(books, entityId, 'sales', l.rate)?.id, places: [{ place: PLACE.pos(entityId), qty: l.qty }] })),
  })
  const paid = { cash: 0, upi: 0, card: 0 }
  for (const b of bills) for (const m of Object.keys(paid)) paid[m] += b.payments[m] || 0
  const taken = paid.cash + paid.upi + paid.card
  const credits = v.lines.filter((l) => l.cr)
  const gap = taken - credits.reduce((t, l) => t + l.cr, 0) // paise from rounding each bill
  const lines = [...(paid.cash ? [{ accountId: cash.id, dr: paid.cash, cr: 0 }] : []), ...(paid.upi + paid.card ? [{ accountId: digital.id, dr: paid.upi + paid.card, cr: 0, memo: 'UPI and card' }] : []), ...credits]
  if (gap) { const ro = findTagged(books, entityId, 'round_off') || fail('VALIDATION', 'The round-off ledger is missing'); lines.push({ accountId: ro.id, dr: gap < 0 ? -gap : 0, cr: gap > 0 ? gap : 0 }) }
  return { input: { ...v, partyId: null, lines, meta: { ...v.meta, gst: { ...v.meta.gst, partyGstin: '', total: taken }, pos: { date, bills: bills.map((b) => b.id), ...paid } } }, bills }
}

// ───────────────────────── marketplaces ─────────────────────────
export function orderStage(books, o) {
  if (o.cancelled) return { key: 'cancelled', label: 'Cancelled', tone: 'neutral' }
  const j = liveEntry(books, o)
  if (!j) return { key: 'new', label: 'New', tone: 'info' }
  if (j.status !== 'posted') return { key: 'entry', label: 'Invoice waiting for approval', tone: 'violet' }
  const s = o.settlementId && books.journals.find((x) => x.id === o.settlementId)
  return s && !s.reversedById ? { key: 'settled', label: s.status === 'posted' ? 'Settled' : 'Settlement waiting for approval', tone: 'ok' } : { key: 'invoiced', label: 'Invoiced, payment due', tone: 'warn' }
}
export function buildOrderInvoice(books, entityId, o) {
  const channel = (books.channels || []).find((c) => c.id === o.channelId) || fail('NOT_FOUND', 'Marketplace not found')
  const st = settingsOf(books, entityId)
  const lines = o.lines.map((l) => ({ ...l, ...calcLine(l, { inclusive: true }) }))
  const v = buildSales(books, {
    entityId, date: o.date, partyId: channel.partyId, placeOfSupply: o.stateCode || st.stateCode, invoiceNo: o.invoiceNo, narration: `${channel.name} order ${o.number}`,
    lines: lines.map((l) => ({ accountId: tradeAccount(books, entityId, 'sales', l.taxRate)?.id, itemId: l.itemId, qty: l.qty, taxable: l.taxable, rate: l.taxRate })),
    meta: { ecom: { orderId: o.id, channelId: o.channelId }, inclusive: true, lines: lines.map((l, i) => ({ id: `L${i + 1}`, itemId: l.itemId, qty: l.qty, rate: l.rate, taxRate: l.taxRate, taxable: l.taxable })) },
  })
  // the customer is the final buyer, not the marketplace, so this is a sale to an unregistered person
  v.meta.gst.partyGstin = ''
  return v
}
// Expected money for a set of invoiced orders. Fees carry GST; TCS is on the taxable value; TDS is on the gross value.
export function settlementWorking(books, entityId, channelId, orderIds) {
  const channel = (books.channels || []).find((c) => c.id === channelId && c.entityId === entityId) || fail('NOT_FOUND', 'Marketplace not found')
  const orders = (books.ecomOrders || []).filter((o) => orderIds.includes(o.id))
  if (!orders.length || orders.some((o) => o.channelId !== channelId || o.entityId !== entityId || orderStage(books, o).key !== 'invoiced')) fail('VALIDATION', 'Choose invoiced orders of one marketplace that are not settled yet')
  // what was sold, less any credit notes or returns against the same invoice
  const inv = orders.map((o) => {
    const notes = books.journals.filter((j) => j.meta?.against === o.journalId && j.type === 'credit_note' && j.status === 'posted' && !j.reversedById).map((j) => j.meta.gst)
    const g = books.journals.find((j) => j.id === o.journalId).meta.gst
    return { total: g.total - notes.reduce((t, n) => t + n.total, 0), taxable: g.taxable - notes.reduce((t, n) => t + n.taxable, 0) }
  })
  const gross = inv.reduce((t, g) => t + g.total, 0), taxable = inv.reduce((t, g) => t + g.taxable, 0)
  if (gross <= 0) fail('VALIDATION', 'These orders were all returned, so there is nothing to settle')
  const fees = Math.round((taxable * channel.feePct) / 100)
  const party = accountMap(books).get(channel.partyId)
  const feeTax = splitTax(fees, MARKETPLACE.gstOnCharges, (party.stateCode || '') === settingsOf(books, entityId).stateCode)
  const tcs = Math.round((taxable * MARKETPLACE.tcs) / 100), tds = Math.round((gross * MARKETPLACE.tds) / 100)
  return { channel, orders, gross, taxable, fees, feeTax, tcs, tds, net: gross - fees - feeTax.tax - tcs - tds }
}
// Two vouchers: the marketplace's fee bill (with input credit), and the money received after TCS and TDS.
export function buildSettlement(books, entityId, f) {
  const w = settlementWorking(books, entityId, f.channelId, f.orderIds)
  const tag = (t) => findTagged(books, entityId, t) || fail('VALIDATION', `The ledger tagged "${t}" is missing`)
  if (!(f.invoiceNo || '').trim()) fail('VALIDATION', 'Enter the marketplace’s fee invoice number')
  if (w.orders.some((o) => o.date > f.date)) fail('VALIDATION', 'The settlement cannot be dated before its orders')
  const receipt = {
    entityId, type: 'receipt', date: f.date, partyId: w.channel.partyId, ref: f.ref || '', narration: `${w.channel.name} settlement: ${w.orders.length} order${w.orders.length === 1 ? '' : 's'}`,
    lines: [{ accountId: f.bankId, dr: w.net, cr: 0 }, { accountId: tag('gst_tcs').id, dr: w.tcs, cr: 0, memo: 'TCS under section 52' }, { accountId: tag('tds_receivable').id, dr: w.tds, cr: 0, memo: 'TDS deducted by marketplace' }, { accountId: w.channel.partyId, dr: 0, cr: w.net + w.tcs + w.tds }].filter((l) => l.dr || l.cr),
    meta: { tdsDeducted: w.tds, gstTcs: w.tcs, ecomSettlement: true },
  }
  const fee = { date: f.date, partyId: w.channel.partyId, invoiceNo: f.invoiceNo.trim(), narration: `${w.channel.name} fees`, lines: [{ accountId: tag('commission').id, taxable: w.fees, rate: MARKETPLACE.gstOnCharges }], itc: true }
  return { working: w, receipt, fee: w.fees ? fee : null }
}
