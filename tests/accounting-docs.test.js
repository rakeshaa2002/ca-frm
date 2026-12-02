// Blueprint §8 Sales / Purchases / Inventory / Tax — documents and registers on top of the posting engine.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as L from '../src/domain/ledger.js'
import * as T from '../src/domain/trade.js'
import { todayIso, addDays } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); as = (id) => bindActor(api, id) })
const books = () => store.get().books
const P = (r) => Math.round(r * 100)

describe('Sales settlement', () => {
  test('invoice-level open amounts reconcile to the receivables ageing and the party ledgers', () => {
    for (const eid of ['e_sharma', 'e_bluepeak']) {
      const s = T.settlement(books(), eid, { asOf: today, kind: 'sales' })
      const ag = L.aging(books(), eid, { asOf: today, kind: 'receivable' })
      assert.equal(s.totals.outstanding - s.totals.advance, ag.total)
      const bal = L.balances(books(), eid, { to: today })
      const ledgerTotal = L.accountsOf(books(), eid).filter((a) => a.group === 'sundry_debtors').reduce((t, a) => t + (bal.get(a.id)?.closing || 0), 0)
      assert.equal(s.totals.outstanding - s.totals.advance, ledgerTotal)
    }
  })
  test('a receipt settles the oldest open invoice first (FIFO) and changes its status', () => {
    const s0 = T.settlement(books(), 'e_sharma', { asOf: today, kind: 'sales' })
    const open = s0.docs.filter((d) => d.open > 0 && !d.isOpening).sort((a, b) => a.date.localeCompare(b.date))
    const target = open[0]
    const r = as('u_rajiv').accounting.createVoucher('e_sharma', 'receipt', { date: today, bankId: 'e_sharma:bank', payerId: target.party.id, amount: target.open, narration: 'test receipt' }, { action: 'post' })
    assert.equal(r.status, 'posted')
    const s1 = T.settlement(books(), 'e_sharma', { asOf: today, kind: 'sales' })
    const after = s1.docs.find((d) => d.j.id === target.j.id)
    const earlierOpen = s0.docs.filter((d) => d.party.id === target.party.id && d.open > 0 && d.date < target.date).length
    if (!earlierOpen) { assert.equal(after.open, 0); assert.equal(after.status, 'paid') }
    assert.equal(s0.totals.outstanding - s1.totals.outstanding, target.open)
  })
})

describe('Estimates, purchase orders and recurring invoices', () => {
  test('estimates never touch the ledger; conversion creates a draft that still needs maker-checker', () => {
    const n = books().journals.filter((j) => j.status === 'posted').length
    const id = as('u_meera').accounting.saveDoc('e_sharma', { kind: 'estimate', partyId: 'e_sharma:c2', date: today, lines: [{ itemId: 'e_sharma:it_rice', qty: 10, rate: P(1600), taxRate: 5 }] })
    assert.equal(books().journals.filter((j) => j.status === 'posted').length, n)
    assert.throws(() => as('u_meera').accounting.setDocStatus(id, 'accepted'), /Cannot move/)
    as('u_meera').accounting.setDocStatus(id, 'sent'); as('u_meera').accounting.setDocStatus(id, 'accepted')
    const { journalId } = as('u_meera').accounting.convertDoc(id, { date: today })
    const j = books().journals.find((x) => x.id === journalId)
    assert.equal(j.status, 'draft'); assert.equal(j.type, 'sales'); assert.equal(j.meta.gst.taxable, P(16000)); assert.equal(j.meta.gst.cgst + j.meta.gst.sgst, P(800))
    const s = L.sumLines(j.lines); assert.equal(s.dr, s.cr)
    assert.throws(() => as('u_meera').accounting.convertDoc(id, { date: today }), /cannot be converted/)
  })
  test('a purchase order needs the vendor bill number to convert', () => {
    const po = books().docs.find((d) => d.entityId === 'e_sharma' && d.kind === 'po' && d.status === 'sent')
    assert.throws(() => as('u_sandeep').accounting.convertDoc(po.id, { date: today }), /bill number/)
    const { journalId } = as('u_sandeep').accounting.convertDoc(po.id, { date: today, invoiceNo: 'SFP/9911' })
    assert.equal(books().journals.find((x) => x.id === journalId).type, 'purchase')
  })
  test('recurring runs are idempotent and only create drafts', () => {
    const tpl = books().docs.find((d) => d.entityId === 'e_bluepeak' && d.kind === 'recurring' && d.status === 'active')
    tpl.nextDate = addDays(today, -40) // two monthly runs due
    const made = as('u_sandeep').accounting.runRecurring('e_bluepeak')
    assert.equal(made, 2)
    assert.equal(as('u_sandeep').accounting.runRecurring('e_bluepeak'), 0)
    const runs = store.get().books.docs.find((d) => d.id === tpl.id).runs
    for (const r of runs) assert.equal(books().journals.find((j) => j.id === r.journalId).status, 'draft')
  })
})

