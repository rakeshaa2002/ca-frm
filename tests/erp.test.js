// ERP screens inside Accounting: full business cycles through the real services, checked against the ledger, GST and stock.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as L from '../src/domain/ledger.js'
import * as T from '../src/domain/trade.js'
import * as E from '../src/domain/erp.js'
import * as F from '../src/domain/finance.js'
import * as R from '../src/domain/retail.js'
import * as S from '../src/domain/stockdocs.js'
import * as K from '../src/domain/stock.js'
import { gstSetOff } from '../src/domain/ledger.js'
import { buildPurchase } from '../src/domain/gst.js'
import { addDays, addMonths, todayIso, fyOf, monthKey, monthStart } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
const EID = 'e_sharma', A = (c) => `${EID}:${c}`, IT = (c) => `${EID}:it_${c}`
const P = (r) => Math.round(r * 100)
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); as = (id) => bindActor(api, id) })
const books = () => store.get().books
const boss = () => as('u_rajiv'), maker = () => as('u_meera'), checker = () => as('u_prakash')
const onHand = (code, d = today) => K.stockOnHand(books(), EID, IT(code), d)
const atPlace = (code, place = K.mainPlace(EID)) => K.runStock(books(), EID, today).get(IT(code)).places.get(place) || 0
const fyStart = () => L.fyFor(books(), EID, today).start
const profit = (d = today) => L.profitAndLoss(books(), EID, { from: L.fyFor(books(), EID, d).start, to: d }).profit
const bal = (id, d = today) => L.accountBalance(books(), EID, id, d)
const sound = (d = today) => { assert.equal(L.trialBalance(books(), EID, { to: d }).balanced, true, 'trial balance'); assert.equal(L.balanceSheet(books(), EID, { to: d }).balanced, true, 'balance sheet') }
const line = (code, qty, rate) => ({ itemId: IT(code), qty, rate: P(rate), taxRate: books().items.find((i) => i.id === IT(code)).rate })
const pull = (id, qty) => { const s = E.findSource(books(), id); return E.openLines(s, E.taken(books(), EID)).filter((l) => l.open > 0).map((l) => E.pulledLine(s, l, qty ?? l.open)) }
const bill = (x) => ({ date: today, refDate: today, gstType: 'regular', itc: true, roundOff: false, ...x })
const purchase = (code, qty, rate, no, x = {}) => boss().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: no, lines: [line(code, qty, rate)], ...x }), { action: 'post', confirmDuplicate: true })
const invoice = (lines, x = {}) => boss().erp.saveBill(EID, 'invoice', bill({ partyId: A('c1'), invoiceNo: E.nextBillNo(books(), EID, 'invoice', today), lines, ...x }), { action: 'post', confirmDuplicate: true })
const grn = (lines, x = {}) => maker().accounting.saveDoc(EID, { kind: 'grn', partyId: A('v1'), date: today, lines, ...x }, { confirm: true })
const month = monthKey(today)

describe('Buying: requisition, order, goods receipt, bill', () => {
  test('a requisition needs a second person; only approved quantities can be ordered', () => {
    const id = maker().accounting.saveDoc(EID, { kind: 'preq', date: today, requestedBy: 'Store', lines: [line('rice', 10, 1450)] }, { confirm: true })
    assert.equal(books().docs.find((d) => d.id === id).status, 'submitted')
    assert.throws(() => maker().accounting.setDocStatus(id, 'approved'), /cannot approve/)
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'po', partyId: A('v1'), date: today, lines: pull(id).map((l) => ({ ...l, qty: 11 })) }), /only 10 left/)
    checker().accounting.setDocStatus(id, 'approved')
    const po = maker().accounting.saveDoc(EID, { kind: 'po', partyId: A('v1'), date: today, lines: pull(id, 6) }, { confirm: true })
    assert.equal(E.stageOf(books().docs.find((d) => d.id === id), E.taken(books(), EID), today).key, 'part')
    maker().accounting.setDocStatus(po, 'cancelled', 'Wrong supplier')
    assert.equal(pull(id)[0].qty, 10) // cancelling frees the quantity
  })
  test('goods enter stock on the receipt; profit does not change until the bill, and a price difference goes into stock', () => {
    const p0 = profit(), q0 = onHand('rice'), v0 = K.stockValueAt(books(), EID, today), owed0 = K.notBilledValue(books(), EID, today)
    const po = maker().accounting.saveDoc(EID, { kind: 'po', partyId: A('v1'), date: today, lines: [line('rice', 100, 1500)] }, { confirm: true })
    const id = grn(pull(po, 60))
    assert.equal(onHand('rice'), q0 + 60)
    assert.equal(K.stockValueAt(books(), EID, today) - v0, P(90000))
    assert.equal(K.notBilledValue(books(), EID, today) - owed0, P(90000))
    assert.equal(profit(), p0); sound()
    assert.ok(L.balanceSheet(books(), EID, { to: today }).liabilities.find((s) => s.key === 'current_liab').groups.some((g) => g.label === 'Goods received, not billed'))
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'grn', partyId: A('v1'), date: today, lines: pull(po).map((l) => ({ ...l, qty: 41 })) }), /only 40 left/)
    // billed at ₹1,520 instead of ₹1,500
    const lines = pull(id).map((l) => ({ ...l, rate: P(1520) }))
    const { warnings } = E.billProblems(books(), EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'SFP/T1', lines }))
    assert.ok(warnings.some((w) => /ordered at/.test(w)), 'the three-way check sees the rate')
    boss().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'SFP/T1', lines }), { action: 'post' })
    assert.equal(onHand('rice'), q0 + 60)
    assert.equal(K.notBilledValue(books(), EID, today), owed0)
    assert.equal(K.stockValueAt(books(), EID, today) - v0, P(91200))
    assert.equal(profit(), p0); sound()
    assert.throws(() => maker().accounting.setDocStatus(id, 'cancelled', 'x'), /Another document/)
  })
  test('a bill cannot take more than was received; deleting its draft frees the goods receipt again', () => {
    const id = grn([line('oil', 10, 1980)])
    assert.throws(() => maker().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'X1', lines: pull(id).map((l) => ({ ...l, qty: 11 })) })), /only 10 left/)
    const draft = maker().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'X1', lines: pull(id) }))
    assert.equal(pull(id).length, 0)
    maker().accounting.deleteDraft(draft.id)
    assert.equal(pull(id)[0].qty, 10)
  })
  test('part bills and a return before billing use the whole receipt value, to the paisa', () => {
    const owed = K.notBilledValue(books(), EID, today), q0 = onHand('tea')
    const id = grn([{ ...line('tea', 3, 3333.33), discPct: 1.7 }])
    boss().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'P1', lines: pull(id, 1) }), { action: 'post' })
    maker().accounting.saveDoc(EID, { kind: 'purchase_rc', partyId: A('v1'), date: today, reason: 'Goods returned', lines: pull(id, 1) }, { confirm: true })
    boss().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'P2', lines: pull(id, 1) }), { action: 'post', confirmDuplicate: true })
    assert.equal(K.notBilledValue(books(), EID, today), owed)
    assert.equal(onHand('tea'), q0 + 2); sound()
  })
  test('reversing a bill puts the goods receipt back to “not billed” without moving goods', () => {
    const owed = K.notBilledValue(books(), EID, today), v0 = K.stockValueAt(books(), EID, today)
    const id = grn([line('soap', 5, 2300)])
    const b = boss().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'R1', lines: pull(id).map((l) => ({ ...l, rate: P(2350) })) }), { action: 'post' })
    boss().accounting.reverse(b.id, { date: today, reason: 'Wrong supplier' })
    assert.equal(K.notBilledValue(books(), EID, today) - owed, P(11500))
    assert.equal(K.stockValueAt(books(), EID, today) - v0, P(11500))
    assert.equal(pull(id)[0].qty, 5); sound()
  })
  test('year-end close carries goods received but not billed; billing them next year does not change profit', () => {
    const fy = L.fyFor(books(), EID, today), next = L.ensureFy(books(), EID, fyOf(addDays(fy.end, 1)))
    grn([line('rice', 20, 1450)])
    const owed = K.notBilledValue(books(), EID, today)
    const b = books()
    // tidy up what would stop a close, then close in a copy whose clock has reached the next year
    b.journals = b.journals.filter((j) => j.entityId !== EID || j.status === 'posted')
    const before = L.balanceSheet(b, EID, { to: fy.end })
    L.closeYear(b, EID, fy.id, { by: 'u_rajiv' })
    const d1 = next.start
    assert.equal(L.accountBalance(b, EID, L.findTagged(b, EID, 'grni').id, d1), -owed)
    const open = L.balanceSheet(b, EID, { to: d1 })
    assert.equal(open.balanced, true); assert.equal(open.totalAssets, before.totalAssets)
    const p = L.profitAndLoss(b, EID, { from: d1, to: d1 }).profit
    const g = b.docs.find((d) => d.kind === 'grn' && d.entityId === EID && E.openLines({ id: d.id, kind: 'grn', lines: d.lines }, E.taken(b, EID)).some((l) => l.open > 0 && l.itemId === IT('rice')))
    const s = E.findSource(b, g.id)
    const { form } = E.billInput(b, EID, 'bill', { partyId: A('v1'), date: d1, invoiceNo: 'NY1', gstType: 'regular', itc: true, lines: E.openLines(s, E.taken(b, EID)).map((l) => E.pulledLine(s, l)) })
    L.postDirect(b, buildPurchase(b, { ...form, entityId: EID }), { by: 'u_rajiv' })
    assert.equal(L.profitAndLoss(b, EID, { from: d1, to: d1 }).profit, p)
    assert.equal(L.balanceSheet(b, EID, { to: d1 }).balanced, true)
  })
  test('supplier bill checks: number, duplicate, GSTIN, credit time limit, MSME date', () => {
    const base = bill({ partyId: A('v2'), invoiceNo: 'DUP-9', lines: [line('soap', 1, 2300)] })
    boss().erp.saveBill(EID, 'bill', base, { action: 'post' })
    assert.throws(() => maker().erp.saveBill(EID, 'bill', { ...base, invoiceNo: 'dup-9' }), /already entered/)
    assert.throws(() => maker().erp.saveBill(EID, 'bill', { ...base, invoiceNo: '' }), /Enter the supplier/)
    const id = maker().erp.saveParty(EID, { kind: 'supplier', name: 'Corner Store', creditDays: 0 })
    assert.throws(() => maker().erp.saveBill(EID, 'bill', { ...base, partyId: id, invoiceNo: 'C1' }), /no GSTIN/)
    maker().erp.saveBill(EID, 'bill', { ...base, partyId: id, invoiceNo: 'C1', gstType: 'exempt' })
    const late = `${fyOf(today).startYear - 2}-06-01`
    assert.ok(E.billProblems(books(), EID, 'bill', { ...base, invoiceNo: 'L1', refDate: late }).errors.some((x) => /last date to claim/.test(x)))
    assert.ok(E.billProblems(books(), EID, 'bill', { ...base, invoiceNo: 'M1' }).warnings.some((x) => /MSME/.test(x)))
    assert.equal(E.msmeDue({ msme: { size: 'micro', activity: 'manufacturer' }, creditDays: 60 }, '2026-11-01').due, '2026-11-16') // no agreement: 15 days
    assert.equal(E.msmeDue({ msme: { size: 'small', activity: 'service', agreement: true }, creditDays: 60 }, '2026-11-01').days, 45)
    assert.equal(E.msmeDue({ msme: { size: 'micro', activity: 'trader' } }, '2026-11-01'), null)
  })
  test('GST that cannot be claimed becomes part of the stock cost', () => {
    const v0 = K.stockValueAt(books(), EID, today)
    purchase('soap', 10, 100, 'NOITC', { itc: false })
    assert.equal(K.stockValueAt(books(), EID, today) - v0, P(1180)); sound()
  })
})

