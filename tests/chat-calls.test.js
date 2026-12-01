// Staff chat: direct messages (privacy, notifications, unread) and audio / video calls (who can, states, chat history).
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.js'
import { createApi, bindActor } from '../src/store/api/index.js'
import { buildSeed } from '../src/data/seed/index.js'
import * as S from '../src/state/selectors.js'
import * as C from '../src/domain/chat.js'
import { todayIso } from '../src/lib/dates.js'

const seed = buildSeed(todayIso())
let store, as, clock
beforeEach(() => {
  clock = Date.now()
  store = createStore({ initial: structuredClone(seed) })
  const api = createApi(store, { now: () => clock })
  as = (id) => bindActor(api, id)
})
const db = () => store.get()
const user = (id) => db().users.find((u) => u.id === id)
const convs = (id) => S.conversations(db(), user(id))
const dmOf = (id, ch) => convs(id).find((c) => c.channelId === ch)
const openDm = (a = 'u_rajiv', b = 'u_meera') => as(a).practice.openDm(b)
const call = (id) => db().calls.find((c) => c.id === id)
const lines = (ch) => db().chat.messages.filter((m) => m.channelId === ch)
const notesFor = (id, type) => db().notifications.filter((n) => n.userId === id && n.type === type)
const incoming = (id) => C.incomingCall(db(), user(id), clock)

describe('Direct messages', () => {
  test('one chat per pair; it appears for the other person once something is sent', () => {
    const id = openDm()
    assert.equal(id, openDm())
    assert.ok(dmOf('u_rajiv', id)); assert.equal(dmOf('u_meera', id), undefined)
    assert.equal(openDm('u_meera', 'u_rajiv'), id)
    assert.ok(dmOf('u_rajiv', id) && dmOf('u_meera', id), 'both opened it while it was empty')
    as('u_rajiv').practice.postChat(id, 'Can you check Sharma?')
    assert.equal(dmOf('u_meera', id).title, user('u_rajiv').name); assert.equal(dmOf('u_rajiv', id).title, user('u_meera').name)
    assert.equal(dmOf('u_meera', id).channel, 'direct'); assert.equal(dmOf('u_meera', id).messages[0].side, 'in')
    assert.equal(db().chat.channels.filter((c) => c.id === id).length, 1)
  })
  test('nobody else can read it, write in it or call in it, not even the Managing Partner', () => {
    const id = openDm('u_meera', 'u_karthik')
    as('u_meera').practice.postChat(id, 'Private words')
    for (const other of ['u_rajiv', 'u_arun', 'u_anitha']) {
      assert.equal(convs(other).some((c) => c.messages.some((m) => m.text === 'Private words')), false)
      assert.throws(() => as(other).practice.postChat(id, 'Hi'), /not a member/)
      assert.throws(() => as(other).practice.startCall(id, 'audio'), /not a member/)
    }
    const cid = as('u_meera').practice.startCall(id, 'audio')
    assert.equal(incoming('u_rajiv'), null)
    assert.throws(() => as('u_rajiv').practice.joinCall(cid), /not a member/)
    assert.throws(() => as('u_rajiv').practice.declineCall(cid), /not a member/)
    assert.equal(as('u_rajiv').practice.leaveCall(cid), false); assert.equal(call(cid).endedAt, null)
  })
  test('the words of a DM never reach the audit log or a third person', () => {
    const id = openDm('u_meera', 'u_karthik')
    as('u_meera').practice.postChat(id, 'Secret words for @Arun')
    assert.equal(JSON.stringify(db().audit).includes('Secret words'), false)
    const told = db().notifications.filter((n) => `${n.title} ${n.body}`.includes('Secret words'))
    assert.deepEqual(told.map((n) => n.userId), ['u_karthik'])
  })
  test('only active staff with chat, never yourself, a client or vendor support', () => {
    const support = db().users.find((u) => u.role === 'support')
    for (const bad of ['u_rajiv', 'c_vinod', support.id, 'nobody']) assert.throws(() => openDm('u_rajiv', bad), /active staff/)
    assert.throws(() => openDm('c_vinod', 'u_rajiv'), /cannot use team chat/)
    assert.ok(openDm('u_anitha', 'u_rajiv'), 'HR can use DMs')
    assert.equal(C.dmPeople(db(), user('u_rajiv')).some((u) => u.id === 'u_rajiv' || ['client', 'support'].includes(u.role)), false)
  })
  test('after someone leaves, the chat can be read but not used', () => {
    const id = openDm(); as('u_rajiv').practice.postChat(id, 'Hello')
    user('u_meera').active = false
    assert.equal(dmOf('u_rajiv', id).messages.length, 1)
    assert.throws(() => as('u_rajiv').practice.postChat(id, 'Still there?'), /can no longer use chat/)
    assert.throws(() => as('u_rajiv').practice.startCall(id, 'video'), /can no longer use chat/)
  })
  test('opening the chat clears the unread count and its notifications; PAN and Aadhaar are refused', () => {
    const id = openDm()
    as('u_rajiv').practice.postChat(id, 'One'); as('u_rajiv').practice.postChat(id, 'Two')
    assert.equal(dmOf('u_meera', id).unread, 2); assert.equal(dmOf('u_rajiv', id).unread, 0)
    assert.ok(notesFor('u_meera', 'dm').every((n) => !n.read && n.link === `/comms?c=team:${id}`))
    const log = db().audit.length
    as('u_meera').practice.seenChat(id)
    assert.equal(dmOf('u_meera', id).unread, 0); assert.ok(notesFor('u_meera', 'dm').every((n) => n.read)); assert.equal(db().audit.length, log)
    clock += 1000; as('u_rajiv').practice.postChat(id, 'Three'); assert.equal(dmOf('u_meera', id).unread, 1)
    assert.throws(() => as('u_arun').practice.seenChat(id), /not a member/)
    for (const text of ['ABCDE1234F', '2345 6789 0123', ' ']) assert.throws(() => as('u_rajiv').practice.postChat(id, text), /PAN|empty/)
  })
})

