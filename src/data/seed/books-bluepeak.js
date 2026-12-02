// Bluepeak Software Pvt Ltd — IT services (Karnataka). Domestic invoices at 18% (CGST/SGST or
// IGST by place of supply), zero-rated exports under LUT, customers deduct 10% TDS, payroll JVs,
// RCM on legal fees, a capital purchase and quarterly depreciation.
import { rng } from '../../lib/rng.js'
import { addDays, diffDays, maxIso, monthEnd, monthKey, isSunday, fyMonths, addMonths, monthStart } from '../../lib/dates.js'
import { closeYear, createJournal, submitJournal } from '../../domain/ledger.js'
import { buildSales, buildPurchase, buildPayment, buildReceipt } from '../../domain/gst.js'
import { P, acc, party, commonAccounts, setupBooks, makePoster, line, gstSettlement, tdsDeposit, lastWorkday } from './books-common.js'
import { seedStatement, seed2b } from './books-bank.js'

const EID = 'e_bluepeak'
const A = (c) => `${EID}:${c}`
const DOMESTIC = ['k1', 'k2', 'k3', 'k4']
function randDay(r, a, b) { const n = Math.max(0, diffDays(b, a)); for (let t = 0; t < 6; t++) { const d = addDays(a, r.int(0, n)); if (!isSunday(d)) return d } return a }

