// Stock quantities and weighted-average values. Every stock figure in the app comes from the one event list built
// here: posted vouchers, goods receipt / dispatch / return challans, stock documents and counter bills.
//
// A move takes a quantity from one place to another:
//   from: null  → the goods become ours (value comes in)
//   to: null    → the goods stop being ours (value goes out)
//   place → place → only the location changes, so no value moves
//
// Purchases enter stock on the goods receipt note (GRN). Until the bill arrives the same value is accrued as "goods
// received, not billed" (notBilledValue), so profit never depends on when the bill is entered. Sales leave stock when
// they are invoiced; between dispatch and invoice the goods sit in the place `out:<customer>`.
import { addDays } from '../lib/dates.js'

const r6 = (n) => Math.round(n * 1e6) / 1e6
export const qtyText = (n) => String(Math.round((n || 0) * 1000) / 1000)

// ───────────────────────── places ─────────────────────────
export const mainPlace = (entityId) => `${entityId}:main`
export const PLACE = {
  out: (partyId) => `out:${partyId}`, ret: (partyId) => `ret:${partyId}`, pret: (partyId) => `pret:${partyId}`,
  transit: (docId) => `transit:${docId}`, jw: (partyId) => `jw:${partyId}`, rdc: (partyId) => `rdc:${partyId}`, pos: (entityId) => `pos:${entityId}`,
}
export const PLACE_LABEL = {
  out: 'Dispatched, invoice pending', ret: 'Returned by customer, credit note pending', pret: 'Returned to supplier, debit note pending',
  transit: 'In transit between locations', jw: 'With job worker', rdc: 'Out on returnable challan', pos: 'Counter sales, day not closed',
}
export const LOCATION_TYPES = { store: 'Store / godown', branch: 'Branch', floor: 'Production floor' }
export function locationsOf(books, entityId) {
  const list = (books.locations || []).filter((l) => l.entityId === entityId)
  return list.some((l) => l.id === mainPlace(entityId)) ? list : [{ id: mainPlace(entityId), entityId, name: 'Main store', type: 'store', active: true }, ...list]
}
export const placeKind = (id) => { const k = String(id).slice(0, String(id).indexOf(':')); return PLACE_LABEL[k] ? k : 'own' }
export function placeName(books, entityId, id) {
  const own = locationsOf(books, entityId).find((l) => l.id === id)
  if (own) return own.name
  const kind = placeKind(id)
  if (kind === 'own') return 'Unknown location'
  const who = books.accounts.find((a) => a.id === id.slice(kind.length + 1))?.name
  return who ? `${PLACE_LABEL[kind]} (${who})` : PLACE_LABEL[kind]
}

// ───────────────────────── events ─────────────────────────
// rank orders events on the same day: goods in, then moves and production, then goods out
const IN = 0, WITHIN = 1, OUT = 2

function voucherEvent(j) {
  const undo = j.type === 'reversal'
  const kind = undo ? j.meta.reversalOfType : j.type
  const base = j.meta.placeId || mainPlace(j.entityId)
  const moves = []
  j.meta.items.forEach((it, i) => {
    // reversal journals store negated qty and amount; a reversal goes the other way at the original value
    const qty = Math.abs(it.qty || 0), amount = Math.abs(it.amount || 0)
    const key = `${undo ? j.reversalOf : j.id}:${i}`
    const push = (n, from, to, value) => { if (n > 0) { const id = `${key}:${moves.length}`; moves.push({ itemId: it.itemId, qty: r6(n), from: undo ? to : from, to: undo ? from : to, value, ...(undo ? { undoKey: id } : { key: id }) }) } }
    const adjust = (adj, basis) => { if (adj && basis) { const id = `${key}:${moves.length}`; moves.push({ itemId: it.itemId, qty: 0, adj: undo ? -adj : adj, basis, ...(undo ? { undoKey: id } : { key: id }) }) } }
    if (!qty) { adjust(kind === 'debit_note' ? -amount : amount, it.basis); return } // price change only
    if (kind === 'purchase') {
      const received = Math.min(qty, it.grnQty || 0), direct = r6(qty - received) // the received part is already in stock
      const directValue = received ? Math.round((amount * direct) / qty) : amount
      push(direct, null, base, directValue)
      if (received) adjust(amount - directValue - (it.grnValue || 0), received)
      return
    }
    const parts = [...(it.places || [])]
    const rest = r6(qty - parts.reduce((s, p) => s + p.qty, 0))
    if (rest > 0) parts.push({ place: base, qty: rest })
    for (const p of parts) {
      if (kind === 'sales') push(p.qty, p.place, null)
      else if (kind === 'credit_note') push(p.qty, null, p.place)
      else if (kind === 'debit_note') push(p.qty, p.place, null, Math.round((amount * p.qty) / qty)) // back at the price we paid
    }
  })
  const into = moves.some((m) => !m.from && m.to), away = moves.some((m) => m.from && !m.to)
  return { date: j.date, at: j.postedAt || 0, rank: into && !away ? IN : away ? OUT : WITHIN, kind, reversal: undo, ref: j.number, journalId: j.id, partyId: j.partyId, moves }
}

