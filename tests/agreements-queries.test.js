// Agreements (status, periods, renewals, next actions) and Queries (who is asking, status, assignment, portal replies).
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import * as A from '../src/domain/agreements.js'
import { queryAssignees, queryNo } from '../src/domain/queries.js'
import { queryWait } from '../src/domain/comms.js'
import { clientHealth, partnerActions } from '../src/domain/practice.js'
import { visibleEntityIds } from '../src/domain/rbac.js'
import { todayIso, addDays, fyOf, nextFy } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const all = () => visibleEntityIds(db(), user('u_rajiv'))
const rows = (at = today, ids = all()) => A.agreementRows(db(), ids, at)
const row = (id, at) => rows(at).find((r) => r.id === id)
const actions = (at = today, ids = all()) => A.agreementActions(db(), ids, at)
const form = (o = {}) => ({ entityId: 'e_sharma', name: 'Advisory retainer', type: 'Retainer', start: today, end: addDays(today, 364), ...o })

describe('Agreement rules', () => {
  test('period label: financial year, whole months or years, leftover days, open-ended', () => {
    assert.equal(A.periodLabel('2026-04-01', '2027-03-31'), 'FY 2026-27')
    assert.equal(A.periodLabel('2026-05-01', '2027-04-30'), '1 year')
    assert.equal(A.periodLabel('2026-05-01', '2028-04-30'), '2 years')
    assert.equal(A.periodLabel('2026-05-10', '2026-11-09'), '6 months')
    assert.equal(A.periodLabel('2026-05-10', '2026-06-10'), '1 month 1 day')
    assert.equal(A.periodLabel('2026-05-10', '2026-05-12'), '3 days')
    assert.equal(A.periodLabel('2026-05-10', null), 'No end date')
  })
  test('a renewal keeps the same length and starts the next day', () => {
    assert.deepEqual(A.renewalDates({ start: '2025-12-26', end: '2026-12-25' }), { start: '2026-12-26', end: '2027-12-25' })
    assert.deepEqual(A.renewalDates({ start: '2026-01-01', end: '2026-01-10' }), { start: '2026-01-11', end: '2026-01-20' })
  })
  test('status changes exactly on the start date, the renewal window and the end date', () => {
    const a = { signed: true, start: '2026-01-10', end: '2026-12-31' }
    const at = (day, o = {}) => A.agreementStatus({ ...a, ...o }, day)
    assert.equal(at('2026-01-09'), 'upcoming')
    assert.equal(at('2026-01-10'), 'active')
    assert.equal(at(addDays(a.end, -A.RENEW_DAYS - 1)), 'active')
    assert.equal(at(addDays(a.end, -A.RENEW_DAYS)), 'expiring')
    assert.equal(at(a.end), 'expiring')
    assert.equal(at(addDays(a.end, 1)), 'expired')
    assert.equal(at(a.end, { renewed: true }), 'active')
    assert.equal(at('2040-01-01', { end: null }), 'active')
    assert.equal(at('2026-06-01', { signed: false }), 'unsigned')
  })
})

