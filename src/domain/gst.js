// Voucher builders: turn a business form (sales invoice, bill, payment…) into balanced journal
// lines with correct tax lines (blueprint §8 Tax: GST components, place of supply, ITC flags, TDS, RCM).
// Rates are master data — configure per current notifications; nothing here is tax advice.
import { findTagged, accountMap, settingsOf, isCashBank } from './ledger.js'
import { fail } from './errors.js'

export const GST_RATES = [0, 5, 18, 40]
export const TDS_SECTIONS = [
  { code: '194C-1', label: '194C · Contractor (individual/HUF)', rate: 1 },
  { code: '194C-2', label: '194C · Contractor (others)', rate: 2 },
  { code: '194J-P', label: '194J · Professional fees', rate: 10 },
  { code: '194J-T', label: '194J · Technical services', rate: 2 },
  { code: '194I-B', label: '194I · Rent — land/building', rate: 10 },
  { code: '194I-P', label: '194I · Rent — plant/machinery', rate: 2 },
  { code: '194H', label: '194H · Commission/brokerage', rate: 2 },
  { code: '194Q', label: '194Q · Purchase of goods', rate: 0.1 },
]
export const tdsSection = (code) => TDS_SECTIONS.find((s) => s.code === code)

export function splitTax(taxable, rate, intra) {
  const tax = Math.round((taxable * rate) / 100)
  if (intra) { const c = Math.floor(tax / 2); return { cgst: c, sgst: tax - c, igst: 0, tax } }
  return { cgst: 0, sgst: 0, igst: tax, tax }
}
const need = (books, entityId, tag) => findTagged(books, entityId, tag) || fail('VALIDATION', `Ledger tagged "${tag}" is missing in this entity's chart of accounts`)

