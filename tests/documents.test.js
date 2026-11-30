// Documents page: boxes and folders agree, uploads are scanned then verified by someone else, folders are managed safely.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import { CATEGORIES, FOLDERS, OPEN_REQ, TYPE_HOME, docStatus, folderList } from '../src/domain/documents.js'
import { DOC_TYPES } from '../src/data/templates.js'
import { visibleEntityIds } from '../src/domain/rbac.js'
import { todayIso, addDays } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as, api
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const doc = (id) => db().documents.find((d) => d.id === id)
const request = (id) => db().docRequests.find((r) => r.id === id)
const statusOf = (id) => docStatus(doc(id), request(doc(id).requestId))
const file = (name = 'scan.pdf') => ({ name, size: 2048, type: 'application/pdf', sha256: 'abc' })
const upload = (who, extra = {}) => { const r = as(who).docs.upload({ entityId: 'e_sharma', file: file(), title: 'TDS challan', folder: 'TDS', category: 'Challan', period: 'Oct 2026', ...extra }); return r }
const count = (box, u = 'u_rajiv') => S.documentRows(db(), user(u)).filter((r) => S.inDocBox(r, box, today)).length

describe('Boxes and folders', () => {
  test('every document type and seeded file has a listed folder and category', () => {
    assert.deepEqual(Object.keys(DOC_TYPES).filter((k) => !TYPE_HOME[k]), [])
    for (const [folder, category] of Object.values(TYPE_HOME)) assert.ok(FOLDERS.includes(folder) && CATEGORIES.includes(category))
    for (const d of db().documents) assert.ok(FOLDERS.includes(d.folder) && CATEGORIES.includes(d.category), d.title)
  })
  test('verified + pending = total, missing = open requests, and folders add up', () => {
    const rows = S.documentRows(db(), user('u_rajiv'))
    assert.equal(count('all'), db().documents.length)
    assert.equal(count('verified') + count('pending'), count('all'))
    assert.equal(count('missing'), db().docRequests.filter((r) => OPEN_REQ.includes(r.status)).length)
    assert.equal(folderList(db()).reduce((n, f) => n + rows.filter((r) => r.kind === 'file' && r.folder === f).length, 0), count('all'))
    for (const r of rows.filter((x) => S.inDocBox(x, 'expiring', today))) assert.ok(r.expiresOn <= addDays(today, 30))
  })
  test('nobody verified their own upload, and staff only see their clients’ files', () => {
    for (const d of db().documents) if (d.verified) assert.notEqual(d.verified.by, d.versions.at(-1).by)
    const ids = visibleEntityIds(db(), user('u_karthik'))
    const rows = S.documentRows(db(), user('u_karthik'))
    assert.ok(rows.length > 0 && rows.every((r) => ids.has(r.entityId)) && count('all', 'u_karthik') < count('all'))
  })
})

