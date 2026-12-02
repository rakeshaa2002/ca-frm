// From order to invoice: what each document can be made from, how much of every line is still open, prices and
// discounts, the checks made before saving, and turning an invoice / bill / note form into a voucher (built by gst.js,
// posted through maker-checker). Amounts are paise. GST, MSME and similar limits are demo rules: check current law.
import { accountMap, openItems, REGISTER_TYPES } from './ledger.js'
import { DOC_KINDS, DOC_STATUS, DEAD, calcLine, tradeAccount } from './trade.js'
import { PLACE, mainPlace } from './stock.js'
import { fail } from './errors.js'
import { fyOf, prevFy, addDays, fmtDate } from '../lib/dates.js'
import { inrP } from '../lib/format.js'

const r6 = (n) => Math.round(n * 1e6) / 1e6
const num = (v) => Number(v) || 0

// Vouchers made on the document form. value: changes the price only; goods: stock comes back or goes back.
export const BILL_KINDS = {
  invoice: { route: 'sales', label: 'Sales invoice', plural: 'Sales invoices', vtype: 'sales', side: 'sales', series: 'INV', numberLabel: 'Invoice no.', pull: ['dispatch', 'so', 'estimate', 'rdc'] },
  sales_cn: { route: 'sales-credit-notes', label: 'Sales credit note', plural: 'Sales credit notes', vtype: 'credit_note', side: 'sales', series: 'CN', numberLabel: 'Note no.', value: true, against: 'invoice', pull: ['invoice'], effect: 'Lowers the invoice value (discount, overcharge). The customer owes less. No goods move.' },
  sales_dn: { route: 'sales-debit-notes', label: 'Sales debit note', plural: 'Sales debit notes', vtype: 'sales_debit_note', side: 'sales', series: 'DN', numberLabel: 'Note no.', value: true, against: 'invoice', pull: ['invoice'], effect: 'Raises the invoice value (undercharge). The customer owes more. No goods move.' },
  sales_return: { route: 'sales-returns', label: 'Sales return', plural: 'Sales returns', vtype: 'credit_note', side: 'sales', series: 'SR', numberLabel: 'Credit note no.', goods: true, mustPull: true, against: 'invoice', pull: ['sales_rc', 'invoice'], effect: 'Goods come back into stock and the customer owes less.' },
  bill: { route: 'purchases', label: 'Purchase bill', plural: 'Purchase bills', vtype: 'purchase', side: 'purchase', numberLabel: 'Supplier’s bill no.', pull: ['grn', 'po'] },
  purchase_cn: { route: 'purchase-credit-notes', label: 'Purchase credit note', plural: 'Purchase credit notes', vtype: 'purchase_credit_note', side: 'purchase', series: 'PC', numberLabel: 'Note no.', value: true, against: 'bill', pull: ['bill'], effect: 'Raises the bill value (the supplier undercharged). We owe more. No goods move.' },
  purchase_dn: { route: 'purchase-debit-notes', label: 'Purchase debit note', plural: 'Purchase debit notes', vtype: 'debit_note', side: 'purchase', series: 'PD', numberLabel: 'Note no.', value: true, against: 'bill', pull: ['bill'], effect: 'Lowers the bill value (the supplier overcharged). We owe less. No goods move.' },
  purchase_return: { route: 'purchase-returns', label: 'Purchase return', plural: 'Purchase returns', vtype: 'debit_note', side: 'purchase', series: 'PR', numberLabel: 'Debit note no.', goods: true, mustPull: true, against: 'bill', pull: ['purchase_rc', 'bill'], effect: 'Goods leave stock and we owe the supplier less.' },
}
export const kindConfig = (kind) => DOC_KINDS[kind] || BILL_KINDS[kind]
export const GST_TYPES = {
  sales: { regular: 'Tax invoice', exempt: 'Bill of supply (no GST)', zero: 'Export or SEZ under LUT (no GST)' },
  purchase: { regular: 'Tax invoice', rcm: 'Reverse charge (we pay the GST)', exempt: 'No GST (exempt, unregistered or composition)' },
}
export const NOTE_REASONS = ['Goods returned', 'Rate difference', 'Discount after sale', 'Short or damaged supply', 'Wrong GST charged', 'Other']

