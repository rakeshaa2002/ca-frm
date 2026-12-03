// E-signature: requests, signing order, the signed copy filed back, permissions and the provider gateway.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as E from '../src/domain/esign.js'
import { gatewayFor } from '../src/lib/esignGateway.js'
import { todayIso, addDays } from '../src/lib/dates.js'

const today = todayIso()
const seed = buildSeed(today)
let store, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); as = (id) => bindActor(createApi(store), id) })
const db = () => store.get()
const req = (id) => db().esignRequests.find((r) => r.id === id)
const status = (id) => E.requestStatus(req(id), today)

// a request for a document that is not already out for signature
function newRequest(over = {}) {
  const doc = db().documents.find((d) => d.entityId === 'e_sharma' && d.versions.at(-1).scan === 'clean' && E.signable(db(), 'e_sharma', today).some((x) => x.id === d.id))
  const signers = over.signers || [{ id: 'sg_a', name: 'Asha Rao', email: 'asha@example.com' }, { id: 'sg_b', name: 'Dev Shah', email: 'dev@example.com' }]
  return { entityId: 'e_sharma', docId: doc.id, title: 'Test letter', method: 'Aadhaar eSign', ordered: true, expiresOn: addDays(today, 10), signers, provider: { ref: 'SBX-1', signers: signers.map((s) => ({ id: s.id, url: '' })) }, ...over }
}

describe('Sending', () => {
  test('a request is recorded only with the provider’s answer, and only for a clean, free document', () => {
    assert.throws(() => as('u_arun').esign.create(newRequest({ provider: null })), /did not accept/)
    assert.throws(() => as('u_arun').esign.create(newRequest({ provider: { ref: 'X', signers: [] } })), /link for every signer/)
    const id = as('u_arun').esign.create(newRequest())
    assert.equal(status(id), 'sent')
    assert.throws(() => as('u_arun').esign.create(newRequest({ docId: req(id).docId })), /already out for signature/)
    assert.match(db().audit[0].summary, /Sent “Test letter” for signature to 2 signers/)
    assert.ok(!JSON.stringify(db().audit[0]).includes('asha@example.com'), 'signer details stay out of the audit log')
  })
  test('checks: deadline, duplicate signer, bad email, scan state', () => {
    const bad = (over, re) => assert.throws(() => as('u_arun').esign.create(newRequest(over)), re)
    bad({ expiresOn: today }, /after today/)
    bad({ expiresOn: addDays(today, 200) }, /at most 90/)
    bad({ signers: [{ id: 'a', name: 'A', email: 'nope' }] }, /email address/)
    bad({ signers: [{ id: 'a', name: 'A', email: 'x@y.com' }, { id: 'b', name: 'B', email: 'X@y.com' }] }, /twice/)
    bad({ method: 'Fax' }, /how the signers sign/)
    const { docId } = newRequest(); db().documents.find((d) => d.id === docId).versions.at(-1).scan = 'infected'
    bad({ docId }, /virus scan/)
  })
  test('permissions: roles without e-sign cannot send, and only the owner can change the connection', () => {
    assert.throws(() => as('u_meera').esign.create(newRequest()), /cannot send documents/)
    assert.throws(() => as('u_arun').esign.saveConfig({ provider: 'digio', endpoint: 'https://sign.example.in/api' }), /cannot change the e-signature connection/)
    as('u_rajiv').esign.saveConfig({ provider: 'digio', endpoint: 'https://sign.example.in/api' })
    assert.equal(db().esignConfig.provider, 'digio')
    assert.throws(() => as('u_rajiv').esign.saveConfig({ provider: 'digio', endpoint: 'http://sign.example.in' }), /https/)
    assert.throws(() => as('u_rajiv').esign.saveConfig({ provider: 'digio', endpoint: 'https://key:secret@sign.example.in' }), /keys and passwords/)
    assert.throws(() => as('u_rajiv').esign.saveConfig({ provider: 'nope' }), /provider from the list/)
    as('u_rajiv').esign.saveConfig({ provider: 'sandbox', endpoint: 'https://ignored.example' })
    assert.equal(db().esignConfig.endpoint, '')
  })
})

