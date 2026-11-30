// HRMS: check-in from office, home or a client place, and the approvals behind it.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import { visibleEntityIds } from '../src/domain/rbac.js'
import * as S from '../src/state/selectors.js'
import { todayIso, addDays } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as, api
beforeEach(() => {
  const initial = structuredClone(seed)
  // start every case with these people not yet checked in, whatever time the tests run
  initial.attendance = initial.attendance.filter((a) => !(a.date === today && ['u_meera', 'u_fatima', 'u_rajiv', 'u_prakash'].includes(a.userId)))
  store = createStore({ initial }); api = createApi(store); as = (id) => bindActor(api, id)
})
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const todayOf = (id) => db().attendance.find((a) => a.userId === id && a.date === today)
const requestsOf = (id) => db().workRequests.filter((r) => r.userId === id)

describe('Check-in', () => {
  test('office check-in needs no approval; a second one is refused; check-out closes the day', () => {
    const before = db().workRequests.length
    as('u_meera').people.checkIn()
    assert.equal(todayOf('u_meera').mode, 'office')
    assert.equal(todayOf('u_meera').approval, null)
    assert.equal(db().workRequests.length, before)
    assert.throws(() => as('u_meera').people.checkIn(), /Already checked in/)
    as('u_meera').people.checkOut()
    assert.ok(todayOf('u_meera').out)
    assert.throws(() => as('u_meera').people.checkOut(), /Already checked out/)
  })
  test('work from home without a request needs a reason, raises one and the manager decides it', () => {
    assert.throws(() => as('u_meera').people.checkIn({ mode: 'wfh' }), /reason/)
    assert.equal(todayOf('u_meera'), undefined)
    as('u_meera').people.checkIn({ mode: 'wfh', note: 'Plumber visit in the morning', coords: { lat: 12.971599, lng: 77.594566 } })
    const rec = todayOf('u_meera')
    assert.equal(rec.approval, 'pending')
    assert.deepEqual(rec.location, { lat: 12.9716, lng: 77.5946 })
    const req = requestsOf('u_meera').find((r) => r.id === rec.requestId)
    assert.equal(req.status, 'pending')
    const manager = user('u_meera').managerId
    assert.ok(db().notifications.some((n) => n.userId === manager && n.title.startsWith('Work from home request')))
    assert.ok(S.approvalsFor(db(), user(manager)).some((a) => a.kind === 'workreq' && a.id === req.id))
    assert.throws(() => as('u_meera').people.decideWork(req.id, true), /permission|cannot|allowed/i)
    assert.throws(() => as('u_deepa').people.decideWork(req.id, true), /reporting manager/)
    as(manager).people.decideWork(req.id, true)
    assert.equal(todayOf('u_meera').approval, 'approved')
    assert.throws(() => as(manager).people.decideWork(req.id, false), /already decided/)
  })
  test('an approved request covers the day: no reason asked, no new request', () => {
    const before = requestsOf('u_prakash').length
    as('u_prakash').people.checkIn({ mode: 'wfh' })
    assert.equal(todayOf('u_prakash').approval, 'approved')
    assert.equal(requestsOf('u_prakash').length, before)
  })
  test('client place needs a client or a place, and only assigned clients can be picked', () => {
    assert.throws(() => as('u_fatima').people.checkIn({ mode: 'client', note: 'Audit' }), /client or type the place/)
    const ids = visibleEntityIds(db(), user('u_fatima'))
    const other = db().entities.find((e) => !ids.has(e.id))
    assert.throws(() => as('u_fatima').people.checkIn({ mode: 'client', clientId: other.id, note: 'Audit' }), /not assigned/)
    as('u_fatima').people.checkIn({ mode: 'client', place: 'Bank branch, MG Road', note: 'Collect statements' })
    assert.equal(todayOf('u_fatima').place, 'Bank branch, MG Road')
    assert.equal(todayOf('u_fatima').approval, 'pending')
  })
  test('a partner is recorded as approved without giving a reason', () => {
    as('u_rajiv').people.checkIn({ mode: 'wfh' })
    assert.equal(todayOf('u_rajiv').approval, 'approved')
    assert.equal(requestsOf('u_rajiv')[0].status, 'approved')
  })
  test('nobody can check in while on approved leave, and portal clients cannot at all', () => {
    assert.throws(() => as('u_karthik').people.checkIn(), /leave/)
    const client = db().users.find((u) => u.role === 'client')
    assert.throws(() => as(client.id).people.checkIn())
  })
  test('switchWorkMode updates today attendance mode from office to WFH/client after check-in', () => {
    as('u_meera').people.checkIn({ mode: 'office' })
    as('u_meera').people.switchWorkMode({ mode: 'wfh', note: 'Heading home for afternoon focus' })
    assert.equal(todayOf('u_meera').mode, 'wfh')
    assert.equal(todayOf('u_meera').approval, 'pending')
    as('u_meera').people.switchWorkMode({ mode: 'office' })
    assert.equal(todayOf('u_meera').mode, 'office')
    assert.equal(todayOf('u_meera').approval, null)
  })
})

