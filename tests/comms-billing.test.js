// Communication (who is waiting for a reply, and who can see or send what) and Billing (totals, reminders, payments).
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import { unanswered, queryWait, respondBy } from '../src/domain/comms.js'
import { invoicePeriod, paidState } from '../src/domain/billing.js'
import { reverseJournal } from '../src/domain/ledger.js'
import { visibleEntityIds } from '../src/domain/rbac.js'
import { todayIso, msOf } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as, api
const start = (initial = structuredClone(seed)) => { store = createStore({ initial }); api = createApi(store); as = (id) => bindActor(api, id) }
beforeEach(() => start())
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const convs = (id = 'u_rajiv', at) => S.conversations(db(), user(id), at)
const conv = (key, id, at) => convs(id, at).find((c) => c.id === key)

describe('Who is waiting for a reply', () => {
  const m = (direction, extra = {}) => ({ direction, ...extra })
  test('automatic and failed messages are not replies; client events need none', () => {
    assert.equal(unanswered([m('in'), m('out', { auto: true }), m('out', { status: 'failed' })]).length, 1)
    assert.equal(unanswered([m('in'), m('in'), m('out')]).length, 0)
    assert.equal(unanswered([m('out'), m('in', { auto: true })]).length, 0)
    assert.equal(unanswered([m('in'), m('out'), m('in'), m('in')]).length, 2)
  })
  test('reply time counts business hours only and skips Sunday', () => {
    const sat = msOf('2026-11-28', 18, 0) // one hour left on Saturday, then 3 on Monday
    assert.equal(respondBy(sat, 'high'), msOf('2026-11-30', 13, 0))
  })
  test('a query waits from the client’s first unanswered reply, and not once it is answered or closed', () => {
    const q = { status: 'open', priority: 'normal', createdAt: 100, slaDueAt: 500, firstResponseAt: null, replies: [] }
    assert.deepEqual(queryWait(q), { since: 100, dueAt: 500 })
    const again = { ...q, firstResponseAt: 200, replies: [{ at: 200 }, { at: 300, client: true }, { at: 350, internal: true }, { at: 400, client: true }] }
    assert.equal(queryWait(again).since, 300)
    assert.equal(queryWait({ ...q, status: 'answered' }), null)
    assert.equal(queryWait({ ...q, status: 'closed' }), null)
  })
  test('overdue conversations are always among the awaiting ones, and time alone makes one overdue', () => {
    for (const c of convs()) if (c.overdue) assert.ok(c.awaiting && c.dueAt < Date.now())
    const c = conv('portal:e_kavya')
    assert.ok(c.awaiting && !c.overdue)
    assert.equal(conv('portal:e_kavya', 'u_rajiv', c.dueAt + 1).overdue, true)
  })
  test('replying clears it on that channel only; a new client message starts it again', () => {
    const before = convs().filter((c) => c.awaiting).length
    as('u_rajiv').clients.sendMessage({ entityId: 'e_kavya', channel: 'email', body: 'Sent by email', subject: 'DSC' })
    assert.equal(conv('portal:e_kavya').awaiting, true)
    as('u_rajiv').clients.sendMessage({ entityId: 'e_kavya', channel: 'portal', body: 'Download the DSC now' }) // in-app reply to a WhatsApp message
    assert.equal(conv('portal:e_kavya').awaiting, false)
    assert.equal(convs().filter((c) => c.awaiting).length, before - 1)
    as('c_vinod').portal.message('Can you call me today?')
    assert.equal(conv('portal:e_sharma').awaiting, true)
    assert.ok(db().notifications[0].link.endsWith('c=portal:e_sharma'))
  })
  test('a query reply answers the query but not a separate portal message', () => {
    as('c_vinod').portal.message('Separate question')
    const q = db().queries.find((x) => x.entityId === 'e_sharma' && x.status === 'open')
    as('u_meera').practice.replyQuery(q.id, { text: 'Checking', internal: true })
    assert.equal(conv(`query:${q.id}`).awaiting, true)
    as('u_meera').practice.replyQuery(q.id, { text: 'Less input credit this month.' })
    assert.equal(conv(`query:${q.id}`).awaiting, false)
    assert.equal(conv('portal:e_sharma').awaiting, true)
    assert.ok(!conv('portal:e_sharma').messages.some((x) => x.text.startsWith('Re: ')))
  })
  test('"no reply needed" clears it once, and a client upload never needs a reply', () => {
    assert.equal(as('u_rajiv').clients.noReplyNeeded('e_kavya', 'portal'), 1)
    assert.equal(conv('portal:e_kavya').awaiting, false)
    assert.throws(() => as('u_rajiv').clients.noReplyNeeded('e_kavya', 'portal'), /Nothing here/)
    const waiting = () => conv('portal:e_sharma').messages.filter((m) => m.waiting).length
    const before = waiting()
    const r = as('c_vinod').docs.upload({ entityId: 'e_sharma', file: { name: 'a.pdf', size: 10 } })
    api.docs.finishScan(r.docId, r.version)
    assert.ok(conv('portal:e_sharma').messages.some((m) => /^Uploaded/.test(m.text)))
    assert.equal(waiting(), before, 'the upload adds nothing to reply to')
  })
})