describe('Selling: order, dispatch, invoice, returns and notes', () => {
  test('dispatch moves goods out of the godown; stock value leaves only with the invoice', () => {
    const v0 = K.stockValueAt(books(), EID, today), here = atPlace('rice'), p0 = profit()
    const so = maker().accounting.saveDoc(EID, { kind: 'so', partyId: A('c1'), date: today, lines: [line('rice', 12, 1640)] }, { confirm: true })
    const dc = maker().accounting.saveDoc(EID, { kind: 'dispatch', partyId: A('c1'), date: today, lines: pull(so, 8) }, { confirm: true })
    assert.equal(atPlace('rice'), here - 8); assert.equal(atPlace('rice', K.PLACE.out(A('c1'))), 8)
    assert.equal(K.stockValueAt(books(), EID, today), v0); assert.equal(profit(), p0)
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'dispatch', partyId: A('c1'), date: today, lines: pull(so).map((l) => ({ ...l, qty: 5 })) }), /only 4 left/)
    const r = invoice(pull(dc))
    assert.equal(r.status, 'posted'); assert.equal(atPlace('rice', K.PLACE.out(A('c1'))), 0); assert.equal(atPlace('rice'), here - 8)
    assert.ok(K.stockValueAt(books(), EID, today) < v0); sound()
    assert.equal(E.stageOf(books().docs.find((d) => d.id === dc), E.taken(books(), EID), today).label, 'Invoiced')
  })
  test('stock can never go below zero: on dispatch, invoice, back-dated entry or reversal', () => {
    const have = atPlace('combo')
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'dispatch', partyId: A('c1'), date: today, lines: [line('combo', have + 1, 4590)] }, { confirm: true }), /Not enough stock/)
    assert.throws(() => maker().erp.saveBill(EID, 'invoice', bill({ partyId: A('c1'), invoiceNo: 'ZZ/1', lines: [line('combo', have + 1, 4590)] }), { action: 'submit' }), /Not enough stock/)
    const b = purchase('bran', 10, 20, 'BR1', {}); const total = onHand('bran')
    invoice([line('bran', total, 26)])
    assert.throws(() => boss().accounting.reverse(b.id, { date: today, reason: 'x' }), /Not enough stock/)
    assert.equal(books().journals.find((j) => j.id === b.id).reversedById, undefined) // rolled back
    sound()
  })
  test('stock already promised to one voucher is re-checked when a second is approved', () => {
    const have = atPlace('gold1')
    const entry = (no) => maker().erp.saveBill(EID, 'invoice', bill({ partyId: A('c1'), invoiceNo: no, lines: [line('gold1', have, 1290)] }), { action: 'submit', confirmDuplicate: true })
    const a = entry('Q/1'), b = entry('Q/2')
    checker().accounting.approveAndPost(a.id)
    assert.throws(() => checker().accounting.approveAndPost(b.id), /Not enough stock/)
    assert.equal(books().journals.find((j) => j.id === b.id).status, 'submitted')
  })
  test('invoice numbers continue the series, stay within the GST format and are not repeated', () => {
    const no = E.nextBillNo(books(), EID, 'invoice', today)
    const used = books().journals.filter((j) => j.entityId === EID && j.type === 'sales').map((j) => j.meta.gst.invoiceNo)
    assert.match(no, /^ST\/\d\d-\d\d\/\d{4}$/); assert.ok(!used.includes(no))
    const form = bill({ partyId: A('c1'), invoiceNo: no, lines: [line('rice', 1, 1640)] })
    maker().erp.saveBill(EID, 'invoice', form)
    assert.throws(() => maker().erp.saveBill(EID, 'invoice', form), /already used/)
    assert.throws(() => maker().erp.saveBill(EID, 'invoice', { ...form, invoiceNo: 'THIS/NUMBER/IS/TOO/LONG' }), /up to 16/)
    assert.notEqual(E.nextBillNo(books(), EID, 'invoice', today), no)
  })
  test('tax inclusive prices, discount, charges, round-off and free goods', () => {
    const q0 = onHand('rice')
    const r = invoice([{ ...line('rice', 3, 1722.5), discPct: 2.5, chargePct: 1 }, { ...line('rice', 1, 0) }], { inclusive: true, roundOff: true })
    const j = books().journals.find((x) => x.id === r.id)
    const net = Math.round((516750 - Math.round(516750 * 0.025)) * 1.01)
    assert.ok(Math.abs(j.meta.gst.taxable - Math.round(net / 1.05)) <= 1)
    assert.equal(j.meta.gst.total % 100, 0); assert.equal(L.sumLines(j.lines).dr, L.sumLines(j.lines).cr)
    assert.equal(onHand('rice'), q0 - 4); sound() // the free bag also leaves stock
  })
  test('goods returned: limited to what was sold, credited once, and back in stock at cost', () => {
    const p = profit(), q = onHand('rice'), v = K.stockValueAt(books(), EID, today)
    const inv = invoice([line('rice', 5, 1640)])
    const rc = maker().accounting.saveDoc(EID, { kind: 'sales_rc', partyId: A('c1'), date: today, reason: 'Goods returned', lines: pull(inv.id, 5) }, { confirm: true })
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'sales_rc', partyId: A('c1'), date: today, lines: [{ ...line('rice', 1, 1640) }] }), /pull it from/)
    assert.equal(pull(inv.id).length, 0)
    assert.equal(atPlace('rice', K.PLACE.ret(A('c1'))), -5)
    const form = bill({ partyId: A('c1'), invoiceNo: E.nextBillNo(books(), EID, 'sales_return', today), against: inv.id, reason: 'Goods returned', lines: pull(rc) })
    boss().erp.saveBill(EID, 'sales_return', form, { action: 'post' })
    assert.equal(atPlace('rice', K.PLACE.ret(A('c1'))), 0); assert.equal(onHand('rice'), q)
    assert.ok(Math.abs(profit() - p) <= 2); assert.ok(Math.abs(K.stockValueAt(books(), EID, today) - v) <= 2); sound()
    const row = L.openItems(books(), EID, { asOf: today, kind: 'receivable', partyId: A('c1') })[0]
    assert.equal(row.bills.find((b) => b.j.id === inv.id).open, 0)
  })
  test('a return must name the invoice its goods were sold on', () => {
    const a = invoice([line('rice', 2, 1640)]), b = invoice([line('rice', 3, 1640)])
    const form = bill({ partyId: A('c1'), invoiceNo: 'SR/T1', reason: 'Goods returned', against: a.id, lines: pull(b.id) })
    assert.throws(() => maker().erp.saveBill(EID, 'sales_return', form), /Make a separate note/)
  })
  test('value notes change what is owed and the GST registers, but not stock quantity', () => {
    const inv = invoice([line('rice', 10, 1640)]), q = onHand('rice'), owed = bal(A('c1'))
    const reg = () => L.registers(books(), EID, { from: today, to: today, kind: 'sales' }).reduce((t, r) => t + r.taxable, 0)
    const r0 = reg()
    const note = (kind, rate, no) => boss().erp.saveBill(EID, kind, bill({ partyId: A('c1'), invoiceNo: no, against: inv.id, reason: 'Rate difference', lines: [{ accountId: A('sal5'), desc: 'Rate difference', qty: 1, rate: P(rate), taxRate: 5 }] }), { action: 'post', confirmDuplicate: true })
    const cn = note('sales_cn', 1000, 'CN/T1'); assert.equal(bal(A('c1')), owed - P(1050)); assert.equal(reg(), r0 - P(1000))
    note('sales_dn', 400, 'DN/T1'); assert.equal(bal(A('c1')), owed - P(630)); assert.equal(reg(), r0 - P(600))
    assert.equal(onHand('rice'), q)
    assert.throws(() => note('sales_cn', 15401, 'CN/T2'), /left to reduce/)
    boss().accounting.reverse(cn.id, { date: today, reason: 'Entered twice' })
    assert.equal(reg(), r0 + P(400)) // reversing a credit note adds its value back
    assert.equal(pull(inv.id)[0].qty, 10); sound() // value notes do not use up returnable goods
  })
  test('a supplier price cut lowers the value of the goods still in stock', () => {
    const b = purchase('wheat', 10, 3400, 'WH1', {}), v = K.stockValueAt(books(), EID, today), p = profit()
    boss().erp.saveBill(EID, 'purchase_dn', bill({ partyId: A('v1'), invoiceNo: 'PD/T1', against: b.id, reason: 'Rate difference', lines: [{ itemId: IT('wheat'), qty: 1, rate: P(1000), taxRate: 0, basis: 10 }] }), { action: 'post' })
    assert.equal(K.stockValueAt(books(), EID, today), v - P(1000)); assert.equal(profit(), p); sound()
  })
  test('purchase return: goods go back, debit note follows, at the price paid', () => {
    const b = purchase('ctn', 100, 30, 'CT1', {}), q = onHand('ctn'), p = profit()
    const rc = maker().accounting.saveDoc(EID, { kind: 'purchase_rc', partyId: A('v1'), date: today, reason: 'Goods returned', lines: pull(b.id, 40) }, { confirm: true })
    assert.equal(atPlace('ctn', K.PLACE.pret(A('v1'))), 40); assert.equal(onHand('ctn'), q)
    boss().erp.saveBill(EID, 'purchase_return', bill({ partyId: A('v1'), invoiceNo: 'PR/T1', against: b.id, reason: 'Goods returned', lines: pull(rc) }), { action: 'post' })
    assert.equal(onHand('ctn'), q - 40); assert.equal(profit(), p); sound()
  })
  test('GST can be reduced by a credit note only until 30 November after the year', () => {
    assert.equal(E.gstCutoff('2026-04-01'), '2027-11-30'); assert.equal(E.gstCutoff('2027-03-31'), '2027-11-30')
  })
  test('bulk and one-click conversion make drafts for what is still open', () => {
    const so = maker().accounting.saveDoc(EID, { kind: 'so', partyId: A('c1'), date: today, lines: [line('rice', 4, 1640)] }, { confirm: true })
    const dc = maker().accounting.saveDoc(EID, { kind: 'dispatch', partyId: A('c1'), date: today, lines: pull(so) }, { confirm: true })
    const { journalId } = maker().accounting.convertDoc(dc, {})
    assert.equal(books().journals.find((j) => j.id === journalId).status, 'draft')
    assert.throws(() => maker().accounting.convertDoc(dc, {}), /cannot be converted/)
    maker().accounting.deleteDraft(journalId)
    maker().accounting.convertDoc(dc, {}) // works again once the draft is gone
  })
  test('prices: party list, default list, item price; party discount and brand charges', () => {
    const price = (itemCode, partyCode, side = 'sales') => E.priceFor(books(), EID, { side, itemId: IT(itemCode), partyId: A(partyCode), date: today })
    assert.deepEqual([price('rice', 'c2').rate, price('rice', 'c2').discPct], [P(1605), 1.5])
    assert.equal(price('rice', 'c5').rate, P(1640)); assert.equal(price('rice', 'c5').chargePct, 1) // party and brand
    assert.equal(price('tea', 'c5').chargePct, 0.5) // brand only
    assert.equal(price('rice', 'v1', 'purchase').chargePct, 0.75)
    maker().erp.savePriceRule(EID, { side: 'sales', type: 'party', partyId: A('c2'), pct: '' })
    assert.equal(price('rice', 'c2').discPct, 0)
    assert.throws(() => maker().erp.savePriceRule(EID, { side: 'sales', type: 'party', partyId: A('c2'), pct: 101 }), /0 and 100/)
  })
  test('commission: by brand, less returns, booked once, with TDS for outside agents only', () => {
    const before = E.commissionRows(books(), EID, { side: 'sales', from: fyStart(), to: today }).find((r) => r.agent.id === 'ag_ravi').commission
    const inv = invoice([line('rice', 10, 1000), line('gold1', 1, 1000)], { agentId: 'ag_ravi' })
    const row = () => E.commissionRows(books(), EID, { side: 'sales', from: fyStart(), to: today }).find((r) => r.agent.id === 'ag_ravi')
    assert.equal(row().commission - before, P(100) + P(15))
    boss().erp.bookCommission(EID, { side: 'sales', agentId: 'ag_ravi', from: fyStart(), to: today, date: today }, { action: 'post' })
    assert.equal(row().commission, 0); assert.ok(row().rows.find((r) => r.j.id === inv.id).settled)
    assert.throws(() => boss().erp.bookCommission(EID, { side: 'sales', agentId: 'ag_ravi', from: fyStart(), to: today, date: today }, { action: 'post' }), /no commission/)
    const j = books().journals.at(-1); assert.equal(j.meta.tds.section, '194H'); assert.equal(j.meta.tds.amount, Math.round((before + P(115)) * 0.02)); sound()
  })
})

