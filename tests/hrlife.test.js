// Employee and articleship lifecycle: claims, stipend, pay changes, payments, joining, exit and self-service rules.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as H from '../src/domain/hrlife.js'
import * as HR from '../src/domain/hr.js'
import { todayIso, addDays, monthKey, isSunday } from '../src/lib/dates.js'

const today = todayIso()
const month = monthKey(today)
const seed = buildSeed(today)
let store, as
beforeEach(() => {
  const initial = structuredClone(seed)
  store = createStore({ initial }); const api = createApi(store); as = (id) => bindActor(api, id)
})
const db = () => store.get()
const claim = (id) => db().claims.find((c) => c.id === id)
const balanced = (journalId) => { const j = db().books.journals.find((x) => x.id === journalId); assert.equal(j.status, 'posted'); assert.equal(j.lines.reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0), 0); return j }

describe('Reimbursements', () => {
  const entry = { date: today, category: 'travel', amount: 320, purpose: 'Cab to the ROC office', receipt: { name: 'cab.pdf' } }
  test('manager reviews, finance approves and posts, then pays', () => {
    const id = as('u_meera').hrlife.submitClaim(entry)
    assert.throws(() => as('u_meera').hrlife.decideClaim(id, 'approve'), /own claim/)
    assert.throws(() => as('u_lakshmi').hrlife.decideClaim(id, 'approve'), /manager reviews/)
    as('u_arun').hrlife.decideClaim(id, 'approve')
    assert.equal(claim(id).status, 'reviewed')
    assert.throws(() => as('u_arun').hrlife.decideClaim(id, 'approve'), /Finance approves/)
    as('u_lakshmi').hrlife.decideClaim(id, 'approve')
    balanced(claim(id).journalId)
    assert.throws(() => as('u_lakshmi').hrlife.payClaim(id, { reference: '' }), /reference/)
    as('u_lakshmi').hrlife.payClaim(id, { reference: 'UPI-1' })
    assert.equal(claim(id).status, 'paid')
  })
  test('a receipt is required, the same claim cannot be sent twice, and a returned one can be resent', () => {
    assert.throws(() => as('u_meera').hrlife.submitClaim({ ...entry, receipt: null }), /receipt/)
    assert.throws(() => as('u_meera').hrlife.submitClaim({ ...entry, receipt: { name: 'x.html' } }), /PDF or a photo/)
    const id = as('u_meera').hrlife.submitClaim(entry)
    assert.throws(() => as('u_meera').hrlife.submitClaim(entry), /already claimed/)
    assert.throws(() => as('u_arun').hrlife.decideClaim(id, 'return'), /why/i)
    as('u_arun').hrlife.decideClaim(id, 'return', 'Attach the toll slip')
    as('u_meera').hrlife.submitClaim({ ...entry, id, amount: 350, receipt: null })
    assert.equal(claim(id).status, 'submitted')
    assert.equal(claim(id).amount, 350)
  })
})