const MOVING_DOCS = ['grn', 'dispatch', 'sales_rc', 'purchase_rc']
function challanEvent(d) {
  const base = d.placeId || mainPlace(d.entityId)
  const moves = d.lines.filter((l) => l.itemId && l.qty > 0).map((l) => {
    const m = { itemId: l.itemId, qty: l.qty }
    if (d.kind === 'grn') return { ...m, from: null, to: base, value: l.value || 0 }
    if (d.kind === 'dispatch') return { ...m, from: base, to: PLACE.out(d.partyId) }
    if (d.kind === 'sales_rc') return { ...m, from: l.src?.kind === 'dispatch' ? PLACE.out(d.partyId) : PLACE.ret(d.partyId), to: base }
    // back to the supplier: not billed yet → out of stock now; already billed → out when the debit note is posted
    return l.src?.kind === 'grn' ? { ...m, from: base, to: null, value: l.value || 0 } : { ...m, from: base, to: PLACE.pret(d.partyId) }
  })
  return { date: d.date, at: d.confirmedAt || d.createdAt || 0, rank: d.kind === 'grn' ? IN : WITHIN, kind: d.kind, ref: d.number, docId: d.id, partyId: d.partyId, moves }
}

function stockDocEvents(s) {
  const base = s.placeId || mainPlace(s.entityId)
  const ev = (moves, more = {}) => ({ date: s.date, at: s.postedAt || 0, rank: WITHIN, kind: s.kind, ref: s.number, docId: s.id, partyId: s.partyId || null, note: s.remarks || '', moves, ...more })
  const go = (lines, from, to) => lines.filter((l) => l.qty > 0).map((l) => ({ itemId: l.itemId, qty: l.qty, from, to }))
  const lines = s.lines || [], uses = s.uses || []
  const lineItem = (id) => lines.find((l) => l.id === id)?.itemId
  switch (s.kind) {
    case 'adjust': return [ev(lines.map((l) => (l.qty > 0 ? { itemId: l.itemId, qty: l.qty, from: null, to: base } : { itemId: l.itemId, qty: -l.qty, from: base, to: null })))]
    case 'issue': return [ev(go(lines, base, null))]
    case 'receipt': return [ev(lines.map((l) => ({ itemId: l.itemId, qty: l.qty, from: null, to: base, ...(l.rate != null ? { value: Math.round(l.rate * l.qty) } : {}) })))]
    case 'transfer': return [ev(go(lines, base, PLACE.transit(s.id))), ...(s.receipts || []).map((r) => ev(r.lines.map((l) => ({ itemId: lineItem(l.lineId), qty: l.qty, from: PLACE.transit(s.id), to: s.toPlaceId })), { date: r.date, at: r.at, kind: 'transfer_in' }))]
    case 'rdc': return [ev(go(lines, base, PLACE.rdc(s.partyId))), ...(s.receipts || []).map((r) => ev(r.lines.map((l) => ({ itemId: lineItem(l.lineId), qty: l.qty, from: PLACE.rdc(s.partyId), to: base })), { date: r.date, at: r.at, kind: 'rdc_in' }))]
    case 'jw_out': return [ev(go(lines, base, PLACE.jw(s.partyId)))]
    case 'jw_in': return [ev([...go(uses, PLACE.jw(s.partyId), null), ...go(s.returned || [], PLACE.jw(s.partyId), base), ...lines.map((l) => ({ itemId: l.itemId, qty: l.qty, from: null, to: base, share: l.share || 1 }))], { extra: s.charges || 0 })]
    case 'floor_issue': case 'floor_return': return [ev(go(lines, base, s.toPlaceId))]
    case 'assemble': return [ev([...go(uses, base, null), ...(s.byProducts || []).map((l) => ({ itemId: l.itemId, qty: l.qty, from: null, to: s.toPlaceId || base, value: Math.round((l.rate || 0) * l.qty) })), { itemId: s.itemId, qty: s.qty, from: null, to: s.toPlaceId || base, share: 1 }], { extra: s.charges || 0 })]
    case 'disassemble': return [ev([{ itemId: s.itemId, qty: s.qty, from: base, to: null }, ...lines.map((l) => ({ itemId: l.itemId, qty: l.qty, from: null, to: s.toPlaceId || base, share: l.share || 1 }))])]
    default: return []
  }
}