export function billKindOf(j) {
  if (j.meta?.pos) return 'counter'
  const back = j.meta?.noteKind ? j.meta.noteKind === 'return' : !!j.meta?.items?.some((i) => i.qty)
  return { sales: 'invoice', purchase: 'bill', sales_debit_note: 'sales_dn', purchase_credit_note: 'purchase_cn', credit_note: back ? 'sales_return' : 'sales_cn', debit_note: back ? 'purchase_return' : 'purchase_dn' }[j.type] || null
}
// The lines of any invoice, bill or note, including ones not made on the document form.
export function voucherLines(books, j) {
  if (j.meta?.lines) return j.meta.lines
  const item = (id) => books.items.find((i) => i.id === id)
  const goods = (j.meta?.items || []).filter((i) => i.qty)
  if (goods.length) return goods.map((g, i) => ({ id: `i${i}`, itemId: g.itemId, desc: '', qty: Math.abs(g.qty), rate: g.rate, taxRate: item(g.itemId)?.rate || 0, taxable: Math.abs(g.amount) }))
  const accs = accountMap(books)
  return (j.meta?.gst?.lines || []).map((l, i) => ({ id: `g${i}`, itemId: '', accountId: l.accountId, desc: accs.get(l.accountId)?.name || '', qty: 1, rate: l.taxable, taxRate: l.rate, taxable: l.taxable }))
}

// ───────────────────────── open quantities ─────────────────────────
// How much of every source line has been used: Map `${sourceId}|${lineId}` → { qty, value, by }. It is worked out from
// live records, so cancelling a document, deleting a draft or reversing a voucher frees its quantity again.
export function taken(books, entityId, except = null) {
  const map = new Map()
  const add = (src, by, value = 0) => {
    if (!src?.id || !src.line) return
    const k = `${src.id}|${src.line}`
    const t = map.get(k) || { qty: 0, value: 0, by: [] }
    t.qty = r6(t.qty + by.qty); t.value += value; t.by.push(by); map.set(k, t)
  }
  for (const d of books.docs || []) if (d.entityId === entityId && d.id !== except && !DEAD.includes(d.status)) for (const l of d.lines || []) add(l.src, { id: d.id, kind: d.kind, number: d.number, date: d.date, qty: l.qty, type: 'doc' }, l.value || 0)
  for (const s of books.stockDocs || []) if (s.entityId === entityId && s.id !== except && !DEAD.includes(s.status)) for (const l of s.lines || []) add(l.src, { id: s.id, kind: s.kind, number: s.number, date: s.date, qty: Math.abs(l.qty), type: 'stock' })
  for (const j of books.journals) if (j.entityId === entityId && j.id !== except && !j.reversedById && !j.reversalOf && j.meta?.lines) for (const l of j.meta.lines) add(l.src, { id: j.id, kind: billKindOf(j), number: j.number || j.meta.gst?.invoiceNo || 'Draft', date: j.date, qty: l.qty, type: 'voucher' }, l.grnValue || 0)
  return map
}
// A return against goods not yet invoiced or billed needs no note afterwards.
const needsNext = (kind, l) => !(kind === 'sales_rc' && l.src?.kind === 'dispatch') && !(kind === 'purchase_rc' && l.src?.kind === 'grn')
export const openLines = (source, map) => source.lines.filter((l) => needsNext(source.kind, l)).map((l) => { const used = map.get(`${source.id}|${l.id}`)?.qty || 0; return { ...l, used, open: Math.max(0, r6(l.qty - used)) } })

