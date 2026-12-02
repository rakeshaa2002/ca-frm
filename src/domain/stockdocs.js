// Stock documents: adjustments, issues, receipts, transfers, returnable challans, job work and production.
// Posted ones become stock events (stock.js). `check: true` means it can change profit, so a second person approves it;
// the others only move goods between places. GST job-work limits are demo rules: check current law.
import { DEAD } from './trade.js'
import { taken, openChallan, isParent, findSource } from './erp.js'
import { runStock, mainPlace, locationsOf, placeKind, PLACE } from './stock.js'
import { addDays, addMonths, diffDays, fmtDate } from '../lib/dates.js'

const r6 = (n) => Math.round(n * 1e6) / 1e6
const num = (v) => Number(v) || 0

export const STOCK_KINDS = {
  adjust: { route: 'stock-adjustments', label: 'Stock adjustment', plural: 'Stock adjustments', series: 'ADJ', check: true },
  issue: { route: 'material-issues', label: 'Material issue', plural: 'Material issues', series: 'MIS', check: true },
  receipt: { route: 'material-receipts', label: 'Material receipt', plural: 'Material receipts', series: 'MRC', check: true },
  rdc: { route: 'returnable-challans', label: 'Returnable delivery challan', plural: 'Returnable delivery challans', series: 'RDC', party: true, returns: true },
  transfer: { route: 'transfers', label: 'Stock transfer', plural: 'Stock transfers', series: 'STN', toPlace: true, returns: true },
  jw_out: { route: 'jobwork-out', label: 'Job work challan', plural: 'Job work challans', series: 'JWC', party: true },
  jw_in: { route: 'jobwork-receipts', label: 'Job work receipt', plural: 'Job work receipts', series: 'JWR', party: true, check: true },
  jwi_in: { route: 'jobwork-in', label: 'Material received for job work', plural: 'Material received for job work', series: 'JIR', party: true, theirs: true },
  jwi_out: { route: 'jobwork-in-returns', label: 'Job work goods returned', plural: 'Job work goods returned', series: 'JID', party: true, theirs: true },
  floor_request: { route: 'floor-requests', label: 'Issue request', plural: 'Issue requests', series: 'FRQ', noMove: true },
  floor_issue: { route: 'floor-issues', label: 'Material issue to floor', plural: 'Material issues to floor', series: 'FIS', toPlace: true, pull: 'floor_request' },
  floor_return: { route: 'floor-receipts', label: 'Material received from floor', plural: 'Materials received from floor', series: 'FRT', toPlace: true },
  assemble: { route: 'assembling', label: 'Production', plural: 'Production', series: 'ASM', check: true },
  disassemble: { route: 'disassembling', label: 'Disassembly', plural: 'Disassembly', series: 'DSM', check: true },
}
export const STOCK_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' }, submitted: { label: 'Waiting for approval', tone: 'violet' },
  posted: { label: 'Done', tone: 'ok' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
}
export const ADJUST_REASONS = ['Physical count', 'Damaged', 'Expired', 'Lost or stolen']
export const ISSUE_PURPOSES = ['Own use', 'Repairs and maintenance', 'Capital work', 'Free samples or gifts', 'Personal use by the owner', 'Other']
export const RECEIPT_REASONS = ['Returned from use', 'Free goods from a supplier', 'Found in stock', 'Other']
export const RDC_PURPOSES = ['Repair', 'Sale on approval', 'Testing or inspection', 'Crates and packing material', 'Exhibition', 'Other']
// Credit on goods lost, destroyed, written off, given free or used personally is blocked (section 17(5)(g) and (h)).
export const BLOCKS_ITC = ['Damaged', 'Expired', 'Lost or stolen', 'Free samples or gifts', 'Personal use by the owner']

