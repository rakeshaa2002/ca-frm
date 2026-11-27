// Sundaram Textiles Pvt Ltd — manufacturing (Tamil Nadu). No item-level inventory module: stock is
// adjusted by year-end journals (periodic method), term loan EMIs, wages with PF, job work with TDS.
import { rng } from '../../lib/rng.js'
import { addDays, diffDays, monthEnd, monthKey, isSunday, fyMonths, addMonths } from '../../lib/dates.js'
import { closeYear } from '../../domain/ledger.js'
import { buildSales, buildPurchase, buildPayment, buildReceipt } from '../../domain/gst.js'
import { P, acc, party, commonAccounts, setupBooks, makePoster, line, gstSettlement, tdsDeposit, lastWorkday } from './books-common.js'

const EID = 'e_sundaram'
const A = (c) => `${EID}:${c}`
const L = 100000
function randDay(r, a, b) { const n = Math.max(0, diffDays(b, a)); for (let t = 0; t < 6; t++) { const d = addDays(a, r.int(0, n)); if (!isSunday(d)) return d } return a }

export function seedSundaram(db, { prevFy, curFy, today }) {
  const books = db.books
  const r = rng('sundaram-books-v2')
  const ent = db.entities.find((e) => e.id === EID)
  setupBooks(db, ent, { inventory: false, fys: [prevFy, curFy] })
  books.accounts.push(...commonAccounts(EID, 'Indian Bank'),
    acc(EID, 'eqcap', 'Equity share capital', 'capital'), acc(EID, 'res', 'Reserves & surplus', 'reserves', ['profit_transfer']),
    acc(EID, 'tl', 'Term loan — Indian Bank', 'secured_loans'), acc(EID, 'plant', 'Plant & machinery', 'fixed_assets'), acc(EID, 'bldg', 'Factory building', 'fixed_assets'),
    acc(EID, 'stock', 'Stock-in-hand (raw material, WIP & finished goods)', 'stock_in_hand', ['stock']), acc(EID, 'invchg', 'Changes in inventories', 'direct_expenses', ['inventory_change']),
    acc(EID, 'yarn', 'Purchase of yarn', 'purchases'), acc(EID, 'fabric', 'Sales — woven fabric', 'sales'),
    acc(EID, 'jobwork', 'Job work charges', 'direct_expenses'), acc(EID, 'power', 'Power & fuel', 'direct_expenses'), acc(EID, 'wages', 'Factory wages', 'direct_expenses'),
    acc(EID, 'pfp', 'PF & ESI payable', 'duties_taxes'), acc(EID, 'frout', 'Freight outward', 'indirect_expenses'),
    party(EID, 'b1', 'Elegant Garments Exports', 'sundry_debtors', '33', 'AAGFE3312A'), party(EID, 'b2', 'Mumbai Fashion House Pvt Ltd', 'sundry_debtors', '27', 'AAHCM8821B'),
    party(EID, 'b3', 'Bengaluru Apparels Pvt Ltd', 'sundry_debtors', '29', 'AAJCB2290C'), party(EID, 'b4', 'Chennai Linen Company', 'sundry_debtors', '33', 'AAKFC7743D'),
    party(EID, 'y1', 'Coimbatore Yarn Traders', 'sundry_creditors', '33', 'AAGFC1145E'), party(EID, 'y2', 'Tiruppur Spinners Pvt Ltd', 'sundry_creditors', '33', 'AADCT6670F'),
    party(EID, 'y3', 'Mysore Silk & Yarn Co', 'sundry_creditors', '29', 'AAFFM3398G'), party(EID, 'y4', 'Kongu Job Works', 'sundry_creditors', '33', 'AACFK4456H'),
  )
  const post = makePoster(books, 'u_vikram', 'u_deepa')
  const open = { bank: 46, b1: 24, b2: 18, b4: 20, stock: 38, plant: 120, bldg: 60 }
  const assets = Object.values(open).reduce((s, v) => s + P(v * L), 0)
  const cred = { y1: 22, y2: 19 }
  const liab = P(41 * L) + P(85 * L) + P(50 * L)
  post({ entityId: EID, type: 'opening', date: prevFy.start, narration: 'Opening balances (as per audited financial statements)', lines: [
    ...Object.entries(open).map(([k, v]) => line(A(k), P(v * L), 0)), ...Object.entries(cred).map(([k, v]) => line(A(k), 0, P(v * L))),
    line(A('tl'), 0, P(85 * L)), line(A('eqcap'), 0, P(50 * L)), line(A('res'), 0, assets - liab),
  ] }, prevFy.start, 10)
  const st = { loan: P(85 * L), recv: [['b1', 24], ['b2', 18], ['b4', 20]].map(([c, v]) => ({ c, open: P(v * L), payOn: addDays(prevFy.start, r.int(15, 35)) })), pay: [['y1', 22], ['y2', 19]].map(([v, x]) => ({ v, open: P(x * L), payOn: addDays(prevFy.start, r.int(15, 30)) })), seq: {} }
  const invNo = (fy) => { st.seq[fy.id] = (st.seq[fy.id] || 0) + 1; return `STX/${fy.short}/${String(st.seq[fy.id]).padStart(4, '0')}` }
  const pay = (date, payee, amount, o = {}) => post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A(payee), amount, tdsSection: o.tds, narration: o.narration, ref: o.ref || `RTGS${r.int(10000, 99999)}` }), date, o.hh || 11)

  function runMonth(mk, fy, lastDay, k) {
    const from = mk === monthKey(fy.start) ? fy.start : `${mk}-01`
    const to = monthEnd(`${mk}-01`) < lastDay ? monthEnd(`${mk}-01`) : lastDay
    if (from > to) return
    const ev = []
    const at = (day, kind, extra) => { const d = `${mk}-${String(day).padStart(2, '0')}`; if (d >= from && d <= to) ev.push({ date: isSunday(d) ? addDays(d, d === to ? -1 : 1) : d, kind, ...extra }) }
    for (let i = 0; i < 4; i++) ev.push({ date: randDay(r, from, to), kind: 'buy', v: ['y1', 'y2', 'y3', 'y1'][i] })
    for (let i = 0; i < 6; i++) ev.push({ date: randDay(r, from, to), kind: 'sell', c: ['b1', 'b2', 'b3', 'b4', 'b1'][(i + r.int(0, 4)) % 5] })
    for (const d of [10, 25]) at(d, 'collect')
    for (const d of [12, 26]) at(d, 'paysup')
    at(6, 'power'); at(10, 'jobwork'); at(15, 'pf'); at(5, 'emi'); at(22, 'freight')
    const prevMk = monthKey(addMonths(`${mk}-01`, -1))
    if (`${prevMk}-01` >= prevFy.start) { at(7, 'tds', { month: prevMk }); at(20, 'gst', { month: prevMk }) }
    const lastWd = lastWorkday(monthEnd(`${mk}-01`))
    if (lastWd <= to) ev.push({ date: lastWd, kind: 'wages' })
    ev.sort((a, b) => a.date.localeCompare(b.date))
    for (const e of ev) {
      const d = e.date
      if (e.kind === 'buy') { const j = post(buildPurchase(books, { entityId: EID, partyId: A(e.v), date: d, invoiceNo: `${e.v.toUpperCase()}/${r.int(1000, 9999)}`, lines: [{ accountId: A('yarn'), taxable: P(r.round(6 * L, 9 * L, 1000) * k), rate: 5 }] }), d, 12); st.pay.push({ v: e.v, open: j.meta.gst.total, payOn: addDays(d, r.int(25, 40)) }) }
      else if (e.kind === 'sell') { const j = post(buildSales(books, { entityId: EID, partyId: A(e.c), date: d, invoiceNo: invNo(fy), lines: [{ accountId: A('fabric'), taxable: P(r.round(8 * L, 14 * L, 1000) * k), rate: 5 }] }), d, 15); st.recv.push({ c: e.c, open: j.meta.gst.total, payOn: addDays(d, r.int(30, 50)) }) }
      else if (e.kind === 'collect') for (const x of st.recv.filter((y) => y.open > 0 && y.payOn <= d)) { post(buildReceipt(books, { entityId: EID, date: d, bankId: A('bank'), payerId: A(x.c), amount: x.open, ref: `UTR${r.int(100000, 999999)}` }), d, 13); x.open = 0 }
      else if (e.kind === 'paysup') for (const b of st.pay.filter((y) => y.open > 0 && y.payOn <= d)) { pay(d, b.v, b.open, { tds: b.tds }); b.open = 0 }
      else if (e.kind === 'power') pay(d, 'power', P(r.round(2.9 * L, 3.5 * L, 100) * k), { narration: 'HT power bill — electricity board' })
      else if (e.kind === 'jobwork') { const j = post(buildPurchase(books, { entityId: EID, partyId: A('y4'), date: d, invoiceNo: `KJW/${r.int(100, 999)}`, lines: [{ accountId: A('jobwork'), taxable: P(r.round(1.1 * L, 1.5 * L, 100) * k), rate: 5 }] }), d, 12); st.pay.push({ v: 'y4', open: j.meta.gst.total, payOn: addDays(d, 20), tds: '194C-2' }) }
      else if (e.kind === 'pf' && st.pfDue) { pay(d, 'pfp', st.pfDue, { narration: 'PF & ESI remittance' }); st.pfDue = 0 }
      else if (e.kind === 'emi') { const int = Math.round(st.loan * 0.095 / 12); const prin = P(1.5 * L); st.loan -= prin; post({ entityId: EID, type: 'payment', date: d, narration: 'Term loan EMI — Indian Bank', ref: `EMI-${mk}`, lines: [line(A('int'), int, 0), line(A('tl'), prin, 0), line(A('bank'), 0, int + prin)] }, d, 10) }
      else if (e.kind === 'freight') pay(d, 'frout', P(r.round(38000, 46000, 10)), { narration: 'Freight outward — lorry hire' })
      else if (e.kind === 'wages') { const g = P(Math.round(11 * L * k) + r.int(1234, 9876)); st.pfDue = g - Math.round(g * 0.9); post({ entityId: EID, type: 'journal', date: d, narration: `Factory wages for ${mk}`, lines: [line(A('wages'), g, 0), line(A('bank'), 0, Math.round(g * 0.9)), line(A('pfp'), 0, g - Math.round(g * 0.9))] }, d, 18) }
      else if (e.kind === 'tds') tdsDeposit(books, EID, e.month, d, post)
      else if (e.kind === 'gst') gstSettlement(books, EID, e.month, d, post)
    }
  }
  for (const mk of fyMonths(prevFy)) runMonth(mk, prevFy, prevFy.end, 0.9)
  post({ entityId: EID, type: 'journal', date: prevFy.end, narration: 'Year-end stock adjustment — opening stock transferred, closing stock as valued by management (₹42.5 L)', lines: [line(A('invchg'), P(38 * L), 0), line(A('stock'), 0, P(38 * L)), line(A('stock'), P(42.5 * L), 0), line(A('invchg'), 0, P(42.5 * L))] }, prevFy.end, 18)
  post({ entityId: EID, type: 'journal', date: prevFy.end, narration: 'Depreciation for the year (plant 15%, building 10% WDV)', lines: [line(A('dep'), P(18 * L) + P(6 * L), 0), line(A('plant'), 0, P(18 * L)), line(A('bldg'), 0, P(6 * L))] }, prevFy.end, 18)
  closeYear(books, EID, prevFy.id, { by: 'u_sunita', now: Date.now() - 180 * 86400000 })
  const yesterday = addDays(today, -1)
  fyMonths(curFy).filter((mk) => `${mk}-01` <= yesterday).forEach((mk) => runMonth(mk, curFy, yesterday, 1))
  const lock = monthEnd(addMonths(today, -2))
  if (lock > curFy.start) books.settings[EID].lockedUpTo = lock
}