// The status shown for a document: its stored status, or how far its lines have been used.
export function stageOf(doc, map, today) {
  const k = DOC_KINDS[doc.kind], base = DOC_STATUS[doc.status] || { label: doc.status, tone: 'neutral' }
  const stage = { key: doc.status, label: k.words?.[doc.status] || base.label, tone: base.tone }
  if (DEAD.includes(doc.status) || doc.status === 'closed' || !k.pull) return stage
  const lines = openLines(doc, map)
  if (lines.length && lines.every((l) => l.open <= 0)) return { key: 'done', label: k.done, tone: 'ok' }
  if (lines.some((l) => l.used > 0)) return { key: 'part', label: k.part, tone: 'warn' }
  if (doc.kind === 'estimate' && doc.validTill && doc.validTill < today && ['draft', 'sent'].includes(doc.status)) return { key: 'lapsed', label: 'Validity over', tone: 'warn' }
  return stage
}
// What was made from a document or voucher.
export function madeFrom(id, map) {
  const out = new Map()
  for (const [k, t] of map) if (k.startsWith(`${id}|`)) for (const b of t.by) out.set(b.id, b)
  return [...out.values()]
}
export function findSource(books, id) {
  const d = (books.docs || []).find((x) => x.id === id); if (d) return { id, kind: d.kind, number: d.number, date: d.date, partyId: d.partyId, lines: d.lines, inclusive: !!d.inclusive, doc: d }
  const s = (books.stockDocs || []).find((x) => x.id === id); if (s) return { id, kind: s.kind, number: s.number, date: s.date, partyId: s.partyId, lines: s.lines, inclusive: false, doc: s }
  const j = books.journals.find((x) => x.id === id); if (j) return { id, kind: billKindOf(j), number: j.meta?.gst?.invoiceNo || j.number || 'Draft', date: j.date, partyId: j.partyId, lines: voucherLines(books, j), inclusive: !!j.meta?.inclusive, journal: j }
  return null
}
// The invoice or bill a return line goes back to, directly or through a return challan.
export const originOf = (books, src) => (['invoice', 'bill'].includes(src?.kind) ? src.id : sourceLine(books, src)?.src?.id || null)
const sourceLine = (books, src) => (src ? findSource(books, src.id)?.lines.find((l) => l.id === src.line) : null)

// Documents `target` can be made from, each with its open lines (newest first).
export function sourcesFor(books, entityId, target, { partyId = '', except = null } = {}) {
  const cfg = kindConfig(target)
  const map = taken(books, entityId, except)
  const out = []
  const add = (id) => { const s = findSource(books, id); out.push({ ...s, label: kindConfig(s.kind)?.label || 'Returnable challan', lines: s.kind === 'rdc' ? openChallan(s.doc, map) : openLines(s, map) }) }
  for (const kind of cfg.pull || []) {
    if (DOC_KINDS[kind]) for (const d of books.docs || []) { if (d.entityId === entityId && d.kind === kind && DOC_KINDS[kind].ready.includes(d.status) && (!partyId || !d.partyId || d.partyId === partyId)) add(d.id) }
    else if (kind === 'rdc') for (const s of books.stockDocs || []) { if (s.entityId === entityId && s.kind === 'rdc' && s.status === 'posted' && (!partyId || s.partyId === partyId)) add(s.id) }
    else for (const j of books.journals) if (j.entityId === entityId && j.status === 'posted' && j.type === BILL_KINDS[kind].vtype && billKindOf(j) === kind && !j.reversedById && (!partyId || j.partyId === partyId)) add(j.id)
  }
  const goodsOnly = cfg.goods
  return out.map((s) => ({ ...s, lines: goodsOnly ? s.lines.filter((l) => l.itemId) : s.lines })).filter((s) => s.lines.some((l) => l.open > 0)).sort((a, b) => b.date.localeCompare(a.date))
}
// Lines of a returnable challan or transfer still out: sent, less received back, less invoiced or written off.
export function openChallan(s, map) {
  return s.lines.map((l) => {
    const back = (s.receipts || []).reduce((t, r) => t + r.lines.filter((x) => x.lineId === l.id).reduce((n, x) => n + x.qty, 0), 0)
    const sold = map?.get(`${s.id}|${l.id}`)?.qty || 0
    return { ...l, back, sold, open: Math.max(0, r6(l.qty - back - sold)) }
  })
}
// A form line copied from a source line.
export const pulledLine = (source, l, qty = l.open) => ({ itemId: l.itemId || '', accountId: l.accountId || '', desc: l.desc || '', qty, rate: l.rate || 0, discPct: l.discPct || 0, chargePct: l.chargePct || 0, taxRate: l.taxRate || 0, src: { kind: source.kind, id: source.id, line: l.id, number: source.number } })

// ───────────────────────── items and prices ─────────────────────────
export const subItems = (books, itemId) => books.items.filter((i) => i.parentId === itemId && i.active !== false)
export const isParent = (books, itemId) => books.items.some((i) => i.parentId === itemId)
// Items that can be bought, sold or moved: an item with sub items is only a heading for them.
export const tradeItems = (books, entityId) => { const parents = new Set(books.items.map((i) => i.parentId).filter(Boolean)); return books.items.filter((i) => i.entityId === entityId && i.active !== false && !parents.has(i.id)) }
export const brandsOf = (books, entityId) => [...new Set(books.items.filter((i) => i.entityId === entityId && i.brand).map((i) => i.brand))].sort()