// ───────────────────────── job work ─────────────────────────
// Inputs must be back within one year and capital goods within three (section 143), or the challan counts as a supply.
export const jobWorkDue = (doc) => addDays(addMonths(doc.date, doc.goodsType === 'capital' ? 36 : 12), -1)
// Job work challan lines still with the worker: sent, less used, less returned unused.
export function jobWorkLines(books, entityId, { partyId = '', except = null } = {}) {
  const used = new Map()
  for (const s of books.stockDocs || []) {
    if (s.entityId !== entityId || s.kind !== 'jw_in' || s.id === except || DEAD.includes(s.status)) continue
    for (const [list, key] of [[s.uses, 'used'], [s.returned, 'returned']]) for (const l of list || []) { const k = `${l.challanId}|${l.lineId}`; const u = used.get(k) || { used: 0, returned: 0 }; u[key] = r6(u[key] + l.qty); used.set(k, u) }
  }
  return (books.stockDocs || []).filter((s) => s.entityId === entityId && s.kind === 'jw_out' && s.status === 'posted' && (!partyId || s.partyId === partyId))
    .flatMap((s) => s.lines.map((l) => { const u = used.get(`${s.id}|${l.id}`) || { used: 0, returned: 0 }; return { doc: s, line: l, ...u, open: Math.max(0, r6(l.qty - u.used - u.returned)), due: jobWorkDue(s) } }))
    .sort((a, b) => a.doc.date.localeCompare(b.doc.date))
}
// ITC-04 working for a period: goods sent out and goods that came back or were used.
export function itc04(books, entityId, { from, to }) {
  const inside = (s) => s.entityId === entityId && s.status === 'posted' && s.date >= from && s.date <= to
  const docs = books.stockDocs || []
  return { sent: docs.filter((s) => s.kind === 'jw_out' && inside(s)).flatMap((s) => s.lines.map((l) => ({ doc: s, line: l }))), back: docs.filter((s) => s.kind === 'jw_in' && inside(s)).flatMap((s) => [...(s.uses || []).map((l) => ({ doc: s, line: l, how: 'Used in the goods made' })), ...(s.returned || []).map((l) => ({ doc: s, line: l, how: 'Returned unused' }))]) }
}
// Customers' goods we hold for job work. They are not our stock, so they are only counted here.
export function heldForCustomers(books, entityId, { partyId = '', except = null } = {}) {
  const map = taken(books, entityId, except)
  return (books.stockDocs || []).filter((s) => s.entityId === entityId && s.kind === 'jwi_in' && s.status === 'posted' && (!partyId || s.partyId === partyId))
    .flatMap((s) => s.lines.map((l) => { const back = map.get(`${s.id}|${l.id}`)?.qty || 0; return { doc: s, line: l, back, open: Math.max(0, r6(l.qty - back)), due: jobWorkDue(s) } }))
}

// ───────────────────────── production ─────────────────────────
export const activeBom = (books, entityId, itemId) => (books.boms || []).find((b) => b.entityId === entityId && b.itemId === itemId && b.active !== false)
// Materials, conversion cost and by-products for making `qty`, including normal wastage.
export function bomNeeds(bom, qty) {
  const f = num(qty) / bom.qty
  return {
    uses: bom.lines.map((l) => ({ itemId: l.itemId, qty: Math.round(l.qty * f * (1 + num(l.wastage) / 100) * 1000) / 1000 })),
    charges: Math.round((bom.charges || 0) * f),
    byProducts: (bom.byProducts || []).map((l) => ({ itemId: l.itemId, qty: Math.round(l.qty * f * 1000) / 1000, rate: l.rate || 0 })),
  }
}
// Expected cost at today's averages. The exact cost is worked out when the document is posted.
export function productionCost(books, entityId, date, { uses = [], charges = 0, byProducts = [], qty = 0 }) {
  const state = runStock(books, entityId, date)
  const unit = (id) => { const s = state.get(id); return s ? (s.qty > 0 ? s.value / s.qty : s.last) : 0 }
  const materials = uses.reduce((t, l) => t + Math.round(unit(l.itemId) * num(l.qty)), 0)
  const recovered = byProducts.reduce((t, l) => t + Math.round(num(l.rate) * num(l.qty)), 0)
  const total = Math.max(0, materials + charges - recovered)
  return { materials, charges, recovered, total, perUnit: num(qty) > 0 ? Math.round(total / num(qty)) : 0, unit }
}