describe('Who can see and send messages', () => {
  test('staff see only their clients and their team channels; HR sees team chat only', () => {
    const ids = visibleEntityIds(db(), user('u_karthik'))
    assert.ok(convs('u_karthik').every((c) => !c.entityId || ids.has(c.entityId)))
    assert.ok(!conv('team:ch_tax', 'u_karthik') && conv('team:ch_audit', 'u_karthik'))
    assert.ok(convs('u_anitha').length > 0 && convs('u_anitha').every((c) => c.kind === 'team'))
    assert.equal(convs('s_neha').length, 0)
  })
  test('sending checks the role, client, channel, WhatsApp consent and ID numbers', () => {
    const send = (who, p = {}) => as(who).clients.sendMessage({ entityId: 'e_sharma', channel: 'email', body: 'Hello', ...p })
    assert.throws(() => send('c_vinod'), /permission|cannot|allowed/i)
    assert.throws(() => send('u_anitha'), /permission|cannot|allowed/i)
    const ids = visibleEntityIds(db(), user('u_karthik'))
    assert.throws(() => send('u_karthik', { entityId: db().entities.find((e) => !ids.has(e.id)).id }), /access/)
    assert.throws(() => send('u_meera', { channel: 'fax' }), /Choose WhatsApp/)
    assert.throws(() => send('u_meera', { body: 'PAN ABCDE1234F' }), /PAN or Aadhaar/)
    assert.throws(() => send('u_rajiv', { entityId: 'e_mehta', channel: 'whatsapp' }), /not consented/)
    send('u_meera', { channel: 'note', body: 'Called the client' })
    assert.deepEqual([db().communications.at(-1).status, conv('note:e_sharma').channel, conv('note:e_sharma').awaiting], ['logged', 'internal', false])
  })
})

