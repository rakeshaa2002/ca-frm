// Client page → Tax records: one row per return under the right year, status boxes, tax summary, deadlines,
// added records (checks and permissions), and which acknowledgement file belongs to a return.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import * as T from '../src/domain/taxrecords.js'
import { todayIso, addDays, fyOf, prevFy, nextFy } from '../src/lib/dates.js'

const today = todayIso()
const cur = fyOf(today); const last = prevFy(cur); const older = prevFy(last); const oldest = prevFy(older)
const seed = buildSeed(today)
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const rows = (id = 'e_sharma', at = today) => S.taxRows(db(), at, id)
const entity = (id) => db().entities.find((e) => e.id === id)
const rec = (o = {}) => ({ entityId: 'e_sharma', form: 'gstr3b', periodKey: `${older.startYear}-06`, dueDate: `${older.startYear}-07-20`, filedOn: `${older.startYear}-07-18`, ackNo: 'AA290720123456Z', ...o })
const save = (o, by = 'u_meera', id = null) => as(by).tax.saveTaxRecord(id, rec(o))

describe('Periods', () => {
  test('the year a period belongs to, and when it starts', () => {
    for (const [key, fy, start] of [['2026-03', 'FY 2025-26', '2026-03-01'], ['2026-04', 'FY 2026-27', '2026-04-01'], ['FY2025-26', 'FY 2025-26', '2025-04-01'], ['FY2025-26-Q4', 'FY 2025-26', '2026-01-01'], ['FY2026-27-I3', 'FY 2026-27', '2026-04-01']]) {
      assert.equal(T.fyOfKey(key).label, fy, key); assert.equal(T.periodStart(key), start, key)
    }
  })
  test('a yearly return is due in the next year, using the rule that applies to the client', () => {
    const due = (id) => T.formPeriods('itr', last, entity(id), today)
    assert.deepEqual(due('e_anita').map((p) => [p.key, p.due]), [[last.id, `${cur.startYear}-07-31`]])
    assert.equal(due('e_bluepeak')[0].due, `${cur.startYear}-10-31`)
    assert.equal(T.formPeriods('gstr3b', older, entity('e_sharma'), today).find((p) => p.key === `${older.startYear}-12`).due, `${older.startYear + 1}-01-20`)
  })
  test('periods that have not started cannot be chosen', () => {
    assert.ok(T.formPeriods('gstr3b', cur, entity('e_sharma'), today).every((p) => T.periodStart(p.key) <= today))
    assert.deepEqual(T.formPeriods('custom', nextFy(cur), entity('e_sharma'), today), [])
  })
})

describe('Tax filings list', () => {
  test('every applicable filing, older ITR and added record appears exactly once', () => {
    for (const e of db().entities) {
      const r = rows(e.id)
      assert.equal(new Set(r.map((x) => x.id)).size, r.length)
      assert.equal(new Set(r.map((x) => `${x.form}|${x.name}|${x.periodKey}|${x.gstin}`)).size, r.length, `${e.id}: no return is listed twice`)
      assert.equal(r.filter((x) => x.ruleCode).length, db().obligations.filter((o) => o.entityId === e.id && o.status !== 'na').length)
      assert.deepEqual(r.filter((x) => x.itr).map((x) => x.itr.id).sort(), db().itrRecords.filter((x) => x.entityId === e.id && !x.estimate).map((x) => x.id).sort())
      assert.equal(Object.keys(T.TAX_GROUPS).reduce((n, g) => n + r.filter((x) => x.group === g).length, 0), r.length)
      assert.ok(r.every((x) => !x.filed || (x.filedOn && x.ackNo && !x.overdue)), `${e.id}: filed returns have a date and number`)
    }
  })
  test('returns sit under the year they are for, and projections are not returns', () => {
    const r = rows()
    assert.equal(r.find((x) => x.form === 'itr' && x.ruleCode).fy.label, last.label)
    assert.ok(r.some((x) => x.ruleCode === 'gstr3b_m' && x.periodKey === `${cur.startYear}-03` && x.fy.label === last.label))
    assert.ok(db().itrRecords.some((x) => x.entityId === 'e_sharma' && x.estimate && x.fyLabel === cur.label))
    assert.equal(r.some((x) => x.form === 'itr' && x.fy.label === cur.label), false)
  })
  test('work to file comes first by due date, then filed returns, latest first', () => {
    const r = rows(); const open = r.filter((x) => !x.filed); const done = r.filter((x) => x.filed)
    assert.deepEqual(r.map((x) => x.id), [...open, ...done].map((x) => x.id))
    assert.deepEqual(open.map((x) => x.due), open.map((x) => x.due).sort())
    assert.deepEqual(done.map((x) => x.filedOn), done.map((x) => x.filedOn).sort().reverse())
  })
  test('when Compliance and the ITR record disagree, it counts as filed and the row says what is missing', () => {
    const o = db().obligations.find((x) => x.entityId === 'e_kavya' && x.ruleCode.startsWith('itr_'))
    const itr = db().itrRecords.find((x) => x.entityId === 'e_kavya' && x.fyLabel === last.label)
    const row = () => rows('e_kavya').find((x) => x.form === 'itr')
    assert.equal(row().filed, false)
    Object.assign(itr, { status: 'filed', ackNo: '123456789012345', filedOn: today })
    assert.deepEqual([row().filed, row().ackNo, row().filedOn, row().overdue, row().note], [true, '123456789012345', today, false, 'Still open in Compliance'])
    Object.assign(itr, { status: 'computed', ackNo: undefined, filedOn: undefined }); Object.assign(o, { status: 'filed', filedRef: '555556666677777', filedAt: Date.now() })
    assert.deepEqual([row().filed, row().ackNo, row().note], [true, '555556666677777', 'ITR record not updated'])
  })
  test('a not-applicable filing is left out; a late filing is marked', () => {
    const na = db().obligations.find((o) => o.status === 'na')
    assert.equal(rows(na.entityId).some((x) => x.id === na.id), false)
    assert.equal(rows().find((x) => x.id === 'tr_2').late, true)
    assert.equal(rows().find((x) => x.id === 'tr_1').late, false)
  })
})