describe('Mentions in team channels', () => {
  test('only people who can open the channel are told; clients never are', () => {
    const tax = db().chat.channels.find((c) => c.id === 'ch_tax')
    assert.equal(tax.members.includes('u_deepa'), false)
    as('u_meera').practice.postChat('ch_tax', 'Hidden note @Deepa @Vinod @Arun')
    const told = db().notifications.filter((n) => n.body.includes('Hidden note')).map((n) => n.userId)
    assert.deepEqual(told, ['u_arun'])
  })
})

describe('Calls', () => {
  test('a direct call rings, is answered, and leaves its length in the chat', () => {
    const id = openDm(); const cid = as('u_rajiv').practice.startCall(id, 'video')
    assert.equal(incoming('u_meera').id, cid); assert.equal(incoming('u_rajiv'), null); assert.equal(incoming('u_arun'), null)
    clock += 5000
    assert.equal(as('u_meera').practice.joinCall(cid), 'video')
    assert.equal(incoming('u_meera'), null); assert.deepEqual(call(cid).in, ['u_rajiv', 'u_meera'])
    clock += 125000
    assert.equal(as('u_meera').practice.leaveCall(cid), true)
    assert.equal(call(cid).outcome, 'done'); assert.deepEqual(call(cid).in, [])
    assert.deepEqual(lines(id).map((m) => m.text), ['Video call, 2 min 5 sec'])
    assert.equal(as('u_rajiv').practice.leaveCall(cid), false, 'hanging up again does nothing'); assert.equal(lines(id).length, 1)
    assert.throws(() => as('u_meera').practice.joinCall(cid), /has ended/)
    assert.equal(notesFor('u_meera', 'dm').length, 0)
    assert.equal(dmOf('u_meera', id).messages[0].call.kind, 'video')
  })
  test('declined, cancelled, and not answered in time', () => {
    const id = openDm()
    const a = as('u_rajiv').practice.startCall(id, 'audio')
    assert.throws(() => as('u_rajiv').practice.declineCall(a), /no longer ringing/)
    as('u_meera').practice.declineCall(a)
    assert.equal(call(a).outcome, 'declined'); assert.equal(notesFor('u_meera', 'dm').length, 0)
    const b = as('u_rajiv').practice.startCall(id, 'audio')
    as('u_rajiv').practice.leaveCall(b)
    assert.equal(call(b).outcome, 'missed'); assert.match(notesFor('u_meera', 'dm')[0].title, /^Missed audio call from /)
    const c = as('u_rajiv').practice.startCall(id, 'audio')
    clock += C.RING_MS - 1; assert.ok(incoming('u_meera'))
    clock += 1; assert.equal(incoming('u_meera'), null)
    assert.throws(() => as('u_meera').practice.joinCall(c), /has ended/)
    as('u_rajiv').practice.leaveCall(c)
    assert.deepEqual(lines(id).map((m) => m.text), ['Audio call declined', 'Missed audio call', 'Missed audio call'])
  })
  test('a team call does not ring: members are told, join, and it ends when the last one leaves', () => {
    const cid = as('u_arun').practice.startCall('ch_tax', 'video')
    assert.equal(incoming('u_meera'), null)
    const told = notesFor('u_meera', 'call'); assert.equal(told.length, 1); assert.equal(told[0].link, '/comms?c=team:ch_tax')
    assert.equal(notesFor('u_deepa', 'call').length, 0); assert.equal(notesFor('u_arun', 'call').length, 0)
    assert.throws(() => as('u_deepa').practice.joinCall(cid), /not a member/)
    assert.throws(() => as('u_meera').practice.declineCall(cid), /no longer ringing/)
    assert.throws(() => as('u_meera').practice.startCall('ch_tax', 'audio'), /already going on/)
    as('u_meera').practice.joinCall(cid); as('u_rajiv').practice.joinCall(cid); as('u_rajiv').practice.joinCall(cid)
    assert.equal(call(cid).in.length, 3)
    clock += 60000
    as('u_arun').practice.leaveCall(cid); as('u_meera').practice.leaveCall(cid)
    assert.equal(call(cid).endedAt, null); assert.equal(C.liveCall(db(), 'ch_tax', clock).id, cid)
    as('u_rajiv').practice.leaveCall(cid)
    assert.equal(lines('ch_tax').at(-1).text, 'Video call, 1 min 0 sec'); assert.equal(C.liveCall(db(), 'ch_tax', clock), null)
    const alone = as('u_arun').practice.startCall('ch_tax', 'audio'); as('u_arun').practice.leaveCall(alone)
    assert.equal(lines('ch_tax').at(-1).text, 'Audio call ended. Nobody joined')
  })
  test('one call per person: starting or answering another one leaves the first', () => {
    const one = openDm('u_rajiv', 'u_meera'); const two = openDm('u_arun', 'u_rajiv')
    const a = as('u_rajiv').practice.startCall(one, 'audio'); as('u_meera').practice.joinCall(a)
    const b = as('u_arun').practice.startCall(two, 'audio')
    as('u_rajiv').practice.joinCall(b)
    assert.equal(call(a).outcome, 'done'); assert.deepEqual(call(b).in, ['u_arun', 'u_rajiv'])
    const c = as('u_arun').practice.startCall('ch_tax', 'video')
    assert.ok(call(b).endedAt); assert.deepEqual(call(c).in, ['u_arun'])
  })
  test('a call left behind by a closed browser never blocks the chat', () => {
    const id = openDm()
    const a = as('u_rajiv').practice.startCall(id, 'audio')
    const b = as('u_rajiv').practice.startCall(id, 'audio')
    assert.equal(call(a).outcome, 'missed'); assert.equal(call(b).endedAt, null)
    as('u_meera').practice.joinCall(b)
    clock += C.CALL_MAX_MS
    const c = as('u_meera').practice.startCall(id, 'video')
    assert.equal(call(b).outcome, 'lost'); assert.equal(call(c).endedAt, null)
    assert.ok(lines(id).some((m) => m.text === 'Audio call ended'), 'no made-up length')
  })
  test('calls need chat access and a known type; a failed start changes nothing', () => {
    const id = openDm(); const before = db().chat.messages.length
    for (const kind of ['', 'screen', 'constructor']) assert.throws(() => as('u_rajiv').practice.startCall(id, kind), /audio or a video/)
    assert.throws(() => as('c_vinod').practice.startCall('ch_general', 'audio'), /cannot use team chat/)
    assert.throws(() => as('u_rajiv').practice.startCall('nope', 'audio'), /not found/)
    assert.equal(db().chat.messages.length, before); assert.equal((db().calls || []).length, 0)
  })
  test('call length in words', () => {
    assert.deepEqual([400, 59000, 60000, 3780000, -5].map(C.callLength), ['0 sec', '59 sec', '1 min 0 sec', '1 h 3 min', '0 sec'])
  })
})

