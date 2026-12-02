// Inventory, job work and production of client books. Documents that can change profit (STOCK_KINDS[kind].check) need
// a second person; the others only move goods, so they are done as soon as they are saved.
import { fail } from '../../domain/errors.js'
import { requirePerm, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as S from '../../domain/stockdocs.js'
import { isParent, withIds, taken } from '../../domain/erp.js'
import { runStock, mainPlace, locationsOf, LOCATION_TYPES } from '../../domain/stock.js'
import { uid } from '../../lib/rng.js'
import { fyOf } from '../../lib/dates.js'
import { isGstin } from '../../lib/validate.js'
import { booksKit } from './booksKit.js'

export function stockApi(ctx) {
  const { tx, done, now } = ctx
  const { guard, openDate, needStock, noShortage, tellChecker, enterApproved } = booksKit(ctx)
  const text = (v) => String(v || '').trim()
  const q = (v) => Math.round((Number(v) || 0) * 1000) / 1000
  const mine = (list, id, entityId, what) => (list || []).find((x) => x.id === id && x.entityId === entityId) || fail('NOT_FOUND', `${what} not found`)
  const linkTo = (doc) => `/accounting/${doc.entityId}/${S.STOCK_KINDS[doc.kind].route}?open=${doc.id}`
  const label = (doc) => `${S.STOCK_KINDS[doc.kind].label} ${doc.number}`
  const done2 = (doc, summary, extra = {}) => done({ id: doc.id, status: doc.status, number: doc.number }, { target: { type: 'stock', id: doc.id, label: doc.number }, entityId: doc.entityId, summary: `${label(doc)} ${summary}`, ...extra })
  const itemsIn = (doc) => [...new Set([doc.itemId, ...['lines', 'uses', 'returned', 'byProducts'].flatMap((k) => (doc[k] || []).map((l) => l.itemId))].filter(Boolean))]
  const open = (d, u, entityId, what) => { requirePerm(u, 'accounting.create', what); guard(d, u, entityId); needStock(d, entityId) }
  const edit = (action, fn) => (actorId, entityId, ...rest) => tx(actorId, action, (d, u) => { open(d, u, entityId, 'change stock records'); return fn(d, u, entityId, ...rest) })

  // Keeps only the fields each kind uses, with quantities worked out from our own records, not the browser's.
  function clean(d, entityId, kind, f) {
    const b = d.books
    const place = f.placeId || mainPlace(entityId)
    const lines = withIds((f.lines || []).filter((l) => l.itemId || text(l.desc) || Number(l.qty) || (l.counted != null && l.counted !== '')))
    const out = { date: f.date, placeId: place, remarks: text(f.remarks) }
    const set = (o) => { for (const [k, v] of Object.entries(o)) if (v !== '' && v != null && v !== false) out[k] = v }
    const src = (l) => (l.src ? { src: { kind: l.src.kind, id: l.src.id, line: l.src.line } } : {})
    const plain = (l) => ({ id: l.id, itemId: l.itemId, qty: q(l.qty), ...src(l) })
    const part = (l) => ({ itemId: l.itemId, qty: q(l.qty) })
    set({ partyId: f.partyId, refNo: text(f.refNo), reason: f.reason, teamId: f.teamId, toPlaceId: f.toPlaceId, vehicle: text(f.vehicle) })
    if (kind === 'adjust') {
      const state = runStock(b, entityId, f.date || ctx.today())
      out.lines = lines.map((l) => {
        if (l.counted == null || l.counted === '') return plain(l)
        const book = q(state.get(l.itemId)?.places.get(place) || 0), counted = q(l.counted)
        if (counted < 0) fail('VALIDATION', 'A count cannot be below zero')
        return { id: l.id, itemId: l.itemId, book, counted, qty: q(counted - book) }
      }).filter((l) => l.qty)
    } else if (kind === 'receipt') out.lines = lines.map((l) => ({ ...plain(l), ...(l.rate !== '' && l.rate != null ? { rate: Math.round(Number(l.rate)) } : {}) }))
    else if (S.STOCK_KINDS[kind].theirs) out.lines = lines.map((l) => ({ id: l.id, desc: text(l.desc), unit: text(l.unit) || 'Nos', qty: q(l.qty), ...src(l) }))
    else if (kind === 'jw_in') {
      const at = new Map(S.jobWorkLines(b, entityId).map((x) => [`${x.doc.id}|${x.line.id}`, x.line.itemId]))
      const used = (list) => (list || []).filter((l) => Number(l.qty)).map((l) => ({ challanId: l.challanId, lineId: l.lineId, itemId: at.get(`${l.challanId}|${l.lineId}`) || '', qty: q(l.qty) }))
      out.uses = used(f.uses); out.returned = used(f.returned); set({ charges: Math.round(Number(f.charges) || 0) })
      // cost of the material and the job charges is shared by usual cost
      out.lines = lines.map((l) => { const it = b.items.find((i) => i.id === l.itemId); return { ...plain(l), share: Math.max(1, Math.round(q(l.qty) * (it?.cost || it?.price || 100))) } })
    } else if (kind === 'assemble') {
      out.itemId = f.itemId; out.qty = q(f.qty); set({ bomId: f.bomId, charges: Math.round(Number(f.charges) || 0) })
      out.uses = (f.uses || []).filter((l) => l.itemId || Number(l.qty)).map(part)
      out.byProducts = (f.byProducts || []).filter((l) => l.itemId || Number(l.qty)).map((l) => ({ ...part(l), rate: Math.round(Number(l.rate) || 0) }))
    } else if (kind === 'disassemble') {
      const state = runStock(b, entityId, f.date || ctx.today())
      const unit = (id) => { const s = state.get(id); return s ? (s.qty > 0 ? s.value / s.qty : s.last) : 0 }
      out.itemId = f.itemId; out.qty = q(f.qty); set({ bomId: f.bomId })
      out.lines = lines.map((l) => ({ ...plain(l), share: Math.max(1, Math.round(unit(l.itemId) * q(l.qty))) }))
    } else out.lines = lines.map(plain)
    if (kind === 'issue') set({ chargeTo: f.chargeTo })
    if (kind === 'rdc') set({ dueOn: f.dueOn })
    if (kind === 'jw_out' || kind === 'jwi_in') set({ goodsType: f.goodsType === 'capital' ? 'capital' : 'inputs', process: text(f.process) })
    if (kind === 'jw_out') set({ expectId: f.expectId })
    if (kind === 'floor_issue' || kind === 'floor_return') {
      const floor = (b.teams || []).find((t) => t.id === f.teamId)?.placeId
      if (kind === 'floor_issue') out.toPlaceId = floor; else { out.toPlaceId = f.toPlaceId || mainPlace(entityId); out.placeId = floor }
    }
    if (kind === 'floor_request') set({ neededBy: f.neededBy })
    return out
  }

  // Makes the document count. Material issues also post their cost: Dr the ledger charged, Cr materials issued (contra).
  function finish(d, doc, { maker, checker }) {
    const b = d.books
    openDate(d, doc.entityId, doc.date)
    const problems = S.stockDocProblems(b, doc.entityId, doc.kind, doc, { except: doc.id })
    if (problems.length) fail('VALIDATION', problems[0], problems)
    doc.status = 'posted'; doc.postedAt = now(); doc.postedBy = checker
    const k = S.STOCK_KINDS[doc.kind]
    if (!k.noMove && !k.theirs) noShortage(d, doc.entityId, itemsIn(doc))
    let cost = 0, made = 0
    if (['issue', 'assemble', 'disassemble', 'jw_in', 'adjust', 'receipt'].includes(doc.kind)) runStock(b, doc.entityId, doc.date, (ev, m, s, value, dir) => { if (ev.docId === doc.id) { if (dir === 'out') cost += value; if (dir === 'in') made += value } })
    if (cost || made) doc.value = { out: cost, in: made }
    if (doc.kind === 'issue' && cost) {
      L.ensureLedgers(b, doc.entityId, ['stock_issue'])
      const j = enterApproved(d, doc.entityId, { entityId: doc.entityId, type: 'journal', date: doc.date, ref: doc.number, narration: `${doc.reason}: materials issued on ${doc.number}`, source: 'stock', lines: [{ accountId: doc.chargeTo, dr: cost, cr: 0 }, { accountId: L.findTagged(b, doc.entityId, 'stock_issue').id, dr: 0, cr: cost }], meta: { stockDocId: doc.id } }, { maker, checker })
      doc.journalId = j.id
    }
  }

  return {
    // ───────────── masters ─────────────
    saveLocation: edit('stock.location', (d, u, entityId, input) => {
      const b = d.books, id = input.id
      const old = id ? (b.locations || []).find((l) => l.id === id && l.entityId === entityId) : null
      if (id && !old && id !== mainPlace(entityId)) fail('NOT_FOUND', 'Location not found')
      const name = text(input.name), gstin = text(input.gstin).toUpperCase(), type = old?.type || (id ? 'store' : input.type)
      if (!name) fail('VALIDATION', 'Enter the location name')
      if (!LOCATION_TYPES[type] || (type === 'floor' && !old)) fail('VALIDATION', 'Choose store or branch. Production floors are added with a production team')
      if (gstin && !isGstin(gstin)) fail('VALIDATION', 'The GSTIN is not valid')
      if (locationsOf(b, entityId).some((l) => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'A location with this name already exists')
      const row = old || { id: id || uid('loc'), entityId, type }
      const used = [...runStock(b, entityId, '9999-12-31').values()].some((s) => Math.abs(s.places.get(row.id) || 0) > 1e-6)
      if (input.active === false && (row.id === mainPlace(entityId) || used)) fail('VALIDATION', row.id === mainPlace(entityId) ? 'The main store is always in use' : 'This location still has stock')
      if (used && (row.gstin || '') !== gstin) fail('VALIDATION', 'Move the stock out before changing the GSTIN')
      Object.assign(row, { name, address: text(input.address), gstin, active: input.active !== false })
      if (!old) (b.locations ||= []).push(row)
      return done(row.id, { entityId, summary: `Location ${old ? 'updated' : 'added'}: ${name}` })
    }),
    saveTeam: edit('stock.team', (d, u, entityId, input) => {
      const b = d.books
      const old = input.id ? mine(b.teams, input.id, entityId, 'Team') : null
      const name = text(input.name), lead = text(input.lead)
      if (!name || !lead) fail('VALIDATION', 'Enter the team name and its leader')
      if ((b.teams || []).some((t) => t.entityId === entityId && t.id !== old?.id && t.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'A team with this name already exists')
      const row = old || { id: uid('tm'), entityId }
      Object.assign(row, { name, lead, members: (input.members || []).map(text).filter(Boolean), active: input.active !== false })
      if (!old) {
        // each team works at its own floor, so material given to it can be tracked
        const floor = { id: uid('loc'), entityId, name: `${name} floor`, type: 'floor', address: '', gstin: '', active: true }
        if (locationsOf(b, entityId).some((l) => l.name.toLowerCase() === floor.name.toLowerCase())) fail('DUPLICATE', `A location called “${floor.name}” already exists`)
        ;(b.locations ||= []).push(floor); row.placeId = floor.id
        ;(b.teams ||= []).push(row)
      }
      return done(row.id, { entityId, summary: `Production team ${old ? 'updated' : 'added'}: ${name}, led by ${lead}` })
    }),
    // A change makes a new version. Production already recorded keeps what it used.
    saveBom: edit('stock.bom', (d, u, entityId, input) => {
      const b = d.books
      const old = input.id ? mine(b.boms, input.id, entityId, 'Bill of material') : null
      const item = mine(b.items, old?.itemId || input.itemId, entityId, 'Item')
      const list = (rows) => (rows || []).filter((l) => l.itemId || Number(l.qty)).map((l) => { const it = mine(b.items, l.itemId, entityId, 'Item'); if (isParent(b, it.id)) fail('VALIDATION', `Choose a sub item of ${it.name}`); if (!(q(l.qty) > 0)) fail('VALIDATION', `Enter the quantity of ${it.name}`); if (it.id === item.id) fail('VALIDATION', 'An item cannot be made from itself'); return { itemId: it.id, qty: q(l.qty) } })
      if (isParent(b, item.id)) fail('VALIDATION', `Choose a sub item of ${item.name}`)
      const qty = q(input.qty), charges = Math.round(Number(input.charges) || 0)
      if (!(qty > 0)) fail('VALIDATION', 'Enter how many are made in one batch')
      if (charges < 0) fail('VALIDATION', 'Conversion cost cannot be negative')
      const filled = (input.lines || []).filter((l) => l.itemId || Number(l.qty))
      const lines = list(filled).map((l, i) => { const w = Number(filled[i].wastage) || 0; if (w < 0 || w > 50) fail('VALIDATION', 'Wastage must be between 0 and 50%'); return { ...l, ...(w ? { wastage: w } : {}) } })
      if (!lines.length) fail('VALIDATION', 'Add the materials')
      if (new Set(lines.map((l) => l.itemId)).size !== lines.length) fail('VALIDATION', 'Each material can be listed once')
      const byRows = (input.byProducts || []).filter((l) => l.itemId || Number(l.qty))
      const byProducts = list(byRows).map((l, i) => ({ ...l, rate: Math.max(0, Math.round(Number(byRows[i].rate) || 0)) }))
      const active = input.active !== false
      if (active && (b.boms || []).some((x) => x.entityId === entityId && x.itemId === item.id && x.id !== old?.id && x.active !== false)) fail('DUPLICATE', `${item.name} already has a bill of material. Edit that one`)
      const row = old || { id: uid('bom'), entityId, itemId: item.id, version: 0 }
      Object.assign(row, { qty, lines, byProducts, charges, notes: text(input.notes), active, version: row.version + 1, updatedAt: now(), updatedBy: u.id })
      if (!old) (b.boms ||= []).push(row)
      return done(row.id, { target: { type: 'item', id: item.id, label: item.name }, entityId, summary: `Bill of material for ${item.name}: version ${row.version}, ${lines.length} material(s) for ${qty} ${item.unit}` })
    }),

    // ───────────── documents ─────────────
    // action: 'draft'; 'submit' (a checker must approve); or 'post' (done now: partners only for kinds that need a check)
    saveStockDoc: edit('stock.doc', (d, u, entityId, kind, input, { action = 'draft', id = null } = {}) => {
      const k = S.STOCK_KINDS[kind] || fail('VALIDATION', 'Unknown document type')
      if (!['draft', 'submit', 'post'].includes(action)) fail('VALIDATION', 'Choose draft, submit or post')
      if (action === 'submit' && !k.check) fail('VALIDATION', 'This document does not need approval')
      if (action === 'post' && k.check && !can(u, 'accounting.post_direct')) fail('MAKER_CHECKER', 'This changes stock value, so a checker must approve it. Submit it for approval')
      const list = (d.books.stockDocs ||= [])
      let doc = id ? mine(list, id, entityId, 'Document') : null
      if (doc && (doc.kind !== kind || doc.status !== 'draft')) fail('IMMUTABLE', 'Only drafts can be edited')
      if (doc && doc.createdBy !== u.id && !can(u, 'accounting.approve')) fail('FORBIDDEN', 'Only the person who made this draft can edit it')
      openDate(d, entityId, input.date)
      const body = clean(d, entityId, kind, input)
      const problems = S.stockDocProblems(d.books, entityId, kind, body, { except: id })
      if (problems.length) fail('VALIDATION', problems[0], problems)
      if (doc) { for (const key of Object.keys(doc)) if (!['id', 'entityId', 'kind', 'number', 'status', 'createdBy', 'createdAt', 'note'].includes(key)) delete doc[key]; Object.assign(doc, body, { editedBy: u.id }) } else {
        const fy = fyOf(input.date), key = `${entityId}|${kind}|${fy.id}`
        d.books.docCounters ||= {}; d.books.docCounters[key] = (d.books.docCounters[key] || 0) + 1
        doc = { id: uid('sd'), entityId, kind, number: `${k.series}/${fy.short}/${String(d.books.docCounters[key]).padStart(3, '0')}`, status: 'draft', createdBy: u.id, createdAt: now(), ...body }
        list.unshift(doc)
      }
      if (action === 'post') { doc.submittedBy = u.id; finish(d, doc, { maker: u.id, checker: u.id }); if (k.check) doc.selfApproved = true }
      if (action === 'submit') {
        // the stock must be there now, so that the checker does not find out later
        doc.status = 'posted'; doc.postedAt = now(); noShortage(d, entityId, itemsIn(doc)); delete doc.postedAt
        doc.status = 'submitted'; doc.submittedBy = u.id; doc.submittedAt = now(); delete doc.note
        tellChecker(d, u, entityId, { title: `${k.label} to approve`, body: `${doc.number} by ${u.name}`, link: `/accounting/${entityId}/${k.route}?open=${doc.id}` })
      }
      return done2(doc, action === 'draft' ? 'saved as draft' : action === 'submit' ? 'submitted for approval' : k.check ? 'posted directly' : 'saved')
    }),
    approveStockDoc(actorId, id) {
      return tx(actorId, 'stock.approve', (d, u) => {
        const doc = (d.books.stockDocs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Document not found')
        requirePerm(u, 'accounting.approve', 'approve stock documents'); guard(d, u, doc.entityId)
        if (doc.status !== 'submitted') fail('INVALID_TRANSITION', 'This document is not waiting for approval')
        if ([doc.createdBy, doc.submittedBy, doc.editedBy].includes(u.id)) fail('MAKER_CHECKER', 'The person who prepared this document cannot approve it')
        finish(d, doc, { maker: doc.submittedBy, checker: u.id })
        doc.approvedBy = u.id; doc.approvedAt = now()
        ctx.notify(d, doc.createdBy, { type: 'voucher', title: `${doc.number} approved`, body: `By ${u.name}`, link: linkTo(doc) })
        return done2(doc, 'approved', { before: { status: 'submitted' }, after: { status: 'posted' } })
      })
    },
    rejectStockDoc(actorId, id, note) {
      return tx(actorId, 'stock.reject', (d, u) => {
        const doc = (d.books.stockDocs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Document not found')
        requirePerm(u, 'accounting.approve', 'send stock documents back'); guard(d, u, doc.entityId)
        if (doc.status !== 'submitted') fail('INVALID_TRANSITION', 'This document is not waiting for approval')
        if ([doc.createdBy, doc.submittedBy].includes(u.id)) fail('MAKER_CHECKER', 'You cannot review your own document')
        if (!text(note)) fail('VALIDATION', 'Write a comment for the maker')
        doc.status = 'draft'; doc.note = text(note)
        ctx.notify(d, doc.createdBy, { type: 'voucher', title: `${doc.number} sent back`, body: doc.note, link: linkTo(doc) })
        return done2(doc, `sent back (${doc.note})`)
      })
    },
    // Drafts are deleted. Anything else is kept and marked cancelled; a posted one stops counting, so its period must
    // be open, nothing may depend on it, and stock may not fall below zero without it.
    cancelStockDoc(actorId, id, reason = '') {
      return tx(actorId, 'stock.cancel', (d, u) => {
        const b = d.books
        const doc = (b.stockDocs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Document not found')
        requirePerm(u, 'accounting.create', 'cancel stock documents'); guard(d, u, doc.entityId)
        const k = S.STOCK_KINDS[doc.kind], from = doc.status
        if (from === 'cancelled') fail('INVALID_TRANSITION', 'This document is already cancelled')
        if (from !== 'posted' && doc.createdBy !== u.id && !can(u, 'accounting.approve')) fail('FORBIDDEN', 'Only the person who made this document can cancel it')
        if (from === 'draft') { b.stockDocs = b.stockDocs.filter((x) => x.id !== id); return done2(doc, 'draft deleted') }
        if (!text(reason)) fail('VALIDATION', 'Give the reason')
        if (from === 'posted') {
          if (k.check) requirePerm(u, 'accounting.reverse', 'cancel a posted stock document')
          openDate(d, doc.entityId, doc.date)
          const block = S.cancelBlock(b, doc)
          if (block) fail('CONFLICT', block)
          const j = doc.journalId && b.journals.find((x) => x.id === doc.journalId)
          if (j && !j.reversedById) L.reverseJournal(b, j.id, { by: u.id, now: now(), date: j.date, reason: `${doc.number} cancelled: ${text(reason)}` })
        }
        doc.status = 'cancelled'; doc.cancelled = { by: u.id, at: now(), reason: text(reason) }
        if (from === 'posted' && !k.theirs && !k.noMove) noShortage(d, doc.entityId, itemsIn(doc))
        return done2(doc, `cancelled (${text(reason)})`, { before: { status: from }, after: { status: 'cancelled' } })
      })
    },
    // Goods arriving from a transfer, or coming back on a returnable challan. Part quantities are allowed.
    receiveStock(actorId, id, { date, lines }) {
      return tx(actorId, 'stock.receive', (d, u) => {
        const b = d.books
        const doc = (b.stockDocs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Document not found')
        open(d, u, doc.entityId, 'receive goods')
        if (!S.STOCK_KINDS[doc.kind].returns || doc.status !== 'posted') fail('INVALID_TRANSITION', 'Nothing is waiting to be received on this document')
        openDate(d, doc.entityId, date)
        if (date < doc.date) fail('VALIDATION', 'The goods cannot arrive before they were sent')
        const openNow = new Map(S.outstandingLines(b, doc, taken(b, doc.entityId)).map((l) => [l.id, l]))
        const rows = (lines || []).map((l) => ({ lineId: l.lineId, qty: q(l.qty) })).filter((l) => l.qty)
        if (!rows.length) fail('VALIDATION', 'Enter the quantity received')
        if (new Set(rows.map((l) => l.lineId)).size !== rows.length) fail('VALIDATION', 'Each line can be received once at a time')
        for (const r of rows) { const l = openNow.get(r.lineId) || fail('VALIDATION', 'That line is not on this document'); if (!(r.qty > 0) || r.qty > l.open + 1e-6) fail('VALIDATION', `Only ${l.open} of ${b.items.find((i) => i.id === l.itemId)?.name} is still out`) }
        ;(doc.receipts ||= []).push({ date, at: now(), by: u.id, lines: rows })
        noShortage(d, doc.entityId, itemsIn(doc))
        return done2(doc, `: ${rows.reduce((t, r) => t + r.qty, 0)} received back`)
      })
    },
    // Value shown to the checker before approving: what will leave stock and what will come in.
    previewCost(actorId, id) {
      const d = ctx.db(); const u = ctx.actor(d, actorId)
      const doc = (d.books.stockDocs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Document not found')
      requirePerm(u, 'accounting.view', 'open these books'); guard(d, u, doc.entityId)
      if (doc.status === 'posted') return doc.value || { out: 0, in: 0 }
      const books = { ...d.books, stockDocs: d.books.stockDocs.map((x) => (x.id === id ? { ...x, status: 'posted', postedAt: now() } : x)) }
      const v = { out: 0, in: 0 }
      runStock(books, doc.entityId, doc.date, (ev, m, s, value, dir) => { if (ev.docId === id) { if (dir === 'out') v.out += value; if (dir === 'in') v.in += value } })
      return v
    },
  }
}
