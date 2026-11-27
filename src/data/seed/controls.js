// Fixed-asset rates & register, budgets, cost centres and a recurring journal. ALL DATA IS FICTIONAL.
import { faSchedule } from '../../domain/fixedassets.js'
import { balances, isPL, accountsOf } from '../../domain/ledger.js'
import { addMonths, monthStart, addDays, msOf } from '../../lib/dates.js'

const RATES = { 'e_sharma:van': [15, 15], 'e_sharma:furn': [10, 10], 'e_sundaram:plant': [15, 15], 'e_sundaram:bldg': [10, 10], 'e_bluepeak:comp': [40, 40], 'e_bluepeak:furn': [10, 10], 'e_firm:comp': [40, 40], 'e_firm:furn': [10, 10] }
const ITEMS = {
  'e_sharma:van': [['Tata Ace delivery van KA-05-AB-2231', 1]], 'e_sharma:furn': [['Godown racks (steel)', 0.6], ['Shop counter & shelving', 0.4]],
  'e_sundaram:plant': [['Ring frame machines (2)', 0.45], ['Autoconer winding machine', 0.35], ['Compressor & humidification plant', 0.2]], 'e_sundaram:bldg': [['Factory shed — Tiruppur', 1]],
  'e_bluepeak:comp': [['Developer laptops (24)', 0.7], ['Servers & network gear', 0.3]], 'e_bluepeak:furn': [['Office workstations', 1]],
  'e_firm:comp': [['Staff laptops & printers', 1]], 'e_firm:furn': [['Office interiors — MG Road', 1]],
}
const LOC = { e_sharma: 'Chickpet godown', e_sundaram: 'Tiruppur factory', e_bluepeak: 'HSR Layout office', e_firm: 'MG Road office' }

export function seedControls(db, { curFy, prevFy, today }) {
  const books = db.books
  books.assets = []; books.budgets = {}; books.costCentres = []
  for (const [id, [r, t]] of Object.entries(RATES)) { const a = books.accounts.find((x) => x.id === id); if (a) Object.assign(a, { depRate: r, itRate: t }) }
  // register items split each ledger's opening WDV; each addition this year becomes its own item
  let n = 0
  for (const eid of ['e_sharma', 'e_sundaram', 'e_bluepeak', 'e_firm']) {
    const st = books.settings[eid]; if (!st) continue
    const fy = st.fys.find((f) => today >= f.start && today <= f.end) || st.fys.at(-1)
    const s = faSchedule(books, eid, fy, today)
    let k = 0
    for (const r of s.rows) {
      for (const [name, share] of ITEMS[r.account.id] || [[r.account.name, 1]]) {
        if (r.opening <= 0) continue
        books.assets.push({ id: `fa_${++n}`, entityId: eid, accountId: r.account.id, name, tag: `FA-${String(++k).padStart(3, '0')}`, location: LOC[eid], putToUse: addDays(fy.start, -400 - (k * 97) % 900), cost: Math.round(r.opening * share), verifiedOn: k % 3 === 0 ? null : addDays(today, -40 - k * 11), verifiedBy: 'u_vikram', addedBy: 'u_sandeep', addedAt: msOf(addDays(fy.start, -10), 11) })
      }
      for (const x of r.additions) books.assets.push({ id: `fa_${++n}`, entityId: eid, accountId: r.account.id, name: `Addition ${x.ref} — ${r.account.name}`, tag: `FA-${String(++k).padStart(3, '0')}`, location: LOC[eid], putToUse: x.date, cost: x.amount, verifiedOn: null, addedBy: 'u_sandeep', addedAt: msOf(x.date, 12) })
    }
  }
  // budgets: last year's actual + 8% growth, rounded to ₹10,000
  for (const eid of ['e_sharma', 'e_bluepeak', 'e_sundaram']) {
    const st = books.settings[eid]; const pf = st?.fys.find((f) => f.id === prevFy.id); if (!pf) continue
    const bal = balances(books, eid, { from: pf.start, to: pf.end })
    const b = {}
    for (const a of accountsOf(books, eid).filter(isPL)) { const m = bal.get(a.id); const amt = Math.abs((m?.dr || 0) - (m?.cr || 0)); if (amt >= 5000000) b[a.id] = Math.round((amt * 1.08) / 1000000) * 1000000 }
    books.budgets[eid] = { [curFy.id]: b }
  }
  // Bluepeak cost centres; posted journals tagged by customer / expense type (seed only — posted entries are immutable in the app)
  const cc = [['cc_bp_prod', 'Product (SaaS)'], ['cc_bp_svc', 'Services & implementation'], ['cc_bp_corp', 'Corporate & admin']]
  books.costCentres.push(...cc.map(([id, name]) => ({ id, entityId: 'e_bluepeak', name })))
  const byParty = { 'e_bluepeak:k1': 'cc_bp_prod', 'e_bluepeak:k3': 'cc_bp_prod', 'e_bluepeak:k2': 'cc_bp_svc', 'e_bluepeak:k4': 'cc_bp_svc', 'e_bluepeak:x1': 'cc_bp_svc' }
  const byAcc = { 'e_bluepeak:cloud': 'cc_bp_prod', 'e_bluepeak:saas': 'cc_bp_prod', 'e_bluepeak:design': 'cc_bp_svc', 'e_bluepeak:legal': 'cc_bp_corp' }
  for (const j of books.journals) {
    if (j.entityId !== 'e_bluepeak' || j.status !== 'posted' || j.type === 'opening') continue
    const c = byParty[j.partyId] || j.lines.map((l) => byAcc[l.accountId]).find(Boolean)
    if (c) j.costCentre = c
    else if (j.lines.some((l) => /sal|rent|elec|dep/.test(l.accountId))) j.costCentre = 'cc_bp_corp'
  }
  // recurring journal at Sundaram: month-end power provision (meter reading lags the bill)
  books.docs.push({ id: 'doc_sundaram_rjv1', entityId: 'e_sundaram', kind: 'recurring_jv', number: `RJV/${curFy.short}/001`, partyId: null, date: monthStart(addMonths(monthStart(today), -3)), validTill: '', notes: 'Month-end provision for power (TNEB meter read on the 5th)', lines: [], jvLines: [{ accountId: 'e_sundaram:power', dr: 42000000, cr: 0 }, { accountId: 'e_sundaram:prov', dr: 0, cr: 42000000 }], taxable: 0, tax: 0, total: 42000000, frequency: 'monthly', nextDate: addDays(monthStart(addMonths(monthStart(today), 1)), -1), endDate: '', status: 'active', createdBy: 'u_sandeep', createdAt: msOf(addDays(today, -90), 11), runs: [] })
}