export function seedBluepeak(db, { prevFy, curFy, today }) {
  const books = db.books
  const r = rng('bluepeak-books-v2')
  const ent = db.entities.find((e) => e.id === EID)
  setupBooks(db, ent, { inventory: false, fys: [prevFy, curFy] })
  books.accounts.push(...commonAccounts(EID, 'ICICI Bank'),
    acc(EID, 'eqcap', 'Equity share capital', 'capital'), acc(EID, 'res', 'Reserves & surplus — retained earnings', 'reserves', ['profit_transfer']),
    acc(EID, 'revd', 'Software services — domestic', 'sales'), acc(EID, 'reve', 'Software services — export (LUT)', 'sales'),
    acc(EID, 'comp', 'Computers & equipment', 'fixed_assets'), acc(EID, 'furn', 'Furniture & fittings', 'fixed_assets'), acc(EID, 'rdep', 'Rent deposit', 'deposits'),
    acc(EID, 'cloud', 'Cloud hosting charges', 'indirect_expenses'), acc(EID, 'saas', 'Software subscriptions', 'indirect_expenses'),
    acc(EID, 'legal', 'Legal fees', 'indirect_expenses'), acc(EID, 'design', 'Design consultancy', 'indirect_expenses', ['professional']),
    acc(EID, 'pfp', 'PF & ESI payable', 'duties_taxes'),
    party(EID, 'k1', 'Kestrel Retail Pvt Ltd', 'sundry_debtors', '29', 'AAGCK4410M'), party(EID, 'k2', 'Arcadia Health LLP', 'sundry_debtors', '36', 'AAMFA7712N'),
    party(EID, 'k3', 'UrbanNest Realty Pvt Ltd', 'sundry_debtors', '27', 'AAFCU2219P'), party(EID, 'k4', 'Finlogic Advisors LLP', 'sundry_debtors', '29', 'AAJFF9921Q'),
    party(EID, 'x1', 'Northwind Analytics Inc (USA)', 'sundry_debtors', '96', ''),
    party(EID, 's1', 'Stratus Cloud Services Pvt Ltd', 'sundry_creditors', '27', 'AAKCS3381R'), party(EID, 's2', 'CodeForge SaaS Pvt Ltd', 'sundry_creditors', '29', 'AAHCC6623S'),
    party(EID, 's3', 'Lex & Co. Advocates', 'sundry_creditors', '29', 'AAFFL1180T', { tags: ['professional'] }), party(EID, 's4', 'TechWorld Systems', 'sundry_creditors', '29', 'AADFT5532U'),
  )
  const post = makePoster(books, 'u_sandeep', 'u_prakash')
  const L = 100000
  const open = { bank: 85, k1: 18, k2: 12, x1: 22, comp: 32, furn: 9, rdep: 9.6, tdsr: 6.2 }
  const assets = Object.values(open).reduce((s, v) => s + P(v * L), 0)
  const liab = P(4.2 * L) + P(10 * L)
  post({ entityId: EID, type: 'opening', date: prevFy.start, narration: 'Opening balances (as per audited balance sheet)', lines: [
    ...Object.entries(open).map(([k, v]) => line(A(k), P(v * L), 0)), line(A('s1'), 0, P(4.2 * L)), line(A('eqcap'), 0, P(10 * L)), line(A('res'), 0, assets - liab),
  ] }, prevFy.start, 10)
  const st = { comp: P(32 * L), furn: P(9 * L), recv: [{ c: 'k1', date: prevFy.start, open: P(18 * L), taxable: P(18 * L / 1.18), payOn: addDays(prevFy.start, 25) }, { c: 'k2', date: prevFy.start, open: P(12 * L), taxable: P(12 * L / 1.18), payOn: addDays(prevFy.start, 30) }, { c: 'x1', date: prevFy.start, open: P(22 * L), taxable: P(22 * L), payOn: addDays(prevFy.start, 40) }], pay: [{ v: 's1', date: prevFy.start, open: P(4.2 * L), payOn: addDays(prevFy.start, 20) }], seq: {} }
  const invNo = (fy) => { st.seq[fy.id] = (st.seq[fy.id] || 0) + 1; return `BPS/${fy.short}/${String(st.seq[fy.id]).padStart(3, '0')}` }
  const pay = (date, payee, amount, o = {}) => post(buildPayment(books, { entityId: EID, date, bankId: A('bank'), payeeId: A(payee), amount, tdsSection: o.tds, narration: o.narration, ref: o.ref || `NEFT${r.int(10000, 99999)}` }), date, o.hh || 11)

  function runMonth(mk, fy, lastDay, k, counts = { dom: 4, exp: 2 }) {
    const from = mk === monthKey(fy.start) ? fy.start : `${mk}-01`
    const to = monthEnd(`${mk}-01`) < lastDay ? monthEnd(`${mk}-01`) : lastDay
    if (from > to) return
    const ev = []
    const at = (day, kind, extra) => { const d = `${mk}-${String(day).padStart(2, '0')}`; if (d >= from && d <= to) ev.push({ date: isSunday(d) ? addDays(d, d === to ? -1 : 1) : d, kind, ...extra }) }
    for (let i = 0; i < counts.dom; i++) ev.push({ date: randDay(r, from, to), kind: 'sale', c: DOMESTIC[(i + r.int(0, 3)) % 4] })
    for (let i = 0; i < counts.exp; i++) ev.push({ date: randDay(r, from, to), kind: 'export' })
    for (const d of [6, 16, 26]) at(d, 'collect')
    for (const d of [10, 25]) at(d, 'paysup')
    at(1, 'rent'); at(3, 'cloud'); at(5, 'saas'); at(9, 'elec'); at(11, 'tel'); at(17, 'office'); at(15, 'pf')
    const prevMk = monthKey(addMonths(`${mk}-01`, -1))
    if (`${prevMk}-01` >= prevFy.start) { at(7, 'tds', { month: prevMk }); at(20, 'gst', { month: prevMk }) }
    if ([6, 9, 12, 3].includes(Number(mk.slice(5)))) { at(8, 'legal'); const qe = monthEnd(`${mk}-01`); if (qe <= to) ev.push({ date: qe, kind: 'dep' }) }
    const lastWd = lastWorkday(monthEnd(`${mk}-01`))
    if (lastWd <= to) ev.push({ date: lastWd, kind: 'salary' })
    ev.sort((a, b) => a.date.localeCompare(b.date))
    for (const e of ev) {
      const d = e.date
      if (e.kind === 'sale') {
        const taxable = P(r.round(6 * L, 12 * L, 1000) * k)
        const j = post(buildSales(books, { entityId: EID, partyId: A(e.c), date: d, invoiceNo: invNo(fy), lines: [{ accountId: A('revd'), taxable, rate: 18 }], narration: `Software development & support — ${mk}` }), d, 15)
        st.recv.push({ c: e.c, date: d, open: j.meta.gst.total, taxable, payOn: addDays(d, r.int(32, 50)) })
      } else if (e.kind === 'export') {
        const taxable = P(r.round(10 * L, 18 * L, 1000) * k)
        const j = post(buildSales(books, { entityId: EID, partyId: A('x1'), date: d, invoiceNo: invNo(fy), zeroRated: true, lines: [{ accountId: A('reve'), taxable, rate: 0 }], narration: `Export of services under LUT — ${mk}` }), d, 15)
        st.recv.push({ c: 'x1', date: d, open: j.meta.gst.total, taxable, payOn: addDays(d, r.int(40, 58)), export: true })
      } else if (e.kind === 'collect') {
        for (const inv of st.recv.filter((x) => x.open > 0 && x.payOn <= d)) {
          const tds = inv.export ? 0 : Math.round(inv.taxable * 0.1)
          post(buildReceipt(books, { entityId: EID, date: d, bankId: A('bank'), payerId: A(inv.c), amount: inv.open, tdsDeducted: tds, ref: `UTR${r.int(100000, 999999)}`, narration: inv.export ? 'Inward remittance (FIRC received)' : undefined }), d, 13)
          inv.open = 0
        }
      } else if (e.kind === 'paysup') {
        for (const b of st.pay.filter((x) => x.open > 0 && x.payOn <= d)) { pay(d, b.v, b.open, { tds: b.tds, narration: b.narration }); b.open = 0 }
      } else if (e.kind === 'rent') pay(d, 'rent', P(3.2 * L * k), { tds: '194I-B', narration: 'Office rent — Embassy Tech Square' })
      else if (e.kind === 'cloud') { const j = post(buildPurchase(books, { entityId: EID, partyId: A('s1'), date: d, invoiceNo: `STR/${mk.replace('-', '')}/${r.int(100, 999)}`, lines: [{ accountId: A('cloud'), taxable: P(r.round(3.5 * L, 4.5 * L, 100) * k), rate: 18 }] }), d, 12); st.pay.push({ v: 's1', date: d, open: j.meta.gst.total, payOn: addDays(d, 22) }) }
      else if (e.kind === 'saas') { const j = post(buildPurchase(books, { entityId: EID, partyId: A('s2'), date: d, invoiceNo: `CF-${mk.replace('-', '')}-${r.int(10, 99)}`, lines: [{ accountId: A('saas'), taxable: P(120000 * k), rate: 18 }] }), d, 12); st.pay.push({ v: 's2', date: d, open: j.meta.gst.total, payOn: addDays(d, 3) }) }
      else if (e.kind === 'legal') { post(buildPurchase(books, { entityId: EID, partyId: A('s3'), date: d, invoiceNo: `LEX/${r.int(300, 899)}`, rcm: true, lines: [{ accountId: A('legal'), taxable: P(75000), rate: 18 }], narration: 'Legal retainer — reverse charge' }), d, 12); st.pay.push({ v: 's3', date: d, open: P(75000), payOn: addDays(d, 10), tds: '194J-P', narration: 'Paid to Lex & Co. Advocates' }) }
      else if (e.kind === 'elec') pay(d, 'elec', P(r.round(42000, 52000, 10) * k), { narration: 'Electricity — office' })
      else if (e.kind === 'tel') pay(d, 'tel', P(15400), { narration: 'Leased line & mobiles' })
      else if (e.kind === 'office') pay(d, 'office', P(r.round(28000, 42000, 10)), { narration: 'Office supplies & housekeeping' })
      else if (e.kind === 'pf' && st.pfDue) { pay(d, 'pfp', st.pfDue, { narration: 'PF & ESI remittance (ECR)' }); st.pfDue = 0 }
      else if (e.kind === 'salary') { const g = P(Math.round(36 * L * k) + r.int(1234, 9876)); st.pfDue = g - Math.round(g * 0.88) - Math.round(g * 0.08); post({ entityId: EID, type: 'journal', date: d, narration: `Salaries for ${mk} (net paid, TDS u/s 192 and PF withheld)`, lines: [line(A('sal'), g, 0), line(A('bank'), 0, Math.round(g * 0.88)), line(A('tdsp'), 0, Math.round(g * 0.08)), line(A('pfp'), 0, g - Math.round(g * 0.88) - Math.round(g * 0.08))] }, d, 18) }
      else if (e.kind === 'dep') { const c = Math.round(st.comp * 0.1), f = Math.round(st.furn * 0.025); st.comp -= c; st.furn -= f; post({ entityId: EID, type: 'journal', date: d, narration: 'Quarterly depreciation (WDV)', lines: [line(A('dep'), c + f, 0), line(A('comp'), 0, c), line(A('furn'), 0, f)] }, d, 19) }
      else if (e.kind === 'tds') tdsDeposit(books, EID, e.month, d, post)
      else if (e.kind === 'gst') gstSettlement(books, EID, e.month, d, post)
    }
  }
  for (const mk of fyMonths(prevFy)) runMonth(mk, prevFy, prevFy.end, 0.82, { dom: 3, exp: 1 })
  closeYear(books, EID, prevFy.id, { by: 'u_arun', now: Date.now() - 190 * 86400000 })
  const yesterday = addDays(today, -1)
  const months = fyMonths(curFy).filter((mk) => `${mk}-01` <= yesterday)
  months.forEach((mk, i) => {
    runMonth(mk, curFy, yesterday, 1)
    if (i === 3) { // capital purchase in July
      const d = `${mk}-14` < yesterday ? `${mk}-14` : null
      if (d) { const j = post(buildPurchase(books, { entityId: EID, partyId: A('s4'), date: d, invoiceNo: `TWS/${curFy.short}/0457`, lines: [{ accountId: A('comp'), taxable: P(480000), rate: 18 }], narration: '24 developer laptops' }), d, 12); st.comp += P(480000); st.pay.push({ v: 's4', date: d, open: j.meta.gst.total, payOn: addDays(d, 15) }) }
    }
    if (i === 5) { const d = `${mk}-16` < yesterday ? `${mk}-16` : null; if (d) pay(isSunday(d) ? addDays(d, 1) : d, 'design', P(45000), { narration: 'Design consultancy — Ritu Kapoor Design Studio (UI revamp)' }) }
  })
  const now = Date.now()
  const sub = createJournal(books, buildPurchase(books, { entityId: EID, partyId: A('s2'), date: maxIso(addDays(today, -2), curFy.start), invoiceNo: `CF-${monthKey(today).replace('-', '')}-77`, lines: [{ accountId: A('saas'), taxable: P(38000), rate: 18 }], narration: 'Additional seats — design tool' }), { by: 'u_sandeep', now: now - 30 * 3600000 })
  submitJournal(books, sub.id, { by: 'u_sandeep', now: now - 29 * 3600000 }); sub.history = []
  const h1 = `${curFy.startYear}-09-30`
  if (diffDays(today, h1) > 20) books.settings[EID].lockedUpTo = h1
  seedStatement(db, EID, A('bank'), today, { r: rng('bluepeak-stmt'), bankOnly: [['ACCOUNT MAINTENANCE CHARGES + GST', -70800, 3], ['INT CR-SWEEP FD INTEREST', 1243500, -3]] })
  seed2b(db, EID, monthKey(addMonths(monthStart(today), -1)))
}
