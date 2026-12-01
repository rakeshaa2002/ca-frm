// Blueprint §18 "Detailed acceptance tests / definition of done", run against the real service layer.
import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as L from '../src/domain/ledger.js'
import { reconciliation } from '../src/domain/bankrec.js'
import { generateObligations, ruleSetsFor } from '../src/domain/compliance.js'
import { todayIso, addDays, fyOf } from '../src/lib/dates.js'
import { checksum } from '../src/store/api/admin.js'

let store, api, as
const today = todayIso()
const fresh = () => { store = createStore({ initial: buildSeed(today) }); api = createApi(store); as = (id) => bindActor(api, id) }
const P = (r) => Math.round(r * 100)
const LEAD = { name: 'Kiran Rao', phone: '9845011223', email: 'kiran@example.demo', service: 'llp_registration', city: 'Bengaluru', consent: true }
const META = { domain: 'iyermenon.demo', ip: '10.0.0.9', channel: 'website', utm: { source: 'google', medium: 'cpc', campaign: 'llp_bengaluru' }, pageUrl: 'https://iyermenon.demo/gst-filing' }

describe('Lead from website page', () => {
  before(fresh)
  test('UTM, page and consent are saved; owner notified', () => {
    const r = api.leads.createPublic({ ...LEAD, service: 'gst_monthly' }, { ...META, idempotencyKey: 'k-1' })
    const lead = store.get().leads.find((l) => l.id === r.leadId)
    assert.equal(lead.source.utm.campaign, 'llp_bengaluru')
    assert.equal(lead.source.pageUrl, META.pageUrl)
    assert.equal(lead.consent.given, true)
    assert.ok(lead.consent.at)
    assert.ok(store.get().notifications.some((n) => n.userId === lead.ownerId && n.title.includes('New lead')))
  })
  test('same idempotency key does not create a second lead', () => {
    const n = store.get().leads.length
    const r = api.leads.createPublic({ ...LEAD, service: 'gst_monthly' }, { ...META, idempotencyKey: 'k-1' })
    assert.equal(r.replay, true); assert.equal(store.get().leads.length, n)
  })
  test('duplicate submission (same phone) merges instead of creating', () => {
    const n = store.get().leads.length
    const r = api.leads.createPublic({ ...LEAD, service: 'gst_monthly' }, { ...META, idempotencyKey: 'k-2' })
    assert.equal(r.duplicate, true); assert.equal(store.get().leads.length, n)
  })
  test('consent is mandatory; honeypot is quarantined; tenant comes from verified domain only', () => {
    assert.throws(() => api.leads.createPublic({ ...LEAD, phone: '9000011111', consent: false }, { ...META, ip: '1.1.1.1' }), /highlighted/)
    const q = api.leads.createPublic({ ...LEAD, phone: '9000022222', website: 'http://spam' }, { ...META, ip: '1.1.1.2' })
    assert.equal(q.quarantined, true)
    assert.throws(() => api.leads.createPublic({ ...LEAD, phone: '9000033333', tenantId: 't_iyermenon' }, { ...META, domain: 'evil.example' }), /verified firm domain/)
  })
  test('rate limit blocks floods from one IP', () => {
    for (let i = 0; i < 5; i++) api.leads.createPublic({ ...LEAD, phone: `98000000${10 + i}`, email: '' }, { ...META, ip: '7.7.7.7' })
    assert.throws(() => api.leads.createPublic({ ...LEAD, phone: '9800000099', email: '' }, { ...META, ip: '7.7.7.7' }), /Too many/)
  })
})

