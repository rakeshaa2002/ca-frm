// Sharma Traders — FMCG distributor (proprietorship, Karnataka). Inventory-enabled books with two
// financial years: last FY is generated, closed via the real year-end routine, then the current FY
// runs to yesterday. A few anomalies are planted on purpose for the reviewer demo.
import { rng } from '../../lib/rng.js'
import { addDays, diffDays, maxIso, monthEnd, monthKey, isSunday, fyMonths, addMonths, monthStart } from '../../lib/dates.js'
import { closeYear, createJournal, submitJournal } from '../../domain/ledger.js'
import { buildSales, buildPurchase, buildPayment, buildReceipt, buildContra } from '../../domain/gst.js'
import { P, acc, party, commonAccounts, setupBooks, makePoster, line, gstSettlement, tdsDeposit, lastWorkday } from './books-common.js'
import { seedStatement, seed2b } from './books-bank.js'

const EID = 'e_sharma'
const A = (c) => `${EID}:${c}`
// code, name, unit, hsn, gst%, cost ₹, price ₹, opening qty
const ITEMS = [
  ['rice', 'Premium rice 25 kg', 'bag', '1006', 5, 1450, 1640, 400], ['oil', 'Sunflower oil 15 L', 'tin', '1512', 5, 1980, 2190, 260],
  ['atta', 'Wheat atta 10 kg', 'bag', '1101', 5, 420, 470, 600], ['sugar', 'Sugar 50 kg', 'bag', '1701', 5, 2050, 2260, 200],
  ['tea', 'Tea powder 1 kg × 12', 'carton', '0902', 5, 3600, 3980, 90], ['deterg', 'Detergent powder 1 kg × 20', 'carton', '3402', 18, 1700, 1960, 160],
  ['soap', 'Toilet soap × 72', 'carton', '3401', 18, 2300, 2620, 130], ['dish', 'Dishwash bar × 100', 'carton', '3405', 18, 1050, 1210, 200],
]
const VENDOR_ITEMS = { v1: ['rice', 'atta', 'sugar'], v2: ['deterg', 'soap', 'dish'], v3: ['oil', 'tea', 'rice'] }
const VENDOR_PREFIX = { v1: 'SFP', v2: 'DCP', v3: 'GGM' }
const CUSTOMERS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']

function randDay(r, a, b) { const n = Math.max(0, diffDays(b, a)); for (let t = 0; t < 6; t++) { const d = addDays(a, r.int(0, n)); if (!isSunday(d)) return d } return a }

