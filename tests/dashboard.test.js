// Partner dashboard figures: every number agrees with the list behind it, for the chosen financial year.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import { clientHealth } from '../src/domain/practice.js'
import { todayIso, fyOf, prevFy, addDays } from '../src/lib/dates.js'

const today = todayIso()
const db = buildSeed(today)
const partner = db.users.find((u) => u.id === 'u_rajiv')
const article = db.users.find((u) => u.id === 'u_meera')
const fy = fyOf(today)

describe('Action centre', () => {
  test('each open task lands in at most one bucket and the counts add up to All', () => {
    const { rows, counts } = S.taskActions(db, today, partner)
    assert.equal(new Set(rows.map((r) => r.task.id)).size, rows.length)
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), rows.length)
    for (const r of rows) {
      const t = r.task
      if (r.bucket === 'approval') assert.equal(t.status, 'ready_for_review')
      if (r.bucket === 'blocked') assert.equal(t.status, 'blocked')
      if (r.bucket === 'overdue') assert.ok(t.dueDate < today && r.days < 0)
      if (r.bucket === 'due') assert.ok(t.dueDate >= today && t.dueDate <= addDays(today, 3))
    }
  })
  test('staff only see their own tasks', () => {
    const mine = new Set(S.visibleTasks(db, article).map((t) => t.id))
    assert.ok(S.taskActions(db, today, article).rows.every((r) => mine.has(r.task.id)))
  })
})

describe('Financial year figures', () => {
  test('filings count only due dates inside the year; filed + still to file = total', () => {
    const f = S.filingYear(db, today, partner, fy)
    assert.equal(f.done + f.remaining, f.total)
    const rows = S.obligationRows(db, today, partner)
    assert.equal(f.total, rows.filter((r) => fyOf(r.due).id === fy.id).length)
  })
  test('growth ends at the active-client count and steps by joins and exits', () => {
    const g = S.clientGrowth(db, today, partner, fy)
    const mv = S.clientMovement(db, today, partner, fy)
    assert.equal(g.months.at(-1).active, mv.active.length)
    assert.equal(g.start + mv.added.length - mv.left.length, mv.active.length)
  })
  test('monthly billed and collected add up to the year totals; an empty year shows zero', () => {
    const r = S.revenueYear(db, today, fy)
    assert.equal(Math.round(r.months.reduce((s, m) => s + m.billed, 0)), Math.round(r.billed))
    assert.equal(Math.round(r.months.reduce((s, m) => s + m.collected, 0)), Math.round(r.collected))
    assert.ok(r.rate > 0 && r.rate <= 1.05)
    const before = S.revenueYear(db, today, prevFy(fyOf(prevFy(fy).start)))
    assert.equal(before.billed, 0)
    assert.equal(before.months.length, 12)
  })
  test('fee dependency shares add up to 100% and risk is sorted weakest first', () => {
    const rd = S.clientRiskDependency(db, today, partner, clientHealth)
    assert.ok(Math.abs(rd.fees.reduce((s, x) => s + x.share, 0) - 1) < 1e-9)
    assert.ok(rd.top1 <= rd.top3)
    assert.ok(rd.risk.every((r, i) => i === 0 || rd.risk[i - 1].score <= r.score))
  })
})

describe('Client overview', () => {
  test('client work lists every open task of that client once, with attention buckets counted', () => {
    const open = db.tasks.filter((t) => t.entityId === 'e_sharma' && !['filed', 'completed', 'archived'].includes(t.status))
    const w = S.clientWork(db, today, 'e_sharma')
    assert.equal(w.rows.length, open.length)
    assert.ok(w.rows.every((r) => r.task.entityId === 'e_sharma'))
    const firm = S.taskActions(db, today, partner).rows.filter((r) => r.task.entityId === 'e_sharma')
    for (const [k] of S.TASK_ACTION_BUCKETS) assert.equal(w.counts[k], firm.filter((r) => r.bucket === k).length)
  })
})
