// Tasks Management and Compliance pages: the boxes add up, and "not applicable" behaves everywhere.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import { clientHealth } from '../src/domain/practice.js'
import { todayIso, fyOf } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as, api
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const ob = (id) => db().obligations.find((o) => o.id === id)
const task = (id) => db().tasks.find((t) => t.id === id)
const withTask = (test) => db().obligations.find((o) => o.status === 'open' && o.taskId && test(task(o.taskId)))

describe('Tasks Management boxes', () => {
  test('overdue + in process + completed = total, and progress by service adds up to the same total', () => {
    for (const id of ['u_rajiv', 'u_arun', 'u_meera']) {
      const tasks = S.visibleTasks(db(), user(id))
      const w = S.workYear(tasks, today)
      assert.equal(w.overdue + w.inprocess + w.completed, w.all)
      assert.equal(w.rows.length, w.all)
      assert.equal(w.overdue, S.todayBuckets(tasks, today).overdue.length)
      assert.equal(w.byCategory.reduce((s, c) => s + c.total, 0), w.all)
      assert.equal(w.byCategory.reduce((s, c) => s + c.done, 0), w.completed)
    }
  })
  test('open work comes first, oldest due date on top, and every open task has a next action', () => {
    const w = S.workYear(S.visibleTasks(db(), user('u_rajiv')), today)
    const firstDone = w.rows.findIndex((r) => r.state === 'completed')
    assert.ok(w.rows.slice(0, w.open).every((r) => r.state !== 'completed'))
    assert.ok(firstDone === -1 || firstDone === w.open)
    for (let i = 1; i < w.open; i++) assert.ok(w.rows[i - 1].task.dueDate <= w.rows[i].task.dueDate)
    for (const r of w.rows.slice(0, w.open)) assert.ok(S.nextActionOf(db(), r.task).length > 3, r.task.title)
  })
})

describe('Compliance boxes and "not applicable"', () => {
  const counts = () => { const fy = fyOf(today); return S.complianceCounts(S.obligationRows(db(), today, user('u_rajiv'), { withNa: true }).filter((r) => r.due >= fy.start && r.due <= fy.end)) }
  test('each filing is in one group; the total matches the dashboard and leaves out not-applicable ones', () => {
    const n = counts(); const f = S.filingYear(db(), today, user('u_rajiv'))
    assert.equal(n.filed + n.soon + n.overdue + n.in_progress + n.not_started, n.total)
    assert.deepEqual([n.total, n.filed, n.overdue], [f.total, f.done, f.overdue])
  })
  test('marking needs permission and a reason, moves one filing out of the total, and can be undone', () => {
    const fy = fyOf(today)
    const o = db().obligations.find((x) => x.status === 'open' && !x.taskId && x.dueDate >= fy.start && x.dueDate <= fy.end) || db().obligations.find((x) => x.status === 'open' && !x.taskId)
    const before = counts(); const inYear = o.dueDate <= fy.end ? 1 : 0
    assert.throws(() => as('u_meera').work.setApplicable(o.id, false, 'Not needed'), /permission|cannot|allowed/i)
    assert.throws(() => as('u_rajiv').work.setApplicable(o.id, false, '  '), /Say why/)
    as('u_rajiv').work.setApplicable(o.id, false, 'No TDS this quarter')
    assert.equal(ob(o.id).na.reason, 'No TDS this quarter')
    assert.deepEqual([counts().total, counts().na], [before.total - inYear, before.na + inYear])
    assert.ok(!S.obligationRows(db(), today).some((r) => r.id === o.id))
    assert.equal(db().audit[0].action, 'compliance.applicability')
    assert.throws(() => as('u_rajiv').work.setApplicable(o.id, false, 'Again'), /Already/)
    as('u_rajiv').work.setApplicable(o.id, true)
    assert.deepEqual(counts(), before)
    assert.equal(ob(o.id).na, undefined)
  })
  test('it is refused once work has started or the filing is done', () => {
    assert.throws(() => as('u_rajiv').work.setApplicable(withTask((t) => t.status === 'in_progress').id, false, 'Not needed'), /already started/)
    assert.throws(() => as('u_rajiv').work.setApplicable(db().obligations.find((o) => o.status === 'filed').id, false, 'Not needed'), /already closed/)
  })
  test('an unstarted task leaves the work lists, client reminders stop, and undo restores both', () => {
    const o = withTask((t) => t.status === 'not_started')
    const t = task(o.taskId)
    const initial = structuredClone(db())
    initial.docRequests.unshift({ ...structuredClone(initial.docRequests[0]), id: 'rq_na_test', entityId: o.entityId, taskId: t.id, status: 'requested', nudges: [] })
    store = createStore({ initial }); api = createApi(store); as = (id) => bindActor(api, id)
    const request = () => db().docRequests.find((r) => r.id === 'rq_na_test')
    as('u_rajiv').work.setApplicable(o.id, false, 'Not needed this period')
    assert.equal(task(t.id).status, 'archived')
    assert.equal(request().status, 'expired')
    assert.ok(!S.workYear(db().tasks, today).rows.some((r) => r.task.id === t.id))
    as('u_rajiv').work.setApplicable(o.id, true)
    assert.equal(task(t.id).status, 'not_started')
    assert.equal(request().status, 'requested')
  })
  test('an overdue filing that does not apply no longer lowers the client’s health', () => {
    const initial = structuredClone(db())
    const o = initial.obligations.find((x) => x.status === 'open' && x.dueDate < today)
    const t = initial.tasks.find((x) => x.id === o.taskId); if (t) t.status = 'not_started'
    store = createStore({ initial }); api = createApi(store); as = (id) => bindActor(api, id)
    const overdue = () => S.obligationRows(db(), today).filter((r) => r.overdue && r.entityId === o.entityId).length
    const was = overdue(); const score = clientHealth(db(), o.entityId, today).score
    as('u_rajiv').work.setApplicable(o.id, false, 'Registration was cancelled')
    assert.equal(overdue(), was - 1)
    assert.ok(clientHealth(db(), o.entityId, today).score >= score)
  })
})