describe('Lead conversion', () => {
  before(fresh)
  test('client created once; lead & attribution retained; engagement, checklist and tasks generated', () => {
    const r = api.leads.createPublic(LEAD, { ...META, idempotencyKey: 'conv-1' })
    const owner = store.get().leads.find((l) => l.id === r.leadId).ownerId
    const ownerApi = as('u_rajiv')
    ownerApi.leads.sendProposal(r.leadId, { fee: 14999, scope: ['Name reservation'] })
    assert.throws(() => ownerApi.leads.convert(r.leadId, { legalName: 'Kiran Ventures LLP', type: 'LLP', services: [{ service: 'llp_registration', fee: 14999 }] }), /Proposal not yet accepted/)
    ownerApi.leads.acceptProposal(r.leadId, 'accepted on call')
    const res = ownerApi.leads.convert(r.leadId, { legalName: 'Kiran Ventures LLP', type: 'LLP', services: [{ service: 'llp_registration', fee: 14999 }] })
    const db = store.get()
    const lead = db.leads.find((l) => l.id === r.leadId)
    assert.equal(lead.convertedEntityId, res.entityId)
    assert.equal(lead.source.utm.campaign, 'llp_bengaluru')
    assert.ok(db.engagements.some((g) => g.entityId === res.entityId && g.service === 'llp_registration'))
    assert.equal(res.taskIds.length, 7)
    assert.ok(res.requestIds.length >= 5)
    assert.ok(res.invoiceId && db.invoices.find((v) => v.id === res.invoiceId).status === 'draft')
    assert.ok(res.token)
    assert.ok(owner)
    assert.throws(() => ownerApi.leads.convert(r.leadId, { legalName: 'Again', services: [{ service: 'gst_monthly' }] }), /already been converted/)
    assert.equal(db.entities.filter((e) => e.legalName === 'Kiran Ventures LLP').length, 1)
  })
})