describe('Boxes, summary, deadlines, documents', () => {
  test('GST status covers every return of the latest period due; ITR status is the latest year', () => {
    const { itr, gst } = S.taxStatus(rows(), today)
    assert.equal(itr.fy.label, last.label)
    assert.ok(gst.returns.length >= 2 && gst.returns.some((r) => r.due <= today))
    assert.equal(rows().some((r) => ['gstr1', 'gstr3b'].includes(r.form) && r.due <= today && r.due > gst.returns.at(-1).due), false)
    const row = (form, due, o = {}) => ({ form, due, filed: false, overdue: false, periodKey: '2026-10', period: 'Oct 2026', fy: cur, ...o })
    const state = (...r) => S.taxStatus(r, '2026-11-15').gst.state
    assert.equal(state(row('gstr1', '2026-11-11', { filed: true }), row('gstr3b', '2026-11-20', { filed: true })), 'filed')
    assert.equal(state(row('gstr1', '2026-11-11', { filed: true }), row('gstr3b', '2026-11-20')), 'pending')
    assert.equal(state(row('gstr1', '2026-11-11', { overdue: true }), row('gstr3b', '2026-11-20', { filed: true })), 'overdue')
    assert.deepEqual(S.taxStatus(rows('e_anita'), today).gst, null); assert.deepEqual(S.taxStatus([], today), { itr: null, gst: null })
  })
  test('summary adds up for every ITR record, and a filed return keeps its filed figures', () => {
    for (const r of db().itrRecords) {
      const s = T.taxSummary(r, entity(r.entityId).type)
      assert.equal(s.liability - s.tds - s.otherPaid, s.net, r.id)
      assert.equal(s.kind, r.estimate ? 'projection' : ['filed', 'processed'].includes(r.status) ? 'filed' : 'draft')
    }
    const label = (o) => T.taxSummary({ ...db().itrRecords.find((r) => r.id === 'itr_2'), ...o }, 'Proprietorship').netLabel
    assert.deepEqual([label({}), label({ refund: { status: 'issued' } }), label({ status: 'draft' })], ['Refund due', 'Refund received', 'Estimated refund'])
    const filed = db().itrRecords.find((r) => r.id === 'itr_2'); const before = T.taxSummary(filed, 'Proprietorship')
    filed.income.business += 500000
    assert.deepEqual(T.taxSummary(filed, 'Proprietorship'), before)
    const draft = db().itrRecords.find((r) => r.status === 'draft'); const was = T.taxSummary(draft, entity(draft.entityId).type).taxable
    draft.income.business += 500000
    assert.equal(T.taxSummary(draft, entity(draft.entityId).type).taxable, was + 500000)
  })
  test('deadlines: overdue and the next 60 days, or just the next one; with notices we must answer', () => {
    const list = (id) => S.taxDeadlines(db(), rows(id), id, today)
    for (const id of ['e_sharma', 'e_mehta', 'e_lakshmi']) {
      const l = list(id)
      assert.deepEqual(l.map((x) => x.date), l.map((x) => x.date).sort())
      assert.ok(l.length === 1 || l.every((x) => x.date <= addDays(today, S.DEADLINE_DAYS)))
      assert.equal(l.filter((x) => x.kind === 'filing' && x.date < today).length, rows(id).filter((r) => r.overdue && r.group !== 'other').length)
      assert.ok(l.every((x) => x.kind === 'notice' || (!x.row.filed && x.row.group !== 'other')))
    }
    assert.ok(list('e_mehta').some((x) => x.id === 'nt_1'))
    db().notices.find((n) => n.id === 'nt_1').status = 'replied'
    assert.equal(list('e_mehta').some((x) => x.id === 'nt_1'), false)
    assert.equal(list('e_sharma').some((x) => x.kind === 'notice'), false, 'closed notices are left out')
    const far = { id: 'x', name: 'ITR', period: last.label, group: 'it', filed: false, due: addDays(today, 200) }
    assert.deepEqual(S.taxDeadlines(db(), [{ ...far, id: 'y', due: addDays(today, 300) }, far], 'e_none', today).map((x) => x.id), ['x'])
  })
  test('key documents: PAN, GST certificate and recent acknowledgements, never an unscanned or other client’s file', () => {
    const d = S.keyTaxDocs(db(), 'e_sharma')
    assert.deepEqual(d.slice(0, 2).map((x) => x.category), ['PAN', 'GST registration'])
    assert.ok(d.slice(2).length > 0 && d.slice(2).every((x) => x.category === 'Filing acknowledgement') && d.every((x) => x.entityId === 'e_sharma'))
    d[0].versions.at(-1).scan = 'scanning'
    assert.equal(S.keyTaxDocs(db(), 'e_sharma').some((x) => x.id === d[0].id), false)
  })
  test('acknowledgement file: matches the return and period, the chosen file wins, and open returns have none', () => {
    const r = rows()
    const itr = r.find((x) => x.form === 'itr' && x.fy.label === last.label)
    assert.match(S.ackDoc(db(), itr).title, /^ITR/)
    for (const x of r) { const doc = S.ackDoc(db(), x); if (doc) { assert.equal(doc.entityId, 'e_sharma'); assert.equal(x.filed, true); if (x.form.startsWith('gstr')) assert.ok(doc.title.startsWith(x.name) && doc.period === x.period) } }
    const gst = db().documents.find((x) => x.entityId === 'e_sharma' && x.title.startsWith('GSTR-3B'))
    const id = save({ docId: gst.id })
    assert.equal(S.ackDoc(db(), rows().find((x) => x.id === id)).id, gst.id)
  })
})

