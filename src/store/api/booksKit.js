// Rules shared by every service that changes client books: access, open periods, stock, and how a voucher is entered.
import { fail } from '../../domain/errors.js'
import { can, requireEntity } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { stockShortage, placeName, qtyText } from '../../domain/stock.js'
import { fmtDate } from '../../lib/dates.js'

export const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`

export function booksKit(ctx) {
  const { now } = ctx

  function guard(d, u, entityId) {
    if (!d.books.settings[entityId]) fail('NOT_FOUND', 'These books do not exist')
    if (entityId === d.firm.entityId) { if (!can(u, 'accounting.firm_books')) fail('FORBIDDEN', 'The firm’s own books are restricted to partners and billing staff') } else requireEntity(d, u, entityId)
  }
  // Documents that move goods follow the same period locks as vouchers, and cannot be dated in the future.
  function openDate(d, entityId, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) fail('VALIDATION', 'Enter the date')
    const st = d.books.settings[entityId]
    const fy = L.fyFor(d.books, entityId, date) || fail('VALIDATION', 'That date is outside the financial years of these books')
    if (fy.status === 'closed') fail('LOCKED_PERIOD', `${fy.label} is closed`)
    if (st.lockedUpTo && date <= st.lockedUpTo) fail('LOCKED_PERIOD', `The books are locked up to ${fmtDate(st.lockedUpTo)}`)
    if (date > ctx.today()) fail('VALIDATION', 'The date cannot be in the future')
  }
  const needStock = (d, entityId) => { if (!d.books.settings[entityId].inventory) fail('VALIDATION', 'These books do not keep stock') }
  // Call after a change: if any of these items would fall below zero anywhere, the whole change is undone.
  function noShortage(d, entityId, itemIds) {
    if (!d.books.settings[entityId].inventory || !itemIds.length) return
    const s = stockShortage(d.books, entityId, itemIds)
    if (s) fail('NO_STOCK', `Not enough stock: ${s.item?.name || 'an item'} would fall to ${qtyText(s.qty)} ${s.item?.unit || ''} on ${fmtDate(s.date)} (${placeName(d.books, entityId, s.place)})`)
  }
  const itemsOf = (j) => [...new Set((j.meta?.items || []).map((i) => i.itemId))]
  // Would posting this voucher leave too little stock? Checked when it is entered, not only when it is approved.
  function tryStock(d, j) {
    const items = itemsOf(j)
    if (!items.length || j.status === 'posted') return noShortage(d, j.entityId, items)
    const was = { status: j.status, postedAt: j.postedAt }
    j.status = 'posted'; j.postedAt = now()
    noShortage(d, j.entityId, items)
    j.status = was.status
    if (was.postedAt) j.postedAt = was.postedAt; else delete j.postedAt
  }
  // Bills chosen on a receipt, payment or journal must be open bills of the same party.
  function checkAlloc(d, j) {
    const alloc = j.meta?.alloc
    if (!alloc?.length) return
    const ids = new Set(j.lines.map((l) => l.accountId))
    const party = d.books.accounts.find((a) => ids.has(a.id) && ['sundry_debtors', 'sundry_creditors'].includes(a.group)) || fail('VALIDATION', 'Choose the customer or supplier before linking bills')
    const row = L.openItems(d.books, j.entityId, { asOf: j.date, kind: party.group === 'sundry_debtors' ? 'receivable' : 'payable', partyId: party.id })[0]
    const line = j.lines.filter((l) => l.accountId === party.id).reduce((t, l) => t + Math.abs((l.dr || 0) - (l.cr || 0)), 0)
    if (alloc.reduce((t, a) => t + a.amt, 0) > line) fail('VALIDATION', 'The bills add up to more than the amount')
    const seen = new Set()
    for (const a of alloc) {
      const b = row?.bills.find((x) => x.j.id === a.id)
      if (!b || seen.has(a.id)) fail('VALIDATION', 'Choose open bills of this party, each one once')
      if (!(a.amt > 0) || a.amt > b.open) fail('VALIDATION', `Only ${rupees(b.open)} of ${b.j.meta?.gst?.invoiceNo || b.j.number} is open`)
      seen.add(a.id)
    }
  }
  function tellChecker(d, u, entityId, { title, body, link }) {
    const checker = d.engagements.find((g) => g.entityId === entityId && g.service === 'bookkeeping')?.team?.senior || 'u_prakash'
    if (checker !== u.id) ctx.notify(d, checker, { type: 'voucher', title: `${title} — ${d.books.settings[entityId].name}`, body, link })
  }

  // Enters a voucher from builder input: 'draft', 'submit' (a checker must approve) or 'post' (partners only, recorded
  // as self-approved). `id` updates an existing draft instead of adding a new voucher.
  function enterVoucher(d, u, entityId, input, { action = 'draft', confirmDuplicate = false, costCentre = '', id = null } = {}) {
    if (!['draft', 'submit', 'post'].includes(action)) fail('VALIDATION', 'Choose draft, submit or post')
    if (action === 'post' && !can(u, 'accounting.post_direct')) fail('MAKER_CHECKER', 'Your entry needs a checker — submit it for approval')
    const by = { by: u.id, now: now() }
    if (id) {
      const old = d.books.journals.find((x) => x.id === id) || fail('NOT_FOUND', 'Voucher not found')
      if (old.entityId !== entityId) fail('CROSS_ENTITY', 'This voucher belongs to another client')
      if (old.createdBy !== u.id && !can(u, 'accounting.approve')) fail('FORBIDDEN', 'Only the maker can edit this draft')
    }
    const j = id ? L.updateDraft(d.books, id, { ...input, meta: input.meta || {} }, by) : L.createJournal(d.books, input, by)
    if (costCentre) {
      if (!(d.books.costCentres || []).some((c) => c.id === costCentre && c.entityId === entityId)) fail('VALIDATION', 'Unknown cost centre')
      j.costCentre = costCentre
    } else if (id) delete j.costCentre
    checkAlloc(d, j)
    if (action === 'draft') return j
    const errs = L.validateJournal(d.books, j)
    if (errs.length) fail(errs[0].code, errs[0].message, errs)
    const dups = L.findDuplicates(d.books, j)
    if (dups.length && !confirmDuplicate) fail('DUPLICATE', `Possible duplicate of ${dups.map((x) => x.number || 'a draft').join(', ')} — same party, amount and date range`, { duplicates: dups.map((x) => x.id) })
    tryStock(d, j)
    L.submitJournal(d.books, j.id, by)
    if (action === 'post') { L.postJournal(d.books, j.id, { ...by, direct: true }); noShortage(d, entityId, itemsOf(j)) }
    else tellChecker(d, u, entityId, { title: 'Voucher awaiting approval', body: `${L.VTYPES[j.type].label} by ${u.name}: ${rupees(L.journalTotal(j))}`, link: `/accounting/${entityId}/daybook?status=submitted` })
    return j
  }
  // A voucher that belongs to something already approved by a second person (a stock document or a payment batch):
  // entered by its maker and approved by its checker. If both are the same partner it is recorded as self-approved.
  function enterApproved(d, entityId, input, { maker, checker }) {
    const at = now()
    const j = L.createJournal(d.books, input, { by: maker, now: at })
    L.submitJournal(d.books, j.id, { by: maker, now: at })
    if (maker === checker) L.postJournal(d.books, j.id, { by: checker, now: at, direct: true })
    else { L.approveJournal(d.books, j.id, { by: checker, now: at }); L.postJournal(d.books, j.id, { by: checker, now: at }) }
    return j
  }
  const doneWord = (j, action) => (action === 'draft' ? 'saved as draft' : action === 'submit' ? 'submitted for approval' : `posted directly as ${j.number}`)

  return { guard, openDate, needStock, noShortage, itemsOf, checkAlloc, tellChecker, enterVoucher, enterApproved, doneWord }
}