export function stockEvents(books, entityId, to = '9999-12-31') {
  const out = []
  for (const j of books.journals) if (j.entityId === entityId && j.status === 'posted' && j.date <= to && j.meta?.items?.length) out.push(voucherEvent(j))
  for (const d of books.docs || []) if (d.entityId === entityId && d.status === 'confirmed' && MOVING_DOCS.includes(d.kind)) out.push(challanEvent(d))
  for (const s of books.stockDocs || []) if (s.entityId === entityId && s.status === 'posted') out.push(...stockDocEvents(s))
  for (const b of books.posBills || []) if (b.entityId === entityId && !b.cancelled) out.push({ date: b.date, at: b.at, rank: WITHIN, kind: 'pos', ref: b.number, billId: b.id, moves: b.lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, qty: l.qty, from: b.placeId || mainPlace(entityId), to: PLACE.pos(entityId) })) })
  return out.filter((e) => e.date <= to && e.moves.length).sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.at - b.at)
}

// ───────────────────────── valuation ─────────────────────────
// Runs every event up to `to` and returns one state per item: { item, qty, value, places }.
// onMove(event, move, state, value, dir) is called after each move; dir is 'in', 'out', 'move' or 'adj'.
export function runStock(books, entityId, to, onMove = () => {}) {
  const items = new Map()
  for (const it of books.items) {
    if (it.entityId !== entityId) continue
    const qty = it.opening?.qty || 0, value = it.opening?.value || 0
    items.set(it.id, { item: it, qty, value, last: qty ? value / qty : it.cost || 0, places: new Map(qty ? [[mainPlace(entityId), qty]] : []) })
  }
  const recorded = new Map() // value each voucher move really used, so a reversal can undo exactly that
  const avg = (s) => (s.qty > 0 ? s.value / s.qty : s.last)
  const put = (s, place, qty) => { if (place) s.places.set(place, r6((s.places.get(place) || 0) + qty)) }
  const keep = (m, value) => { if (m.key) recorded.set(m.key, value) }
  const given = (m) => (m.undoKey && recorded.has(m.undoKey) ? recorded.get(m.undoKey) : m.value)
  const takeIn = (ev, m, s, value) => {
    s.qty = r6(s.qty + m.qty); s.value += value; put(s, m.to, m.qty); keep(m, value)
    if (s.qty > 0) s.last = s.value / s.qty
    onMove(ev, m, s, value, 'in')
  }
  for (const ev of stockEvents(books, entityId, to)) {
    let pool = ev.extra || 0 // cost of what was used, plus conversion or job charges: shared among what was made
    const known = ev.moves.map((m) => [m, items.get(m.itemId)]).filter(([, s]) => s)
    for (const [m, s] of known) {
      if (m.adj != null || !m.from || m.to) continue
      const value = m.qty >= s.qty ? s.value : Math.min(s.value, given(m) ?? Math.round(avg(s) * m.qty))
      s.last = avg(s); s.qty = Math.max(0, r6(s.qty - m.qty)); s.value -= value; put(s, m.from, -m.qty); keep(m, value); pool += value
      onMove(ev, m, s, value, 'out')
    }
    for (const [m, s] of known) {
      if (m.adj != null || !m.from || !m.to) continue
      put(s, m.from, -m.qty); put(s, m.to, m.qty)
      onMove(ev, m, s, 0, 'move')
    }
    for (const [m, s] of known) {
      if (m.adj != null || m.from || m.share) continue
      const value = given(m) ?? Math.round(avg(s) * m.qty)
      takeIn(ev, m, s, value)
      pool -= value
    }
    const shared = known.filter(([m]) => m.share)
    const weight = shared.reduce((t, [m]) => t + m.share, 0)
    let left = Math.max(0, pool)
    shared.forEach(([m, s], i) => {
      const value = i === shared.length - 1 ? left : Math.min(left, Math.round((Math.max(0, pool) * m.share) / weight))
      left -= value
      takeIn(ev, m, s, value)
    })
    for (const [m, s] of known) {
      if (m.adj == null) continue
      // goods already sold keep their share of a price difference in the cost of sales
      const full = m.undoKey && recorded.has(m.undoKey) ? -recorded.get(m.undoKey) : Math.round(m.adj * Math.min(1, s.qty / m.basis))
      const value = s.qty > 0 ? Math.max(-s.value, full) : 0
      s.value += value; keep(m, value)
      if (s.qty > 0) s.last = s.value / s.qty
      onMove(ev, m, s, value, 'adj')
    }
  }
  return items
}