describe('Agreement list and next actions', () => {
  test('every agreement has one status, and replaced letter versions are left out', () => {
    const r = rows()
    assert.equal(r.length, db().engagementLetters.length + db().agreements.length)
    assert.equal(Object.keys(A.AGREEMENT_STATUS).reduce((n, k) => n + r.filter((x) => x.status === k).length, 0), r.length)
    as('u_rajiv').practice.generateLetter('e_kavya')
    assert.equal(rows().length, r.length)
    assert.equal(rows().filter((x) => x.entityId === 'e_kavya' && x.kind === 'letter').length, 1)
  })
  test('letter versions keep counting up', () => {
    const versions = [1, 2, 3].map(() => { const id = as('u_rajiv').practice.generateLetter('e_aarav'); return db().engagementLetters.find((l) => l.id === id).version })
    assert.deepEqual(versions, [1, 2, 3])
  })
  test('a client without a letter: draft, send, then a follow-up only after a week', () => {
    const mine = () => actions().filter((x) => x.entityId === 'e_aarav')
    assert.deepEqual(mine().map((x) => x.kind), ['missing'])
    const id = as('u_rajiv').practice.generateLetter('e_aarav')
    assert.deepEqual(mine().map((x) => x.kind), ['send'])
    as('u_rajiv').practice.sendLetter(id)
    assert.deepEqual(mine(), [])
    db().engagementLetters.find((l) => l.id === id).sentAt -= (A.FOLLOW_UP_DAYS + 1) * 86400000
    assert.deepEqual(mine().map((x) => x.kind), ['follow_up'])
  })
  test('next year’s letter is asked for inside the renewal window, can be drafted, and nothing later can', () => {
    const fy = fyOf(today); const next = nextFy(fy)
    const asks = (day) => actions(day).some((x) => x.kind === 'renew_letter' && x.entityId === 'e_sharma')
    assert.equal(asks(addDays(fy.end, -A.RENEW_DAYS - 1)), false)
    assert.equal(asks(addDays(fy.end, -A.RENEW_DAYS)), true)
    const id = as('u_rajiv').practice.generateLetter('e_sharma', { fy: next.label })
    assert.equal(asks(fy.end), false)
    assert.equal(row(id).start, next.start)
    assert.throws(() => as('u_rajiv').practice.generateLetter('e_sharma', { fy: nextFy(next).label }), /this financial year or the next/)
    assert.throws(() => as('u_rajiv').practice.generateLetter('e_sharma'), /already accepted/)
  })
  test('only a partner can manage agreements, and only with valid details', () => {
    const save = (id, o) => as(id).practice.saveAgreement(null, form(o))
    for (const id of ['u_arun', 'u_kavitha', 'u_lakshmi', 'c_vinod']) assert.throws(() => save(id), /cannot manage agreements/)
    for (const [bad, why] of [[{ name: ' ' }, /name/], [{ type: 'Engagement letter' }, /type/], [{ start: '' }, /start date/], [{ end: addDays(today, -1) }, /before the start/],
      [{ signedOn: addDays(today, 1) }, /future/], [{ name: 'PAN ABCDE1234F' }, /PAN/], [{ docId: db().documents.find((d) => d.entityId === 'e_bluepeak').id }, /belongs to this client/]]) assert.throws(() => save('u_rajiv', bad), why)
    const id = save('u_rajiv', {})
    assert.equal(row(id).status, 'unsigned')
    assert.ok(actions().some((x) => x.kind === 'sign' && x.row.id === id))
    as('u_rajiv').practice.saveAgreement(id, form({ entityId: 'e_bluepeak', signedOn: today }))
    assert.equal(row(id).status, 'active')
    assert.equal(row(id).entityId, 'e_sharma', 'the client never changes')
    const last = db().audit.find((a) => a.action === 'agreement.update')
    assert.equal(last.before.signedOn, null); assert.equal(last.after.signedOn, today)
  })
  test('renewing: one renewal, after the old end date; the old one is settled once the new one is signed', () => {
    const old = db().agreements.find((a) => a.id === 'ag_1')
    const dates = A.renewalDates(old)
    const renew = (o = {}) => as('u_rajiv').practice.saveAgreement(null, form({ name: old.name, ...dates, renewsId: old.id, ...o }))
    assert.ok(actions().some((x) => x.kind === 'renew' && x.row.id === old.id))
    assert.throws(() => renew({ start: old.end }), /must start after/)
    const id = renew()
    assert.throws(() => renew(), /already has a renewal/)
    assert.throws(() => as('u_rajiv').practice.skipRenewal(old.id), /already has a renewal/)
    assert.equal(row(old.id).status, 'expiring', 'not settled until the new one is signed')
    assert.deepEqual(actions().filter((x) => [id, old.id].includes(x.row?.id)).map((x) => x.kind), ['sign'])
    as('u_rajiv').practice.saveAgreement(id, form({ name: old.name, ...dates, signedOn: today }))
    assert.equal(row(old.id).status, 'active'); assert.equal(row(old.id).note, 'Renewed'); assert.equal(row(id).status, 'upcoming')
    assert.equal(actions().some((x) => [id, old.id].includes(x.row?.id)), false)
    assert.throws(() => as('u_rajiv').practice.saveAgreement(old.id, form({ ...old, end: dates.start })), /must end before/)
    assert.throws(() => as('u_rajiv').practice.saveAgreement(old.id, form({ ...old, signedOn: null })), /signed date must stay/)
    assert.throws(() => renew({ renewsId: 'ag_8' }), /signed agreement with an end date|not found/)
  })
  test('"Don’t renew" clears the action and shows on the row; a new end date asks again', () => {
    const asks = () => actions().some((x) => x.row?.id === 'ag_4')
    assert.equal(asks(), true)
    as('u_rajiv').practice.skipRenewal('ag_4')
    assert.equal(asks(), false)
    assert.equal(row('ag_4').status, 'expired'); assert.equal(row('ag_4').note, 'Not renewing')
    const a = db().agreements.find((x) => x.id === 'ag_4')
    as('u_rajiv').practice.saveAgreement('ag_4', { ...a, end: addDays(today, 10) })
    assert.equal(asks(), true)
  })
  test('only an unsigned agreement can be removed', () => {
    assert.throws(() => as('u_rajiv').practice.removeAgreement('ag_1'), /stays on record/)
    as('u_rajiv').practice.removeAgreement('ag_7')
    assert.equal(row('ag_7'), undefined)
  })
  test('staff see agreements and actions of their own clients only; the Action Centre uses the same actions', () => {
    const ids = visibleEntityIds(db(), user('u_meera'))
    assert.ok(ids.size < all().size)
    assert.ok(rows(today, ids).every((r) => ids.has(r.entityId)) && actions(today, ids).every((x) => ids.has(x.entityId)))
    const shown = partnerActions(db(), user('u_rajiv'), today).filter((x) => x.kind === 'Renewal')
    assert.equal(shown.length, Math.min(5, actions().length))
    assert.equal(partnerActions(db(), user('u_arun'), today).some((x) => x.kind === 'Renewal'), false)
  })
})

