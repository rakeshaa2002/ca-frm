// Arquette CA Practice OS blueprint — rules for the modules added in round 3.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as L from '../src/domain/ledger.js'
import * as FA from '../src/domain/fixedassets.js'
import * as C from '../src/domain/controls.js'
import * as IT from '../src/domain/itax.js'
import * as H from '../src/domain/hr.js'
import { clientHealth, partnerActions, riskRadar } from '../src/domain/practice.js'
import { gstReadiness } from '../src/domain/gstplus.js'
import { can } from '../src/domain/rbac.js'
import { todayIso, monthKey, addMonths, monthStart } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as, api
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const fyOf = (eid) => db().books.settings[eid].fys.find((f) => today >= f.start && today <= f.end)

describe('Fixed assets & depreciation', () => {
  test('schedule closing WDV ties to each fixed-asset ledger', () => {
    for (const eid of ['e_sharma', 'e_sundaram', 'e_bluepeak']) for (const r of FA.faSchedule(db().books, eid, fyOf(eid), today).rows) assert.equal(r.closing, L.accountBalance(db().books, eid, r.account.id, today))
  })
  test('depreciation run books only the shortfall as a draft; a second run waits; after posting nothing is due', () => {
    const fy = fyOf('e_sundaram')
    const short = FA.faSchedule(db().books, 'e_sundaram', fy, today).totals.shortfall
    const { journalId, total } = as('u_sandeep').accounting.runDepreciation('e_sundaram', today)
    assert.equal(total, short)
    const j = db().books.journals.find((x) => x.id === journalId); assert.equal(j.status, 'draft'); const s = L.sumLines(j.lines); assert.equal(s.dr, s.cr)
    assert.throws(() => as('u_sandeep').accounting.runDepreciation('e_sundaram', today), /already waiting/)
    as('u_sandeep').accounting.submit(journalId); as('u_prakash').accounting.approveAndPost(journalId)
    assert.ok(FA.faSchedule(db().books, 'e_sundaram', fy, today).totals.shortfall <= 2)
  })
  test('income-tax block depreciation uses half rate for assets used under 180 days', () => {
    const b = FA.itBlocks(db().books, 'e_bluepeak', fyOf('e_bluepeak')).find((x) => x.rate === 40)
    assert.equal(b.dep, Math.round(Math.max(0, b.opening + b.addFull - b.sales) * 0.40 + b.addHalf * 0.20))
  })
})

describe('Budgets, cost centres, recurring journals, quality checker', () => {
  test('budget actuals equal ledger movements; only approvers set budgets', () => {
    const fy = fyOf('e_bluepeak'); const r = C.budgetVsActual(db().books, 'e_bluepeak', fy, today)
    const bal = L.balances(db().books, 'e_bluepeak', { from: fy.start, to: today })
    for (const x of r.rows) { const m = bal.get(x.account.id); assert.equal(x.actual, x.nature === 'income' ? m.cr - m.dr : m.dr - m.cr) }
    assert.throws(() => as('u_meera').accounting.saveBudget('e_bluepeak', fy.id, r.rows[0].account.id, 100), /cannot/)
  })
  test('cost centre is set on new vouchers and cannot be changed after posting', () => {
    const v = as('u_rajiv').accounting.createVoucher('e_bluepeak', 'payment', { date: today, bankId: 'e_bluepeak:bank', payeeId: 'e_bluepeak:cloud', amount: 500000, costCentre: 'cc_bp_prod' }, { action: 'post' })
    const j = db().books.journals.find((x) => x.id === v.id); assert.equal(j.costCentre, 'cc_bp_prod')
    assert.throws(() => as('u_rajiv').accounting.setCostCentre(j.id, 'cc_bp_corp'), /Posted vouchers cannot be re-tagged/)
  })
  test('recurring journal must balance; runs create draft journals', () => {
    assert.throws(() => as('u_sandeep').accounting.saveDoc('e_sundaram', { kind: 'recurring_jv', notes: 'bad', frequency: 'monthly', date: today, nextDate: today, jvLines: [{ accountId: 'e_sundaram:power', dr: 100 }, { accountId: 'e_sundaram:prov', cr: 90 }] }), /≠/)
    const tpl = db().books.docs.find((d) => d.kind === 'recurring_jv'); tpl.nextDate = today
    assert.equal(as('u_sandeep').accounting.runRecurring('e_sundaram') >= 1, true)
    const j = db().books.journals.find((x) => x.id === db().books.docs.find((d) => d.id === tpl.id).runs.at(-1).journalId)
    assert.equal(j.type, 'journal'); assert.equal(j.status, 'draft')
  })
  test('quality checker flags the planted duplicate bill and scores below 100', () => {
    const q = C.qualityCheck(db().books, 'e_sharma', fyOf('e_sharma'), today)
    assert.ok(q.checks.find((c) => c.id === 'duplicates').count >= 1); assert.ok(q.score < 100)
  })
})