// Price: the party's price list, else the default list, else the item's own price. Discount: by party.
// Charges (packing, handling…): by party and brand, else by brand.
export function priceFor(books, entityId, { side, itemId, partyId, date }) {
  const item = books.items.find((i) => i.id === itemId)
  if (!item) return { rate: 0, discPct: 0, chargePct: 0, from: '' }
  const party = partyId ? accountMap(books).get(partyId) : null
  const lists = (books.priceLists || []).filter((l) => l.entityId === entityId && l.side === side && l.active !== false && (!l.from || l.from <= date) && (!l.to || l.to >= date) && l.rates[itemId] != null)
  const list = lists.find((l) => l.id === party?.priceListId) || lists.find((l) => l.isDefault)
  const rules = (books.priceRules || []).filter((r) => r.entityId === entityId && r.side === side)
  const disc = rules.find((r) => r.type === 'party' && r.partyId === partyId)
  const charge = item.brand ? rules.find((r) => r.type === 'party_brand' && r.partyId === partyId && r.brand === item.brand) || rules.find((r) => r.type === 'brand' && r.brand === item.brand) : null
  return { rate: list ? list.rates[itemId] : side === 'sales' ? item.price || 0 : item.cost || 0, discPct: disc?.pct || 0, chargePct: charge?.pct || 0, from: list ? list.name : 'Item price' }
}

// ───────────────────────── checks ─────────────────────────
// Last day for GST credit on a bill, or for reducing GST with a credit note: 30 November after the year ends.
export const gstCutoff = (date) => `${fyOf(date).startYear + 1}-11-30`
// Micro and small manufacturers and service providers must be paid within 45 days if agreed in writing, otherwise 15.
export function msmeDue(party, date) {
  const m = party?.msme
  if (!m || !['micro', 'small'].includes(m.size) || m.activity === 'trader') return null
  const days = m.agreement ? Math.min(45, party.creditDays ?? 45) : 15
  return { days, due: addDays(date, days) }
}
const sameFy = (a, b) => fyOf(a).id === fyOf(b).id
const ofKind = (books, entityId, kind, except) => books.journals.filter((j) => j.entityId === entityId && j.id !== except && !j.reversalOf && billKindOf(j) === kind)
const numberOf = (j) => j.meta?.gst?.invoiceNo || j.ref || ''

// Continues the series already in use this year, or last year's series restarted, or a standard one.
export function nextBillNo(books, entityId, kind, date) {
  const k = BILL_KINDS[kind]
  if (!k.series) return ''
  const fy = fyOf(date), old = prevFy(fy)
  const last = (year) => ofKind(books, entityId, kind).filter((j) => !j.meta?.ecom && fyOf(j.date).id === year.id).map((j) => /^(.*?)(\d+)$/.exec(numberOf(j))).filter(Boolean).sort((a, b) => Number(b[2]) - Number(a[2]))[0]
  const now = last(fy)
  if (now) return now[1] + String(Number(now[2]) + 1).padStart(now[2].length, '0')
  const was = last(old)
  if (was?.[1].includes(old.short)) return was[1].replace(old.short, fy.short) + '1'.padStart(was[2].length, '0')
  return `${k.series}/${fy.short}/001`
}