describe('Bill-wise money', () => {
  const row = (id, kind = 'receivable') => L.openItems(books(), EID, { asOf: today, kind, partyId: id })[0]
  const customer = () => maker().erp.saveParty(EID, { kind: 'customer', name: 'Test Buyer', creditDays: 10 })
  const receipt = (id, amount, x = {}) => boss().accounting.createVoucher(EID, 'receipt', { date: today, bankId: A('bank'), payerId: id, amount, ref: `UTR${amount}`, ...x }, { action: 'post', confirmDuplicate: true })
  test('chosen bills come first, the rest goes to the oldest, and an advance can be held', () => {
    const c = customer()
    const a = invoice([line('rice', 1, 1000)], { partyId: c }), b = invoice([line('rice', 2, 1000)], { partyId: c })
    receipt(c, P(1200), { alloc: [{ id: b.id, amt: P(1200) }] })
    assert.equal(row(c).bills.find((x) => x.j.id === a.id).open, P(1050)); assert.equal(row(c).bills.find((x) => x.j.id === b.id).open, P(900))
    const held = receipt(c, P(500), { onAccount: true })
    assert.equal(row(c).advance, P(500)); assert.equal(row(c).net, bal(c))
    maker().finance.linkCredit(EID, { kind: 'receivable', partyId: c, creditId: held.id, date: today, items: [{ billId: a.id, amt: P(500) }] })
    assert.equal(row(c).advance, 0); assert.equal(row(c).bills.find((x) => x.j.id === a.id).open, P(550))
    assert.throws(() => maker().finance.linkCredit(EID, { kind: 'receivable', partyId: c, creditId: held.id, date: today, items: [{ billId: b.id, amt: 1 }] }), /can be linked/)
    assert.throws(() => receipt(c, P(5000), { alloc: [{ id: a.id, amt: P(551) }] }), /is open/)
    maker().finance.unlinkCredit(EID, books().allocs.at(-1).id); assert.equal(row(c).advance, P(500))
  })
  test('a bounced cheque reopens the bills it paid; bank charges can be recovered without GST', () => {
    const c = customer(), inv = invoice([line('rice', 1, 1000)], { partyId: c })
    const r = receipt(c, P(1050), { alloc: [{ id: inv.id, amt: P(1050) }] })
    assert.equal(row(c).outstanding, 0)
    const bank = bal(A('bank'))
    boss().finance.returnCheque(EID, { entryId: r.id, date: today, reason: 'Funds insufficient', charges: P(295), recover: P(300) }, { action: 'post' })
    assert.equal(row(c).bills.find((x) => x.j.id === inv.id).open, P(1050)); assert.equal(row(c).outstanding, P(1350)); assert.equal(row(c).net, bal(c))
    assert.equal(bal(A('bank')), bank - P(1345))
    assert.throws(() => boss().finance.returnCheque(EID, { entryId: r.id, date: today, reason: 'Funds insufficient' }, { action: 'post' }), /Choose the receipt/)
    assert.equal(F.dishonourDates('2026-12-01').notice, '2026-12-31'); sound()
  })
  test('a reversed invoice and its reversal cancel each other, not other bills', () => {
    const c = customer(), a = invoice([line('rice', 1, 1000)], { partyId: c }), b = invoice([line('rice', 2, 1000)], { partyId: c })
    boss().accounting.reverse(b.id, { date: today, reason: 'Wrong customer' })
    assert.equal(row(c).bills.find((x) => x.j.id === a.id).open, P(1050)); assert.equal(row(c).outstanding, P(1050))
    assert.ok(!T.settlement(books(), EID, { asOf: today, kind: 'sales' }).docs.some((d) => d.j.id === b.id))
  })
  test('last year’s open bills keep their own dates after the year is closed', () => {
    const fy = L.fyFor(books(), EID, today)
    const ob = books().journals.find((j) => j.entityId === EID && j.type === 'opening' && j.source === 'close' && j.date === fy.start)
    assert.ok(ob)
    const carried = L.openItems(books(), EID, { asOf: fy.start, kind: 'receivable' }).flatMap((r) => r.bills).filter((b) => b.carried)
    assert.ok(carried.length > 3); assert.ok(carried.every((b) => b.j.date < fy.start))
    for (const r of L.openItems(books(), EID, { asOf: today, kind: 'payable' })) assert.equal(r.net + bal(r.party.id), 0)
  })
  test('write-offs need a reason, clear the bill and leave GST alone', () => {
    const c = customer(), inv = invoice([line('rice', 1, 1000)], { partyId: c })
    const gst = L.gstSummary(books(), EID, { from: today, to: today }).totalOut
    assert.throws(() => boss().finance.writeOff(EID, { kind: 'receivable', partyId: c, billId: inv.id, amount: P(5), reason: 'round_off', date: today, narration: 'small difference' }), /below ₹1/)
    boss().finance.writeOff(EID, { kind: 'receivable', partyId: c, billId: inv.id, amount: P(50), reason: 'discount', date: today, narration: 'Cash discount agreed' }, { action: 'post' })
    assert.equal(row(c).bills[0].open, P(1000)); assert.equal(L.gstSummary(books(), EID, { from: today, to: today }).totalOut, gst); sound()
  })
  test('credit days of zero mean the bill is due the same day', () => {
    const c = maker().erp.saveParty(EID, { kind: 'customer', name: 'Cash Buyer', creditDays: 0 })
    invoice([line('rice', 1, 1000)], { partyId: c })
    assert.equal(T.settlement(books(), EID, { asOf: today, kind: 'sales' }).docs.find((d) => d.party.id === c).dueDate, today)
  })
})