describe('Income tax engine & ITR workflow', () => {
  test('known computations (demo rule set)', () => {
    const sal = (x, regime) => IT.computeTax({ income: { salary: x }, deductions: {}, taxesPaid: {} }, 'Individual', regime).total
    assert.equal(sal(1275000, 'new'), 0) // 87A rebate after ₹75k standard deduction
    assert.equal(sal(1275000, 'old'), 187200)
    assert.equal(IT.computeTax({ income: { business: 16800000 } }, 'Pvt Ltd').total, 4228224) // 22% + 10% + 4%
    assert.equal(IT.computeTax({ income: { business: -500000 } }, 'Pvt Ltd').total, 0)
    const p = IT.advanceTaxPlan(100000, 2026); assert.deepEqual(p.map((x) => x.amount), [15000, 30000, 30000, 25000])
  })
  test('compute → review needs a different person and AIS notes → filing needs a 15-digit ack; projections cannot be filed', () => {
    const r = db().itrRecords.find((x) => x.estimate && x.entityId === 'e_anita')
    as('u_prakash').tax.saveItr(r.id, { notes: '' }); as('u_prakash').tax.computeItr(r.id)
    assert.throws(() => as('u_prakash').tax.reviewItr(r.id), /preparer/)
    assert.throws(() => as('u_arun').tax.reviewItr(r.id), /AIS/)
    as('u_prakash').tax.saveItr(r.id, { notes: 'Interest difference: FD interest accrued vs credited' }); as('u_prakash').tax.computeItr(r.id)
    as('u_arun').tax.reviewItr(r.id)
    assert.throws(() => as('u_prakash').tax.fileItr(r.id, { ackNo: '123456789012345' }), /projection/)
  })
  test('notice workflow: allowed transitions only; closing needs an outcome', () => {
    assert.throws(() => as('u_arun').tax.updateNotice('nt_1', { status: 'closed' }), /Cannot move/)
    as('u_arun').tax.updateNotice('nt_1', { status: 'replied', note: 'Reply with reconciliation filed' })
    assert.throws(() => as('u_arun').tax.updateNotice('nt_1', { status: 'closed' }), /outcome/)
  })
  test('special resolution needs MGT-14; signed minutes are immutable', () => {
    const m = db().meetings.find((x) => x.id === 'mt_3')
    assert.throws(() => as('u_fatima').tax.fileMgt14(m.id, m.resolutions[0].id, { srn: 'bad' }), /SRN/)
    as('u_fatima').tax.fileMgt14(m.id, m.resolutions[0].id, { srn: 'AB7712345' })
    as('u_fatima').tax.signMinutes(m.id)
    assert.throws(() => as('u_fatima').tax.addResolution(m.id, { text: 'late addition' }), /signed/)
  })
  test('GST readiness checklist is computed from data (not ticked by hand)', () => {
    const r = gstReadiness(db(), 'e_sharma', monthKey(addMonths(monthStart(today), -1)), today)
    assert.ok(r.items.length >= 6); assert.ok(r.items.every((i) => typeof i.ok === 'boolean'))
  })
})

describe('Payroll, attendance, appraisals, training', () => {
  test('statutory deductions: PF capped at ₹15,000 basic, ESI only up to ₹21,000 gross', () => {
    const arun = H.payslip(db(), db().users.find((u) => u.id === 'u_arun'), monthKey(today))
    assert.equal(arun.deductions.pf, 1800); assert.equal(arun.deductions.esi, 0)
    const meera = H.payslip(db(), db().users.find((u) => u.id === 'u_meera'), monthKey(today))
    assert.ok(meera.deductions.esi > 0); assert.equal(meera.deductions.pf, 0)
    assert.equal(meera.gross - meera.totalDeductions, meera.net)
  })
  test('payroll maker-checker; approval posts a balanced journal to the FIRM books and releases payslips', () => {
    const run = db().payrollRuns[0]
    assert.throws(() => as('u_anitha').hr.approvePayroll(run.id), /cannot approve/)
    as('u_rajiv').hr.approvePayroll(run.id)
    const r = db().payrollRuns[0]; const j = db().books.journals.find((x) => x.id === r.journalId)
    assert.equal(j.entityId, db().firm.entityId); assert.equal(j.status, 'posted'); const s = L.sumLines(j.lines); assert.equal(s.dr, s.cr)
    assert.equal(s.dr, r.totals.gross + r.totals.employer)
    assert.throws(() => as('u_anitha').hr.preparePayroll(r.month), /already exists/)
  })
  test('QR check-in rejects a wrong code and accepts the current one', () => {
    assert.throws(() => as('u_meera').hr.checkInQr('ZZZZZZ'), /QR code/)
    db().attendance = db().attendance.filter((a) => !(a.userId === 'u_meera' && a.date === today))
    const tok = H.qrToken(today, Date.now(), db().settings.attendance.qrSecret)
    assert.ok(['present', 'late'].includes(as('u_meera').hr.checkInQr(tok)))
  })
  test('appraisal: self → reporting manager (not self) → HR calibration with note for big changes', () => {
    assert.throws(() => as('u_prakash').hr.managerReview('ap_prakash', { goals: [], comment: 'x' }), /own appraisal|cannot review appraisals/)
    const goals = db().appraisals.find((a) => a.id === 'ap_prakash').goals.map((g) => ({ id: g.id, managerRating: 4 }))
    assert.equal(as('u_arun').hr.managerReview('ap_prakash', { goals, comment: 'Solid year' }), 4)
    assert.throws(() => as('u_anitha').hr.closeAppraisal('ap_prakash', { finalRating: 2 }), /calibration/)
    assert.equal(as('u_anitha').hr.closeAppraisal('ap_prakash', { finalRating: 4 }), 4)
  })
  test('training passes at 2 of 3 correct answers', () => {
    const c = db().courses.find((x) => x.id === 'c_posh')
    assert.equal(as('u_meera').hr.completeCourse(c.id, [0, 0, 0]).passed, false)
    assert.equal(as('u_meera').hr.completeCourse(c.id, c.quiz.map((q) => q.answer)).passed, true)
  })
})