function computeLines(lines, intra) {
  return lines.filter((l) => l.accountId && (l.taxable > 0 || (l.taxable === 0 && l.itemId && Number(l.qty) > 0))).map((l) => ({ ...l, rate: Number(l.rate) || 0, ...splitTax(l.taxable, Number(l.rate) || 0, intra) }))
}
const totalsOf = (gl) => gl.reduce((t, l) => ({ taxable: t.taxable + l.taxable, cgst: t.cgst + l.cgst, sgst: t.sgst + l.sgst, igst: t.igst + l.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 })
function pushAgg(arr, accountId, side, amount) {
  if (!amount) return
  const ex = arr.find((x) => x.accountId === accountId && (side === 'dr' ? x.dr : x.cr))
  if (ex) ex[side] += amount; else arr.push({ accountId, dr: side === 'dr' ? amount : 0, cr: side === 'cr' ? amount : 0 })
}
function partyInfo(books, entityId, partyId, placeOfSupply) {
  const st = settingsOf(books, entityId)
  const party = accountMap(books).get(partyId) || fail('VALIDATION', 'Select the party ledger')
  if (party.entityId !== entityId) fail('CROSS_ENTITY', 'Party belongs to another entity')
  const pos = placeOfSupply || party.stateCode || st.stateCode
  return { st, party, pos, intra: pos === st.stateCode }
}
// What moves stock. Cost includes the GST when no credit is taken (it is then part of the price paid).
//   grnQty / grnValue: part already received on goods receipt notes    places: part that is not at the voucher's location
//   qty 0 with basis: only the price of `basis` units changed (value notes)
const itemsMeta = (gl, taxInCost = false) => {
  const items = gl.filter((l) => l.itemId && (Number(l.qty) || l.basis)).map((l) => {
    const qty = Number(l.qty) || 0, amount = l.taxable + (taxInCost ? l.tax : 0)
    return { itemId: l.itemId, qty, rate: qty ? Math.round(l.taxable / qty) : 0, amount, ...(l.grnQty ? { grnQty: l.grnQty, grnValue: l.grnValue || 0 } : {}), ...(l.places?.length ? { places: l.places } : {}), ...(!qty ? { basis: l.basis } : {}) }
  })
  return items.length ? { items } : {}
}
// Rounds the amount owed to the nearest rupee; the paise go to the round-off ledger.
function roundOff(books, f, lines, partyId, exact, side) {
  if (!f.roundOff) return exact
  const total = Math.round(exact / 100) * 100, diff = total - exact
  if (!diff) return exact
  lines.find((l) => l.accountId === partyId && l[side])[side] += diff
  const other = side === 'dr' ? 'cr' : 'dr'
  pushAgg(lines, need(books, f.entityId, 'round_off').id, diff > 0 ? other : side, Math.abs(diff))
  return total
}
const gstLines = (gl) => gl.map((l) => ({ accountId: l.accountId, taxable: l.taxable, rate: l.rate, cgst: l.cgst, sgst: l.sgst, igst: l.igst }))

export function buildSales(books, f) {
  const { party, pos, intra } = partyInfo(books, f.entityId, f.partyId, f.placeOfSupply)
  const gl = computeLines(f.lines || [], intra).map((l) => (f.zeroRated ? { ...l, rate: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 } : l))
  if (!gl.some((l) => l.taxable > 0)) fail('VALIDATION', 'Add at least one line with a taxable value')
  const t = totalsOf(gl); const exact = t.taxable + t.cgst + t.sgst + t.igst
  const lines = [{ accountId: party.id, dr: exact, cr: 0 }]
  for (const l of gl) pushAgg(lines, l.accountId, 'cr', l.taxable)
  if (t.cgst) pushAgg(lines, need(books, f.entityId, 'output_cgst').id, 'cr', t.cgst)
  if (t.sgst) pushAgg(lines, need(books, f.entityId, 'output_sgst').id, 'cr', t.sgst)
  if (t.igst) pushAgg(lines, need(books, f.entityId, 'output_igst').id, 'cr', t.igst)
  const total = roundOff(books, f, lines, party.id, exact, 'dr')
  return {
    entityId: f.entityId, type: f.type || 'sales', date: f.date, partyId: party.id, ref: f.invoiceNo || '', narration: f.narration || `Sales to ${party.name}`,
    lines, attachments: f.attachments || [], meta: { gst: { kind: 'sales', partyGstin: party.gstin || '', pos, intra, ...(f.zeroRated ? { zeroRated: true } : {}), lines: gstLines(gl), ...t, total, invoiceNo: f.invoiceNo || '' }, ...itemsMeta(gl), ...(f.meta || {}) },
  }
}
export function buildPurchase(books, f) {
  const { party, pos, intra } = partyInfo(books, f.entityId, f.partyId, f.placeOfSupply)
  const itc = f.itc !== false; const rcm = !!f.rcm
  const gl = computeLines(f.lines || [], intra)
  if (!gl.some((l) => l.taxable > 0)) fail('VALIDATION', 'Add at least one line with a taxable value')
  const t = totalsOf(gl); const tax = t.cgst + t.sgst + t.igst
  const owed = rcm ? t.taxable : t.taxable + tax
  const lines = []
  for (const l of gl) pushAgg(lines, l.accountId, 'dr', l.taxable + (itc ? 0 : l.cgst + l.sgst + l.igst))
  if (itc) {
    if (t.cgst) pushAgg(lines, need(books, f.entityId, 'input_cgst').id, 'dr', t.cgst)
    if (t.sgst) pushAgg(lines, need(books, f.entityId, 'input_sgst').id, 'dr', t.sgst)
    if (t.igst) pushAgg(lines, need(books, f.entityId, 'input_igst').id, 'dr', t.igst)
  }
  pushAgg(lines, party.id, 'cr', owed)
  if (rcm && tax) pushAgg(lines, need(books, f.entityId, 'rcm_payable').id, 'cr', tax)
  const rounded = roundOff(books, f, lines, party.id, owed, 'cr') - owed
  return {
    entityId: f.entityId, type: f.type || 'purchase', date: f.date, partyId: party.id, ref: f.invoiceNo || '', narration: f.narration || `Purchase from ${party.name}`,
    lines, attachments: f.attachments || [], meta: { gst: { kind: 'purchase', partyGstin: party.gstin || '', pos, intra, itc, ...(rcm ? { rcm: true } : {}), lines: gstLines(gl), ...t, total: t.taxable + tax + rounded, invoiceNo: f.invoiceNo || '' }, ...itemsMeta(gl, !itc), ...(f.meta || {}) },
  }
}
// Sales credit note = mirror of a sale (return or price cut); purchase debit note = mirror of a purchase.
export function buildCreditNote(books, f) {
  const s = buildSales(books, { ...f, type: 'credit_note' })
  s.lines = s.lines.map((l) => ({ ...l, dr: l.cr, cr: l.dr }))
  s.meta.gst.kind = 'credit_note'; s.narration = f.narration || 'Sales return / credit note'
  return s
}
export function buildDebitNote(books, f) {
  const p = buildPurchase(books, { ...f, type: 'debit_note' })
  p.lines = p.lines.map((l) => ({ ...l, dr: l.cr, cr: l.dr }))
  p.meta.gst.kind = 'debit_note'; p.narration = f.narration || 'Purchase return / debit note'
  return p
}
// The other two notes add to the invoice: the customer owes more / we owe the supplier more.
export function buildSalesDebitNote(books, f) {
  const s = buildSales(books, { ...f, type: 'sales_debit_note' })
  s.meta.gst.kind = 'sales_debit_note'; s.narration = f.narration || 'Sales debit note'
  return s
}
export function buildPurchaseCreditNote(books, f) {
  const p = buildPurchase(books, { ...f, type: 'purchase_credit_note' })
  p.meta.gst.kind = 'purchase_credit_note'; p.narration = f.narration || 'Purchase credit note'
  return p
}
// Expense in one entry: cost, GST (credit, no credit or reverse charge), TDS, and either the amount owed to the
// supplier or the payment from cash / bank. TDS is worked out on the value before GST.
export function buildExpense(books, f) {
  const accs = accountMap(books); const st = settingsOf(books, f.entityId)
  const party = f.partyId ? accs.get(f.partyId) || fail('VALIDATION', 'Select the supplier') : null
  const paid = f.paidFromId ? accs.get(f.paidFromId) || fail('VALIDATION', 'Select the cash or bank account') : null
  if (!party && !paid) fail('VALIDATION', 'Choose the supplier, or the cash / bank account it was paid from')
  if (paid && !isCashBank(paid)) fail('VALIDATION', 'Pay from a cash or bank account')
  for (const a of [party, paid]) if (a && a.entityId !== f.entityId) fail('CROSS_ENTITY', 'That ledger belongs to another entity')
  const pos = party?.stateCode || st.stateCode, intra = pos === st.stateCode
  const rcm = !!f.rcm, itc = f.itc !== false
  const gl = computeLines(f.lines || [], intra)
  if (!gl.some((l) => l.taxable > 0)) fail('VALIDATION', 'Add at least one expense with an amount')
  const t = totalsOf(gl), tax = t.cgst + t.sgst + t.igst
  if (tax && !rcm && !party?.gstin) fail('VALIDATION', 'Only a GST-registered supplier can charge GST. Set GST to 0%, or turn on reverse charge')
  const sec = f.tdsSection ? tdsSection(f.tdsSection) : null
  const tds = sec ? Math.round((t.taxable * sec.rate) / 100) : 0
  const owed = t.taxable + (rcm ? 0 : tax)
  const lines = []
  for (const l of gl) pushAgg(lines, l.accountId, 'dr', l.taxable + (itc ? 0 : l.tax))
  if (itc) for (const h of ['cgst', 'sgst', 'igst']) if (t[h]) pushAgg(lines, need(books, f.entityId, `input_${h}`).id, 'dr', t[h])
  pushAgg(lines, (paid || party).id, 'cr', owed - tds)
  if (tds) lines.push({ accountId: need(books, f.entityId, 'tds_payable').id, dr: 0, cr: tds, memo: sec.label })
  if (rcm && tax) pushAgg(lines, need(books, f.entityId, 'rcm_payable').id, 'cr', tax)
  return {
    entityId: f.entityId, type: 'expense', date: f.date, partyId: party?.id || null, ref: f.invoiceNo || '', narration: f.narration || `${accs.get(gl[0].accountId)?.name || 'Expense'}${party ? ` — ${party.name}` : ''}`, lines, attachments: f.attachments || [],
    meta: {
      ...(party?.gstin || tax ? { gst: { kind: 'purchase', partyGstin: party?.gstin || '', pos, intra, itc, ...(rcm ? { rcm: true } : {}), lines: gstLines(gl), ...t, total: t.taxable + tax, invoiceNo: f.invoiceNo || '' } } : {}),
      ...(sec ? { tds: { section: sec.code, rate: sec.rate, amount: tds, base: t.taxable } } : {}), ...(f.meta || {}),
    },
  }
}
// Bills this money pays (`alloc`), and whether the rest is kept as an advance instead of going to the oldest bill.
const moneyMeta = (f) => {
  const alloc = (f.alloc || []).filter((a) => a.id && a.amt > 0).map((a) => ({ id: a.id, amt: Math.round(a.amt) }))
  if (alloc.reduce((t, a) => t + a.amt, 0) > f.amount) fail('VALIDATION', 'The bills add up to more than the amount')
  return { ...(alloc.length ? { alloc } : {}), ...(f.onAccount ? { onAccount: true } : {}), ...(f.mode ? { mode: f.mode } : {}), ...(f.meta || {}) }
}
export function buildPayment(books, f) {
  const accs = accountMap(books)
  const bank = accs.get(f.bankId) || fail('VALIDATION', 'Select the cash/bank ledger to pay from')
  const payee = accs.get(f.payeeId) || fail('VALIDATION', 'Select who is being paid')
  if (!(f.amount > 0)) fail('VALIDATION', 'Enter the amount')
  const sec = f.tdsSection ? tdsSection(f.tdsSection) : null
  const tds = sec ? Math.round((f.amount * sec.rate) / 100) : 0
  const lines = [{ accountId: payee.id, dr: f.amount, cr: 0 }, { accountId: bank.id, dr: 0, cr: f.amount - tds }]
  if (tds) lines.push({ accountId: need(books, f.entityId, 'tds_payable').id, dr: 0, cr: tds, memo: sec.label })
  return {
    entityId: f.entityId, type: 'payment', date: f.date, partyId: payee.group === 'sundry_creditors' ? payee.id : null, ref: f.ref || '',
    narration: f.narration || `Paid to ${payee.name}`, lines, attachments: f.attachments || [], meta: { ...(sec ? { tds: { section: sec.code, rate: sec.rate, amount: tds } } : {}), ...moneyMeta(f) },
  }
}
export function buildReceipt(books, f) {
  const accs = accountMap(books)
  const bank = accs.get(f.bankId) || fail('VALIDATION', 'Select the cash/bank ledger received into')
  const payer = accs.get(f.payerId) || fail('VALIDATION', 'Select who paid')
  if (!(f.amount > 0)) fail('VALIDATION', 'Enter the amount')
  const tds = Math.round(f.tdsDeducted || 0)
  if (tds >= f.amount) fail('VALIDATION', 'TDS cannot exceed the amount')
  const lines = [{ accountId: bank.id, dr: f.amount - tds, cr: 0 }]
  if (tds) lines.push({ accountId: need(books, f.entityId, 'tds_receivable').id, dr: tds, cr: 0, memo: 'TDS deducted by customer' })
  lines.push({ accountId: payer.id, dr: 0, cr: f.amount })
  return {
    entityId: f.entityId, type: 'receipt', date: f.date, partyId: payer.group === 'sundry_debtors' ? payer.id : null, ref: f.ref || '',
    narration: f.narration || `Received from ${payer.name}`, lines, attachments: f.attachments || [], meta: { ...(tds ? { tdsDeducted: tds } : {}), ...moneyMeta(f) },
  }
}
export function buildContra(books, f) {
  const accs = accountMap(books)
  const from = accs.get(f.fromId) || fail('VALIDATION', 'Select the source cash/bank ledger')
  const to = accs.get(f.toId) || fail('VALIDATION', 'Select the destination cash/bank ledger')
  if (from.id === to.id) fail('VALIDATION', 'Source and destination must differ')
  if (!(f.amount > 0)) fail('VALIDATION', 'Enter the amount')
  return { entityId: f.entityId, type: 'contra', date: f.date, ref: f.ref || '', narration: f.narration || `${from.name} → ${to.name}`, lines: [{ accountId: to.id, dr: f.amount, cr: 0 }, { accountId: from.id, dr: 0, cr: f.amount }], attachments: f.attachments || [], meta: {} }
}
export function buildJournal(_books, f) {
  return { entityId: f.entityId, type: 'journal', date: f.date, partyId: f.partyId || null, ref: f.ref || '', narration: f.narration || '', lines: (f.lines || []).filter((l) => l.accountId && (l.dr || l.cr)), attachments: f.attachments || [], meta: f.meta || {} }
}
export function buildVoucher(books, type, form) {
  const f = { ...form, type: undefined }
  switch (type) {
    case 'sales': return buildSales(books, f)
    case 'purchase': return buildPurchase(books, f)
    case 'credit_note': return buildCreditNote(books, f)
    case 'debit_note': return buildDebitNote(books, f)
    case 'sales_debit_note': return buildSalesDebitNote(books, f)
    case 'purchase_credit_note': return buildPurchaseCreditNote(books, f)
    case 'expense': return buildExpense(books, f)
    case 'payment': return buildPayment(books, f)
    case 'receipt': return buildReceipt(books, f)
    case 'contra': return buildContra(books, f)
    case 'opening': return { ...buildJournal(books, f), type: 'opening' }
    default: return buildJournal(books, f)
  }
}