describe('Finance vouchers', () => {
  test('GST credit is used in the legal order', () => {
    const heads = (igst, cgst, sgst) => ({ igst, cgst, sgst })
    // IGST credit first, towards whichever of CGST / SGST is short
    let r = gstSetOff(heads(0, 80, 80), heads(100, 60, 0))
    assert.deepEqual([r.cash, r.left], [0, heads(0, 0, 0)])
    // CGST and SGST credit never pay each other
    r = gstSetOff(heads(0, 0, 100), heads(0, 150, 0)); assert.equal(r.cash, 100); assert.equal(r.left.cgst, 150)
    // leftover CGST, then SGST, pays IGST
    r = gstSetOff(heads(100, 10, 10), heads(20, 60, 60)); assert.deepEqual([r.cash, r.left], [0, heads(0, 0, 20)])
    r = gstSetOff(heads(50, 50, 50), heads(0, 0, 0)); assert.equal(r.cash, 150)
  })
  test('month set-off clears the GST ledgers once, in month order', () => {
    const last = monthKey(addMonths(monthStart(today), -1)), fy = L.fyFor(books(), EID, today)
    if (`${last}-01` < fy.start) return // in April the last month is in the closed year
    const p = F.gstPosition(books(), EID, last)
    if (p.done) { assert.throws(() => boss().finance.gstAdjust(EID, { kind: 'setoff', month: last, date: today, bankId: A('bank') }, { action: 'post' }), /already entered/); return }
    assert.throws(() => boss().finance.gstAdjust(EID, { kind: 'setoff', month, date: today, bankId: A('bank') }, { action: 'post' }), /first|after/)
    const r = boss().finance.gstAdjust(EID, { kind: 'setoff', month: last, date: today, bankId: A('bank'), interest: P(120), lateFee: P(50) }, { action: 'post' })
    const j = books().journals.find((x) => x.id === r.id)
    assert.equal(j.lines.find((l) => l.accountId === A('bank'))?.cr || 0, p.cash + P(170))
    assert.throws(() => boss().finance.gstAdjust(EID, { kind: 'setoff', month: last, date: today, bankId: A('bank') }, { action: 'post' }), /already entered/); sound()
  })
  test('rule 37: credit on a bill unpaid for 180 days is reversed, then reclaimed once it is paid', () => {
    const rows = F.rule37Rows(books(), EID, today)
    if (!rows.length) return // the demo bill needs a day more than 180 days into the year
    const x = rows[0]; assert.equal(x.total, P(4320))
    assert.throws(() => maker().finance.reverseItc(EID, { rule: 'rule37', date: today, billIds: ['nope'] }), /Choose bills/)
    boss().finance.reverseItc(EID, { rule: 'rule37', date: today, billIds: [x.j.id] }, { action: 'post' })
    assert.equal(F.rule37Rows(books(), EID, today).length, 0)
    let g = L.gstSummary(books(), EID, { from: today, to: today }); assert.equal(g.temporary.cgst + g.temporary.sgst, P(4320))
    boss().accounting.createVoucher(EID, 'payment', { date: today, bankId: A('bank'), payeeId: x.party.id, amount: x.open, ref: 'UTR991' }, { action: 'post' })
    const back = F.rule37Rows(books(), EID, today)[0]; assert.equal(back.reclaim, true)
    boss().finance.reverseItc(EID, { rule: 'rule37', reclaim: true, date: today, billIds: [x.j.id] }, { action: 'post', confirmDuplicate: true })
    g = L.gstSummary(books(), EID, { from: today, to: today }); assert.equal(g.reclaimed.cgst + g.reclaimed.sgst, P(4320))
    assert.equal(F.rule37Rows(books(), EID, today).length, 0); assert.equal(bal(L.findTagged(books(), EID, 'itc_hold').id), 0); sound()
  })
  test('a permanent reversal is an expense, cannot be reclaimed, and needs a working', () => {
    const p = profit()
    assert.throws(() => boss().finance.reverseItc(EID, { rule: 's17_5', date: today, cgst: P(90), sgst: P(90) }, { action: 'post' }), /worked out/)
    boss().finance.reverseItc(EID, { rule: 's17_5', date: today, cgst: P(90), sgst: P(90), narration: 'Tea given as samples' }, { action: 'post' })
    assert.equal(profit(), p - P(180)); assert.equal(L.gstSummary(books(), EID, { from: today, to: today }).permanent.cgst, P(90))
    assert.throws(() => boss().finance.reverseItc(EID, { rule: 's17_5', reclaim: true, date: today, cgst: P(90), narration: 'again please' }, { action: 'post' }), /cannot be reclaimed/); sound()
  })
  test('expense with GST, reverse charge and TDS balances, and reaches the GST and TDS registers', () => {
    const go = (x) => boss().accounting.createVoucher(EID, 'expense', { date: today, partyId: A('v4'), invoiceNo: 'EX1', lines: [{ accountId: A('prof'), taxable: P(10000), rate: 18 }], tdsSection: '194J-P', ...x }, { action: 'post', confirmDuplicate: true })
    const owed = -bal(A('v4'))
    const r = go({}); const j = books().journals.find((x) => x.id === r.id)
    assert.equal(-bal(A('v4')) - owed, P(11800 - 1000)); assert.equal(j.meta.tds.base, P(10000)) // TDS on the value before GST
    const d = T.tdsRegister(books(), EID, { from: today, to: today }).deductions.find((x) => x.j.id === r.id)
    assert.equal(d.payee, 'Kaveri Packaging'); assert.equal(d.base, P(10000))
    assert.ok(L.registers(books(), EID, { from: today, to: today, kind: 'purchase' }).some((x) => x.j.id === r.id))
    const rcm = L.gstSummary(books(), EID, { from: today, to: today }).rcm.cgst
    go({ partyId: '', paidFromId: A('cash'), rcm: true, tdsSection: '', invoiceNo: 'EX2' })
    assert.equal(L.gstSummary(books(), EID, { from: today, to: today }).rcm.cgst - rcm, P(900))
    assert.throws(() => go({ partyId: '', paidFromId: A('cash'), tdsSection: '' }), /Only a GST-registered supplier/); sound()
  })
  test('a post-dated cheque stays out of the books until banked, can bounce, and cannot be banked twice', () => {
    const stage = (id) => F.pdcStage(books(), books().pdcs.find((p) => p.id === id), today).key
    const n = books().journals.length, owed = bal(A('c1'))
    const id = maker().finance.savePdc(EID, { dir: 'in', partyId: A('c1'), chequeNo: '555111', amount: P(5000), on: addDays(today, -5), chequeDate: today, bank: 'Canara Bank' })
    assert.equal(books().journals.length, n); assert.equal(stage(id), 'due')
    assert.throws(() => maker().finance.savePdc(EID, { dir: 'in', partyId: A('c1'), chequeNo: '555111', amount: P(1), on: today, chequeDate: today, bank: 'X' }), /already in the list/)
    const early = books().pdcs.find((p) => p.chequeNo === '778120').id
    assert.throws(() => maker().finance.depositPdc(EID, early, { date: today, bankId: A('bank') }), /before/)
    const stale = books().pdcs.find((p) => p.chequeNo === '100934').id
    assert.throws(() => maker().finance.depositPdc(EID, stale, { date: today, bankId: A('bank') }), /3 months old/)
    const r = boss().finance.depositPdc(EID, id, { date: today, bankId: A('bank') }, { action: 'post' })
    assert.equal(stage(id), 'done'); assert.equal(bal(A('c1')), owed - P(5000))
    assert.throws(() => boss().finance.depositPdc(EID, id, { date: today, bankId: A('bank') }, { action: 'post' }), /already in the books/)
    boss().finance.returnCheque(EID, { entryId: r.id, date: today, reason: 'Payment stopped' }, { action: 'post' })
    assert.equal(stage(id), 'returned'); assert.equal(bal(A('c1')), owed); sound()
  })
  test('a reversing journal is reversed on its date, once', () => {
    const prov = bal(A('prov')), due = F.autoReversals(books(), EID, today).filter((r) => r.due).length
    if (!due) return
    assert.throws(() => maker().finance.postReversals(EID), /cannot/)
    assert.equal(checker().finance.postReversals(EID), due)
    assert.equal(bal(A('prov')) - prov, P(4260) * due)
    assert.throws(() => checker().finance.postReversals(EID), /No reversals/)
    assert.throws(() => maker().finance.saveReversing(EID, { date: today, reverseOn: today, narration: 'x', lines: [] }), /after/); sound()
  })
  test('online payments: two people always, and recently changed bank details need someone else', () => {
    const due = F.paymentDues(books(), EID, today).find((d) => d.party.bank && d.payable > 0)
    const other = books().paymentRuns[0]
    assert.throws(() => maker().finance.decidePaymentRun(EID, other.id, true), /cannot approve/)
    assert.ok(F.paymentDues(books(), EID, today).some((d) => d.inBatch > 0)) // bills in a batch cannot be paid twice
    const run = boss().finance.createPaymentRun(EID, { bankId: A('bank'), date: today, lines: due ? [{ billId: due.j.id, partyId: due.party.id, amount: due.payable }] : other.lines.slice(0, 0) }).id
    assert.throws(() => boss().finance.decidePaymentRun(EID, run, true), /prepared a payment batch/)
    assert.throws(() => boss().finance.createPaymentRun(EID, { bankId: A('bank'), date: today, lines: [{ billId: due.j.id, partyId: due.party.id, amount: 100 }] }), /can be paid/)
    const party = books().accounts.find((a) => a.id === due.party.id)
    checker().erp.saveParty(EID, { ...party, kind: 'supplier', bank: { name: 'New Bank', acc: '123456789012', ifsc: 'HDFC0009999' } })
    assert.throws(() => checker().finance.decidePaymentRun(EID, run, true), /someone else must approve/)
    as('u_arun').finance.decidePaymentRun(EID, run, true)
    assert.throws(() => maker().finance.paymentFile(EID, run), /cannot/)
    assert.equal(as('u_arun').finance.paymentFile(EID, run)[0][1], '123456789012')
    assert.ok(store.get().audit.some((a) => a.action === 'payments.file'))
    assert.throws(() => checker().finance.payRun(EID, run, { date: today, refs: {} }), /UTR/)
    checker().finance.payRun(EID, run, { date: today, refs: { [due.party.id]: 'UTR0012345' } })
    assert.equal(L.openItems(books(), EID, { asOf: today, kind: 'payable', partyId: due.party.id })[0].bills.find((b) => b.j.id === due.j.id).open, 0)
    const j = books().journals.at(-1); assert.deepEqual([j.status, j.createdBy, j.approvedBy], ['posted', 'u_rajiv', 'u_arun']); sound()
  })
  test('milestones: done, certified by someone else, then billed once for the exact contract value', () => {
    const id = maker().finance.saveMilestone(EID, { title: 'Racking', partyId: A('mc1'), ledgerId: A('cwip'), value: P(1000.01), taxRate: 18, steps: [{ name: 'A', pct: 33.33 }, { name: 'B', pct: 33.33 }, { name: 'C', pct: 33.34 }] })
    const plan = () => books().milestones.find((m) => m.id === id)
    assert.equal(plan().steps.reduce((t, s) => t + s.amount, 0), P(1000.01))
    assert.throws(() => maker().finance.billMilestone(EID, id, 'S1', { invoiceNo: 'M1', date: today }), /Certify/)
    maker().finance.milestoneDone(EID, id, 'S1', { on: today, note: 'Installed' })
    assert.throws(() => maker().finance.certifyMilestone(EID, id, 'S1', true), /cannot/)
    checker().finance.certifyMilestone(EID, id, 'S1', true)
    boss().finance.billMilestone(EID, id, 'S1', { invoiceNo: 'M1', date: today }, { action: 'post' })
    assert.equal(F.milestoneStage(books(), plan().steps[0]).key, 'billed')
    assert.throws(() => boss().finance.billMilestone(EID, id, 'S1', { invoiceNo: 'M2', date: today }, { action: 'post' }), /billed once/)
    assert.throws(() => maker().finance.saveMilestone(EID, { title: 'Bad', partyId: A('mc1'), ledgerId: A('cwip'), value: P(100), steps: [{ name: 'A', pct: 90 }] }), /100%/); sound()
  })
})