describe('Communication, letters, deletion, licence, roles', () => {
  test('client queries: clients only for their own business; closing needs a reply; PAN blocked in chat', () => {
    assert.throws(() => as('c_vinod').practice.raiseQuery('e_bluepeak', { subject: 'x' }), /own business/)
    const id = as('c_vinod').practice.raiseQuery('e_sharma', { subject: 'Need Form 16A' })
    assert.throws(() => as('u_meera').practice.setQuery(id, { status: 'closed' }), /Reply/)
    as('u_meera').practice.replyQuery(id, { text: 'Shared in documents' }); as('u_meera').practice.setQuery(id, { status: 'closed' })
    assert.throws(() => as('u_meera').practice.postChat('ch_general', 'PAN is ABCDE1234F'), /PAN/)
  })
  test('engagement letter: draft → send → client accepts with OTP → health relationship factor is full', () => {
    const eid = 'e_lakshmi'
    const id = as('u_rajiv').practice.generateLetter(eid); as('u_rajiv').practice.sendLetter(id)
    db().portalLinks.push({ token: 'demo-lakshmi', entityId: eid, userId: 'c_lakshmi', createdAt: Date.now(), expiresAt: Date.now() + 86400000 })
    db().users.push({ id: 'c_lakshmi', name: 'Lakshmi Owner', role: 'client', entityId: eid, active: true, phone: '9800000000' })
    const code = api.portal.sendOtp('demo-lakshmi', `letter:${id}`)
    assert.throws(() => as('c_lakshmi').portal.acceptLetter(id, { token: 'demo-lakshmi', code: '000000' }), /Incorrect/)
    assert.equal(as('c_lakshmi').portal.acceptLetter(id, { token: 'demo-lakshmi', code }), 'accepted')
    assert.equal(clientHealth(db(), eid, today).factors.find((f) => f.key === 'relationship').score, 1)
  })
  test('data deletion: active engagements block; requester cannot approve; PII erased, records retained', () => {
    assert.throws(() => as('u_kavitha').practice.requestDeletion('e_orbit', { reason: 'Client left' }), /End all active engagements/)
    for (const g of db().engagements.filter((x) => x.entityId === 'e_orbit')) g.status = 'ended'
    const id = as('u_kavitha').practice.requestDeletion('e_orbit', { reason: 'Client request #44' })
    assert.throws(() => as('u_kavitha').practice.decideDeletion(id, true), /partner/)
    as('u_rajiv').practice.decideDeletion(id, true)
    const e = db().entities.find((x) => x.id === 'e_orbit')
    assert.ok(e.contacts.every((c) => !c.phone && !c.email)); assert.equal(e.restricted, true)
    assert.ok(db().obligations.some((o) => o.entityId === 'e_orbit'))
  })
  test('licence seats cannot drop below active staff; role matrix keeps admin out of accounting', () => {
    assert.throws(() => as('u_rajiv').practice.updateLicence({ seats: 3 }), /below/)
    const admin = db().users.find((u) => u.id === 'u_kavitha')
    assert.equal(can(admin, 'accounting.view'), false); assert.equal(can(admin, 'comms.view'), true)
    assert.throws(() => as('u_kavitha').accounting.createVoucher('e_sharma', 'payment', { date: today, bankId: 'e_sharma:bank', payeeId: 'e_sharma:rent', amount: 100 }), /cannot/)
  })
  test('Partner Action Centre and Risk Radar are permission-filtered', () => {
    const meera = db().users.find((u) => u.id === 'u_meera')
    assert.ok(riskRadar(db(), meera, today).length < db().entities.length)
    assert.ok(partnerActions(db(), db().users.find((u) => u.id === 'u_rajiv'), today).length > 0)
  })
})