// ───────────────────────── checks ─────────────────────────
export function stockDocProblems(books, entityId, kind, f, { except = null } = {}) {
  const k = STOCK_KINDS[kind], errors = []
  const item = (id) => books.items.find((i) => i.id === id && i.entityId === entityId)
  const places = new Set(locationsOf(books, entityId).map((l) => l.id))
  const base = f.placeId || mainPlace(entityId)
  if (!f.date) errors.push('Enter the date')
  if (k.party && !books.accounts.some((a) => a.id === f.partyId && a.entityId === entityId)) errors.push(kind.startsWith('jwi') ? 'Choose the customer' : kind.startsWith('jw') ? 'Choose the job worker' : 'Choose who has the goods')
  // a transit shortage is written off from the place the goods were lost in
  if (!k.theirs && !places.has(base) && !(kind === 'adjust' && placeKind(base) === 'transit')) errors.push('Choose the location')
  if (k.toPlace && (!places.has(f.toPlaceId) || f.toPlaceId === base)) errors.push('Choose a different location to move the goods to')
  if (kind === 'transfer') {
    const reg = (id) => locationsOf(books, entityId).find((l) => l.id === id)?.gstin || ''
    const own = books.settings[entityId]?.gstin || ''
    if ((reg(base) || own) !== (reg(f.toPlaceId) || own)) errors.push('These locations have different GSTINs, so moving goods between them is a taxable supply. Raise a tax invoice instead of a transfer')
  }
  if (kind.startsWith('floor') && !(books.teams || []).some((t) => t.id === f.teamId && t.entityId === entityId)) errors.push('Choose the production team')

  const check = (list, label, { zero = false } = {}) => (list || []).forEach((l, i) => {
    const n = `${label} ${i + 1}`
    if (k.theirs) { if (!(l.desc || '').trim()) errors.push(`${n}: describe the goods`) } else if (!item(l.itemId)) errors.push(`${n}: choose an item`)
    else if (isParent(books, l.itemId)) errors.push(`${n}: choose a sub item of ${item(l.itemId).name}`)
    if (!Number.isFinite(Number(l.qty)) || (zero ? !num(l.qty) : !(num(l.qty) > 0))) errors.push(`${n}: enter the quantity`)
    if (l.rate != null && num(l.rate) < 0) errors.push(`${n}: the rate cannot be negative`)
  })
  const lines = f.lines || []
  if (kind === 'assemble') {
    if (!item(f.itemId) || isParent(books, f.itemId)) errors.push('Choose what is being made')
    if (!(num(f.qty) > 0)) errors.push('Enter the quantity made')
    if (!(f.uses || []).length) errors.push('Add the materials used')
    if ((f.uses || []).some((l) => l.itemId === f.itemId)) errors.push('An item cannot be made from itself')
    if (num(f.charges) < 0) errors.push('Conversion cost cannot be negative')
    check(f.uses, 'Material'); check(f.byProducts, 'By-product')
  } else if (kind === 'disassemble') {
    if (!item(f.itemId) || isParent(books, f.itemId)) errors.push('Choose what is being taken apart')
    if (!(num(f.qty) > 0)) errors.push('Enter the quantity')
    if (!lines.length) errors.push('Add the parts that came out')
    if (lines.some((l) => l.itemId === f.itemId)) errors.push('The parts must be different from the item')
    check(lines, 'Part')
  } else if (kind === 'jw_in') {
    const uses = f.uses || [], returned = f.returned || []
    if (!uses.length && !returned.length) errors.push('Enter the quantity used or returned against at least one challan')
    if (uses.length && !lines.length) errors.push('Add the goods made from the material')
    if (!uses.length && lines.length) errors.push('Enter the material used to make these goods')
    if (!uses.length && num(f.charges)) errors.push('Job charges need goods made from the material')
    if (num(f.charges) < 0) errors.push('Job charges cannot be negative')
    check(lines, 'Goods made')
    const open = new Map(jobWorkLines(books, entityId, { partyId: f.partyId, except }).map((x) => [`${x.doc.id}|${x.line.id}`, x]))
    const total = new Map()
    for (const l of [...uses, ...returned]) { const key = `${l.challanId}|${l.lineId}`; total.set(key, r6((total.get(key) || 0) + num(l.qty))) }
    for (const [key, qty] of total) {
      const x = open.get(key)
      if (!x) errors.push('That challan is not open for this job worker')
      else if (qty > x.open + 1e-6) errors.push(`${x.doc.number}: only ${x.open} of ${item(x.line.itemId)?.name} is still with the job worker`)
      else if (f.date && x.doc.date > f.date) errors.push(`The date cannot be before ${x.doc.number} (${fmtDate(x.doc.date)})`)
    }
  } else {
    if (!lines.length) errors.push(kind === 'adjust' ? 'Enter at least one count that differs from the books' : 'Add at least one line')
    check(lines, 'Line', { zero: kind === 'adjust' })
  }
  if (kind === 'adjust' && !ADJUST_REASONS.includes(f.reason)) errors.push('Choose the reason')
  if (kind === 'adjust' && placeKind(base) === 'transit') {
    const t = (books.stockDocs || []).find((s) => PLACE.transit(s.id) === base && s.entityId === entityId && s.status === 'posted')
    const open = t ? outstandingLines(books, t, taken(books, entityId, except)) : []
    if (!t || lines.some((l) => { const x = open.find((o) => o.id === l.src?.line && l.src.id === t.id); return !x || x.itemId !== l.itemId || !(l.qty < 0) || -l.qty > x.open + 1e-6 })) errors.push('Only goods still in transit can be written off')
  }
  if (kind === 'issue') {
    if (!ISSUE_PURPOSES.includes(f.reason)) errors.push('Choose what it is for')
    const to = books.accounts.find((a) => a.id === f.chargeTo && a.entityId === entityId)
    if (!to || to.tags?.some((t) => ['stock', 'stock_issue'].includes(t))) errors.push('Choose the ledger to charge')
  }
  if (kind === 'receipt' && !RECEIPT_REASONS.includes(f.reason)) errors.push('Choose the reason')
  if (kind === 'rdc' && (!f.dueOn || f.dueOn < f.date)) errors.push('Enter the date the goods should come back')
  if (kind === 'rdc' && f.reason === 'Sale on approval' && f.dueOn > addMonths(f.date, 6)) errors.push('Goods sent on approval must be invoiced or returned within 6 months (section 31(7))')
  if (['floor_issue', 'jwi_out'].includes(kind)) {
    const map = taken(books, entityId, except)
    const sum = new Map()
    lines.forEach((l) => { if (l.src) { const key = `${l.src.id}|${l.src.line}`; sum.set(key, r6((sum.get(key) || 0) + num(l.qty))) } else if (kind === 'jwi_out') errors.push('Choose the receipt these goods came in on') })
    for (const [key, qty] of sum) {
      const [id, line] = key.split('|')
      const source = findSource(books, id), from = source?.lines.find((x) => x.id === line)
      if (!from || source.doc?.status !== 'posted') { errors.push('The document it came from is no longer open'); continue }
      if (kind === 'jwi_out' && source.partyId !== f.partyId) errors.push(`${source.number} belongs to another customer`)
      if (source.date > f.date) errors.push(`The date cannot be before ${source.number} (${fmtDate(source.date)})`)
      const open = r6(from.qty - (map.get(key)?.qty || 0))
      if (qty > open + 1e-6) errors.push(`${source.number}: only ${Math.max(0, open)} left`)
    }
  }
  return [...new Set(errors)]
}