describe('Inventory, job work and production', () => {
  const doc = (id) => books().stockDocs.find((d) => d.id === id)
  test('production: materials out at average cost, finished goods in at that cost plus conversion', () => {
    const before = K.stockValueAt(books(), EID, today), q = onHand('gold1'), p = profit()
    const need = S.bomNeeds(books().boms.find((b) => b.id === 'bom_gold1'), 4)
    assert.deepEqual(need.uses.map((u) => u.qty), [2, 102, 4]); assert.equal(need.charges, P(140)) // pouches include 2% wastage
    const form = { date: today, bomId: 'bom_gold1', itemId: IT('gold1'), qty: 4, ...need }
    assert.throws(() => maker().stock.saveStockDoc(EID, 'assemble', form, { action: 'post' }), /checker/)
    const r = maker().stock.saveStockDoc(EID, 'assemble', form, { action: 'submit' })
    assert.equal(onHand('gold1'), q)
    const preview = checker().stock.previewCost(r.id); assert.equal(preview.in, preview.out + P(140)); assert.equal(doc(r.id).status, 'submitted')
    checker().stock.approveStockDoc(r.id)
    assert.equal(onHand('gold1'), q + 4); assert.equal(K.stockValueAt(books(), EID, today) - before, P(140)); assert.equal(profit() - p, P(140))
    assert.deepEqual(doc(r.id).value, preview); sound()
    boss().stock.cancelStockDoc(r.id, 'Wrong quantity')
    assert.equal(onHand('gold1'), q); assert.equal(K.stockValueAt(books(), EID, today), before)
  })
  test('production cannot use material that is not there, or be cancelled once the goods are sold', () => {
    assert.throws(() => maker().stock.saveStockDoc(EID, 'assemble', { date: today, itemId: IT('combo'), qty: 1, uses: [{ itemId: IT('wheat'), qty: 9999 }] }, { action: 'submit' }), /Not enough stock/)
    const r = boss().stock.saveStockDoc(EID, 'assemble', { date: today, itemId: IT('gold5'), qty: 2, uses: [{ itemId: IT('sugar'), qty: 1 }] }, { action: 'post' })
    assert.equal(doc(r.id).selfApproved, true)
    invoice([line('gold5', 2, 1240)])
    assert.throws(() => boss().stock.cancelStockDoc(r.id, 'x'), /Not enough stock/)
    assert.equal(doc(r.id).status, 'posted')
  })
  test('by-products reduce the cost, and taking goods apart splits their cost without gain or loss', () => {
    const v = K.stockValueAt(books(), EID, today)
    const r = boss().stock.saveStockDoc(EID, 'assemble', { date: today, itemId: IT('atta'), qty: 9, uses: [{ itemId: IT('wheat'), qty: 1 }], byProducts: [{ itemId: IT('bran'), qty: 8, rate: P(22) }], charges: P(150) }, { action: 'post' })
    assert.equal(doc(r.id).value.in, doc(r.id).value.out + P(150)); assert.equal(K.stockValueAt(books(), EID, today) - v, P(150))
    const p = profit()
    const d = boss().stock.saveStockDoc(EID, 'disassemble', { date: today, itemId: IT('combo'), qty: 1, lines: [{ itemId: IT('deterg'), qty: 1 }, { itemId: IT('soap'), qty: 1 }] }, { action: 'post' })
    assert.equal(doc(d.id).value.in, doc(d.id).value.out); assert.equal(profit(), p); sound()
  })
  test('floor: requests are issued in parts, material stays ours, and unused material comes back', () => {
    const v = K.stockValueAt(books(), EID, today)
    const req = maker().stock.saveStockDoc(EID, 'floor_request', { date: today, teamId: 'tm_pack', lines: [{ itemId: IT('ctn'), qty: 10 }] }, { action: 'post' })
    const src = { kind: 'floor_request', id: req.id, line: 'L1' }
    const give = (qty) => maker().stock.saveStockDoc(EID, 'floor_issue', { date: today, teamId: 'tm_pack', lines: [{ itemId: IT('ctn'), qty, src }] }, { action: 'post' })
    const floor = atPlace('ctn', 'loc_pack')
    give(6); assert.throws(() => give(5), /only 4 left/)
    assert.equal(S.stockStage(books(), doc(req.id), today).key, 'part')
    assert.equal(atPlace('ctn', 'loc_pack'), floor + 6); assert.equal(K.stockValueAt(books(), EID, today), v)
    maker().stock.saveStockDoc(EID, 'floor_return', { date: today, teamId: 'tm_pack', lines: [{ itemId: IT('ctn'), qty: floor + 6 }] }, { action: 'post' })
    assert.equal(atPlace('ctn', 'loc_pack'), 0)
    assert.throws(() => maker().stock.saveStockDoc(EID, 'floor_return', { date: today, teamId: 'tm_pack', lines: [{ itemId: IT('ctn'), qty: 1 }] }, { action: 'post' }), /Not enough stock/)
    assert.throws(() => maker().stock.cancelStockDoc(req.id, 'x'), /Another document/)
  })
  test('material issue charges the ledger chosen, and cancelling it undoes both sides', () => {
    const p = profit(), exp = bal(A('samples')), q = onHand('tea')
    const r = maker().stock.saveStockDoc(EID, 'issue', { date: today, reason: 'Own use', chargeTo: A('samples'), lines: [{ itemId: IT('tea'), qty: 2 }] }, { action: 'submit' })
    checker().stock.approveStockDoc(r.id)
    const cost = doc(r.id).value.out, j = books().journals.find((x) => x.id === doc(r.id).journalId)
    assert.equal(bal(A('samples')) - exp, cost); assert.equal(p - profit(), cost); assert.equal(onHand('tea'), q - 2)
    assert.deepEqual([j.status, j.createdBy, j.approvedBy], ['posted', 'u_meera', 'u_prakash']); sound()
    assert.throws(() => checker().stock.cancelStockDoc(r.id, 'x'), /cannot/)
    boss().stock.cancelStockDoc(r.id, 'Entered twice')
    assert.equal(profit(), p); assert.equal(bal(A('samples')), exp); assert.equal(onHand('tea'), q); sound()
  })
  test('a count is compared with our own records at that location', () => {
    const have = atPlace('ctn', 'loc_pack')
    const r = maker().stock.saveStockDoc(EID, 'adjust', { date: today, placeId: 'loc_pack', reason: 'Physical count', lines: [{ itemId: IT('ctn'), counted: have + 1, book: 9999, qty: 500 }] }, { action: 'submit' })
    assert.deepEqual([doc(r.id).lines[0].book, doc(r.id).lines[0].qty], [have, 1])
    assert.throws(() => maker().stock.saveStockDoc(EID, 'adjust', { date: today, reason: 'Physical count', lines: [{ itemId: IT('ctn'), counted: atPlace('ctn') }] }), /differs from the books/)
    checker().stock.rejectStockDoc(r.id, 'Count again'); assert.equal(doc(r.id).status, 'draft')
    maker().stock.cancelStockDoc(r.id); assert.equal(doc(r.id), undefined)
  })
  test('transfers are in transit until received; a shortage is written off with approval; other GSTINs need an invoice', () => {
    const v = K.stockValueAt(books(), EID, today), q = onHand('dish')
    const t = maker().stock.saveStockDoc(EID, 'transfer', { date: today, toPlaceId: 'loc_peenya', lines: [{ itemId: IT('dish'), qty: 10 }] }, { action: 'post' })
    assert.equal(atPlace('dish', K.PLACE.transit(t.id)), 10); assert.equal(K.stockValueAt(books(), EID, today), v)
    assert.throws(() => maker().stock.receiveStock(t.id, { date: today, lines: [{ lineId: 'L1', qty: 11 }] }), /still out/)
    maker().stock.receiveStock(t.id, { date: today, lines: [{ lineId: 'L1', qty: 8 }] })
    assert.equal(atPlace('dish', 'loc_peenya'), 8)
    assert.throws(() => maker().stock.cancelStockDoc(t.id, 'x'), /already been received/)
    const lost = { date: today, placeId: K.PLACE.transit(t.id), reason: 'Lost or stolen', lines: [{ itemId: IT('dish'), qty: -2, src: { kind: 'transfer', id: t.id, line: 'L1' } }] }
    assert.throws(() => maker().stock.saveStockDoc(EID, 'adjust', { ...lost, lines: [{ ...lost.lines[0], qty: -3 }] }, { action: 'submit' }), /still in transit/)
    checker().stock.approveStockDoc(maker().stock.saveStockDoc(EID, 'adjust', lost, { action: 'submit' }).id)
    assert.equal(S.stockStage(books(), doc(t.id), today).label, 'Received, shortage written off'); assert.equal(onHand('dish'), q - 2); sound()
    const far = maker().stock.saveLocation(EID, { name: 'Hosur depot', type: 'branch', gstin: books().accounts.find((a) => a.id === A('c5')).gstin })
    assert.throws(() => maker().stock.saveStockDoc(EID, 'transfer', { date: today, toPlaceId: far, lines: [{ itemId: IT('dish'), qty: 1 }] }), /taxable supply/)
  })
  test('goods on a returnable challan can come back or be invoiced, never both', () => {
    const q = onHand('soap')
    const r = maker().stock.saveStockDoc(EID, 'rdc', { date: today, partyId: A('c1'), reason: 'Sale on approval', dueOn: addDays(today, 30), lines: [{ itemId: IT('soap'), qty: 5 }] }, { action: 'post' })
    assert.equal(onHand('soap'), q)
    maker().stock.receiveStock(r.id, { date: today, lines: [{ lineId: 'L1', qty: 2 }] })
    const s = E.sourcesFor(books(), EID, 'invoice', { partyId: A('c1') }).find((x) => x.id === r.id); assert.equal(s.lines[0].open, 3)
    invoice([{ ...E.pulledLine(s, s.lines[0]), rate: P(2620), taxRate: 18 }])
    assert.equal(onHand('soap'), q - 3); assert.equal(S.stockStage(books(), doc(r.id), today).label, 'Returned or sold')
    assert.throws(() => maker().stock.receiveStock(r.id, { date: today, lines: [{ lineId: 'L1', qty: 1 }] }), /still out/)
    assert.throws(() => maker().stock.saveStockDoc(EID, 'rdc', { date: today, partyId: A('c1'), reason: 'Sale on approval', dueOn: addMonths(today, 7), lines: [{ itemId: IT('soap'), qty: 1 }] }), /6 months/)
  })
  test('job work: material stays ours, output carries material and job charges, limits are one and three years', () => {
    const v = K.stockValueAt(books(), EID, today), p = profit()
    const out = maker().stock.saveStockDoc(EID, 'jw_out', { date: today, partyId: A('jw1'), process: 'Milling', lines: [{ itemId: IT('wheat'), qty: 5 }] }, { action: 'post' })
    assert.equal(K.stockValueAt(books(), EID, today), v)
    const use = (qty) => ({ challanId: out.id, lineId: 'L1', itemId: IT('tea'), qty })
    const back = (x) => ({ date: today, partyId: A('jw1'), uses: [use(3)], returned: [use(1)], charges: P(450), lines: [{ itemId: IT('atta'), qty: 27 }], ...x })
    assert.throws(() => maker().stock.saveStockDoc(EID, 'jw_in', back({ uses: [use(5)] })), /still with the job worker/)
    const r = boss().stock.saveStockDoc(EID, 'jw_in', back(), { action: 'post' })
    assert.equal(doc(r.id).uses[0].itemId, IT('wheat')) // the item comes from our challan, not from the form
    assert.equal(K.stockValueAt(books(), EID, today) - v, P(450)); assert.equal(profit() - p, P(450))
    assert.equal(S.jobWorkLines(books(), EID).find((x) => x.doc.id === out.id).open, 1)
    assert.equal(S.jobWorkDue({ date: '2026-12-01' }), '2027-11-30'); assert.equal(S.jobWorkDue({ date: '2026-12-01', goodsType: 'capital' }), '2029-11-30')
    assert.throws(() => maker().stock.cancelStockDoc(out.id, 'x'), /already uses this challan/); sound()
  })
  test('customers’ goods held for job work are never our stock', () => {
    const v = K.stockValueAt(books(), EID, today), x = S.heldForCustomers(books(), EID)[0]
    assert.equal(x.open, 80)
    const src = { kind: 'jwi_in', id: x.doc.id, line: 'L1' }
    assert.throws(() => maker().stock.saveStockDoc(EID, 'jwi_out', { date: today, partyId: A('cj1'), lines: [{ desc: 'Tea', unit: 'kg', qty: 81, src }] }, { action: 'post' }), /only 80 left/)
    assert.throws(() => maker().stock.saveStockDoc(EID, 'jwi_out', { date: today, partyId: A('c1'), lines: [{ desc: 'Tea', unit: 'kg', qty: 1, src }] }, { action: 'post' }), /another customer/)
    maker().stock.saveStockDoc(EID, 'jwi_out', { date: today, partyId: A('cj1'), lines: [{ desc: 'Tea', unit: 'kg', qty: 80, src }] }, { action: 'post' })
    assert.equal(S.heldForCustomers(books(), EID)[0].open, 0); assert.equal(K.stockValueAt(books(), EID, today), v)
  })
  test('locked periods and future dates are refused for every document that moves goods', () => {
    const lock = books().settings[EID].lockedUpTo
    const move = (date) => maker().stock.saveStockDoc(EID, 'transfer', { date, toPlaceId: 'loc_peenya', lines: [{ itemId: IT('rice'), qty: 1 }] }, { action: 'post' })
    assert.throws(() => move(addDays(today, 1)), /future/)
    if (lock) { assert.throws(() => move(lock), /locked|closed/); assert.throws(() => grn([line('rice', 1, 1450)], { date: lock }), /locked|closed/) }
  })
  test('sub items take tax and unit from the main item, which cannot be sold itself', () => {
    const main = maker().erp.saveItem(EID, { name: 'Toor dal', unit: 'bag', hsn: '0713', rate: 5 })
    const sub = maker().erp.saveItem(EID, { parentId: main, variant: '5 kg', price: P(600), rate: 18, unit: 'kg' })
    const it = books().items.find((i) => i.id === sub)
    assert.deepEqual([it.name, it.rate, it.unit, it.hsn], ['Toor dal – 5 kg', 5, 'bag', '0713'])
    assert.throws(() => maker().erp.saveBill(EID, 'bill', bill({ partyId: A('v1'), invoiceNo: 'TD', lines: [{ itemId: main, qty: 1, rate: 100, taxRate: 5 }] })), /choose a sub item/)
    assert.throws(() => maker().erp.saveItem(EID, { parentId: IT('rice'), variant: '10 kg' }), /already used/)
    assert.throws(() => maker().erp.saveItem(EID, { parentId: sub, variant: 'x' }), /cannot have its own/)
    assert.throws(() => maker().erp.saveItem(EID, { id: IT('rice'), name: 'Premium rice 25 kg', unit: 'kg', rate: 5 }), /unit cannot change/)
    assert.ok(!E.tradeItems(books(), EID).some((i) => i.id === main))
  })
  test('a bill of material edit makes a new version; only one is active for each item', () => {
    const bom = books().boms[0]
    maker().stock.saveBom(EID, { ...bom, qty: 2, charges: P(80) })
    assert.equal(books().boms[0].version, 2)
    assert.throws(() => maker().stock.saveBom(EID, { itemId: bom.itemId, qty: 1, lines: [{ itemId: IT('sugar'), qty: 1 }] }), /already has/)
    assert.throws(() => maker().stock.saveBom(EID, { itemId: IT('bran'), qty: 1, lines: [{ itemId: IT('bran'), qty: 1 }] }), /from itself/)
  })
})