describe('Voucher posting', () => {
  before(fresh)
  const form = (amt) => ({ date: today, bankId: 'e_sharma:bank', payeeId: 'e_sharma:rent', amount: P(amt), narration: 'test rent' })
  test('debit = credit and balances move by exactly the posted amount', () => {
    const before = L.accountBalance(store.get().books, 'e_sharma', 'e_sharma:rent', today)
    const r = as('u_rajiv').accounting.createVoucher('e_sharma', 'payment', form(12345), { action: 'post' })
    const j = store.get().books.journals.find((x) => x.id === r.id)
    const s = L.sumLines(j.lines)
    assert.equal(s.dr, s.cr); assert.equal(j.status, 'posted'); assert.match(j.number, /^PMT\//)
    assert.equal(L.accountBalance(store.get().books, 'e_sharma', 'e_sharma:rent', today) - before, P(12345))
  })
  test('imbalanced journal is rejected atomically', () => {
    const n = store.get().books.journals.length
    assert.throws(() => as('u_rajiv').accounting.createVoucher('e_sharma', 'journal', { date: today, lines: [{ accountId: 'e_sharma:rent', dr: 1000 }, { accountId: 'e_sharma:cash', cr: 900 }] }, { action: 'post' }), /≠/)
    assert.equal(store.get().books.journals.length, n)
  })
  test('unauthorised users cannot post; junior needs a checker', () => {
    assert.throws(() => as('u_anitha').accounting.createVoucher('e_sharma', 'payment', form(500), { action: 'submit' }), /cannot/)
    const r = as('u_meera').accounting.createVoucher('e_sharma', 'payment', form(777), { action: 'submit' })
    assert.equal(r.status, 'submitted')
    assert.throws(() => as('u_meera').accounting.approve(r.id), /cannot approve vouchers|Maker-checker/)
    assert.equal(as('u_prakash').accounting.approveAndPost(r.id), 'posted')
  })
  test('posted vouchers are immutable; reversal creates a linked balanced entry', () => {
    const r = as('u_rajiv').accounting.createVoucher('e_sharma', 'payment', form(2000), { action: 'post' })
    assert.throws(() => as('u_rajiv').accounting.updateDraft(r.id, 'payment', form(1)), /Only drafts/)
    as('u_rajiv').accounting.reverse(r.id, { date: today, reason: 'wrong ledger' })
    const j = store.get().books.journals.find((x) => x.id === r.id)
    assert.ok(j.reversedById)
    const rev = store.get().books.journals.find((x) => x.id === j.reversedById)
    assert.equal(rev.reversalOf, j.id); assert.deepEqual(L.sumLines(rev.lines), L.sumLines(j.lines))
  })
  test('locked period rejects posting', () => {
    const lock = store.get().books.settings.e_sharma.lockedUpTo
    if (!lock) return
    assert.throws(() => as('u_rajiv').accounting.createVoucher('e_sharma', 'payment', { ...form(100), date: lock }, { action: 'post' }), /locked/)
  })
})

describe('P&L and balance sheet reconcile to an independently computed sample', () => {
  test('hand-built books', () => {
    const books = { settings: {}, accounts: [], journals: [], items: [], counters: {}, bank: {}, gst2b: {} }
    const fy = fyOf('2026-06-15')
    books.settings.x = { entityId: 'x', stateCode: '29', makerChecker: false, fys: [{ ...fy, status: 'open' }] }
    const A = (code, group, tags = []) => books.accounts.push({ id: `x:${code}`, entityId: 'x', name: code, group, tags })
    A('cap', 'capital', ['profit_transfer']); A('bank', 'bank_accounts'); A('sales', 'sales'); A('rent', 'indirect_expenses'); A('deb', 'sundry_debtors'); A('fa', 'fixed_assets'); A('dep', 'indirect_expenses', ['depreciation'])
    const post = (date, lines) => L.postDirect(books, { entityId: 'x', type: 'journal', date, lines }, {})
    post(fy.start, [{ accountId: 'x:bank', dr: 100000 }, { accountId: 'x:cap', cr: 100000 }])
    post('2026-05-10', [{ accountId: 'x:deb', dr: 50000 }, { accountId: 'x:sales', cr: 50000 }])
    post('2026-05-20', [{ accountId: 'x:bank', dr: 30000 }, { accountId: 'x:deb', cr: 30000 }])
    post('2026-06-01', [{ accountId: 'x:rent', dr: 10000 }, { accountId: 'x:bank', cr: 10000 }])
    post('2026-06-05', [{ accountId: 'x:fa', dr: 40000 }, { accountId: 'x:bank', cr: 40000 }])
    post('2026-06-30', [{ accountId: 'x:dep', dr: 4000 }, { accountId: 'x:fa', cr: 4000 }])
    const pl = L.profitAndLoss(books, 'x', { from: fy.start, to: '2026-06-30' })
    assert.equal(pl.revenue, 50000); assert.equal(pl.totalExpenses, 14000); assert.equal(pl.profit, 36000)
    const bs = L.balanceSheet(books, 'x', { to: '2026-06-30' })
    // assets: bank 80,000 + debtors 20,000 + fixed assets 36,000 = 1,36,000 ; liabilities: capital 1,00,000 + profit 36,000
    assert.equal(bs.totalAssets, 136000); assert.equal(bs.totalLiabilities, 136000); assert.ok(bs.balanced)
    assert.ok(L.trialBalance(books, 'x', { to: '2026-06-30' }).balanced)
    const cf = L.cashFlow(books, 'x', { from: fy.start, to: '2026-06-30' })
    assert.equal(cf.operating, 20000); assert.equal(cf.investing, -40000); assert.ok(cf.reconciles)
  })
  test('seeded books balance in both financial years and opening = previous closing', () => {
    const db = buildSeed(today)
    const fy = fyOf(today)
    const prevEnd = addDays(fy.start, -1)
    for (const eid of ['e_sharma', 'e_bluepeak', 'e_sundaram', 'e_firm']) {
      assert.ok(L.trialBalance(db.books, eid, { to: today }).balanced, `${eid} TB`)
      assert.ok(L.balanceSheet(db.books, eid, { to: today }).balanced, `${eid} BS`)
    }
    for (const eid of ['e_sharma', 'e_bluepeak', 'e_sundaram']) {
      const prevBs = L.balanceSheet(db.books, eid, { to: prevEnd })
      const opening = L.balances(db.books, eid, { from: fy.start, to: fy.start })
      const bank = `${eid}:bank`
      assert.ok(prevBs.balanced)
      assert.equal(opening.get(bank).opening, L.accountBalance(db.books, eid, bank, prevEnd), `${eid} bank carried forward`)
    }
  })
})

describe('Entity isolation', () => {
  before(fresh)
  test('client X books never include client Y postings; cross-entity lines rejected', () => {
    const ids = new Set(L.trialBalance(store.get().books, 'e_sharma', { to: today }).rows.map((r) => r.acc.entityId))
    assert.deepEqual([...ids], ['e_sharma'])
    assert.throws(() => as('u_rajiv').accounting.createVoucher('e_sharma', 'journal', { date: today, lines: [{ accountId: 'e_sharma:rent', dr: 500 }, { accountId: 'e_bluepeak:bank', cr: 500 }] }, { action: 'post' }), /cross-entity/i)
  })
  test('staff only see assigned clients; clients only their own entity', () => {
    assert.throws(() => as('u_karthik').accounting.createVoucher('e_sharma', 'payment', { date: today, bankId: 'e_sharma:bank', payeeId: 'e_sharma:rent', amount: 100 }, { action: 'draft' }), /access/)
    assert.throws(() => as('c_vinod').docs.upload({ entityId: 'e_bluepeak', file: { name: 'x.pdf', size: 100 } }), /own documents/)
    assert.throws(() => as('u_anitha').clients.revealSecret('e_sharma', 'v_e_sharma_gst', 'test'), /cannot/)
  })
})

describe('Approval workflow (maker-checker)', () => {
  before(fresh)
  test('junior cannot self-approve; rejection returns to assignee with comments', () => {
    const db = store.get()
    const t = db.tasks.find((x) => x.entityId === 'e_bluepeak' && x.title.startsWith('GSTR-3B') && x.status === 'ready_for_review')
    assert.ok(t)
    assert.throws(() => as(t.assigneeId).work.transition(t.id, 'approve'), /Maker-checker|cannot review|needs/)
    assert.throws(() => as(t.reviewers.senior).work.transition(t.id, 'request_changes', { comment: '' }), /comment/)
    as(t.reviewers.senior).work.transition(t.id, 'request_changes', { comment: 'Recheck ITC on cloud invoice' })
    const after = store.get().tasks.find((x) => x.id === t.id)
    assert.equal(after.status, 'changes_requested')
    assert.ok(store.get().notifications.some((n) => n.userId === t.assigneeId && n.body.includes('Recheck ITC')))
  })
  test('full chain junior → senior → manager → CA, then client OTP, then filing with evidence', () => {
    const t = store.get().tasks.find((x) => x.entityId === 'e_bluepeak' && x.title.startsWith('GSTR-3B') && x.status === 'changes_requested')
    const a = as(t.assigneeId)
    a.work.transition(t.id, 'resume'); a.work.transition(t.id, 'submit')
    as(t.reviewers.senior).work.transition(t.id, 'approve')
    assert.throws(() => as(t.reviewers.senior).work.transition(t.id, 'approve'), /already approved|needs/)
    as(t.reviewers.manager).work.transition(t.id, 'approve')
    as(t.reviewers.ca).work.transition(t.id, 'approve')
    const x = store.get().tasks.find((y) => y.id === t.id)
    assert.equal(x.status, 'approved'); assert.equal(x.clientApproval, 'pending')
    assert.throws(() => a.work.transition(t.id, 'file', { ackRef: 'AA29' }), /Client approval/)
    as('u_rajiv').work.recordClientApproval(t.id, { approved: true, evidence: 'Email from Vivek' })
    assert.throws(() => a.work.transition(t.id, 'file', { ackRef: '' }), /ARN/)
    a.work.transition(t.id, 'file', { ackRef: 'AA2911260001234X' })
    const done = store.get().tasks.find((y) => y.id === t.id)
    assert.equal(done.status, 'filed')
    assert.equal(store.get().obligations.find((o) => o.id === done.obligationId).status, 'filed')
    assert.ok(store.get().audit.filter((e) => e.target?.id === t.id).length >= 5)
  })
})

describe('Document portal', () => {
  before(fresh)
  test('infected file blocked; clean upload moves request to uploaded', () => {
    const rq = store.get().docRequests.find((r) => r.entityId === 'e_sharma' && r.status === 'requested')
    const bad = as('c_vinod').docs.upload({ entityId: 'e_sharma', requestId: rq.id, file: { name: 'eicar-test.pdf', size: 68, type: 'application/pdf' } })
    assert.equal(api.docs.finishScan(bad.docId, bad.version), 'infected')
    assert.equal(store.get().docRequests.find((r) => r.id === rq.id).status, 'requested')
    assert.throws(() => as('c_vinod').docs.downloadLink(bad.docId), /quarantined/)
    assert.throws(() => as('c_vinod').docs.upload({ entityId: 'e_sharma', requestId: rq.id, file: { name: 'run.exe', size: 10 } }), /not accepted/)
    const ok = as('c_vinod').docs.upload({ entityId: 'e_sharma', requestId: rq.id, file: { name: 'bank-oct.pdf', size: 20480, type: 'application/pdf' } })
    assert.equal(api.docs.finishScan(ok.docId, ok.version), 'clean')
    assert.equal(store.get().docRequests.find((r) => r.id === rq.id).status, 'uploaded')
  })
  test('missing-file reminders are deduplicated', () => {
    const r1 = api.docs.runNudges(); const r2 = api.docs.runNudges()
    assert.ok(r1.sent >= 0); assert.equal(r2.sent, 0); assert.equal(r2.escalated, 0)
  })
})

describe('Bank reconciliation', () => {
  before(fresh)
  test('matched lines marked, exceptions visible, totals validated', () => {
    const asOf = addDays(today, -1)
    const n = as('u_prakash').accounting.autoMatch('e_sharma', 'e_sharma:bank')
    assert.ok(n > 0)
    const rec = reconciliation(store.get().books, 'e_sharma', 'e_sharma:bank', asOf)
    assert.ok(rec.matched.length >= n)
    assert.ok(rec.unmatchedStmt.length >= 1)
    assert.ok(rec.valid, `BRS difference ${rec.difference}`)
  })
})

describe('Extra work', () => {
  before(fresh)
  test('unapproved work cannot be invoiced; approved work appears on the billing draft', () => {
    const b = as('u_lakshmi')
    assert.throws(() => b.billing.extraToInvoice(['x1']), /only client-approved/)
    as('u_arun').billing.reviewExtra('x1', { approve: true, outOfScope: true })
    assert.throws(() => b.billing.extraToInvoice(['x1']), /only client-approved/)
    as('u_arun').billing.recordClientApprovalExtra('x1', { approved: true, evidence: 'WhatsApp from Vinod' })
    const invId = b.billing.extraToInvoice(['x1'])
    const inv = store.get().invoices.find((v) => v.id === invId)
    assert.equal(inv.status, 'draft'); assert.ok(inv.lines.some((l) => l.refId === 'x1'))
    assert.throws(() => as('u_meera').billing.reviewExtra('x5', { approve: true }), /cannot/)
  })
  test('approved invoice posts to the FIRM books, not the client books', () => {
    const inv = store.get().invoices.find((v) => v.status === 'draft' && v.extraWorkIds.includes('x1'))
    as('u_lakshmi').billing.approveInvoice(inv.id)
    const j = store.get().books.journals.find((x) => x.meta?.invoiceId === inv.id)
    assert.equal(j.entityId, 'e_firm')
  })
})

describe('Staff exit', () => {
  before(fresh)
  test('open tasks reassigned, access revoked, history retained', () => {
    const open = store.get().tasks.filter((t) => t.assigneeId === 'u_meera' && !['filed', 'completed', 'archived'].includes(t.status)).map((t) => t.id)
    assert.ok(open.length)
    as('u_arun').people.handover('u_meera', { defaultTo: 'u_sandeep', notes: 'test' })
    const db = store.get()
    for (const id of open) { const t = db.tasks.find((x) => x.id === id); assert.equal(t.assigneeId, 'u_sandeep'); assert.ok(t.events.some((e) => e.type === 'assign')) }
    assert.equal(db.users.find((u) => u.id === 'u_meera').active, false)
    assert.throws(() => as('u_meera').work.comment(open[0], 'hi'), /deactivated/)
    assert.ok(db.tasks.some((t) => t.events.some((e) => e.by === 'u_meera')))
  })
})

describe('Deadline rules', () => {
  test('calendar generated from versioned rules with effective dates; overrides audited', () => {
    const fy = fyOf(today)
    const obs = generateObligations({ id: 'e', type: 'Pvt Ltd', stateCode: '29', tan: 'X', turnoverCr: 6, gstins: [{ gstin: '29AAJCB6123M1Z5', frequency: 'monthly' }], flags: { employees: true } }, fy, ruleSetsFor(fy))
    const early = obs.find((o) => o.ruleCode === 'gstr3b_m' && o.dueDate < `${fy.startYear}-10-01`)
    const late = obs.find((o) => o.ruleCode === 'gstr3b_m' && o.dueDate >= `${fy.startYear}-10-01`)
    assert.match(early.ruleVersion, /\.04$/); assert.match(late.ruleVersion, /\.10$/)
    assert.ok(obs.some((o) => o.ruleCode === 'gstr9c'))
    fresh()
    const ob = store.get().obligations.find((o) => o.status !== 'filed')
    assert.throws(() => as('u_meera').work.overrideDue(ob.id, { dueDate: addDays(ob.dueDate, 10), reason: 'x' }), /cannot/)
    as('u_rajiv').work.overrideDue(ob.id, { dueDate: addDays(ob.dueDate, 10), reason: 'Notification extending due date' })
    assert.ok(store.get().audit.some((e) => e.action === 'compliance.override' && e.before && e.after))
  })
})

describe('Backup restore', () => {
  before(fresh)
  test('restore drill reproduces counts and checksum', () => {
    const drill = as('u_rajiv').admin.restoreDrill()
    assert.equal(drill.result, 'passed')
    const exported = JSON.parse(as('u_rajiv').admin.exportData())
    assert.equal(exported.books.journals.length, store.get().books.journals.length)
    assert.ok(checksum(exported.books))
  })
})