const usedLine = (l) => l.itemId || l.accountId || (l.desc || '').trim() || num(l.rate) > 0
// Checks shared by every document: quantities, items, and not using more than is open on the source.
function lineProblems(books, entityId, kind, f, except) {
  const k = kindConfig(kind), errors = []
  const lines = (f.lines || []).filter(usedLine)
  if (!lines.length) return ['Add at least one line']
  const map = taken(books, entityId, except)
  const seen = new Set()
  lines.forEach((l, i) => {
    const n = `Line ${i + 1}`
    const item = l.itemId ? books.items.find((x) => x.id === l.itemId && x.entityId === entityId) : null
    if (l.itemId && !item) errors.push(`${n}: that item is not in these books`)
    else if (item?.active === false && !l.src) errors.push(`${n}: ${item.name} is no longer used`)
    else if (item && isParent(books, item.id)) errors.push(`${n}: choose a sub item of ${item.name}`)
    if (k.goods && !item) errors.push(`${n}: choose a stock item`)
    if (!(num(l.qty) > 0)) errors.push(`${n}: enter the quantity`)
    if (num(l.rate) < 0 || num(l.discPct) < 0 || num(l.discPct) > 100 || num(l.chargePct) < 0) errors.push(`${n}: check the rate, discount and charges`)
    if (!l.src) { if (k.mustPull) errors.push(`${n}: pull it from the ${k.vtype ? `${k.against} or return challan` : k.side === 'sales' ? 'invoice or dispatch' : 'bill or goods receipt'} it belongs to`); return }
    const key = `${l.src.id}|${l.src.line}`
    const source = findSource(books, l.src.id), from = source?.lines.find((x) => x.id === l.src.line)
    if (!from) { errors.push(`${n}: the document it came from is no longer there`); return }
    if (source.doc && DEAD.includes(source.doc.status)) errors.push(`${n}: ${source.number} was cancelled`)
    if (source.partyId && f.partyId && source.partyId !== f.partyId) errors.push(`${n}: ${source.number} belongs to someone else`)
    if (from.itemId && from.itemId !== l.itemId) errors.push(`${n}: the item must match ${source.number}`)
    if (seen.has(key)) errors.push(`${n}: this line of ${source.number} is already on the document`)
    seen.add(key)
    if (k.value) return
    const open = source.kind === 'rdc' ? openChallan(source.doc, map).find((x) => x.id === from.id).open : Math.max(0, r6(from.qty - (map.get(key)?.qty || 0)))
    if (num(l.qty) > open + 1e-6) errors.push(`${n}: only ${open} left on ${source.number}`)
    if (f.date && source.date > f.date && ['dispatch', 'sales_rc', 'purchase_rc'].includes(source.kind)) errors.push(`${n}: the date cannot be before ${source.number} (${fmtDate(source.date)})`)
  })
  return errors
}
export function docProblems(books, entityId, kind, f, { except = null } = {}) {
  const k = DOC_KINDS[kind], errors = []
  if (!k.noParty && !books.accounts.some((a) => a.id === f.partyId && a.entityId === entityId)) errors.push(`Choose the ${k.side === 'sales' ? 'customer' : 'supplier'}`)
  if (!f.date) errors.push('Enter the date')
  return [...errors, ...lineProblems(books, entityId, kind, f, except)]
}