describe('Counter and marketplace sales', () => {
  const sale = (lines, payments, x = {}) => maker().erp.counterBill(EID, { date: today, lines, payments, ...x })
  const at = (code, qty) => ({ itemId: IT(code), qty, rate: R.counterPrice(books().items.find((i) => i.id === IT(code))) })
  test('counter bills move goods at once, and one voucher for the day ties tax, money and stock', () => {
    const v = K.stockValueAt(books(), EID, today), q = onHand('rice'), here = atPlace('rice'), cash = bal(A('cash')), gst0 = L.gstSummary(books(), EID, { from: today, to: today }).totalOut
    assert.throws(() => sale([at('rice', 1)], { cash: P(1) }), /less than the bill/)
    const t = R.counterTotals(books(), [at('rice', 1), { ...at('deterg', 1), discPct: 5 }])
    sale([at('rice', 1), { ...at('deterg', 1), discPct: 5 }], { cash: t.payable - P(500), upi: P(500) })
    assert.equal(atPlace('rice'), here - 1); assert.equal(onHand('rice'), q); assert.equal(K.stockValueAt(books(), EID, today), v)
    const open = R.openBills(books(), EID, today), taken = open.reduce((s, b) => s + b.total, 0), inCash = open.reduce((s, b) => s + (b.payments.cash || 0), 0)
    const r = boss().erp.closeCounterDay(EID, today, { action: 'post' })
    assert.equal(r.bills, open.length); assert.equal(bal(A('cash')) - cash, inCash)
    const j = books().journals.find((x) => x.id === r.id)
    assert.equal(j.meta.gst.total, taken); assert.equal(L.sumLines(j.lines).dr, taken + (j.lines.find((l) => books().accounts.find((a) => a.id === l.accountId).tags?.includes('round_off'))?.dr || 0))
    assert.equal(L.gstSummary(books(), EID, { from: today, to: today }).totalOut - gst0, j.meta.gst.cgst + j.meta.gst.sgst)
    assert.equal(onHand('rice'), q - open.flatMap((b) => b.lines).filter((l) => l.itemId === IT('rice')).reduce((s, l) => s + l.qty, 0))
    assert.throws(() => boss().erp.closeCounterDay(EID, today, { action: 'post' }), /no open counter bills/)
    boss().accounting.reverse(r.id, { date: today, reason: 'Wrong day' })
    assert.equal(R.openBills(books(), EID, today).length, open.length); sound() // the bills can be closed again
  })
  test('cash limit, customer details on large bills, and cancelling', () => {
    const big = (total, payments, customer) => R.counterProblems(books(), EID, { lines: [{ itemId: IT('rice'), qty: 1, rate: total }], payments, customer })
    assert.ok(big(P(200000), { cash: P(200000) }, { name: 'A', address: 'B' }).some((x) => /269ST/.test(x)))
    assert.ok(big(P(50000), { upi: P(50000) }, {}).some((x) => /name and address/.test(x)))
    assert.deepEqual(big(P(199999), { cash: P(199999) }, { name: 'A', address: 'B' }), [])
    const here = atPlace('atta'), t = R.counterTotals(books(), [at('atta', 2)])
    const b = sale([at('atta', 2)], { upi: t.payable })
    assert.throws(() => maker().erp.cancelCounterBill(EID, b.id, ''), /reason/)
    maker().erp.cancelCounterBill(EID, b.id, 'Customer changed their mind'); assert.equal(atPlace('atta'), here)
    assert.throws(() => sale([at('combo', 999)], { upi: R.counterTotals(books(), [at('combo', 999)]).payable }, { customer: { name: 'A', address: 'B' } }), /Not enough stock/)
  })
  test('marketplace: no duplicate orders, GST by the buyer’s state, and a settlement that ties to the rupee', () => {
    const row = { number: 'SN-T1', date: today, stateCode: '27', lines: [{ itemId: IT('tea'), qty: 1, rate: P(4179) }] }
    assert.deepEqual(maker().erp.addOrders(EID, 'ch_shopnest', [row]), { added: 1, skipped: 0 })
    assert.deepEqual(maker().erp.addOrders(EID, 'ch_shopnest', [row]), { added: 0, skipped: 1 })
    const o = () => books().ecomOrders.find((x) => x.number === 'SN-T1')
    boss().erp.invoiceOrders(EID, [o().id], { action: 'post' })
    const g = books().journals.find((j) => j.id === o().journalId).meta.gst
    assert.ok(g.igst > 0 && !g.cgst); assert.equal(g.total, P(4179)); assert.equal(g.partyGstin, '')
    assert.throws(() => boss().erp.invoiceOrders(EID, [o().id]), /already invoiced/)
    const due = bal(A('mk1')), tcs0 = bal(L.findTagged(books(), EID, 'gst_tcs').id)
    const w = R.settlementWorking(books(), EID, 'ch_shopnest', [o().id])
    assert.equal(w.fees, Math.round(g.taxable * 0.08)); assert.equal(w.net + w.fees + w.feeTax.tax + w.tcs + w.tds, P(4179))
    boss().erp.settleOrders(EID, { channelId: 'ch_shopnest', orderIds: [o().id], date: today, bankId: A('bank'), invoiceNo: 'SNF/1' }, { action: 'post' })
    assert.equal(due - bal(A('mk1')), P(4179)); assert.equal(bal(L.findTagged(books(), EID, 'gst_tcs').id) - tcs0, w.tcs)
    assert.equal(R.orderStage(books(), o()).label, 'Settled')
    assert.throws(() => boss().erp.settleOrders(EID, { channelId: 'ch_shopnest', orderIds: [o().id], date: today, bankId: A('bank'), invoiceNo: 'SNF/2' }), /not settled yet/); sound()
  })
})

