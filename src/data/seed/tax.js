// ITR records, notices, MCA meetings, TDS certificates and e-invoice records. ALL DATA IS FICTIONAL.
import { computeTax, FORM_FOR, RULESET } from '../../domain/itax.js'
import { obligationState } from '../../domain/compliance.js'
import { profitAndLoss } from '../../domain/ledger.js'
import { addDays, msOf, fyOf, prevFy } from '../../lib/dates.js'
import { rng } from '../../lib/rng.js'
import { EINV_THRESHOLD_CR } from '../../domain/gstplus.js'

const L = (n) => Math.round(n * 100000)
export function seedTax(db, { today }) {
  const r = rng('tax-v1')
  const cur = fyOf(today), last = prevFy(cur), older = prevFy(last)
  const ay = (fy) => `AY ${fy.startYear + 1}-${String(fy.startYear + 2).slice(2)}`
  const recs = []
  const profitOf = (eid, fy) => { const st = db.books.settings[eid]; const f = st?.fys.find((x) => x.id === fy.id); return f ? Math.round(profitAndLoss(db.books, eid, { from: f.start, to: f.end }).profit / 100) : null }
  // [entity, income, deductions, taxesPaid, ais]
  const base = {
    e_anita: { income: { business: L(18.4), otherSources: L(1.22), stcg111A: L(0.8), ltcg112A: L(2.1) }, deductions: { c80C: L(1.5), d80D: 25000, ccd1B: 50000 }, taxesPaid: { tds: L(1.84), advanceTax: L(1.6) }, ais: { interest: L(1.31), securities: L(2.9), tds: L(1.84), businessReceipts: L(41) }, regime: 'old' },
    e_sharma: { income: { business: L(14.8), otherSources: 42000 }, deductions: { c80C: L(1.5), d80D: 50000 }, taxesPaid: { tds: 18000, advanceTax: L(1.05) }, ais: { interest: 42000, tds: 18000, businessReceipts: L(420) }, regime: 'new' },
    e_lakshmi: { income: { business: L(22.6), otherSources: L(0.6) }, deductions: { c80C: L(1.5) }, taxesPaid: { advanceTax: L(3.4) }, ais: { interest: L(0.6), businessReceipts: L(880) }, regime: 'new' },
    e_mehta: { income: { business: L(64) }, taxesPaid: { tds: L(2.6), advanceTax: L(16.5) }, ais: { tds: L(2.6), businessReceipts: L(950) } },
    e_kavya: { income: { business: L(38) }, taxesPaid: { tds: L(1.2), advanceTax: L(9.8) }, ais: { tds: L(1.2), businessReceipts: L(310) } },
    e_bluepeak: { income: { business: L(168) }, taxesPaid: { tds: L(9.6), advanceTax: L(31) }, ais: { tds: L(9.6), businessReceipts: L(780) } },
    e_zenith: { income: { otherSources: L(2.4), business: L(5.2) }, taxesPaid: { tds: L(0.24) }, ais: { interest: L(2.4), tds: L(0.24) } },
    e_coastal: { income: { business: L(29) }, taxesPaid: { advanceTax: L(8.4) }, ais: { businessReceipts: L(440) } },
    e_rao: { income: { business: L(86) }, taxesPaid: { tds: L(3.1), advanceTax: L(18.2) }, ais: { tds: L(3.1), businessReceipts: L(1100) } },
    e_aarav: { income: { business: L(51) }, taxesPaid: { tds: L(4.4), advanceTax: L(10.6) }, ais: { tds: L(4.4), businessReceipts: L(1400) } },
    e_greenfield: { income: { business: L(940) }, taxesPaid: { tds: L(12), advanceTax: L(205) }, ais: { tds: L(12), businessReceipts: L(12000) } },
  }
  const obligationFor = (eid, fy) => db.obligations.find((o) => o.entityId === eid && ['itr_nonaudit', 'itr_audit'].includes(o.ruleCode) && o.period?.key === fy.id)
  let n = 0
  const make = (eid, fy, scale, status, extra = {}) => {
    const e = db.entities.find((x) => x.id === eid); const b = base[eid]
    const income = Object.fromEntries(Object.entries(b.income).map(([k, v]) => [k, Math.round((v ?? profitOf(eid, fy) ?? L(12)) * scale)]))
    const rec = { id: `itr_${++n}`, entityId: eid, ay: ay(fy), fyLabel: fy.label, form: FORM_FOR[e.type] || 'ITR', regime: b.regime || 'new', income, deductions: { ...(b.deductions || {}) }, taxesPaid: Object.fromEntries(Object.entries(b.taxesPaid || {}).map(([k, v]) => [k, Math.round(v * scale)])), ais: Object.fromEntries(Object.entries(b.ais || {}).map(([k, v]) => [k, Math.round(v * scale)])), turnover: Math.round((b.ais?.businessReceipts || 0) * scale), status, notes: '', preparedBy: 'u_prakash', ...extra }
    const c = computeTax(rec, e.type)
    if (status !== 'draft') rec.computation = { ...c, ruleset: RULESET, at: msOf(addDays(today, -60), 11), by: 'u_prakash' }
    if (['filed', 'processed'].includes(status)) { rec.reviewedBy = 'u_arun'; rec.filedBy = 'u_prakash'; if (c.refund > 0) rec.refund = { status: status === 'processed' ? 'issued' : 'expected', amount: c.refund } }
    // balance the self-assessment tax so filed returns show nil payable, as they would after filing
    if (['filed', 'processed'].includes(status) && c.payable > 0) { rec.taxesPaid.selfAssessment = c.payable; rec.computation = { ...computeTax(rec, e.type), ruleset: RULESET, at: rec.computation.at, by: 'u_prakash' } }
    recs.push(rec); return rec
  }
  for (const eid of Object.keys(base)) {
    const ob = obligationFor(eid, last)
    const st = ob ? obligationState(ob, ob.taskId && db.tasks.find((t) => t.id === ob.taskId), today) : 'filed'
    const filed = st === 'filed'
    const ack = ob?.filedRef && /^\d{15}$/.test(ob.filedRef) ? ob.filedRef : String(r.int(100000000, 999999999)) + String(r.int(100000, 999999))
    make(eid, last, 1, filed ? 'filed' : ob?.taskId ? 'computed' : 'draft', filed ? { ackNo: ack, filedOn: ob?.filedAt ? new Date(ob.filedAt).toISOString().slice(0, 10) : addDays(today, -110) } : {})
  }
  for (const eid of ['e_anita', 'e_sharma', 'e_lakshmi']) make(eid, older, 0.9, 'processed', { ackNo: String(r.int(100000000, 999999999)) + String(r.int(100000, 999999)), filedOn: `${older.startYear + 1}-07-2${r.int(0, 9)}` })
  for (const eid of ['e_anita', 'e_sharma', 'e_lakshmi']) make(eid, cur, 1.12, 'draft', { notes: 'Projection for advance tax — update with actuals each quarter', estimate: true })
  db.itrRecords = recs

  db.notices = [
    { id: 'nt_1', entityId: 'e_mehta', dept: 'GST', section: 'ASMT-10 (scrutiny of returns)', ref: 'ZD2910260012345', period: `FY ${last.startYear - 1}-${String(last.startYear).slice(2)}`, issuedOn: addDays(today, -20), replyBy: addDays(today, 1), demand: 186000, summary: 'Mismatch of ITC claimed in GSTR-3B vs GSTR-2A', status: 'drafting', ownerId: 'u_arun', history: [{ at: msOf(addDays(today, -19), 10), by: 'u_arun', status: 'received', note: 'Notice downloaded from GST portal' }, { at: msOf(addDays(today, -9), 16), by: 'u_arun', status: 'drafting', note: 'Reconciliation prepared; awaiting supplier invoices' }] },
    { id: 'nt_2', entityId: 'e_lakshmi', dept: 'Income Tax', section: '143(2) scrutiny', ref: 'ITBA/AST/S/143(2)/2026-27/1061', period: ay(older), issuedOn: addDays(today, -26), replyBy: addDays(today, 2), demand: 0, summary: 'Large cash deposits during the year — explain sources', status: 'drafting', ownerId: 'u_prakash', history: [{ at: msOf(addDays(today, -25), 11), by: 'u_prakash', status: 'received', note: 'E-proceeding opened' }, { at: msOf(addDays(today, -5), 15), by: 'u_prakash', status: 'drafting', note: 'Bank statements requested from client' }] },
    { id: 'nt_3', entityId: 'e_sharma', dept: 'TDS', section: 'Intimation u/s 200A (short deduction)', ref: 'CPC/TDS/2627/Q1/88213', period: `Q1 ${last.short}`, issuedOn: addDays(today, -70), replyBy: addDays(today, -40), demand: 4200, summary: 'Short deduction on rent — PAN mismatch of landlord', status: 'closed', ownerId: 'u_meera', history: [{ at: msOf(addDays(today, -69), 11), by: 'u_meera', status: 'received', note: '' }, { at: msOf(addDays(today, -60), 12), by: 'u_meera', status: 'drafting', note: '' }, { at: msOf(addDays(today, -48), 12), by: 'u_meera', status: 'replied', note: 'Correction statement filed with correct PAN' }, { at: msOf(addDays(today, -30), 12), by: 'u_arun', status: 'closed', note: 'Demand nil after correction' }] },
  ]

  const m = (id, eid, type, daysAgo, agenda, resolutions, signed = true) => ({ id, entityId: eid, type, date: addDays(today, -daysAgo), agenda, resolutions, minutesSigned: signed, createdBy: 'u_fatima', at: msOf(addDays(today, -daysAgo), 17) })
  db.meetings = [
    m('mt_1', 'e_bluepeak', 'Board meeting', 58, 'Adoption of audited accounts; appointment of auditor; borrowing limits', [{ id: 'rs_1', text: 'Approval of audited financial statements and Board report', kind: 'board_mgt14', mgt14Required: true, mgt14: { srn: 'AB4471823', on: addDays(today, -40), by: 'u_fatima' } }, { id: 'rs_2', text: 'Recommend appointment of statutory auditor for 5 years', kind: 'ordinary', mgt14Required: false, mgt14: null }]),
    m('mt_2', 'e_bluepeak', 'AGM', 50, 'Adoption of accounts; auditor appointment; ESOP pool increase', [{ id: 'rs_3', text: 'Increase ESOP pool by 2% of paid-up capital', kind: 'special', mgt14Required: true, mgt14: null }, { id: 'rs_4', text: 'Appointment of statutory auditor', kind: 'ordinary', mgt14Required: false, mgt14: null }]),
    m('mt_3', 'e_sundaram', 'Board meeting', 12, 'Quarterly results; term loan from Indian Bank', [{ id: 'rs_5', text: 'Borrow ₹4 Cr term loan under section 179(3)(d)', kind: 'board_mgt14', mgt14Required: true, mgt14: null }], false),
    m('mt_4', 'e_greenfield', 'Board meeting', 75, 'Adoption of accounts (pending signed financials)', [], false),
  ]

  db.books.tdsCerts = [
    { id: 'tc_1', entityId: 'e_bluepeak', form: '16A', quarter: `Q1 ${cur.short}`, deductee: 'Stratus Cloud Services Pvt Ltd', amount: 0, tds: 0, issuedOn: addDays(today, -95), by: 'u_sandeep', certNo: '16A-Q1-0001' },
    { id: 'tc_2', entityId: 'e_bluepeak', form: '16A', quarter: `Q2 ${cur.short}`, deductee: 'Landlord — HSR office', amount: 0, tds: 0, issuedOn: addDays(today, -10), by: 'u_sandeep', certNo: '16A-Q2-0002' },
  ]
  // e-invoices: Bluepeak & Sundaram are above the threshold — IRNs recorded for all but the latest few invoices
  db.books.einvoice = {}
  for (const eid of ['e_bluepeak', 'e_sundaram']) {
    if ((db.entities.find((e) => e.id === eid)?.turnoverCr || 0) < EINV_THRESHOLD_CR) continue
    const sales = db.books.journals.filter((j) => j.entityId === eid && j.type === 'sales' && j.status === 'posted' && j.meta?.gst?.partyGstin).sort((a, b) => a.date.localeCompare(b.date))
    sales.slice(0, -2).forEach((j, i) => { db.books.einvoice[j.id] = { irn: (Math.abs(r.int(1e8, 9e8)).toString(16) + j.id.replace(/\W/g, '')).padEnd(64, 'a').slice(0, 64), ackNo: String(112600000000000 + i), irnAt: msOf(j.date, 12), by: 'u_sandeep', simulated: true } })
  }
}