describe('Signing', () => {
  test('in order: the second signer waits; when all sign the copy is filed and the agreement is marked signed', () => {
    const ag = db().agreements.find((a) => a.entityId === 'e_sharma' && !a.signedOn) || (db().agreements.push({ id: 'ag_t', entityId: 'e_sharma', name: 'T', type: 'Other', start: today, end: null, signedOn: null, docId: null }), db().agreements.at(-1))
    const id = as('u_arun').esign.create(newRequest({ agreementId: ag.id }))
    assert.throws(() => as('u_arun').esign.applyUpdate(id, { signers: [{ id: 'sg_b', status: 'signed' }] }), /wait for the signer before/)
    assert.throws(() => as('u_arun').esign.remind(id, 'sg_b'), /signs after/)
    as('u_arun').esign.remind(id, 'sg_a')
    assert.throws(() => as('u_arun').esign.remind(id, 'sg_a'), /already reminded today/)
    as('u_arun').esign.applyUpdate(id, { signers: [{ id: 'sg_a', status: 'signed' }] })
    assert.equal(status(id), 'partial')
    const versions = db().documents.find((d) => d.id === req(id).docId).versions.length
    as('u_rajiv').esign.applyUpdate(id, { signers: [{ id: 'sg_b', status: 'signed' }], signedFile: { name: 'letter_signed.pdf', size: 1000, sha256: 'ab' } })
    assert.equal(status(id), 'completed')
    const doc = db().documents.find((d) => d.id === req(id).docId)
    assert.equal(doc.versions.length, versions + 1)
    assert.equal(doc.versions.at(-1).fileName, 'letter_signed.pdf')
    assert.equal(doc.versions.at(-1).scan, 'clean')
    assert.ok(doc.verified?.v !== doc.versions.at(-1).v, 'the signed copy still needs a person to verify it')
    assert.equal(db().agreements.find((a) => a.id === ag.id).signedOn, today)
    assert.equal(db().agreements.find((a) => a.id === ag.id).docId, doc.id)
    assert.ok(db().notifications.some((n) => n.userId === 'u_arun' && /Signed:/.test(n.title)))
    assert.throws(() => as('u_arun').esign.applyUpdate(id, { signers: [{ id: 'sg_a', status: 'declined', reason: 'x' }] }), /already/)
    assert.ok(!E.signable(db(), 'e_sharma', today).some((d) => d.category === 'PAN'), 'ID and PAN papers are never offered for signature')
  })
  test('a decline needs a reason and ends the request', () => {
    const id = as('u_arun').esign.create(newRequest({ ordered: false }))
    assert.throws(() => as('u_arun').esign.applyUpdate(id, { signers: [{ id: 'sg_a', status: 'declined' }] }), /reason/)
    as('u_arun').esign.applyUpdate(id, { signers: [{ id: 'sg_a', status: 'declined', reason: 'Wrong amount' }] })
    assert.equal(status(id), 'declined')
    assert.throws(() => as('u_arun').esign.remind(id, 'sg_b'), /no longer waiting/)
  })
  test('cancel needs a reason and the sender or the owner; extend revives an expired request', () => {
    const id = as('u_arun').esign.create(newRequest())
    assert.throws(() => as('u_arun').esign.cancel(id, ''), /why/)
    assert.throws(() => as('u_rajiv').esign.cancel(id, ''), /why/)
    req(id).expiresOn = addDays(today, -1)
    assert.equal(status(id), 'expired')
    assert.throws(() => as('u_arun').esign.extend(id, addDays(today, -2)), /after the current deadline/)
    as('u_arun').esign.extend(id, addDays(today, 5))
    assert.equal(status(id), 'sent')
    as('u_rajiv').esign.cancel(id, 'Client asked us to wait')
    assert.equal(status(id), 'cancelled')
    assert.throws(() => as('u_arun').esign.cancel(id, 'again'), /already cancelled|Only a request/)
  })
})

describe('Demo data and lists', () => {
  test('the seed has one request in each state, and a signed copy for the finished one', () => {
    const seen = db().esignRequests.map((r) => E.requestStatus(r, today)).sort()
    assert.deepEqual(seen, ['completed', 'declined', 'partial', 'sent'])
    const done = db().esignRequests.find((r) => E.requestStatus(r, today) === 'completed')
    assert.equal(db().documents.find((d) => d.id === done.docId).versions.at(-1).v, done.signedVersion)
  })
  test('a signer who can sign now follows the order; rows respect client access', () => {
    const two = db().esignRequests.find((r) => r.id === 'es_2')
    assert.deepEqual(E.waitingOn(two).map((s) => s.name), [two.signers[1].name])
    const rows = E.esignRows(db(), new Set(['e_sharma']), today)
    assert.deepEqual(rows.map((r) => r.id), ['es_2'])
  })
})

describe('Provider gateway', () => {
  const config = { provider: 'digio', endpoint: 'https://sign.example.in/api/' }
  const reply = (body, ok = true, status = 200) => async (url, init) => { reply.calls.push({ url, init }); return { ok, status, json: async () => body } }
  beforeEach(() => { reply.calls = [] })
  test('the sandbox answers without any network', async () => {
    const out = await gatewayFor({ provider: 'sandbox' }, () => { throw new Error('no network') }).create({ signers: [{ id: 's1' }] })
    assert.match(out.ref, /^SBX-/); assert.deepEqual(out.signers, [{ id: 's1', url: '' }])
  })
  test('a live provider is called on the firm’s server and its answers are checked', async () => {
    const g = gatewayFor(config, reply({ ref: 'R1', signers: [{ id: 's1', url: 'https://x/s1' }, { nope: true }] }))
    const out = await g.create({ title: 'T', signers: [{ id: 's1' }] })
    assert.equal(reply.calls[0].url, 'https://sign.example.in/api/requests'); assert.equal(reply.calls[0].init.method, 'POST')
    assert.deepEqual(out, { ref: 'R1', signers: [{ id: 's1', url: 'https://x/s1' }] })
    await assert.rejects(gatewayFor(config, reply({ oops: 1 })).create({}), /cannot read/)
    await assert.rejects(gatewayFor(config, reply({}, false, 502)).create({}), /refused the request \(502\)/)
    await assert.rejects(gatewayFor(config, async () => { throw new TypeError('x') }).create({}), /Could not reach Digio/)
    const got = await gatewayFor(config, reply({ signers: [{ id: 's1', status: 'signed', at: 5 }, { id: 's2', status: 'weird' }], signedFile: { name: 'a.pdf', size: 9, sha256: 'z' } })).status('R 1')
    assert.match(reply.calls.at(-1).url, /requests\/R%201$/)
    assert.deepEqual(got.signers, [{ id: 's1', status: 'signed', at: 5, reason: undefined }]); assert.equal(got.signedFile.name, 'a.pdf')
  })
})