// Everything to check before an invoice, bill or note is saved. Errors stop it; warnings are shown.
export function billProblems(books, entityId, kind, f, { except = null } = {}) {
  const k = BILL_KINDS[kind], errors = [], warnings = []
  const accs = accountMap(books), party = accs.get(f.partyId)
  const sales = k.side === 'sales'
  if (!party || party.entityId !== entityId) errors.push(`Choose the ${sales ? 'customer' : 'supplier'}`)
  if (!f.date) errors.push('Enter the date')
  errors.push(...lineProblems(books, entityId, kind, f, except))
  if (!party || !f.date) return { errors, warnings }

  const noTax = ['exempt', 'zero'].includes(f.gstType)
  const opts = { inclusive: !!f.inclusive }
  const lines = f.lines.filter(usedLine).map((l) => ({ l, item: books.items.find((i) => i.id === l.itemId), c: calcLine({ ...l, taxRate: noTax ? 0 : l.taxRate }, opts) }))
  lines.forEach(({ l }, i) => { if (!l.itemId && accs.get(lineLedger(books, entityId, k, l, noTax ? 0 : num(l.taxRate)))?.entityId !== entityId) errors.push(`Line ${i + 1}: choose an item or a ledger`) })
  const taxable = lines.reduce((t, x) => t + x.c.taxable, 0), tax = lines.reduce((t, x) => t + x.c.tax, 0)
  if (!taxable) errors.push('The total is zero')

  // number
  const no = (f.invoiceNo || '').trim()
  if (!no) errors.push(`Enter the ${k.numberLabel.toLowerCase().replace('no.', 'number')}`)
  else if (kind === 'bill') {
    const dup = ofKind(books, entityId, kind, except).find((j) => !j.reversedById && j.partyId === party.id && sameFy(j.meta?.billDate || j.date, f.refDate || f.date) && numberOf(j).toLowerCase() === no.toLowerCase())
    if (dup) errors.push(`${party.name}’s bill ${no} is already entered (${dup.number || 'draft'})`)
  } else {
    if (!/^[A-Za-z0-9/-]{1,16}$/.test(no)) errors.push('A GST document number can have up to 16 letters, digits, - and /')
    const dup = books.journals.find((j) => j.entityId === entityId && j.id !== except && !j.reversalOf && j.type === k.vtype && sameFy(j.date, f.date) && numberOf(j).toLowerCase() === no.toLowerCase())
    if (dup) errors.push(`${no} is already used this year`)
  }

  // GST
  if (!sales && tax && f.gstType !== 'rcm' && !party.gstin) errors.push(`${party.name} has no GSTIN, so cannot charge GST. Choose “No GST” or “Reverse charge”`)
  if (kind === 'bill') {
    if (f.refDate && f.refDate > f.date) errors.push('The bill date cannot be after the entry date')
    if (tax && f.itc !== false && f.date > gstCutoff(f.refDate || f.date)) errors.push(`The last date to claim GST credit on this bill was ${fmtDate(gstCutoff(f.refDate || f.date))}. Turn off “Claim GST credit”`)
  }
  if (sales && f.gstType === 'zero' && !['96', '97'].includes(f.placeOfSupply || party.stateCode)) warnings.push('Zero-rated sales are only for exports and supplies to an SEZ')

  // the invoice a note belongs to
  if (k.against) {
    const orig = books.journals.find((j) => j.id === f.against)
    if (!orig || orig.status !== 'posted' || orig.partyId !== party.id || billKindOf(orig) !== k.against) errors.push(`Choose the original ${k.against}`)
    else {
      if (orig.date > f.date) errors.push(`The note cannot be dated before ${numberOf(orig) || orig.number}`)
      if (k.goods && lines.some(({ l }) => l.src && originOf(books, l.src) !== orig.id)) errors.push(`Every line must belong to ${numberOf(orig) || orig.number}. Make a separate note for each ${k.against}`)
      if (['credit_note', 'debit_note'].includes(k.vtype)) {
        const already = books.journals.filter((j) => j.entityId === entityId && j.id !== except && j.type === k.vtype && j.meta?.against === orig.id && !j.reversedById).reduce((t, j) => t + j.meta.gst.taxable, 0)
        const room = orig.meta.gst.taxable - already
        if (taxable > room) errors.push(`Only ${inrP(room)} of ${numberOf(orig) || orig.number} is left to reduce (before GST)`)
        if (sales && tax && f.date > gstCutoff(orig.date)) errors.push(`GST on ${numberOf(orig)} could be reduced only until ${fmtDate(gstCutoff(orig.date))}. Set GST to 0% for a note without GST`)
      }
    }
  }

  // warnings
  if (kind === 'invoice' && party.creditLimit) {
    const owed = openItems(books, entityId, { asOf: f.date, kind: 'receivable', partyId: party.id })[0]?.net || 0
    const over = owed + taxable + tax - party.creditLimit
    if (over > 0) warnings.push(`${party.name} will be ${inrP(over)} over its credit limit of ${inrP(party.creditLimit)}`)
  }
  if (kind === 'invoice') for (const { l, item, c } of lines) if (item?.minRate && c.taxable / num(l.qty) < item.minRate) warnings.push(`${item.name}: below the minimum price of ${inrP(item.minRate)}`)
  if (kind === 'invoice' && taxable + tax > 5000000 && lines.some((x) => x.item)) warnings.push('Goods above ₹50,000 usually need an e-way bill (Compliance → GST)')
  if (kind === 'bill') {
    for (const m of matchBill(books, f)) if (!m.ok) warnings.push(`${m.name}: ${m.note}`)
    const due = msmeDue(party, f.refDate || f.date)
    if (due) warnings.push(`${party.name} is a ${party.msme.size} enterprise: pay by ${fmtDate(due.due)} (${due.days}-day MSME limit)`)
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] }
}

// Three-way check of a bill: ordered (PO), received (GRN) and billed.
export function matchBill(books, f) {
  return (f.lines || []).filter((l) => l.itemId && num(l.qty) > 0).map((l) => {
    const grn = l.src?.kind === 'grn' ? sourceLine(books, l.src) : null
    const poSrc = l.src?.kind === 'po' ? l.src : grn?.src?.kind === 'po' ? grn.src : null
    const po = poSrc ? sourceLine(books, poSrc) : null
    const net = (x, inclusive) => Math.round(calcLine({ ...x, qty: 1 }, { inclusive }).taxable)
    const billed = net(l, !!f.inclusive)
    const ordered = po ? net(po, findSource(books, poSrc.id).inclusive) : null
    const notes = []
    if (ordered != null && Math.abs(billed - ordered) > Math.max(1, ordered * 0.005)) notes.push(`billed at ${inrP(billed)}, ordered at ${inrP(ordered)}`)
    if (l.src?.kind === 'po') notes.push('no goods receipt note')
    return { name: books.items.find((i) => i.id === l.itemId)?.name || 'Item', ordered: po ? { qty: po.qty, rate: ordered } : null, received: grn ? grn.qty : null, billed: { qty: num(l.qty), rate: billed }, ok: !notes.length, note: notes.join('; ') }
  })
}