describe('Added records', () => {
  test('adding one puts it in the list under its year, with a clean number and a log entry', () => {
    const id = save({ ackNo: ' aa290720 123456z ' })
    const r = rows().find((x) => x.id === id)
    assert.deepEqual([r.name, r.fy.label, r.group, r.filed, r.late, r.ackNo, r.note], ['GSTR-3B', older.label, 'gst', true, false, 'AA290720123456Z', 'Added record'])
    assert.equal(r.gstin, entity('e_sharma').gstins[0].gstin)
    assert.equal(db().audit.find((a) => a.action === 'taxrecord.add').entityId, 'e_sharma')
  })
  test('only staff who record filings, for their own clients; only the Managing Partner can remove one', () => {
    for (const by of ['u_kavitha', 'u_lakshmi', 'u_anitha', 'c_vinod']) assert.throws(() => save({}, by), /cannot record filed returns/)
    assert.throws(() => save({ entityId: 'e_zenith', form: 'itr', periodKey: older.id, ackNo: '111112222233333' }), /do not have access/)
    const id = save({})
    assert.throws(() => as('u_meera').tax.removeTaxRecord(id), /cannot remove tax records/)
    as('u_rajiv').tax.removeTaxRecord(id)
    assert.equal(rows().some((x) => x.id === id), false)
  })
  test('bad details are refused', () => {
    const itr = { form: 'itr', periodKey: oldest.id, dueDate: null, filedOn: `${older.startYear}-07-30` }
    for (const [bad, why] of [[{ form: 'gstr99' }, /Choose the return/], [{ periodKey: 'x' }, /Choose the period/], [{ periodKey: `${older.id}-Q9` }, /Choose the period/], [{ form: 'itr', periodKey: `${older.startYear}-06` }, /period of this return/],
      [{ periodKey: `${nextFy(cur).startYear}-06` }, /that has started/], [{ filedOn: '' }, /date it was filed/], [{ filedOn: addDays(today, 1) }, /future/], [{ filedOn: `${older.startYear}-05-30` }, /before the period/], [{ dueDate: '12/12/2025' }, /due date/],
      [{ ackNo: '' }, /acknowledgement number/], [{ ackNo: 'ABCDE1234F' }, /acknowledgement number/], [{ ...itr, ackNo: '12345' }, /15 digits/], [{ gstin: entity('e_bluepeak').gstins[0].gstin }, /belongs to this client/],
      [{ form: 'custom', name: ' ' }, /name of the return/], [{ form: 'custom', name: 'PAN ABCDE1234F' }, /PAN/], [{ docId: db().documents.find((d) => d.entityId === 'e_bluepeak').id }, /belongs to this client/]]) assert.throws(() => save(bad), why, JSON.stringify(bad))
    assert.equal(db().taxRecords.length, seed.taxRecords.length)
    assert.ok(save({ ...itr, ackNo: '123451234512345' }))
  })
  test('the same return cannot be recorded twice, wherever the first one is', () => {
    const open = db().obligations.find((o) => o.entityId === 'e_sharma' && o.ruleCode === 'gstr3b_m' && o.status === 'open' && T.periodStart(o.period.key) <= today)
    assert.throws(() => save({ periodKey: open.period.key, filedOn: today, ackNo: 'AA99887766' }), /already tracked in Compliance/)
    const na = db().obligations.find((o) => o.status === 'na' && T.periodStart(o.period.key) <= today)
    if (na) assert.throws(() => save({ entityId: na.entityId, form: T.familyOf(na.ruleCode), periodKey: na.period.key, filedOn: today, ackNo: 'AA99887755' }, 'u_rajiv'), /not applicable/)
    assert.throws(() => save({ form: 'itr', periodKey: older.id, filedOn: `${last.startYear}-07-30`, ackNo: '111112222233333' }), /already has an ITR record/)
    const id = save({})
    assert.throws(() => save({ ackNo: 'AA55555' }), /already been added/)
    const other = { form: 'custom', name: 'Professional fee return', periodKey: older.id, ackNo: 'PF-1001' }
    save(other)
    assert.throws(() => save({ ...other, name: 'professional FEE return', ackNo: 'PF-1002' }), /already been added/)
    assert.throws(() => save({ periodKey: `${older.startYear}-07`, filedOn: `${older.startYear}-08-19` }), /already used/)
    const used = db().obligations.find((o) => o.entityId === 'e_sharma' && o.filedRef).filedRef
    assert.throws(() => save({ periodKey: `${older.startYear}-07`, filedOn: `${older.startYear}-08-19`, ackNo: used }), /already used/)
    assert.equal(save({ filedOn: `${older.startYear}-07-25` }, 'u_meera', id), id, 'saving the same record again is fine')
    assert.equal(rows().find((x) => x.id === id).late, true)
    assert.equal(db().audit.find((a) => a.action === 'taxrecord.update').before.filedOn, `${older.startYear}-07-18`)
  })
  test('a client with two GSTINs: the GSTIN is required, and each one has its own return', () => {
    const e = entity('e_sharma'); const second = { ...e.gstins[0], gstin: '33AQWPS4821K1ZA', stateCode: '33', primary: false }
    e.gstins.push(second)
    assert.throws(() => save({}), /Choose the GSTIN/)
    save({ gstin: e.gstins[0].gstin }); save({ gstin: second.gstin, ackNo: 'AA330720123456Z' })
    assert.throws(() => save({ gstin: second.gstin, ackNo: 'AA330720999999Z' }), /already been added/)
    assert.ok(save({ form: 'tds_26q', periodKey: `${older.id}-Q1`, ackNo: '770011223344556' }), 'TDS does not need a GSTIN')
  })
  test('an edit never moves a record to another client', () => {
    const id = save({})
    save({ entityId: 'e_bluepeak' }, 'u_rajiv', id)
    assert.equal(db().taxRecords.find((x) => x.id === id).entityId, 'e_sharma')
  })
})