// ───────────────────────── status shown ─────────────────────────
// Lines sent on a transfer or returnable challan that are still out.
export const outstandingLines = (books, doc, map = taken(books, doc.entityId)) => openChallan(doc, map)
export function stockStage(books, doc, today, map) {
  if (doc.status !== 'posted') return { key: doc.status, ...STOCK_STATUS[doc.status] }
  const late = (due) => (due < today ? { key: 'late', label: `Overdue by ${diffDays(today, due)} days`, tone: 'bad' } : null)
  if (doc.kind === 'transfer') {
    const open = outstandingLines(books, doc, map)
    if (open.every((l) => l.open <= 0)) return { key: 'done', label: open.some((l) => l.sold > 0) ? 'Received, shortage written off' : 'Received', tone: 'ok' }
    return open.some((l) => l.back > 0) ? { key: 'part', label: 'Part received', tone: 'warn' } : { key: 'transit', label: 'In transit', tone: 'info' }
  }
  if (doc.kind === 'rdc') {
    const open = outstandingLines(books, doc, map)
    if (open.every((l) => l.open <= 0)) return { key: 'done', label: open.some((l) => l.sold > 0) ? 'Returned or sold' : 'Returned', tone: 'ok' }
    return late(doc.dueOn) || (open.some((l) => l.open < l.qty) ? { key: 'part', label: 'Part returned', tone: 'warn' } : { key: 'out', label: 'Out', tone: 'info' })
  }
  if (doc.kind === 'jw_out' || doc.kind === 'jwi_in') {
    const rows = (doc.kind === 'jw_out' ? jobWorkLines(books, doc.entityId) : heldForCustomers(books, doc.entityId)).filter((x) => x.doc.id === doc.id)
    if (rows.every((x) => x.open <= 0)) return { key: 'done', label: 'Completed', tone: 'ok' }
    const mark = late(jobWorkDue(doc)); if (mark) return mark
    return rows.some((x) => x.open < x.line.qty) ? { key: 'part', label: 'Part returned', tone: 'warn' } : { key: 'out', label: doc.kind === 'jw_out' ? 'With job worker' : 'With us', tone: 'info' }
  }
  if (doc.kind === 'floor_request') {
    const used = (map || taken(books, doc.entityId))
    const open = doc.lines.map((l) => l.qty - (used.get(`${doc.id}|${l.id}`)?.qty || 0))
    if (open.every((q) => q <= 1e-6)) return { key: 'done', label: 'Issued', tone: 'ok' }
    return open.some((q, i) => q < doc.lines[i].qty) ? { key: 'part', label: 'Part issued', tone: 'warn' } : { key: 'open', label: 'Waiting for issue', tone: 'info' }
  }
  return { key: 'posted', ...STOCK_STATUS.posted }
}
// Why a posted document cannot be cancelled, or ''.
export function cancelBlock(books, doc) {
  if ((doc.receipts || []).length) return 'Some of the goods have already been received back'
  if (doc.kind === 'jw_out' && jobWorkLines(books, doc.entityId).some((x) => x.doc.id === doc.id && (x.used || x.returned))) return 'A job work receipt already uses this challan'
  if ([...taken(books, doc.entityId)].some(([k]) => k.startsWith(`${doc.id}|`))) return 'Another document was made from this one. Cancel that first'
  return ''
}