describe('Stipend and salary', () => {
  test('articles are outside payroll and are paid a stipend with its own maker-checker', () => {
    assert.ok(!db().payrollRuns[0].lines.some((l) => l.userId === 'u_meera'))
    const id = as('u_anitha').hrlife.prepareStipend(month)
    assert.throws(() => as('u_anitha').hrlife.decideStipend(id, true), /cannot approve/)
    as('u_rajiv').hrlife.decideStipend(id, true)
    const run = db().stipendRuns.find((r) => r.id === id)
    balanced(run.journalId)
    as('u_lakshmi').hrlife.recordPayment('stipend', id, ['u_meera'], { status: 'paid', reference: 'NEFT-9' })
    const file = as('u_lakshmi').hrlife.bankExport('stipend', id)
    assert.deepEqual(file.rows.map((r) => r[0]), ['Karthik Raman'])
    assert.match(db().audit[0].summary, /full account numbers/)
  })
  test('a pay change needs a second person and applies only from its month', () => {
    const before = db().salaries.u_vikram.ctcAnnual
    assert.throws(() => as('u_anitha').hrlife.decideRevision('rv_1', true), /Someone else/)
    as('u_rajiv').hrlife.decideRevision('rv_1', true)
    assert.equal(db().salaries.u_vikram.ctcAnnual, before)
    assert.throws(() => as('u_anitha').hrlife.proposeRevision('u_anitha', { amount: 900000, from: today, reason: 'x' }), /own pay/)
    const id = as('u_anitha').hrlife.proposeRevision('u_arun', { amount: 1500000, from: `${month}-01`, reason: 'Correction' })
    as('u_rajiv').hrlife.decideRevision(id, true)
    assert.equal(db().salaries.u_arun.ctcAnnual, 1500000)
  })
  test('CTC, gross, deductions and take-home are separate and add up', () => {
    const b = H.salaryBreakup(db().salaries.u_arun)
    assert.equal(b.net, b.gross - b.totalDeductions)
    assert.equal(b.ctcMonthly, b.gross + b.employer.pf + b.employer.esi)
    assert.ok(Math.abs(b.ctcMonthly * 12 - b.ctcAnnual) <= 12)
  })
  test('unpaid leave reduces pay and advances are recovered on approval, with statutory dues raised', () => {
    let day = `${month}-01`; while (isSunday(day) || db().holidays.some((h) => h.date === day)) day = addDays(day, 1)
    const arun = () => db().users.find((u) => u.id === 'u_arun')
    const before = HR.payslip(db(), arun(), month)
    db().attendance = db().attendance.filter((a) => !(a.userId === 'u_arun' && a.date === day))
    db().leaves.push({ id: 'x', userId: 'u_arun', type: 'Unpaid leave', from: day, to: day, days: 1, status: 'approved' })
    const after = HR.payslip(db(), arun(), month)
    assert.equal(after.lop, before.lop + 1)
    assert.ok(after.gross < before.gross)

    const run = db().payrollRuns[0]
    const advance = db().advances[0]
    const taken = run.lines.find((l) => l.userId === advance.userId).deductions.advance
    assert.ok(taken > 0)
    const recovered = advance.recovered
    as('u_rajiv').hr.approvePayroll(run.id)
    assert.equal(db().advances[0].recovered, recovered + taken)
    const dues = db().statutory.filter((s) => s.month === run.month)
    assert.ok(dues.length > 0)
    assert.throws(() => as('u_lakshmi').hrlife.payStatutory(dues[0].id, {}), /challan/)
    as('u_lakshmi').hrlife.payStatutory(dues[0].id, { reference: 'CH-77' })
    assert.equal(db().statutory.find((s) => s.id === dues[0].id).status, 'paid')
  })
})