// ── Chat features ──
const file = (o = {}) => ({ id: 'f_12345678', name: 'invoice.pdf', type: 'application/pdf', size: 2000, ...o })
const voice = (o = {}) => ({ id: 'f_voice1234', type: 'audio/webm', size: 900, voice: true, secs: 4.4, ...o })
const clientMsgs = (eid = 'e_sharma') => db().communications.filter((m) => m.entityId === eid)
const clientConv = (id = 'u_rajiv', eid = 'e_sharma') => convs(id).find((c) => c.id === `portal:${eid}`)

describe('Client chat', () => {
  test('there is no WhatsApp list: each client has one chat, with its WhatsApp history', () => {
    assert.equal(convs('u_rajiv').some((c) => c.channel === 'whatsapp' || c.id.startsWith('whatsapp:')), false)
    for (const e of db().entities) {
      const old = clientMsgs(e.id).filter((m) => ['portal', 'whatsapp'].includes(m.channel) && m.template !== 'query_reply')
      if (old.length) assert.deepEqual(clientConv('u_rajiv', e.id).messages.map((m) => m.id).sort(), old.map((m) => m.id).sort(), e.id)
    }
    assert.ok(clientConv().messages.some((m) => m.via === 'WhatsApp'))
  })
  test('a client can open only their own chat; staff need access to the client', () => {
    const room = (id) => C.getRoom(db(), C.clientRoom(id))
    const open = (u, e) => C.canOpenChat(db(), user(u), room(e))
    assert.deepEqual([open('c_vinod', 'e_sharma'), open('c_vinod', 'e_bluepeak'), open('u_meera', 'e_sharma'), open('u_meera', 'e_zenith'), open('u_anitha', 'e_sharma')], [true, false, true, false, false])
    assert.equal(C.getRoom(db(), 'client_nobody'), null)
    for (const ch of ['ch_general', 'ch_tax']) assert.equal(C.canOpenChat(db(), user('c_vinod'), C.getRoom(db(), ch)), false)
    for (const [who, r] of [['c_vinod', 'client_e_bluepeak'], ['u_anitha', 'client_e_sharma'], ['u_meera', 'client_e_zenith']]) {
      assert.throws(() => as(who).practice.startCall(r, 'audio'), /not a member/); assert.throws(() => as(who).practice.seenChat(r), /not a member/)
    }
    assert.throws(() => as('u_rajiv').practice.postChat('client_e_sharma', 'Hi'), /from the client chat/)
    assert.throws(() => as('c_vinod').practice.postChat('ch_general', 'Hi'), /cannot use team chat/)
    assert.throws(() => as('u_rajiv').portal.message('Pretending to be the client'), /Only clients/)
  })
  test('files, voice and replies work both ways, and read ticks follow the other side', () => {
    clock += 1000
    as('c_vinod').portal.message('', { file: file() })
    const first = clientMsgs().at(-1)
    assert.equal(first.file.name, 'invoice.pdf'); assert.equal(db().notifications[0].body, 'invoice.pdf')
    clock += 1000
    as('u_meera').clients.sendMessage({ entityId: 'e_sharma', channel: 'portal', file: voice(), replyTo: first.id })
    const sent = clientMsgs().at(-1)
    assert.deepEqual([sent.replyTo, sent.file.voice, sent.file.secs], [first.id, true, 4])
    assert.equal(clientConv().awaiting, false, 'a voice message is a reply')
    const room = C.getRoom(db(), 'client_e_sharma')
    as('u_arun').practice.seenChat(room.id)
    assert.ok(C.readUpTo(db(), room, user('u_meera')) < sent.at, 'a colleague opening it does not count as the client reading it')
    as('c_vinod').practice.seenChat(room.id)
    assert.ok(C.readUpTo(db(), room, user('u_meera')) >= sent.at); assert.ok(C.readUpTo(db(), room, user('c_vinod')) >= first.at)
    assert.throws(() => as('u_meera').clients.sendMessage({ entityId: 'e_sharma', channel: 'email', subject: 'x', body: 'x', file: file() }), /only in the client chat/)
    const other = clientMsgs('e_kavya')[0].id
    assert.throws(() => as('c_vinod').portal.message('x', { replyTo: other }), /no longer available/)
    assert.throws(() => as('u_meera').clients.sendMessage({ entityId: 'e_sharma', channel: 'portal', body: 'x', replyTo: other }), /no longer available/)
  })
  test('staff call a client: it rings on the portal, and a finished call counts as a reply', () => {
    as('c_vinod').portal.message('Please call me')
    assert.equal(clientConv().awaiting, true)
    clock += 1000
    const cid = as('u_meera').practice.startCall('client_e_sharma', 'video')
    assert.equal(incoming('c_vinod').id, cid); for (const other of ['c_vivek', 'u_rajiv', 'u_arun']) assert.equal(incoming(other), null)
    assert.throws(() => as('c_vivek').practice.joinCall(cid), /not a member/)
    as('c_vinod').practice.joinCall(cid); as('u_arun').practice.joinCall(cid)
    clock += 30000
    as('u_meera').practice.leaveCall(cid); assert.equal(call(cid).endedAt, null, 'a colleague is still talking to the client')
    as('u_arun').practice.leaveCall(cid); assert.equal(call(cid).outcome, 'done')
    const line = clientMsgs().at(-1)
    assert.deepEqual([line.body, line.channel, line.direction], ['Video call, 30 sec', 'portal', 'out'])
    assert.equal(clientConv().awaiting, false)
  })
  test('our unanswered call is not a reply, and adds nothing to reply to', () => {
    as('c_vinod').portal.message('Please call me'); clock += 1000
    const waiting = () => clientConv().messages.filter((m) => m.waiting).length
    const before = waiting()
    as('u_meera').practice.leaveCall(as('u_meera').practice.startCall('client_e_sharma', 'audio'))
    assert.ok(before > 0); assert.equal(waiting(), before)
  })
  test('a client calls: the whole team rings, the first to answer takes it, and a missed call waits for us', () => {
    const team = db().engagements.find((g) => g.entityId === 'e_sharma' && g.status === 'active').team
    const cid = as('c_vinod').practice.startCall('client_e_sharma', 'audio')
    for (const id of [team.preparer, team.senior, team.manager]) assert.equal(incoming(id)?.id, cid, id)
    assert.equal(incoming('u_rajiv'), null); assert.equal(incoming('u_anitha'), null)
    as(team.senior).practice.declineCall(cid)
    assert.equal(call(cid).endedAt, null); assert.equal(incoming(team.senior), null); assert.ok(incoming(team.preparer))
    as(team.preparer).practice.joinCall(cid); assert.equal(incoming(team.manager), null)
    clock += 5000; as('c_vinod').practice.leaveCall(cid); assert.equal(call(cid).outcome, 'done')
    clock += 1000
    const missed = as('c_vinod').practice.startCall('client_e_sharma', 'video'); as('c_vinod').practice.leaveCall(missed)
    assert.equal(clientMsgs().at(-1).body, 'Missed video call'); assert.equal(clientConv().awaiting, true)
    assert.equal(notesFor(team.preparer, 'dm')[0].link, '/comms?c=portal:e_sharma')
    as('u_rajiv').clients.noReplyNeeded('e_sharma', 'portal'); assert.equal(clientConv().awaiting, false)
    const all = as('c_vinod').practice.startCall('client_e_sharma', 'audio')
    for (const id of call(all).ring) as(id).practice.declineCall(all)
    assert.equal(call(all).outcome, 'declined'); assert.equal(clientConv().awaiting, true)
  })
  test('if nobody on the team can take calls, the partners ring; a client without a portal login cannot be called', () => {
    for (const g of db().engagements.filter((x) => x.entityId === 'e_sharma')) g.status = 'ended'
    assert.deepEqual(C.ringList(db(), C.getRoom(db(), 'client_e_sharma'), user('c_vinod')), ['u_rajiv'])
    const none = db().entities.find((e) => !db().users.some((u) => u.role === 'client' && u.entityId === e.id))
    assert.throws(() => as('u_rajiv').practice.startCall(C.clientRoom(none.id), 'audio'), /not used the portal/)
  })
})

