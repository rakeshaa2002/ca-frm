// In-app chat: who can open a chat, attachments, read receipts, and the state of audio and video calls. Pure rules.
// A "room" is a team channel or DM (db.chat.channels), or one client's chat ("client_<entityId>", messages in
// db.communications). Client users can open only their own client room.
import { can, visibleEntityIds } from './rbac.js'
import { checkUpload, scanVerdict } from './documents.js'

export const RING_MS = 45000 // an unanswered direct or client call stops ringing after this
export const CALL_MAX_MS = 8 * 3600000 // a call left open by a closed or crashed browser stops counting as live
export const CALL_KINDS = { audio: 'Audio call', video: 'Video call' }
export const FILE_MAX_MB = 10
export const VOICE_MAX_SEC = 120

export const isDm = (ch) => ch?.kind === 'dm'
export const isClientRoom = (ch) => ch?.kind === 'client'
export const dmId = (a, b) => `dm_${[a, b].sort().join('_')}` // one DM per pair of people
export const dmOther = (ch, userId) => ch.members.find((id) => id !== userId)
export const clientRoom = (entityId) => `client_${entityId}`
export function getRoom(db, id = '') {
  if (!id.startsWith('client_')) return (db.chat?.channels || []).find((c) => c.id === id) || null
  const entityId = id.slice(7)
  return db.entities.some((e) => e.id === entityId) ? { id, kind: 'client', entityId, members: null } : null
}
export const chatLink = (roomId) => (roomId.startsWith('client_') ? `/comms?c=portal:${roomId.slice(7)}` : `/comms?c=team:${roomId}`)

export function canOpenChat(db, user, room) {
  if (!user || !room) return false
  if (isClientRoom(room)) return user.role === 'client' ? can(user, 'portal.use') && user.entityId === room.entityId : can(user, 'comms.view') && visibleEntityIds(db, user).has(room.entityId)
  return can(user, 'chat.use') && (!room.members || room.members.includes(user.id)) && (!room.entityId || visibleEntityIds(db, user).has(room.entityId))
}
export const chatPeople = (db, room) => db.users.filter((u) => canOpenChat(db, u, room))
export const dmPeople = (db, user) => db.users.filter((u) => u.id !== user.id && can(u, 'chat.use')).sort((a, b) => a.name.localeCompare(b.name))
export function roomTitle(db, room, user) {
  if (isDm(room)) return db.users.find((u) => u.id === dmOther(room, user.id))?.name || '—'
  if (isClientRoom(room)) return user.role === 'client' ? db.firm.shortName || db.firm.name : db.entities.find((e) => e.id === room.entityId)?.tradeName || '—'
  return `#${room.name}`
}

// ── Attachments: the file itself is in the browser's file storage (lib/chatFiles.js); the message keeps these details ──
export function checkChatFile(f) {
  if (!f || !/^[\w-]{8,64}$/.test(f.id || '') || !(f.size > 0)) return 'The file could not be read'
  if (f.size > FILE_MAX_MB * 1024 * 1024) return `The file is larger than ${FILE_MAX_MB} MB`
  if (f.voice) return /^audio\//.test(f.type || '') && f.secs >= 0 && f.secs <= VOICE_MAX_SEC + 2 ? '' : 'The voice message could not be read'
  if (!f.name?.trim()) return 'The file has no name'
  const check = checkUpload(f)
  if (!check.ok) return check.reason
  return scanVerdict(f.name) === 'clean' ? '' : 'This file did not pass the security check'
}
export const isImage = (f) => !f?.voice && /\.(jpe?g|png|webp)$/i.test(f?.name || '')
export const fileLabel = (f) => (f.voice ? 'Voice message' : isImage(f) ? 'Photo' : f.name)
export const messagePreview = (m) => (m.deleted ? 'Message deleted' : m.text || m.body || (m.file ? fileLabel(m.file) : ''))

// ── Read receipts: db.chatReads[roomId][userId] = when that person last had the chat open ──
// Messages up to this time have been read: by the other side (DM, client chat) or by everyone in the group.
export function readUpTo(db, room, user) {
  const reads = db.chatReads?.[room.id] || {}
  const roleOf = (id) => db.users.find((u) => u.id === id)?.role
  if (isClientRoom(room)) return Math.max(0, ...Object.entries(reads).filter(([id]) => (roleOf(id) === 'client') !== (user.role === 'client')).map(([, at]) => at))
  const others = chatPeople(db, room).filter((u) => u.id !== user.id)
  return others.length ? Math.min(...others.map((u) => reads[u.id] || 0)) : 0
}
// In a chat this person has never opened, only DMs and messages newer than the demo data count as unread.
export const lastSeen = (db, room, user) => db.chatReads?.[room.id]?.[user.id] ?? (isDm(room) ? 0 : db.meta?.createdAt || 0)

// ── Calls ──
// call = { id, channelId (room), dm, client, kind, by, startedAt, answeredAt, endedAt, outcome, in, ring, declined }
export const callRings = (call) => !!(call.dm || call.client) // a group call shows "Join call" instead
export const isLive = (call, now) => !call.endedAt && now - call.startedAt < (callRings(call) && !call.answeredAt ? RING_MS : CALL_MAX_MS)
export const liveCall = (db, roomId, now) => (db.calls || []).find((c) => c.channelId === roomId && isLive(c, now)) || null
export function incomingCall(db, user, now) {
  return (db.calls || []).find((c) => c.ring?.includes(user.id) && !c.answeredAt && !c.in.includes(user.id) && !c.declined.includes(user.id) && isLive(c, now) && canOpenChat(db, user, getRoom(db, c.channelId))) || null
}
// Whose screen rings. A client's call rings the team working for them, or the partners if nobody on it can take calls.
export function ringList(db, room, user) {
  if (isDm(room)) return chatPeople(db, room).filter((u) => u.id !== user.id).map((u) => u.id)
  if (!isClientRoom(room)) return []
  const people = chatPeople(db, room)
  if (user.role !== 'client') return people.filter((u) => u.role === 'client').map((u) => u.id)
  const team = new Set(db.engagements.filter((g) => g.entityId === room.entityId && g.status === 'active').flatMap((g) => [g.team?.preparer, g.team?.senior, g.team?.manager]))
  const staff = people.filter((u) => u.role !== 'client')
  const onTeam = staff.filter((u) => team.has(u.id))
  return (onTeam.length ? onTeam : staff.filter((u) => u.role === 'partner')).map((u) => u.id)
}
// After someone leaves: a direct call ends, a client call ends when one side has gone, and a group call ends when empty.
export function callOver(db, call) {
  if (call.dm || !call.in.length) return true
  if (!call.client) return false
  const clients = call.in.filter((id) => db.users.find((u) => u.id === id)?.role === 'client').length
  return !clients || clients === call.in.length
}

export function callLength(ms) {
  const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60)
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} sec` : `${s} sec`
}
// the line a finished call leaves in its chat
export function callText(call) {
  const name = CALL_KINDS[call.kind]
  if (call.outcome === 'done') return `${name}, ${callLength(call.endedAt - call.answeredAt)}`
  if (call.outcome === 'declined') return `${name} declined`
  if (call.outcome === 'missed') return callRings(call) ? `Missed ${name.toLowerCase()}` : `${name} ended. Nobody joined`
  return `${name} ended` // the browser closed, so the length is not known
}