describe('Joining and exit', () => {
  test('a candidate becomes a profile only when the checklist is complete; pay waits for approval', () => {
    const c = db().candidates.find((x) => x.stage === 'joining')
    const form = { email: 'rahul@iyermenon.demo', role: 'article', principalId: 'u_sunita', stipend: 12000 }
    assert.throws(() => as('u_anitha').hrlife.convertCandidate(c.id, form), /checklist/)
    for (const key of Object.keys(H.joinItems(c))) as('u_anitha').hrlife.tickJoining(c.id, key, true)
    assert.throws(() => as('u_anitha').hrlife.convertCandidate(c.id, { ...form, role: 'partner' }), /without administration/)
    const userId = as('u_anitha').hrlife.convertCandidate(c.id, form)
    assert.ok(H.articleOf(db(), userId))
    assert.equal(db().stipends[userId], undefined)
    assert.equal(db().salaryRevisions[0].status, 'proposed')
  })
  test('exit: approval, clearance and a settled full-and-final come before the record closes', () => {
    const last = today
    const id = as('u_sandeep').hrlife.startExit('u_sandeep', { type: 'resignation', noticeDate: addDays(today, -70), lastDay: last, reason: 'Moving city' })
    const exit = () => db().exits.find((x) => x.id === id)
    assert.throws(() => as('u_sandeep').hrlife.approveExit(id), /cannot|not allowed|permission/i)
    as('u_anitha').hrlife.approveExit(id)
    assert.throws(() => as('u_anitha').hrlife.tickExit(id, 'handover', true), /open task/)
    as('u_anitha').people.handover('u_sandeep', { defaultTo: 'u_prakash', exitDate: last })
    for (const a of db().staffAssets.filter((x) => x.assignedTo === 'u_sandeep')) as('u_anitha').people.updateAsset(a.id, { assignedTo: null, status: 'available' })
    for (const key of Object.keys(H.exitItems(exit()))) as('u_anitha').hrlife.tickExit(id, key, true)
    assert.throws(() => as('u_anitha').hrlife.closeExit(id), /full-and-final/)
    as('u_anitha').hrlife.prepareSettlement(id)
    assert.throws(() => as('u_anitha').hrlife.approveSettlement(id), /Someone else/)
    as('u_rajiv').hrlife.approveSettlement(id)
    as('u_lakshmi').hrlife.paySettlement(id, { reference: 'NEFT-FF' })
    as('u_anitha').hrlife.closeExit(id)
    assert.equal(exit().status, 'closed')
    assert.equal(db().users.find((u) => u.id === 'u_sandeep').active, false)
  })
  test('only HR records an exit for someone else', () => {
    assert.throws(() => as('u_meera').hrlife.startExit('u_sandeep', { type: 'resignation', lastDay: today, reason: 'x' }), /your own resignation/)
  })
})

describe('Self-service and rules', () => {
  test('people edit their own contact details but not bank or tax numbers; reveals are logged', () => {
    as('u_meera').hrlife.saveProfile('u_meera', { phone: '9000000001' })
    assert.equal(db().hrProfiles.u_meera.phone, '9000000001')
    assert.throws(() => as('u_meera').hrlife.saveProfile('u_meera', { bankAccount: '123456789' }), /HR updates/)
    assert.throws(() => as('u_meera').hrlife.saveProfile('u_prakash', { phone: '1' }), /your own/)
    assert.throws(() => as('u_meera').hrlife.revealField('u_prakash', 'pan'), /cannot see/)
    as('u_meera').hrlife.revealField('u_meera', 'pan')
    assert.match(db().audit[0].summary, /Revealed pan/)
  })
  test('leave beyond the balance is refused and a returned request leaves the queue', () => {
    db().users.find((u) => u.id === 'u_meera').leaveBalance.sick = 1
    assert.throws(() => as('u_meera').people.requestLeave({ type: 'Sick leave', from: addDays(today, 20), to: addDays(today, 22), reason: 'x' }), /Only 1 sick/)
    assert.throws(() => as('u_arun').hrlife.returnRequest('leave', 'lv2', ''), /what to change/)
    as('u_arun').hrlife.returnRequest('leave', 'lv2', 'Avoid the GSTR-3B week')
    assert.equal(db().leaves.find((l) => l.id === 'lv2').status, 'returned')
  })
  test('a break is taken out of the hours worked', () => {
    const at = (h, m = 0) => new Date(2026, 3, 6, h, m).getTime()
    const facts = H.dayFacts({ date: '2026-04-06', in: at(9, 30), out: at(18, 30), breaks: [{ from: at(13), to: at(14) }] })
    assert.equal(facts.worked, 8)
    assert.equal(facts.late, false)
    assert.equal(H.dayFacts({ date: '2026-04-06', in: at(9, 50), out: at(12) }).halfDay, true)
  })
  test('every report builds with matching columns', () => {
    for (const key of Object.keys(H.REPORTS)) {
      const r = H.report(db(), key, month)
      assert.ok(r.head.length > 0, key)
      for (const row of r.rows) assert.equal(row.length, r.head.length, key)
    }
  })
})