describe('Access and safety', () => {
  test('only the client’s team with the right permission can use these screens', () => {
    const calls = (u) => [
      () => u.erp.saveItem(EID, { name: 'X' }), () => u.erp.saveParty(EID, { kind: 'customer', name: 'X' }), () => u.finance.savePdc(EID, {}), () => u.stock.saveStockDoc(EID, 'adjust', { date: today }),
      () => u.erp.counterBill(EID, {}), () => u.accounting.saveDoc(EID, { kind: 'so' }), () => u.finance.paymentFile(EID, 'run_1'), () => u.erp.revealPartyBank(EID, A('v1')), () => u.stock.approveStockDoc(books().stockDocs.find((d) => d.status === 'submitted').id),
    ]
    for (const who of ['u_kavitha', 'u_anitha', 'u_karthik', 'c_vinod']) for (const call of calls(as(who))) assert.throws(call, (e) => ['FORBIDDEN'].includes(e.code), who)
  })
  test('records of one client cannot be used in another client’s books', () => {
    assert.throws(() => boss().erp.saveBill('e_bluepeak', 'invoice', bill({ partyId: A('c1'), invoiceNo: 'B1', lines: [line('rice', 1, 100)] })), /Choose the customer|not in these books/)
    assert.throws(() => boss().finance.createPaymentRun('e_bluepeak', { bankId: A('bank'), date: today, lines: [] }), /Choose the bank/)
    assert.throws(() => boss().finance.decidePaymentRun('e_bluepeak', 'run_1', true), /not found/)
    assert.throws(() => boss().erp.saveParty('e_bluepeak', { id: A('v1'), kind: 'supplier', name: 'Hijack' }), /Choose the supplier/)
    assert.throws(() => boss().stock.saveStockDoc('e_bluepeak', 'adjust', { date: today, reason: 'Physical count', lines: [{ itemId: IT('rice'), qty: 1 }] }), /do not keep stock/)
  })
  test('the general voucher call ignores internal links and cannot edit drafts made on other screens', () => {
    const r = boss().accounting.createVoucher(EID, 'purchase', { date: today, partyId: A('v1'), invoiceNo: 'HACK', meta: { itcRev: { table: '4D1', cgst: P(999) } }, lines: [{ accountId: A('pur5'), itemId: IT('rice'), qty: 5, taxable: P(7000), rate: 5, grnQty: 5, grnValue: P(7000) }] }, { action: 'post' })
    const j = books().journals.find((x) => x.id === r.id)
    assert.equal(j.meta.itcRev, undefined); assert.equal(j.meta.items[0].grnQty, undefined)
    const d = maker().erp.saveBill(EID, 'invoice', bill({ partyId: A('c1'), invoiceNo: 'LK/1', lines: [line('rice', 1, 1640)] }))
    assert.throws(() => maker().accounting.updateDraft(d.id, 'sales', {}), /screen it was made on/)
    assert.throws(() => maker().accounting.createVoucher(EID, 'sales', {}, { id: d.id }), /screen it was made on/)
  })
  test('bank account numbers are never written to the audit log, and viewing one is recorded', () => {
    const v = books().accounts.find((a) => a.id === A('v1'))
    maker().erp.saveParty(EID, { ...v, kind: 'supplier', bank: { name: 'X', acc: '998877665544', ifsc: 'HDFC0001234' } })
    assert.ok(store.get().notifications.some((n) => /bank details changed/i.test(n.title)))
    assert.throws(() => checker().erp.revealPartyBank(EID, A('v1')), /cannot/)
    assert.match(as('u_arun').erp.revealPartyBank(EID, A('v1')), /998877665544/)
    assert.ok(store.get().audit.some((a) => a.action === 'books.reveal_bank'))
    assert.ok(!JSON.stringify([store.get().audit, store.get().notifications]).includes('998877665544'))
  })
  test('a failed step leaves nothing behind', () => {
    const before = JSON.stringify(books())
    assert.throws(() => boss().erp.invoiceOrders(EID, [books().ecomOrders.find((o) => !o.journalId).id, 'missing'], { action: 'post' }), /not found/)
    assert.throws(() => maker().accounting.saveDoc(EID, { kind: 'dispatch', partyId: A('c1'), date: today, lines: [line('combo', 500, 1)] }, { confirm: true }), /Not enough stock/)
    assert.equal(JSON.stringify(books()), before)
  })
})