// ───────────────────────── form → voucher ─────────────────────────
const tidy = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== 0 && v !== false))
// Gives each line an id that stays the same when the document is edited.
export function withIds(lines) {
  let n = Math.max(0, ...lines.map((l) => Number(/^L(\d+)$/.exec(l.id || '')?.[1]) || 0))
  return lines.map((l) => ({ ...l, id: l.id || `L${++n}` }))
}
// Share of a GRN line's value that belongs to this quantity; the last part takes the remainder, so no paise are lost.
function grnShare(books, map, l) {
  const g = sourceLine(books, l.src); if (!g) return 0
  const t = map.get(`${l.src.id}|${l.src.line}`) || { qty: 0, value: 0 }
  return t.qty + num(l.qty) >= g.qty - 1e-6 ? (g.value || 0) - t.value : Math.round(((g.value || 0) * num(l.qty)) / g.qty)
}
export function docLines(books, entityId, kind, f, { except = null } = {}) {
  const map = taken(books, entityId, except)
  const opts = { inclusive: !!f.inclusive }
  return withIds(f.lines.filter(usedLine)).map((l) => tidy({
    id: l.id, itemId: l.itemId, desc: (l.desc || '').trim(), qty: num(l.qty), rate: Math.round(num(l.rate)), discPct: num(l.discPct), chargePct: num(l.chargePct), taxRate: num(l.taxRate), rejQty: kind === 'grn' ? num(l.rejQty) : 0,
    src: l.src ? { kind: l.src.kind, id: l.src.id, line: l.src.line } : null,
    value: kind === 'grn' ? calcLine(l, opts).taxable : kind === 'purchase_rc' && l.src?.kind === 'grn' ? grnShare(books, map, l) : 0,
  }))
}
// Items post to the sales or purchase ledger for their GST rate. Other lines use the ledger chosen; a sales line
// without one uses the sales ledger too.
const lineLedger = (books, entityId, k, l, taxRate) => (l.itemId || (k.side === 'sales' && !l.accountId) ? tradeAccount(books, entityId, k.side, taxRate)?.id : l.accountId)
const PLACES = { dispatch: PLACE.out, rdc: PLACE.rdc, sales_rc: PLACE.ret, purchase_rc: PLACE.pret }
// Returns { type, form } for buildVoucher.
export function billInput(books, entityId, kind, f, { except = null } = {}) {
  const k = BILL_KINDS[kind] || fail('VALIDATION', 'Unknown document type')
  const noTax = ['exempt', 'zero'].includes(f.gstType)
  const map = taken(books, entityId, except)
  const lines = withIds(f.lines.filter(usedLine)).map((l) => {
    const taxRate = noTax ? 0 : num(l.taxRate), qty = num(l.qty)
    const { taxable } = calcLine({ ...l, taxRate }, { inclusive: !!f.inclusive })
    const onGrn = kind === 'bill' && l.itemId && l.src?.kind === 'grn'
    return { l, taxRate, qty, taxable, grnValue: onGrn ? grnShare(books, map, l) : 0, onGrn }
  })
  const form = {
    date: f.date, partyId: f.partyId, invoiceNo: (f.invoiceNo || '').trim(), narration: (f.remarks || '').trim(), placeOfSupply: f.placeOfSupply || '', costCentre: f.costCentre || '', attachments: f.attachments || [],
    zeroRated: k.side === 'sales' && f.gstType === 'zero', rcm: k.side === 'purchase' && f.gstType === 'rcm', itc: k.side !== 'purchase' || (f.itc !== false && f.gstType !== 'exempt'), roundOff: !!f.roundOff,
    lines: lines.map(({ l, taxRate, qty, taxable, grnValue, onGrn }) => ({
      accountId: lineLedger(books, entityId, k, l, taxRate), taxable, rate: taxRate,
      ...(!k.value && l.itemId ? { itemId: l.itemId, qty, ...(onGrn ? { grnQty: qty, grnValue } : {}), ...(PLACES[l.src?.kind] ? { places: [{ place: PLACES[l.src.kind](f.partyId), qty }] } : {}) } : {}),
      ...(k.value && k.side === 'purchase' && l.itemId && num(l.basis) > 0 ? { itemId: l.itemId, qty: 0, basis: num(l.basis) } : {}),
    })),
    meta: tidy({
      noteKind: k.value ? 'value' : k.goods ? 'return' : '', inclusive: !!f.inclusive, gstType: f.gstType === 'regular' ? '' : f.gstType, against: f.against, reason: f.reason, agentId: f.agentId,
      placeId: f.placeId && f.placeId !== mainPlace(entityId) ? f.placeId : '', billDate: kind === 'bill' && f.refDate && f.refDate !== f.date ? f.refDate : '', dueDate: f.dueDate, refNo: (f.refNo || '').trim(), shipTo: (f.shipTo || '').trim(), remarks: (f.remarks || '').trim(),
      lines: lines.map(({ l, taxRate, qty, taxable, grnValue }) => tidy({ id: l.id, itemId: l.itemId, accountId: l.itemId ? '' : l.accountId, desc: (l.desc || '').trim(), qty, rate: Math.round(num(l.rate)), discPct: num(l.discPct), chargePct: num(l.chargePct), taxRate, taxable, grnValue, basis: num(l.basis), src: l.src && !k.value ? { kind: l.src.kind, id: l.src.id, line: l.src.line } : null })),
    }),
  }
  return { type: k.vtype, form }
}
// The form for an existing draft.
export function billForm(j) {
  const g = j.meta.gst
  return { partyId: j.partyId, date: j.date, invoiceNo: g.invoiceNo, refDate: j.meta.billDate || j.date, refNo: j.meta.refNo || '', gstType: j.meta.gstType || (g.zeroRated ? 'zero' : g.rcm ? 'rcm' : 'regular'), itc: g.itc !== false, inclusive: !!j.meta.inclusive, roundOff: true, placeOfSupply: g.pos, agentId: j.meta.agentId || '', placeId: j.meta.placeId || mainPlace(j.entityId), dueDate: j.meta.dueDate || '', shipTo: j.meta.shipTo || '', remarks: j.meta.remarks || '', against: j.meta.against || '', reason: j.meta.reason || '', costCentre: j.costCentre || '', lines: j.meta.lines || [] }
}

