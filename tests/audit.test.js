// Blueprint §9 Audit — workpapers, findings and reviewer sign-offs with maker-checker.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import { auditProgress } from '../src/domain/audit.js'
import { todayIso } from '../src/lib/dates.js'

const seed = buildSeed(todayIso())
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); as = (id) => bindActor(api, id) })
const file = (id) => store.get().auditFiles.find((f) => f.id === id)

describe('Audit file', () => {
  test('a preparer cannot review their own workpaper; a return needs a note', () => {
    const wpId = as('u_karthik').audit.addWorkpaper('af_greenfield', 'A', { title: 'Engagement letter & independence', conclusion: 'On file' })
    assert.throws(() => as('u_karthik').audit.reviewWorkpaper('af_greenfield', wpId, { ok: true }), /cannot review|review workpapers/)
    assert.throws(() => as('u_deepa').audit.reviewWorkpaper('af_greenfield', wpId, { ok: false }), /review note/)
    assert.equal(as('u_deepa').audit.reviewWorkpaper('af_greenfield', wpId, { ok: true }), 'reviewed')
  })
  test('sign-off order: senior needs a complete programme; manager needs reviewed WPs and no open high findings; partner needs a UDIN', () => {
    assert.throws(() => as('u_vikram').audit.signoff('af_bluepeak', 'senior'), /not complete/)
    for (const a of file('af_bluepeak').areas) for (const s of a.steps) if (!s.done) as('u_karthik').audit.toggleStep('af_bluepeak', a.key, s.id, true)
    assert.equal(auditProgress(file('af_bluepeak')).done, auditProgress(file('af_bluepeak')).steps)
    as('u_vikram').audit.signoff('af_bluepeak', 'senior')
    assert.throws(() => as('u_vikram').audit.signoff('af_bluepeak', 'manager'), /reviewed|preparer|manager/)
    const pending = file('af_bluepeak').areas.flatMap((a) => a.workpapers).filter((w) => w.status === 'prepared')
    for (const w of pending) as('u_deepa').audit.reviewWorkpaper('af_bluepeak', w.id, { ok: true })
    const hid = as('u_vikram').audit.raiseFinding('af_bluepeak', { areaKey: 'G', severity: 'high', title: 'TDS deposited late for May' })
    assert.throws(() => as('u_deepa').audit.signoff('af_bluepeak', 'manager'), /high-severity/)
    assert.throws(() => as('u_deepa').audit.updateFinding('af_bluepeak', hid, { status: 'resolved' }), /management/)
    as('u_deepa').audit.updateFinding('af_bluepeak', hid, { managementResponse: 'Interest paid; process fixed', status: 'resolved' })
    as('u_deepa').audit.signoff('af_bluepeak', 'manager')
    assert.throws(() => as('u_rajiv').audit.signoff('af_bluepeak', 'partner', { udin: 'BAD' }), /UDIN/)
    as('u_rajiv').audit.signoff('af_bluepeak', 'partner', { udin: '26045612ABCDEF1234' })
    assert.equal(file('af_bluepeak').signoffs.partner.udin, '26045612ABCDEF1234')
    assert.throws(() => as('u_karthik').audit.addWorkpaper('af_bluepeak', 'A', { title: 'late addition' }), /locked/)
    assert.ok(store.get().audit.some((a) => a.action === 'audit.signoff_partner'))
  })
  test('staff outside the engagement team cannot open the file; HR has no access', () => {
    assert.throws(() => as('u_anitha').audit.addWorkpaper('af_sundaram', 'A', { title: 'x' }), /access|cannot/i)
  })
})