describe('Queries', () => {
  const list = (id = 'u_rajiv', entity) => S.queryRows(db(), user(id), entity)
  const find = (id) => list().find((r) => r.id === id)
  test('numbers are unique and follow the order raised; every query has a status and category', () => {
    const r = list()
    assert.equal(new Set(r.map((x) => x.no)).size, r.length)
    assert.deepEqual([...r].sort((a, b) => a.q.createdAt - b.q.createdAt).map((x) => x.no), [...r].map((x) => x.no).sort())
    assert.equal(['open', 'answered', 'closed'].reduce((n, k) => n + r.filter((x) => x.status === k).length, 0), r.length)
    const id = as('c_vinod').practice.raiseQuery('e_sharma', { subject: 'Need Form 16A', category: 'TDS' })
    assert.equal(queryNo(db().queries.find((q) => q.id === id)), `Q-${String(r.length + 1).padStart(3, '0')}`)
    assert.throws(() => as('c_vinod').practice.raiseQuery('e_sharma', { subject: 'x', category: 'Cricket' }), /category/)
  })
  test('a client question: open, awaiting client after our reply, open again, resolved, reopened', () => {
    const id = as('c_vinod').practice.raiseQuery('e_sharma', { subject: 'Need Form 16A' })
    assert.equal(find(id).status, 'open')
    assert.throws(() => as('u_meera').practice.setQuery(id, { status: 'closed' }), /Reply to the client/)
    as('u_meera').practice.replyQuery(id, { text: 'Which quarter?' })
    assert.equal(find(id).status, 'answered')
    as('c_vinod').practice.replyQuery(id, { text: 'Second quarter' })
    assert.equal(find(id).status, 'open')
    as('u_meera').practice.replyQuery(id, { text: 'Shared' }); as('u_meera').practice.setQuery(id, { status: 'closed' })
    assert.equal(find(id).status, 'closed')
    assert.throws(() => as('u_meera').practice.replyQuery(id, { text: 'One more thing' }), /Reopen/)
    as('c_vinod').practice.replyQuery(id, { text: 'The file does not open' })
    assert.equal(find(id).status, 'open'); assert.equal(find(id).q.closedAt, undefined)
  })
  test('our question to a client: awaiting them, never overdue for us, and resolved only with an answer', () => {
    const id = as('u_meera').practice.raiseQuery('e_sharma', { subject: 'Closing stock?', category: 'Accounts', fromFirm: true })
    const q = () => db().queries.find((x) => x.id === id)
    assert.equal(q().status, 'answered'); assert.equal(queryWait(q()), null)
    q().slaDueAt = Date.now() - 1e9
    assert.equal(find(id).overdue, false)
    assert.ok(db().communications.some((m) => m.entityId === 'e_sharma' && m.channel === 'portal' && /Closing stock/.test(m.body)))
    const c = S.conversations(db(), user('u_meera')).find((x) => x.id === `query:${id}`)
    assert.equal(c.messages[0].side, 'out'); assert.equal(c.awaiting, false)
    assert.throws(() => as('u_meera').practice.setQuery(id, { status: 'closed' }), /Wait for the client/)
    as('c_vinod').practice.replyQuery(id, { text: '₹4,20,000' })
    const wait = queryWait(q())
    assert.equal(q().status, 'open'); assert.equal(wait.since, q().replies[0].at); assert.ok(wait.dueAt > Date.now(), 'the clock starts at the client’s answer')
    as('u_meera').practice.setQuery(id, { status: 'closed' })
    const other = as('u_meera').practice.raiseQuery('e_sharma', { subject: 'Bank change?', fromFirm: true })
    as('u_meera').practice.replyQuery(other, { text: 'Client said no on the phone', internal: true })
    as('u_meera').practice.setQuery(other, { status: 'closed' })
    const forged = as('c_vinod').practice.raiseQuery('e_sharma', { subject: 'x', fromFirm: true, assigneeId: 'u_anitha', channel: 'phone' })
    const f = db().queries.find((x) => x.id === forged)
    assert.deepEqual([f.fromFirm, f.status, f.channel], [false, 'open', 'portal']); assert.notEqual(f.assigneeId, 'u_anitha')
  })
  test('only staff who can open the query can be assigned', () => {
    const ok = queryAssignees(db(), 'e_sharma').map((s) => s.id)
    assert.ok(ok.includes('u_meera') && ok.includes('u_rajiv'))
    const outside = db().users.find((u) => u.role === 'article' && !visibleEntityIds(db(), u).has('e_sharma'))
    for (const id of ['c_vinod', 'u_anitha', outside?.id].filter(Boolean)) {
      assert.equal(ok.includes(id), false)
      assert.throws(() => as('u_rajiv').practice.setQuery('q1', { assigneeId: id }), /who can see this client/)
      assert.throws(() => as('u_rajiv').practice.raiseQuery('e_sharma', { subject: 'x', assigneeId: id }), /who can see this client/)
    }
    as('u_rajiv').practice.setQuery('q1', { assigneeId: 'u_arun' })
    assert.equal(find('q1').assigneeId, 'u_arun')
    assert.ok(db().notifications.some((n) => n.userId === 'u_arun' && n.link === '/comms?c=query:q1'))
    for (const q of db().queries) assert.ok(queryAssignees(db(), q.entityId).some((s) => s.id === q.assigneeId), `${q.id} has an assignee who can open it`)
  })
  test('staff need access, and cannot put PAN in a query or a reply', () => {
    assert.deepEqual(list('u_anitha'), []); assert.deepEqual(list('c_vinod'), [])
    assert.ok(list('u_meera').every((r) => visibleEntityIds(db(), user('u_meera')).has(r.entityId)))
    assert.ok(list('u_rajiv', 'e_sharma').every((r) => r.entityId === 'e_sharma'))
    assert.throws(() => as('u_anitha').practice.replyQuery('q1', { text: 'Hi' }), /cannot reply/)
    assert.throws(() => as('u_meera').practice.replyQuery('q1', { text: 'Your PAN ABCDE1234F' }), /PAN/)
    assert.throws(() => as('u_meera').practice.raiseQuery('e_sharma', { subject: 'PAN ABCDE1234F' }), /PAN/)
  })
  test('an answered query no longer lowers the client’s service score', () => {
    const service = () => clientHealth(db(), 'e_sundaram', today).factors.find((f) => f.key === 'service').score
    assert.ok(db().queries.some((q) => q.entityId === 'e_sundaram' && q.status === 'answered' && q.slaDueAt < Date.now()))
    assert.equal(service(), 1)
    db().queries.find((q) => q.id === 'q3').status = 'open'
    assert.ok(service() < 1)
  })
})