// ───────────────────────── agents ─────────────────────────
// Commission earned on posted invoices (or bills) less notes. A voucher counts as settled once it is in a commission
// entry that still exists and has not been reversed.
export function commissionRows(books, entityId, { side, from, to }) {
  const rates = (books.commissionRates || []).filter((r) => r.entityId === entityId && r.side === side)
  const rateFor = (agentId, brand) => (rates.find((r) => r.agentId === agentId && r.brand && r.brand === brand) || rates.find((r) => r.agentId === agentId && !r.brand))?.pct || 0
  const live = new Set(books.journals.filter((j) => j.entityId === entityId && !j.reversedById).map((j) => j.id))
  const settled = new Set((books.commissionRuns || []).filter((r) => r.entityId === entityId && live.has(r.journalId)).flatMap((r) => r.vouchers))
  const byAgent = new Map((books.agents || []).filter((a) => a.entityId === entityId && a.sides.includes(side)).map((a) => [a.id, { agent: a, base: 0, commission: 0, rows: [] }]))
  for (const j of books.journals) {
    const row = byAgent.get(j.meta?.agentId)
    if (!row || j.entityId !== entityId || j.status !== 'posted' || j.reversedById || j.date < from || j.date > to || !REGISTER_TYPES[side].includes(j.type)) continue
    const sign = ['credit_note', 'debit_note'].includes(j.type) ? -1 : 1
    let base = 0, commission = 0
    for (const l of j.meta.lines || []) { const brand = books.items.find((i) => i.id === l.itemId)?.brand; base += l.taxable || 0; commission += Math.round(((l.taxable || 0) * rateFor(row.agent.id, brand)) / 100) }
    const done = settled.has(j.id)
    row.rows.push({ j, base: sign * base, commission: sign * commission, settled: done })
    if (!done) { row.base += sign * base; row.commission += sign * commission }
  }
  return [...byAgent.values()]
}