export function stockSummary(books, entityId, { from, to }) {
  const before = from ? runStock(books, entityId, addDays(from, -1)) : null
  const flow = new Map()
  const items = runStock(books, entityId, to, (ev, m, s, value, dir) => {
    if ((from && ev.date < from) || dir === 'move') return
    const f = flow.get(m.itemId) || { inQty: 0, inValue: 0, outQty: 0, outValue: 0 }
    if (dir === 'out') { f.outQty = r6(f.outQty + m.qty); f.outValue += value } else { f.inQty = r6(f.inQty + m.qty); f.inValue += value }
    flow.set(m.itemId, f)
  })
  const rows = [...items.values()].map((s) => {
    const o = before?.get(s.item.id)
    return { item: s.item, qty: s.qty, value: s.value, places: s.places, openQty: o ? o.qty : s.item.opening?.qty || 0, openValue: o ? o.value : s.item.opening?.value || 0, inQty: 0, inValue: 0, outQty: 0, outValue: 0, ...flow.get(s.item.id), avgCost: s.qty ? Math.round(s.value / s.qty) : 0, unitCost: Math.round(s.qty ? s.value / s.qty : s.last) }
  })
  return { rows, total: rows.reduce((t, r) => t + r.value, 0) }
}
export function stockValueAt(books, entityId, date) {
  let total = 0
  for (const s of runStock(books, entityId, date).values()) total += s.value
  return total
}
export const stockOnHand = (books, entityId, itemId, date) => runStock(books, entityId, date).get(itemId)?.qty || 0

// One item's movements with a running balance.
export function itemLedger(books, entityId, itemId, { to }) {
  const item = books.items.find((i) => i.id === itemId && i.entityId === entityId)
  if (!item) return null
  const rows = [{ date: item.opening?.date || '', kind: 'opening', ref: 'Opening', inQty: item.opening?.qty || 0, outQty: 0, value: item.opening?.value || 0, balQty: item.opening?.qty || 0, balValue: item.opening?.value || 0 }]
  const s = runStock(books, entityId, to, (ev, m, st, value, dir) => {
    if (m.itemId !== itemId) return
    rows.push({ date: ev.date, kind: ev.kind, reversal: !!ev.reversal, ref: ev.ref, journalId: ev.journalId, docId: ev.docId, note: ev.note, dir, inQty: dir === 'in' ? m.qty : 0, outQty: dir === 'out' ? m.qty : 0, moved: dir === 'move' ? m.qty : 0, from: m.from, to: m.to, value, balQty: st.qty, balValue: st.value })
  }).get(itemId)
  return { item, rows, qty: s.qty, value: s.value, places: s.places, avgCost: s.qty ? Math.round(s.value / s.qty) : 0 }
}

// Quantity of every item at each place (zero quantities left out).
export function stockByPlace(books, entityId, to) {
  return [...runStock(books, entityId, to).values()].map((s) => ({ item: s.item, qty: s.qty, value: s.value, places: new Map([...s.places].filter(([, q]) => Math.abs(q) > 1e-6)) }))
}
// What is physically in our own locations, whatever has been billed or invoiced.
export const ownQty = (places) => r6([...places].reduce((t, [id, q]) => t + (placeKind(id) === 'own' ? q : 0), 0))

// The first day on which any of these items would fall below zero at a place, or null. Call it after making a change
// inside a transaction: a shortage throws and the whole change is undone.
export function stockShortage(books, entityId, itemIds) {
  const watch = new Set(itemIds)
  const bal = new Map()
  for (const it of books.items) if (watch.has(it.id) && it.opening?.qty) bal.set(`${it.id}|${mainPlace(entityId)}`, it.opening.qty)
  const events = stockEvents(books, entityId)
  const touched = new Set()
  for (let i = 0; i < events.length; i++) {
    for (const m of events[i].moves) {
      if (!watch.has(m.itemId) || !m.qty) continue
      for (const [place, qty] of [[m.from, -m.qty], [m.to, m.qty]]) if (place) { const k = `${m.itemId}|${place}`; bal.set(k, r6((bal.get(k) || 0) + qty)); touched.add(k) }
    }
    if (events[i + 1]?.date === events[i].date) continue
    for (const k of touched) {
      const [itemId, place] = k.split('|')
      if (bal.get(k) < -1e-6 && placeKind(place) !== 'ret') return { item: books.items.find((x) => x.id === itemId), place, qty: bal.get(k), date: events[i].date } // `ret:` is below zero until the credit note
    }
    touched.clear()
  }
  return null
}

// Value of goods received on GRNs whose bills are not posted yet. Below zero = billed before the goods arrived.
export function notBilledValue(books, entityId, date) {
  let value = 0
  for (const d of books.docs || []) {
    if (d.entityId !== entityId || d.status !== 'confirmed' || d.date > date) continue
    if (d.kind === 'grn') for (const l of d.lines) value += l.value || 0
    else if (d.kind === 'purchase_rc') for (const l of d.lines) if (l.src?.kind === 'grn') value -= l.value || 0
  }
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date > date || !j.meta?.items) continue
    for (const it of j.meta.items) if (it.grnValue) value -= j.type === 'reversal' ? -it.grnValue : it.grnValue
  }
  return value
}
