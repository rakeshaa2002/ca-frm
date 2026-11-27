// Iyer & Menon Associates — the firm's OWN books (current FY). Client invoices and receipts from
// billing post automatically; the wider practice (small clients not modelled individually) is
// summarised monthly so the firm P&L is realistic. Expenses, GST and TDS settle monthly.
import { rng } from '../../lib/rng.js'
import { addDays, monthEnd, monthKey, isSunday, fyMonths, addMonths, msOf } from '../../lib/dates.js'
import { buildPurchase, buildPayment, buildReceipt } from '../../domain/gst.js'
import { postInvoice, postReceipt, ensureClientAccount } from '../../domain/firmbooks.js'
import { P, acc, party, commonAccounts, setupBooks, makePoster, line, gstSettlement, tdsDeposit, lastWorkday } from './books-common.js'

const EID = 'e_firm'
const A = (c) => `${EID}:${c}`
const L = 100000

export function seedFirmBooks(db, { curFy, today }) {
  const books = db.books
  const r = rng('firm-books-v2')
  setupBooks(db, db.firmEntity, { inventory: false, fys: [curFy] })
  books.accounts.push(...commonAccounts(EID, 'Canara Bank'),
    acc(EID, 'capr', 'Capital — CA Rajiv Menon', 'capital', ['profit_transfer']), acc(EID, 'caps', 'Capital — CA Sunita Iyer', 'capital'),
    acc(EID, 'fees', 'Professional fees', 'sales'), acc(EID, 'comp', 'Computers & software', 'fixed_assets'), acc(EID, 'furn', 'Furniture & interiors', 'fixed_assets'),
    acc(EID, 'secdep', 'Security deposit — office premises', 'deposits'), acc(EID, 'software', 'Software subscriptions', 'indirect_expenses'), acc(EID, 'cpe', 'Training & CPE', 'indirect_expenses'),
    acc(EID, 'portfolio', 'Sundry clients — portfolio (summarised)', 'sundry_debtors', [], { stateCode: '29', partyType: 'customer' }),
    party(EID, 'v1', 'TaxSuite Software Pvt Ltd', 'sundry_creditors', '29', 'AAKCT2234X'),
  )
  for (const e of db.entities) ensureClientAccount(db, e)
  const post = makePoster(books, 'u_lakshmi', 'u_rajiv')
  const open = { bank: 18.5, comp: 6.2, furn: 4.1, secdep: 6 }
  const total = Object.values(open).reduce((s, v) => s + P(v * L), 0)
  const rajiv = Math.round(total * 0.55)
  post({ entityId: EID, type: 'opening', date: curFy.start, narration: 'Opening balances (firm books migrated at the start of the year)', lines: [...Object.entries(open).map(([k, v]) => line(A(k), P(v * L), 0)), line(A('capr'), 0, rajiv), line(A('caps'), 0, total - rajiv)] }, curFy.start, 10)

  const yesterday = addDays(today, -1)
  const ev = []
  for (const inv of db.invoices) {
    if (inv.status === 'draft' || inv.status === 'void') continue
    ev.push({ date: inv.date, kind: 'invoice', inv, hh: 12 })
    for (const p of inv.payments) ev.push({ date: p.date, kind: 'receipt', inv, p, hh: 14 })
  }
  for (const mk of fyMonths(curFy)) {
    const d = (day) => { const x = `${mk}-${String(day).padStart(2, '0')}`; return isSunday(x) ? addDays(x, 1) : x }
    const push = (date, kind, extra = {}) => { if (date >= curFy.start && date <= yesterday) ev.push({ date, kind, hh: 11, ...extra }) }
    push(d(1), 'rent'); push(d(4), 'software'); push(d(9), 'elec'); push(d(11), 'tel'); push(d(16), 'travel'); push(d(22), 'welfare')
    if ([6, 9, 12, 3].includes(Number(mk.slice(5)))) push(d(18), 'cpe')
    const prevMk = monthKey(addMonths(`${mk}-01`, -1))
    if (`${prevMk}-01` >= curFy.start) { push(d(7), 'tds', { month: prevMk, hh: 15 }); push(d(20), 'gst', { month: prevMk, hh: 16 }); push(d(10), 'portfolio_in', { month: prevMk }) }
    const lw = lastWorkday(monthEnd(`${mk}-01`))
    push(lw, 'salary', { hh: 18 }); push(lw, 'portfolio', { month: mk, hh: 19 })
  }
  ev.sort((a, b) => a.date.localeCompare(b.date) || a.hh - b.hh)
  const portfolioOpen = {}
  for (const e of ev) {
    const date = e.date
    if (e.kind === 'invoice') postInvoice(db, e.inv, { by: 'u_lakshmi', now: msOf(date, 12, 30) })
    else if (e.kind === 'receipt') postReceipt(db, e.inv, e.p, { by: 'u_lakshmi', now: msOf(date, 14, 30) })
    else if (e.kind === 'rent') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('rent'), amount: P(140000), tdsSection: '194I-B', narration: 'Office rent — Brigade Arcade' }), date)
    else if (e.kind === 'software') { post(buildPurchase(books, { entityId: EID, partyId: A('v1'), date, invoiceNo: `TS/${date.slice(2, 7).replace('-', '')}/${r.int(100, 999)}`, lines: [{ accountId: A('software'), taxable: P(48000), rate: 18 }] }), date); post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('v1'), amount: P(56640), narration: 'TaxSuite subscription' }), date, 15) }
    else if (e.kind === 'elec') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('elec'), amount: P(r.round(16000, 21000, 10)), narration: 'Electricity — office' }), date)
    else if (e.kind === 'tel') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('tel'), amount: P(6490), narration: 'Internet & phones' }), date)
    else if (e.kind === 'travel') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('travel'), amount: P(r.round(14000, 26000, 10)), narration: 'Client visits & audit travel' }), date)
    else if (e.kind === 'welfare') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('welfare'), amount: P(r.round(7500, 10500, 10)), narration: 'Staff welfare & pantry' }), date)
    else if (e.kind === 'cpe') post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A('cpe'), amount: P(15000), narration: 'CPE seminars & training' }), date)
    else if (e.kind === 'salary') { const g = P(6.2 * L + r.int(1234, 9876)); post({ entityId: EID, type: 'journal', date, narration: 'Staff salaries & article stipends', lines: [line(A('sal'), g, 0), line(A('bank'), 0, Math.round(g * 0.92)), line(A('tdsp'), 0, g - Math.round(g * 0.92))] }, date, 18) }
    else if (e.kind === 'portfolio') {
      const taxable = P(r.round(8.8 * L, 11 * L, 1000)); const half = Math.round(taxable * 0.09)
      post({ entityId: EID, type: 'sales', date, partyId: A('portfolio'), ref: `PORT-${e.month}`, narration: `Consolidated billing — portfolio of small clients (${e.month}) — summary from practice billing`, lines: [line(A('portfolio'), taxable + 2 * half, 0), line(A('fees'), 0, taxable), line(A('ocgst'), 0, half), line(A('osgst'), 0, half)], meta: { gst: { kind: 'sales', partyGstin: '', pos: '29', intra: true, lines: [{ accountId: A('fees'), taxable, rate: 18, cgst: half, sgst: half, igst: 0 }], taxable, cgst: half, sgst: half, igst: 0, total: taxable + 2 * half, invoiceNo: `PORT-${e.month}` } } }, date, 19)
      portfolioOpen[e.month] = { taxable, total: taxable + 2 * half }
    } else if (e.kind === 'portfolio_in' && portfolioOpen[e.month]) {
      const { taxable, total: t } = portfolioOpen[e.month]; const tds = Math.round(taxable * 0.04)
      post(buildReceipt(books, { entityId: EID, date, bankId: A('bank'), payerId: A('portfolio'), amount: Math.round(t * 0.93), tdsDeducted: tds, narration: `Collections — portfolio clients (${e.month})` }), date, 13)
    } else if (e.kind === 'tds') tdsDeposit(books, EID, e.month, date, post)
    else if (e.kind === 'gst') gstSettlement(books, EID, e.month, date, post)
  }
}