export function seedSharma(db, { prevFy, curFy, today }) {
  const books = db.books
  const r = rng('sharma-books-v2')
  const ent = db.entities.find((e) => e.id === EID)
  setupBooks(db, ent, { inventory: true, fys: [prevFy, curFy] })
  books.accounts.push(...commonAccounts(EID, 'HDFC Bank'),
    acc(EID, 'cap', 'Capital A/c — Vinod Sharma', 'capital', ['profit_transfer']), acc(EID, 'draw', 'Drawings — Vinod Sharma', 'capital', ['drawings']),
    acc(EID, 'stock', 'Stock-in-hand', 'stock_in_hand', ['stock']),
    acc(EID, 'pur5', 'Purchases — GST 5%', 'purchases'), acc(EID, 'pur18', 'Purchases — GST 18%', 'purchases'),
    acc(EID, 'sal5', 'Sales — GST 5%', 'sales'), acc(EID, 'sal18', 'Sales — GST 18%', 'sales'),
    acc(EID, 'freight', 'Freight inward', 'direct_expenses'), acc(EID, 'labour', 'Loading & labour charges', 'direct_expenses'),
    acc(EID, 'van', 'Delivery van', 'fixed_assets'), acc(EID, 'furn', 'Furniture & fixtures', 'fixed_assets'),
    party(EID, 'c1', 'Sri Ganesh Stores', 'sundry_debtors', '29', 'ABKPG1234M'), party(EID, 'c2', 'Anand Supermart', 'sundry_debtors', '29', 'AAEFA4471K'),
    party(EID, 'c3', 'Fresh Mart Jayanagar', 'sundry_debtors', '29', 'AAGFF2093L'), party(EID, 'c4', 'Kumar Provisions', 'sundry_debtors', '29', ''),
    party(EID, 'c5', 'Hosur Retail Mart', 'sundry_debtors', '33', 'AAJFH5512P'), party(EID, 'c6', 'Vijay General Stores', 'sundry_debtors', '29', 'AHLPV3321D'),
    party(EID, 'v1', 'Sunrise Foods Pvt Ltd', 'sundry_creditors', '29', 'AAFCS7781Q'), party(EID, 'v2', 'Deccan Consumer Products', 'sundry_creditors', '29', 'AAKFD2234R'),
    party(EID, 'v3', 'Golden Grains Mills', 'sundry_creditors', '33', 'AABFG6610S'), party(EID, 'v4', 'Kaveri Packaging', 'sundry_creditors', '29', 'AAHFK8892T'),
    party(EID, 'v6', 'Sweet Chariot Caterers', 'sundry_creditors', '29', 'ADKPS7789E'),
  )
  const items = ITEMS.map(([code, name, unit, hsn, rate, cost, price, qty]) => ({ id: A(`it_${code}`), code, entityId: EID, name, unit, hsn, rate, cost: P(cost), price: P(price), target: qty, opening: { date: prevFy.start, qty, value: P(cost) * qty } }))
  books.items.push(...items)
  const item = (code) => items.find((i) => i.code === code)
  const post = makePoster(books, 'u_sandeep', 'u_prakash')

  // ── opening balances (start of last FY)
  const stockValue = items.reduce((s, i) => s + i.opening.value, 0)
  const debtors = { c1: 162000, c2: 238000, c3: 124000, c5: 96000, c6: 85000 }
  const creditors = { v1: 310000, v2: 180000 }
  const assets = P(340000) + P(45000) + stockValue + P(Object.values(debtors).reduce((a, b) => a + b, 0)) + P(420000) + P(85000)
  const liab = P(Object.values(creditors).reduce((a, b) => a + b, 0))
  post({ entityId: EID, type: 'opening', date: prevFy.start, narration: 'Opening balances (migrated from previous accounting system)', lines: [
    line(A('bank'), P(340000), 0), line(A('cash'), P(45000), 0), line(A('stock'), stockValue, 0), line(A('van'), P(420000), 0), line(A('furn'), P(85000), 0),
    ...Object.entries(debtors).map(([c, v]) => line(A(c), P(v), 0)), ...Object.entries(creditors).map(([v, x]) => line(A(v), 0, P(x))),
    line(A('cap'), 0, assets - liab),
  ] }, prevFy.start, 10)

  const st = { cash: P(45000), bank: P(340000), stock: Object.fromEntries(items.map((i) => [i.code, i.opening.qty])), recv: {}, pay: {}, seq: {} }
  for (const [c, v] of Object.entries(debtors)) st.recv[c] = [{ date: prevFy.start, open: P(v) }]
  for (const [v, x] of Object.entries(creditors)) st.pay[v] = [{ date: prevFy.start, open: P(x) }]
  const fifo = (list, amt) => { for (const b of list) { const u = Math.min(b.open, amt); b.open -= u; amt -= u } return list.filter((b) => b.open > 0) }
  const bankOut = (j) => j.lines.filter((l) => l.accountId === A('bank')).reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0)
  const cashOut = (j) => j.lines.filter((l) => l.accountId === A('cash')).reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0)
  const apply = (j) => { st.bank += bankOut(j); st.cash += cashOut(j); return j }
  const invNo = (fy) => { st.seq[fy.id] = (st.seq[fy.id] || 0) + 1; return `ST/${fy.short}/${String(st.seq[fy.id]).padStart(4, '0')}` }
  const purchases = []

  function doPurchase(date, fy, vendor, force) {
    const codes = force || r.shuffle(VENDOR_ITEMS[vendor]).slice(0, r.int(2, 3))
    const lines = []
    for (const code of codes) {
      const it = item(code)
      const qty = Math.max(20, it.target - st.stock[code] + r.int(0, 30))
      const rate = Math.round(it.cost * (0.98 + r.next() * 0.05) / 100) * 100
      lines.push({ accountId: it.rate === 5 ? A('pur5') : A('pur18'), taxable: rate * qty, rate: it.rate, itemId: it.id, qty })
    }
    const ref = `${VENDOR_PREFIX[vendor]}/${fy.short}/${r.int(1100, 9800)}`
    const j = apply(post(buildPurchase(books, { entityId: EID, partyId: A(vendor), date, invoiceNo: ref, lines }), date, 12))
    for (const l of lines) st.stock[items.find((i) => i.id === l.itemId).code] += l.qty
    ;(st.pay[vendor] ||= []).push({ date, open: j.meta.gst.total })
    purchases.push(j)
    return j
  }
  function doSale(date, fy) {
    const c = r.pick(['c1', 'c1', 'c2', 'c2', 'c3', 'c4', 'c5', 'c6'])
    const avail = items.filter((i) => st.stock[i.code] >= 15)
    if (!avail.length) return
    const lines = r.shuffle(avail).slice(0, r.int(2, 4)).map((it) => {
      const qty = Math.min(r.int(18, 70), Math.floor(st.stock[it.code] * 0.35))
      const price = Math.round(it.price * (0.97 + r.next() * 0.06) / 100) * 100
      return { accountId: it.rate === 5 ? A('sal5') : A('sal18'), taxable: price * qty, rate: it.rate, itemId: it.id, qty }
    }).filter((l) => l.qty > 0)
    if (!lines.length) return
    const j = apply(post(buildSales(books, { entityId: EID, partyId: A(c), date, invoiceNo: invNo(fy), lines }), date, 15))
    for (const l of lines) st.stock[items.find((i) => i.id === l.itemId).code] -= l.qty
    ;(st.recv[c] ||= []).push({ date, open: j.meta.gst.total })
  }
  function collect(date) {
    for (const c of CUSTOMERS) {
      const aged = (st.recv[c] || []).filter((b) => diffDays(date, b.date) >= 12)
      let amt = aged.reduce((s, b) => s + b.open, 0)
      if (c === 'c6') amt = Math.round(amt * 0.45 / 100) * 100
      if (amt <= 0) continue
      const toCash = c === 'c4'
      apply(post(buildReceipt(books, { entityId: EID, date, bankId: toCash ? A('cash') : A('bank'), payerId: A(c), amount: amt, ref: toCash ? '' : `UTR${r.int(100000, 999999)}` }), date, 13))
      st.recv[c] = fifo(st.recv[c], amt)
      if (toCash && st.cash > P(60000)) { const dep = Math.floor((st.cash - P(20000)) / P(1000)) * P(1000); apply(post(buildContra(books, { entityId: EID, date, fromId: A('cash'), toId: A('bank'), amount: dep, narration: 'Cash deposited into HDFC Bank' }), date, 17)) }
    }
  }
  function paySuppliers(date) {
    for (const v of Object.keys(st.pay)) {
      const aged = st.pay[v].filter((b) => diffDays(date, b.date) >= 18)
      let amt = aged.reduce((s, b) => s + b.open, 0)
      if (amt <= 0) continue
      amt = Math.min(amt, Math.max(0, st.bank - P(150000)))
      if (amt < P(10000)) continue
      apply(post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A(v), amount: amt, ref: `CHQ ${r.int(400100, 400999)}`, narration: `Paid to ${books.accounts.find((a) => a.id === A(v)).name}` }), date, 14))
      st.pay[v] = fifo(st.pay[v], amt)
    }
  }
  const pay = (date, payee, amount, opts = {}) => apply(post(buildPayment(books, { entityId: EID, date, bankId: opts.cash ? A('cash') : A('bank'), payeeId: A(payee), amount, tdsSection: opts.tds, narration: opts.narration, ref: opts.ref }), date, opts.hh || 11))

  function runMonth(mk, fy, lastDay, scale) {
    const from = mk === monthKey(fy.start) ? fy.start : `${mk}-01`
    const to = monthEnd(`${mk}-01`) < lastDay ? monthEnd(`${mk}-01`) : lastDay
    if (from > to) return
    const ev = []
    const at = (day, kind, extra) => { const d = `${mk}-${String(day).padStart(2, '0')}`; if (d >= from && d <= to) ev.push({ date: isSunday(d) ? addDays(d, d === to ? -1 : 1) : d, kind, ...extra }) }
    for (let i = 0; i < scale.purchases; i++) ev.push({ date: randDay(r, from, to), kind: 'purchase', vendor: ['v1', 'v2', 'v3'][i % 3] })
    for (let i = 0; i < scale.sales; i++) ev.push({ date: randDay(r, from, to), kind: 'sale' })
    at(9, 'collect'); at(23, 'collect'); at(12, 'paysup'); at(26, 'paysup')
    at(5, 'rent'); at(10, 'elec'); at(12, 'tel'); at(18, 'freight'); at(15, 'drawings'); at(8, 'labour'); at(21, 'labour'); at(19, 'office')
    const prevMk = monthKey(addMonths(`${mk}-01`, -1))
    if (`${prevMk}-01` >= prevFy.start) { at(7, 'tds', { month: prevMk }); at(20, 'gst', { month: prevMk }) }
    const lastWd = lastWorkday(monthEnd(`${mk}-01`))
    if (lastWd <= to) { ev.push({ date: lastWd, kind: 'salary' }); ev.push({ date: lastWd, kind: 'bankchg' }) }
    const order = { purchase: 0, sale: 1, collect: 2, paysup: 3 }
    ev.sort((a, b) => a.date.localeCompare(b.date) || (order[a.kind] ?? 5) - (order[b.kind] ?? 5))
    for (const e of ev) {
      const d = e.date
      if (e.kind === 'purchase') doPurchase(d, fy, e.vendor)
      else if (e.kind === 'sale') doSale(d, fy)
      else if (e.kind === 'collect') collect(d)
      else if (e.kind === 'paysup') paySuppliers(d)
      else if (e.kind === 'rent') pay(d, 'rent', P(25000), { tds: '194I-B', narration: 'Godown rent — Chickpet', ref: `RENT-${mk}` })
      else if (e.kind === 'elec') pay(d, 'elec', P(r.round(3800, 4600, 10)), { narration: 'BESCOM electricity bill' })
      else if (e.kind === 'tel') pay(d, 'tel', P(1799), { narration: 'Broadband & mobile' })
      else if (e.kind === 'freight') pay(d, 'freight', P(r.round(5200, 7600, 50)), { narration: 'Freight inward — Speedline Transport', ref: `LR-${r.int(2100, 9900)}` })
      else if (e.kind === 'drawings') pay(d, 'draw', P(30000), { narration: 'Drawings — household', hh: 16 })
      else if (e.kind === 'labour' && st.cash > P(5000)) pay(d, 'labour', P(r.round(2400, 3400, 50)), { cash: true, narration: 'Hamali / loading charges' })
      else if (e.kind === 'office' && st.cash > P(4000)) pay(d, 'office', P(r.round(1200, 2800, 10)), { cash: true, narration: 'Office & tea expenses' })
      else if (e.kind === 'salary') apply(post({ entityId: EID, type: 'journal', date: d, narration: `Salaries for ${mk} (5 staff)`, lines: [line(A('sal'), P(scale.salary), 0), line(A('bank'), 0, P(scale.salary))] }, d, 17))
      else if (e.kind === 'bankchg') pay(d, 'bchg', P(r.pick([236, 354, 590])), { narration: 'Bank charges' })
      else if (e.kind === 'tds') { const j = tdsDeposit(books, EID, e.month, d, post); if (j) apply(j) }
      else if (e.kind === 'gst') { const j = gstSettlement(books, EID, e.month, d, post); if (j) apply(j) }
    }
  }

  // ── last FY
  for (const mk of fyMonths(prevFy)) runMonth(mk, prevFy, prevFy.end, { purchases: 3, sales: 5, salary: 62000 })
  post({ entityId: EID, type: 'journal', date: prevFy.end, narration: 'Depreciation for the year — delivery van 15% WDV, furniture 10% WDV', lines: [line(A('dep'), P(63000 + 8500), 0), line(A('van'), 0, P(63000)), line(A('furn'), 0, P(8500))] }, prevFy.end, 18)
  closeYear(books, EID, prevFy.id, { by: 'u_prakash', now: Date.now() - 200 * 86400000 })
  for (const k of Object.keys(st.recv)) st.recv[k] = st.recv[k].filter((b) => b.open > 0)

  // ── current FY to yesterday, with planted anomalies
  const yesterday = addDays(today, -1)
  const months = fyMonths(curFy).filter((mk) => `${mk}-01` <= yesterday)
  months.forEach((mk) => runMonth(mk, curFy, yesterday, { purchases: 5, sales: 9, salary: 68000 }))
  const mDate = (i, day) => { const mk = fyMonths(curFy)[i]; const d = `${mk}-${String(day).padStart(2, '0')}`; return d < yesterday ? d : null }
  const d1 = mDate(4, 19)
  if (d1) {
    const dd = isSunday(d1) ? addDays(d1, 1) : d1
    apply(post(buildContra(books, { entityId: EID, date: dd, fromId: A('bank'), toId: A('cash'), amount: P(20000), narration: 'Cash withdrawn for festival-stock unloading' }), dd, 10))
    pay(dd, 'labour', P(18500), { cash: true, narration: 'Unloading charges — festival stock (paid in cash)' })
  }
  const firstSep = purchases.find((j) => j.date >= (mDate(5, 1) || '9999') && j.partyId === A('v2'))
  if (firstSep && addDays(firstSep.date, 2) < yesterday) {
    const dupDate = addDays(firstSep.date, isSunday(addDays(firstSep.date, 2)) ? 3 : 2)
    apply(post(buildPurchase(books, { entityId: EID, partyId: A('v2'), date: dupDate, invoiceNo: `${firstSep.ref}-A`, lines: firstSep.meta.items.map((it) => { const im = items.find((i) => i.id === it.itemId); return { accountId: im.rate === 5 ? A('pur5') : A('pur18'), taxable: it.amount, rate: im.rate, itemId: it.itemId, qty: it.qty } }) }), dupDate, 12))
  }
  const oct = mDate(6, 1)
  if (oct) {
    let sun = oct; while (!isSunday(sun)) sun = addDays(sun, 1)
    if (sun < yesterday) apply(post({ entityId: EID, type: 'journal', date: sun, narration: 'Unidentified receipt parked in suspense pending confirmation from Vinod', lines: [line(A('bank'), P(200000), 0), line(A('susp'), 0, P(200000))] }, sun, 19))
    const dw = mDate(6, 24)
    if (dw) apply(post(buildPurchase(books, { entityId: EID, partyId: A('v6'), date: isSunday(dw) ? addDays(dw, 1) : dw, invoiceNo: `SCC/${curFy.short}/118`, lines: [{ accountId: A('welfare'), taxable: P(14000), rate: 5 }] }), dw, 12))
  }

  // ── drafts and pending approvals (maker-checker queue)
  const now = Date.now()
  const recent = (n) => maxIso(addDays(today, -n), curFy.start) // never in the year that has just closed
  const draftSale = createJournal(books, buildSales(books, { entityId: EID, partyId: A('c2'), date: today, invoiceNo: `ST/${curFy.short}/DRAFT`, lines: [{ accountId: A('sal5'), taxable: P(1640) * 40, rate: 5, itemId: item('rice').id, qty: 40 }, { accountId: A('sal18'), taxable: P(2620) * 12, rate: 18, itemId: item('soap').id, qty: 12 }] }), { by: 'u_meera', now: now - 3600000 })
  draftSale.history = []
  const sub = createJournal(books, buildPurchase(books, { entityId: EID, partyId: A('v2'), date: recent(1), invoiceNo: `DCP/${curFy.short}/9921`, lines: [{ accountId: A('pur18'), taxable: P(1700) * 30, rate: 18, itemId: item('deterg').id, qty: 30 }] }), { by: 'u_meera', now: now - 26 * 3600000 })
  submitJournal(books, sub.id, { by: 'u_meera', now: now - 25 * 3600000 }); sub.history = []
  const dpay = createJournal(books, buildPayment(books, { entityId: EID, date: recent(1), bankId: A('bank'), payeeId: A('elec'), amount: P(4350), narration: 'BESCOM electricity bill — draft' }), { by: 'u_meera', now: now - 20 * 3600000 })
  dpay.history = []

  // half-year lock after review
  const h1 = `${curFy.startYear}-09-30`
  if (diffDays(today, h1) > 20) books.settings[EID].lockedUpTo = h1
  seedStatement(db, EID, A('bank'), today, { r: rng('sharma-stmt'), bankOnly: [['SMS ALERT CHARGES + GST', -35400, 6], ['NEFT CR-ANAND SUPERMART-UTR88214', 1800000, -4]] })
  seed2b(db, EID, monthKey(addMonths(monthStart(today), -1)), { extra: { gstinPan: 'AAHFK8892T', stateCode: '29', supplier: 'Kaveri Packaging', invoiceNo: 'KP/2291', taxable: P(18400), rate: 18 } })
}