describe('Files, replies, deleting and groups', () => {
  test('unsafe or oversized files are refused, and only known details are kept', () => {
    const post = (f) => as('u_meera').practice.postChat('ch_tax', '', { file: f })
    const before = db().chat.messages.length
    for (const [f, why] of [[file({ name: 'run.exe' }), /not accepted/], [file({ name: 'page.html' }), /not accepted/], [file({ name: 'pic.svg' }), /not accepted/], [file({ name: 'eicar-test.pdf' }), /security check/],
      [file({ size: 11 * 1024 * 1024 }), /larger than 10 MB/], [file({ size: 0 }), /could not be read/], [file({ id: '../x' }), /could not be read/], [file({ name: ' ' }), /no name/],
      [voice({ type: 'text/html' }), /voice message/], [voice({ secs: 900 }), /voice message/]]) assert.throws(() => post(f), why)
    assert.throws(() => as('u_meera').practice.postChat('ch_tax', '  '), /empty/); assert.equal(db().chat.messages.length, before)
    post(file({ url: 'javascript:alert(1)', extra: 1 }))
    assert.deepEqual(Object.keys(db().chat.messages.at(-1).file).sort(), ['id', 'name', 'size', 'type'])
    assert.equal(C.messagePreview(db().chat.messages.at(-1)), 'invoice.pdf')
  })
  test('delete for everyone: your own staff messages only, and the previews go too', () => {
    const id = openDm(); const mid = as('u_rajiv').practice.postChat(id, 'Wrong chat, sorry', { file: file() })
    as('u_meera').practice.postChat(id, 'Which one?', { replyTo: mid })
    assert.throws(() => as('u_meera').practice.deleteChat(mid), /only your own/)
    assert.throws(() => as('u_arun').practice.deleteChat(mid), /not a member/)
    assert.equal(as('u_rajiv').practice.deleteChat(mid), 'f_12345678')
    assert.equal(JSON.stringify([db().chat, db().notifications, db().audit]).includes('Wrong chat'), false)
    const m = dmOf('u_meera', id).messages[0]; assert.deepEqual([m.deleted, m.text, m.file], [true, '', null]); assert.equal(C.messagePreview(m), 'Message deleted')
    assert.throws(() => as('u_rajiv').practice.deleteChat(mid), /cannot be deleted/)
    assert.throws(() => as('u_meera').practice.postChat(id, 'x', { replyTo: mid }), /no longer available/)
    as('u_rajiv').practice.leaveCall(as('u_rajiv').practice.startCall(id, 'audio'))
    assert.throws(() => as('u_rajiv').practice.deleteChat(lines(id).at(-1).id), /cannot be deleted/)
    as('u_meera').clients.sendMessage({ entityId: 'e_sharma', channel: 'portal', body: 'On record' })
    assert.throws(() => as('u_meera').practice.deleteChat(clientMsgs().at(-1).id), /Only messages in staff chat/)
  })
  test('a reply must quote a message from the same chat', () => {
    const a = openDm(); const b = openDm('u_rajiv', 'u_arun')
    const m = as('u_rajiv').practice.postChat(a, 'Private')
    assert.throws(() => as('u_rajiv').practice.postChat(b, 'x', { replyTo: m }), /no longer available/)
    as('u_meera').practice.postChat(a, 'ok', { replyTo: m }); assert.equal(lines(a).at(-1).replyTo, m)
  })
  test('groups: members only, staff only, unique names', () => {
    const id = as('u_meera').practice.createGroup({ name: '#GST November', members: ['u_arun', 'u_arun', 'u_meera'] })
    const g = db().chat.channels.find((c) => c.id === id)
    assert.deepEqual([g.name, g.members], ['GST November', ['u_meera', 'u_arun']])
    assert.ok(dmOf('u_arun', id)); assert.equal(dmOf('u_rajiv', id), undefined); assert.equal(notesFor('u_arun', 'dm').length, 1)
    for (const [g2, why] of [[{ name: 'gst november', members: ['u_arun'] }, /already exists/], [{ name: 'x', members: ['u_arun'] }, /group name/], [{ name: 'ABCDE1234F', members: ['u_arun'] }, /PAN/],
      [{ name: 'New one', members: ['c_vinod'] }, /active staff/], [{ name: 'New one', members: [] }, /active staff/], [{ name: 'New one', members: ['u_meera'] }, /active staff/]]) assert.throws(() => as('u_meera').practice.createGroup(g2), why)
    assert.throws(() => as('c_vinod').practice.createGroup({ name: 'Mine', members: ['u_meera'] }), /cannot use team chat/)
  })
  test('a group message is read only after everyone has opened the chat', () => {
    const id = as('u_meera').practice.createGroup({ name: 'Trio', members: ['u_arun', 'u_rajiv'] }); const room = C.getRoom(db(), id)
    as('u_meera').practice.postChat(id, 'Hello'); const at = lines(id)[0].at
    assert.deepEqual([dmOf('u_arun', id).unread, dmOf('u_meera', id).unread], [1, 0])
    as('u_arun').practice.seenChat(id); assert.ok(C.readUpTo(db(), room, user('u_meera')) < at)
    as('u_rajiv').practice.seenChat(id); assert.ok(C.readUpTo(db(), room, user('u_meera')) >= at)
  })
  test('the demo data does not start as unread', () => assert.ok(convs('u_rajiv').filter((c) => c.kind === 'team').every((c) => c.unread === 0)))
})