describe('Upload and verify', () => {
  test('a staff upload is scanned, then verified by someone else', () => {
    const { docId, version } = upload('u_arun', { expiresOn: addDays(today, 10) })
    assert.deepEqual([doc(docId).folder, doc(docId).category, doc(docId).period, doc(docId).expiresOn], ['TDS', 'Challan', 'Oct 2026', addDays(today, 10)])
    assert.equal(statusOf(docId), 'scanning')
    assert.throws(() => as('u_rajiv').docs.verify(docId), /not waiting for review/)
    api.docs.finishScan(docId, version)
    assert.equal(statusOf(docId), 'pending')
    assert.throws(() => as('u_arun').docs.verify(docId), /Someone else/)
    assert.throws(() => as('u_meera').docs.verify(docId), /permission|cannot|allowed/i)
    as('u_rajiv').docs.verify(docId)
    assert.equal(statusOf(docId), 'verified')
    assert.equal(doc(docId).verified.by, 'u_rajiv')
  })
  test('an infected file is blocked and can never be verified', () => {
    const { docId, version } = upload('u_arun', { file: file('eicar-test.pdf') })
    api.docs.finishScan(docId, version)
    assert.equal(statusOf(docId), 'blocked')
    assert.throws(() => as('u_rajiv').docs.verify(docId), /not waiting for review/)
    assert.equal(count('all') - count('verified') - count('pending'), 1)
  })
  test('unknown folders and categories, and ID numbers in names, are refused; identity papers are restricted', () => {
    assert.throws(() => upload('u_arun', { folder: 'Nowhere' }), /folder from the list/)
    assert.throws(() => upload('u_arun', { category: 'Nothing' }), /category from the list/)
    assert.throws(() => upload('u_arun', { title: 'PAN ABCDE1234F' }), /PAN or Aadhaar/)
    assert.equal(doc(upload('u_arun', { category: 'PAN', folder: 'Client onboarding', title: 'PAN card' }).docId).sensitivity, 'restricted')
    const ids = visibleEntityIds(db(), user('u_karthik'))
    assert.throws(() => upload('u_karthik', { entityId: db().entities.find((e) => !ids.has(e.id)).id }), /access/)
  })
  test('clients cannot choose where their file is stored', () => {
    const client = db().users.find((u) => u.role === 'client' && u.entityId === 'e_sharma')
    const { docId } = as(client.id).docs.upload({ entityId: 'e_sharma', file: file(), folder: 'GST', category: 'PAN', expiresOn: today })
    assert.deepEqual([doc(docId).folder, doc(docId).category, doc(docId).expiresOn], ['Other', 'Other', null])
  })
  test('a file added for a request uses its folder, stops it being missing, and needs a different reviewer', () => {
    const rq = db().docRequests.find((r) => r.entityId === 'e_sharma' && r.status === 'requested' && r.docType === 'bank_statement')
    const before = count('missing')
    const { docId, version } = as('u_arun').docs.upload({ entityId: 'e_sharma', requestId: rq.id, file: file() })
    assert.deepEqual([doc(docId).folder, doc(docId).category, doc(docId).period], ['Financials', 'Bank statement', rq.period])
    api.docs.finishScan(docId, version)
    assert.equal(request(rq.id).status, 'uploaded')
    assert.equal(count('missing'), before - 1)
    assert.throws(() => as('u_rajiv').docs.verify(docId), /on its request/)
    assert.throws(() => as('u_arun').docs.review(rq.id, { accept: true }), /Someone else/)
    as('u_rajiv').docs.review(rq.id, { accept: true })
    assert.equal(statusOf(docId), 'verified')
    assert.throws(() => as('u_arun').docs.upload({ entityId: 'e_sharma', requestId: rq.id, file: file() }), /already closed/)
  })
  test('a newer file that fails the scan cannot be accepted; a rejected file needs a new copy', () => {
    const rq = db().docRequests.find((r) => r.status === 'uploaded')
    const id = rq.documentIds.at(-1)
    const client = db().users.find((u) => u.role === 'client' && u.entityId === rq.entityId)
    const again = (client ? as(client.id) : as('u_meera')).docs.upload({ entityId: rq.entityId, requestId: rq.id, file: file('eicar.pdf') })
    assert.throws(() => as('u_rajiv').docs.review(rq.id, { accept: true }), /still being scanned/)
    api.docs.finishScan(id, again.version)
    assert.throws(() => as('u_rajiv').docs.review(rq.id, { accept: true }), /blocked/)
    assert.equal(statusOf(id), 'blocked')
    store = createStore({ initial: structuredClone(seed) }); api = createApi(store); as = (x) => bindActor(api, x)
    as('u_rajiv').docs.review(rq.id, { accept: false, reason: 'Pages missing' })
    assert.equal(statusOf(id), 'rejected')
    assert.equal(count('all'), count('verified') + count('pending') + 1)
  })
})

describe('Folders', () => {
  test('add, use, protect and remove a folder', () => {
    assert.throws(() => as('u_meera').docs.addFolder('Loans'), /permission|cannot|allowed/i)
    assert.equal(as('u_arun').docs.addFolder('  Loans   & property '), 'Loans & property')
    assert.deepEqual(folderList(db()).slice(-2), ['Loans & property', 'Other'])
    for (const bad of ['gst', 'LOANS & PROPERTY', 'All documents']) assert.throws(() => as('u_arun').docs.addFolder(bad), /already exists/)
    assert.throws(() => as('u_arun').docs.addFolder('x'), /2 to 40/)
    const id = db().documents.find((d) => d.entityId === 'e_sharma').id
    as('u_arun').docs.organise(id, { folder: 'Loans & property', period: 'FY 2025-26' })
    assert.deepEqual([doc(id).folder, doc(id).period], ['Loans & property', 'FY 2025-26'])
    assert.equal(db().audit[0].before.folder, 'Client onboarding')
    assert.throws(() => as('u_arun').docs.removeFolder('Loans & property'), /Move the documents/)
    as('u_arun').docs.organise(id, { folder: 'Other' })
    as('u_arun').docs.removeFolder('Loans & property')
    assert.deepEqual(folderList(db()), FOLDERS)
    assert.throws(() => as('u_arun').docs.removeFolder('GST'), /Only folders your firm added/)
  })
  test('changing a category can raise a file to restricted but never lowers it', () => {
    const id = db().documents.find((d) => d.entityId === 'e_sharma' && d.category === 'Agreement').id
    as('u_arun').docs.organise(id, { category: 'Identity proof' })
    assert.equal(doc(id).sensitivity, 'restricted')
    as('u_arun').docs.organise(id, { category: 'Agreement' })
    assert.equal(doc(id).sensitivity, 'restricted')
  })
})