describe('Inventory', () => {
  test('a stock adjustment needs a second person, then changes closing stock at weighted average; the balance sheet still balances', () => {
    const before = L.stockSummary(books(), 'e_sharma', { to: today }).rows.find((r) => r.item.id === 'e_sharma:it_oil')
    const line = (qty) => ({ date: today, reason: 'Physical count', lines: [{ itemId: before.item.id, qty }] })
    assert.throws(() => as('u_sandeep').stock.saveStockDoc('e_sharma', 'adjust', line(-3), { action: 'post' }), /checker/)
    const doc = as('u_sandeep').stock.saveStockDoc('e_sharma', 'adjust', line(-3), { action: 'submit' })
    assert.equal(L.stockOnHand(books(), 'e_sharma', before.item.id, today), before.qty)
    assert.throws(() => as('u_sandeep').stock.approveStockDoc(doc.id), /cannot approve/)
    as('u_prakash').stock.approveStockDoc(doc.id)
    const after = L.stockSummary(books(), 'e_sharma', { to: today }).rows.find((r) => r.item.id === 'e_sharma:it_oil')
    assert.equal(after.qty, before.qty - 3)
    assert.ok(Math.abs(before.value - after.value - 3 * before.avgCost) <= 3)
    assert.equal(L.balanceSheet(books(), 'e_sharma', { to: today }).balanced, true)
    assert.throws(() => as('u_sandeep').stock.saveStockDoc('e_sharma', 'adjust', line(-(after.qty + 1)), { action: 'submit' }), /Not enough stock/)
    assert.throws(() => as('u_anitha').stock.saveStockDoc('e_sharma', 'adjust', line(1), { action: 'submit' }), /cannot/)
  })
  test('reversing a purchase removes the stock it brought in (goods from a receipt note stay: see erp.test.js)', () => {
    const p = books().journals.filter((j) => j.entityId === 'e_sharma' && j.type === 'purchase' && j.status === 'posted' && j.meta?.items?.length && !j.meta.items.some((i) => i.grnQty)).at(-1)
    const it = p.meta.items[0]
    const q0 = L.stockOnHand(books(), 'e_sharma', it.itemId, today)
    as('u_rajiv').accounting.reverse(p.id, { date: today, reason: 'Wrong vendor' })
    assert.equal(L.stockOnHand(books(), 'e_sharma', it.itemId, today), q0 - it.qty)
  })
})

describe('TDS register', () => {
  test('deductions equal credits to TDS payable; due date is the 7th (30 April for March)', () => {
    const r = T.tdsRegister(books(), 'e_bluepeak', { from: '2000-01-01', to: today })
    const pay = L.findTagged(books(), 'e_bluepeak', 'tds_payable')
    const credits = books().journals.filter((j) => j.entityId === 'e_bluepeak' && j.status === 'posted' && j.type !== 'opening').flatMap((j) => j.lines).filter((l) => l.accountId === pay.id).reduce((s, l) => s + (l.cr || 0), 0)
    assert.equal(r.deductions.reduce((s, d) => s + d.tds, 0), credits)
    assert.equal(T.tdsDueDate('2026-03'), '2026-04-30'); assert.equal(T.tdsDueDate('2026-11'), '2026-12-07')
  })
})