describe('Billing', () => {
  const rows = () => S.invoiceRows(db(), today)
  const totals = () => S.billingTotals(rows())
  test('billed − received = outstanding; payments add up to received; paid + part + unpaid = invoices', () => {
    const t = totals()
    assert.equal(Math.round((t.billed - t.received) * 100), Math.round(t.outstanding * 100))
    assert.equal(Math.round(S.paymentRows(db(), rows()).reduce((s, p) => s + p.settled, 0)), Math.round(t.received))
    assert.equal(t.paid + t.part + t.unpaid, t.invoices)
    assert.equal(Math.round(t.outstanding), Math.round(S.receivables(db(), today).total))
    assert.equal(Math.round(t.overdue), Math.round(S.receivables(db(), today).overdue))
  })
  test('a part payment with TDS moves the invoice and the totals; drafts never count', () => {
    const inv = db().invoices.find((v) => paidState(v) === 'unpaid')
    const before = totals()
    as('u_lakshmi').billing.recordPayment(inv.id, { amount: 1000, tds: 100, mode: 'UPI', ref: 'UTR-TEST' })
    const t = totals()
    assert.equal(paidState(db().invoices.find((v) => v.id === inv.id)), 'part')
    assert.deepEqual([Math.round(t.received - before.received), Math.round(before.outstanding - t.outstanding), t.part, t.unpaid], [1100, 1100, before.part + 1, before.unpaid - 1])
    const p = S.paymentRows(db(), rows()).find((x) => x.ref === 'UTR-TEST')
    assert.deepEqual([p.settled, p.status, p.inv.id], [1100, 'posted', inv.id])
    as('u_lakshmi').billing.createInvoice({ entityId: 'e_sharma', lines: [{ desc: 'Advice', amount: 5000 }], period: 'Nov 2026' })
    assert.equal(totals().billed, t.billed)
    assert.equal(rows()[0].state, 'draft')
    assert.equal(rows().find((r) => r.inv.period === 'Nov 2026').period, 'Nov 2026')
  })
  test('a receipt reversed in the books shows as reversed', () => {
    const initial = structuredClone(seed)
    const p = initial.invoices.flatMap((v) => v.payments || []).at(-1)
    reverseJournal(initial.books, p.journalId, { by: 'u_rajiv', date: today, reason: 'Cheque returned' })
    start(initial)
    assert.equal(S.paymentRows(db(), rows()).find((x) => x.id === p.id).status, 'reversed')
  })
  test('reminders: one message per client, only for money still owed, and only by billing staff', () => {
    const owing = db().invoices.filter((v) => ['unpaid', 'part'].includes(paidState(v)))
    const n = db().communications.length
    const r = as('u_lakshmi').billing.sendReminders([...owing.map((v) => v.id), owing[0].id])
    assert.deepEqual(r, { invoices: owing.length, clients: new Set(owing.map((v) => v.entityId)).size })
    assert.equal(db().communications.length, n + r.clients)
    for (const v of owing) assert.ok(db().communications.slice(n).some((m) => m.entityId === v.entityId && m.body.includes(v.number)))
    const paid = db().invoices.find((v) => paidState(v) === 'paid')
    const count = db().communications.length
    assert.throws(() => as('u_lakshmi').billing.sendReminders([owing[0].id, paid.id]), /nothing to collect/)
    assert.equal(db().communications.length, count) // nothing is sent when one of them is wrong
    assert.throws(() => as('u_lakshmi').billing.sendReminder(paid.id), /nothing to collect/)
    assert.throws(() => as('u_lakshmi').billing.sendReminders([]), /at least one/)
    assert.throws(() => as('u_meera').billing.sendReminders([owing[0].id]), /permission|cannot|allowed/i)
  })
  test('a payment reminder is automatic, so it does not count as answering the client', () => {
    const initial = structuredClone(seed)
    const inv = initial.invoices.find((v) => ['unpaid', 'part'].includes(paidState(v)) && initial.entities.find((e) => e.id === v.entityId).contacts[0].whatsappConsent?.given)
    initial.communications.push({ id: 'cm_t', entityId: inv.entityId, channel: 'whatsapp', direction: 'in', at: Date.now() - 1000, body: 'Please call me', auto: false, status: 'received' })
    start(initial)
    as('u_lakshmi').billing.sendReminder(inv.id)
    assert.equal(conv(`portal:${inv.entityId}`).awaiting, true)
  })
  test('period: what was entered wins, then the month, quarter or year in the lines', () => {
    const l = (...d) => ({ lines: d.map((desc) => ({ desc })) })
    assert.equal(invoicePeriod(l('GST — Apr 2026', 'Payroll — Apr 2026')), 'Apr 2026')
    assert.equal(invoicePeriod(l('TDS — Q1 FY 2026-27', 'Books — Jun 2026')), 'Q1 FY 2026-27, Jun 2026')
    assert.equal(invoicePeriod(l('Advice')), '')
    assert.equal(invoicePeriod({ ...l('GST — Apr 2026'), period: 'FY 2026-27' }), 'FY 2026-27')
  })
  test('extra work can be logged only for a client you work on', () => {
    const ids = visibleEntityIds(db(), user('u_karthik'))
    assert.throws(() => as('u_karthik').billing.logExtra({ entityId: db().entities.find((e) => !ids.has(e.id)).id, description: 'x', hours: 1 }), /access/)
  })
})