describe('Work-from-home and client-visit requests', () => {
  const day = (n) => addDays(today, n)
  test('validates dates, reason and clashes', () => {
    const ask = (p) => as('u_meera').people.requestWork({ mode: 'wfh', from: day(20), to: day(20), reason: 'Focus day', ...p })
    assert.throws(() => ask({ mode: 'office' }), /work from home or client place/)
    assert.throws(() => ask({ to: day(19) }), /date range/)
    assert.throws(() => ask({ from: day(-10), to: day(-9) }), /at most 7 days/)
    assert.throws(() => ask({ to: day(60) }), /31 days/)
    assert.throws(() => ask({ reason: ' ' }), /reason/)
    const leave = db().leaves.find((l) => l.userId === 'u_meera' && l.status === 'pending')
    assert.throws(() => ask({ from: leave.from, to: leave.to }), /leave on these dates/)
    ask({})
    assert.throws(() => ask({}), /already have/)
  })
  test('a rejected request marks the attendance rejected', () => {
    as('u_meera').people.checkIn({ mode: 'wfh', note: 'Home today' })
    const id = todayOf('u_meera').requestId
    as(user('u_meera').managerId).people.decideWork(id, false, 'Needed in office')
    assert.equal(todayOf('u_meera').approval, 'rejected')
    assert.equal(requestsOf('u_meera').find((r) => r.id === id).note, 'Needed in office')
  })
  test('today’s team splits into office, home and client place', () => {
    const t = S.teamToday(db(), today)
    assert.equal(t.office.length + t.wfh.length + t.client.length, t.present.length)
    assert.equal(t.pendingWork, db().workRequests.filter((r) => r.status === 'pending').length)
  })
})

describe('HRMS: staff assets', () => {
  test('addAsset, updateAsset and removeAsset enforce permissions, auto-tag, assign/return and audit', () => {
    assert.throws(() => as('u_meera').people.addAsset({ name: 'Laptop' }), /Only HR, Admin or Partner/)
    assert.throws(() => as('u_anitha').people.addAsset({ name: '' }), /name is required/)

    const id = as('u_anitha').people.addAsset({ name: 'ThinkPad X1 Carbon', category: 'laptop', serialNo: 'X1-990', assignedTo: 'u_meera', condition: 'good' })
    let a = db().staffAssets.find((x) => x.id === id)
    assert.ok(a)
    assert.match(a.tag, /^AST-\d{3}$/)
    assert.equal(a.status, 'assigned')
    assert.equal(a.assignedTo, 'u_meera')
    assert.equal(db().audit[0].action, 'people.asset_add')

    assert.throws(() => as('u_kavitha').people.addAsset({ tag: a.tag, name: 'Duplicate Tag' }), /already exists/)

    as('u_kavitha').people.updateAsset(id, { assignedTo: null, condition: 'fair' })
    a = db().staffAssets.find((x) => x.id === id)
    assert.equal(a.assignedTo, null)
    assert.equal(a.status, 'available')
    assert.equal(a.condition, 'fair')
    assert.equal(db().audit[0].action, 'people.asset_update')

    assert.throws(() => as('u_meera').people.removeAsset(id), /Only HR, Admin or Partner/)
    as('u_rajiv').people.removeAsset(id)
    assert.equal(db().staffAssets.some((x) => x.id === id), false)
    assert.equal(db().audit[0].action, 'people.asset_remove')
  })
})
