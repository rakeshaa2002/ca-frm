// Communication Centre, Knowledge & Training Centre, Firm Memory, engagement letters, data deletion and licence
// (Practice OS 02 / 05 / 07 / 08).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import { letterBody } from '../../domain/practice.js'
import { RESPONSE_HOURS } from '../../domain/comms.js'
import { AGREEMENT_TYPES } from '../../domain/agreements.js'
import { QUERY_CATEGORIES, QUERY_STATUS, nextQueryNo, queryAssignees, queryNo, resolveBlock } from '../../domain/queries.js'
import { containsPii } from '../../domain/chatbot.js'
import { chatExtra } from './helpers.js'
import { CALL_KINDS, callOver, callText, canOpenChat, chatLink, chatPeople, dmId, dmOther, dmPeople, fileLabel, getRoom, isClientRoom, isDm, isLive, liveCall, messagePreview, ringList } from '../../domain/chat.js'
import { uid } from '../../lib/rng.js'
import { fyOf, nextFy, addDays, fmtDate } from '../../lib/dates.js'

export const QUERY_SLA_HOURS = RESPONSE_HOURS
export const fill = (body, vars) => String(body).replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`)

export function practiceApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')
  const slaDue = (priority) => { let t = now(); let h = QUERY_SLA_HOURS[priority] || 16; while (h > 0) { t += 3600000; const dt = new Date(t); if (dt.getDay() !== 0 && dt.getHours() >= 10 && dt.getHours() < 19) h-- } return t }
  // the client's preparer if they can open the query, otherwise a partner who can
  const preparerOf = (d, eid) => {
    const staff = queryAssignees(d, eid); const preparer = d.engagements.find((g) => g.entityId === eid && g.status === 'active')?.team?.preparer
    return (staff.find((s) => s.id === preparer) || staff.find((s) => s.role === 'partner') || staff[0])?.id || 'u_rajiv'
  }
  const assignee = (d, eid, id) => queryAssignees(d, eid).find((s) => s.id === id)?.id || fail('VALIDATION', 'Choose an active staff member who can see this client')
  const noPii = (text) => { if (containsPii(text)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in queries') }
  const linkFor = (d, eid) => d.portalLinks.find((l) => l.entityId === eid)?.token || 'secure link'
  const varsFor = (d, e, extra = {}) => ({ client: e.tradeName, contact: e.contacts?.[0]?.name?.split(' ')[0] || 'Sir/Madam', firm: d.firm.name, link: linkFor(d, e.id), month: new Date(today()).toLocaleString('en-IN', { month: 'long', year: 'numeric' }), ...extra })
  // a channel, DM or client chat this person can open; a DM also needs the other person to still be active
  const openChat = (d, u, channelId, { active = true } = {}) => {
    const ch = getRoom(d, channelId) || fail('NOT_FOUND', 'Chat not found')
    if (!isClientRoom(ch)) requirePerm(u, 'chat.use', 'use team chat')
    if (!canOpenChat(d, u, ch)) fail('FORBIDDEN', 'You are not a member of this chat')
    if (active && isDm(ch) && !dmPeople(d, u).some((x) => x.id === dmOther(ch, u.id))) fail('FORBIDDEN', 'This person can no longer use chat')
    return ch
  }
  const getCall = (d, id) => (d.calls || []).find((c) => c.id === id) || fail('NOT_FOUND', 'Call not found')
  // End a call and leave one line in its chat. `lost`: nobody ended it properly (the browser closed).
  const endCall = (d, c, { lost = false } = {}) => {
    c.outcome = c.answeredAt ? (lost ? 'lost' : 'done') : c.declined.length ? 'declined' : 'missed'
    c.endedAt = now(); c.in = []
    const room = getRoom(d, c.channelId); const caller = d.users.find((x) => x.id === c.by)
    const info = { kind: c.kind, outcome: c.outcome }
    if (isClientRoom(room)) Object.assign(comm(d, { entityId: room.entityId, channel: 'portal', direction: caller?.role === 'client' ? 'in' : 'out', from: c.by, body: callText(c) }), { call: info })
    else if (room) d.chat.messages.push({ id: uid('cm'), channelId: c.channelId, by: c.by, at: now(), text: callText(c), mentions: [], call: info })
    if (c.outcome === 'missed') for (const id of c.ring || []) if (!c.declined.includes(id) && d.users.find((x) => x.id === id)?.role !== 'client') notify(d, id, { type: 'dm', title: `${callText(c)} from ${caller?.name}`, body: '', link: chatLink(c.channelId) })
  }
  const dropOut = (d, c, userId) => {
    if (c.endedAt || !c.in.includes(userId)) return false
    c.in = c.in.filter((id) => id !== userId)
    if (callOver(d, c)) endCall(d, c)
    return true
  }
  // one call at a time per person
  const leaveOthers = (d, userId, keepId = null) => { for (const c of d.calls || []) if (c.id !== keepId) dropOut(d, c, userId) }
  const where = (d, c) => { const room = getRoom(d, c.channelId); return c.dm ? 'a direct chat' : c.client ? `the ${d.entities.find((e) => e.id === room?.entityId)?.tradeName} chat` : `#${room?.name}` }
  return {
    // ── Internal team chat and direct messages ──
    openDm(actorId, otherId) {
      return tx(actorId, 'chat.open_dm', (d, u) => {
        requirePerm(u, 'chat.use', 'use team chat')
        if (!dmPeople(d, u).some((x) => x.id === otherId)) fail('VALIDATION', 'Choose an active staff member')
        const id = dmId(u.id, otherId)
        d.chat ||= { channels: [], messages: [] }
        let ch = d.chat.channels.find((c) => c.id === id)
        if (!ch) { ch = { id, name: '', kind: 'dm', members: [u.id, otherId], openedBy: [] }; d.chat.channels.push(ch) }
        if (!ch.openedBy.includes(u.id)) ch.openedBy.push(u.id)
        return done(id, { summary: 'Direct chat opened' })
      })
    },
    createGroup(actorId, { name = '', members = [] } = {}) {
      return tx(actorId, 'chat.create_group', (d, u) => {
        requirePerm(u, 'chat.use', 'use team chat')
        const clean = name.trim().replace(/^#/, '').slice(0, 40)
        if (clean.length < 2) fail('VALIDATION', 'Add a group name')
        if (containsPii(clean)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in the group name')
        d.chat ||= { channels: [], messages: [] }
        if (d.chat.channels.some((c) => c.name?.toLowerCase() === clean.toLowerCase())) fail('DUPLICATE', 'A group with this name already exists')
        const others = [...new Set(members)].filter((id) => id !== u.id); const allowed = new Set(dmPeople(d, u).map((x) => x.id))
        if (!others.length || others.some((id) => !allowed.has(id))) fail('VALIDATION', 'Choose active staff members for the group')
        const id = uid('ch')
        d.chat.channels.push({ id, name: clean, kind: 'team', members: [u.id, ...others], createdBy: u.id })
        for (const x of others) notify(d, x, { type: 'dm', title: `${u.name} added you to #${clean}`, body: '', link: chatLink(id) })
        return done(id, { summary: `Chat group #${clean} created (${others.length + 1} people)` })
      })
    },
    // Read receipts and unread counts. Not audited: it would fill the log. Also clears this chat's notifications.
    seenChat(actorId, roomId) {
      const d0 = ctx.db(); const u0 = d0.users.find((x) => x.id === actorId)
      if (!canOpenChat(d0, u0, getRoom(d0, roomId))) fail('FORBIDDEN', 'You are not a member of this chat')
      return ctx.store.transact((d) => {
        d.chatReads ||= {}
        d.chatReads[roomId] = { ...d.chatReads[roomId], [actorId]: now() }
        const links = [chatLink(roomId), `/comms?tab=team&ch=${roomId}`]
        for (const n of d.notifications) if (n.userId === actorId && !n.read && links.includes(n.link)) n.read = true
      })
    },
    // Your own message in staff chat, for everyone in it. Client chats are the firm's record, so nothing there can be deleted.
    deleteChat(actorId, messageId) {
      return tx(actorId, 'chat.delete', (d, u) => {
        const m = (d.chat?.messages || []).find((x) => x.id === messageId) || fail('NOT_FOUND', 'Only messages in staff chat can be deleted')
        openChat(d, u, m.channelId, { active: false })
        if (m.by !== u.id) fail('FORBIDDEN', 'You can delete only your own messages')
        if (m.call || m.deleted) fail('INVALID_TRANSITION', 'This message cannot be deleted')
        // notifications carry a preview of the text, so clear those too
        const preview = messagePreview(m).slice(0, 100); const links = [chatLink(m.channelId), `/comms?tab=team&ch=${m.channelId}`]
        for (const n of d.notifications) if (links.includes(n.link) && n.body === preview) n.body = 'Message deleted'
        const fileId = m.file?.id || null
        Object.assign(m, { deleted: true, text: '', file: null, replyTo: null, mentions: [] })
        return done(fileId, { summary: 'Chat message deleted by its sender' })
      })
    },
    postChat(actorId, channelId, text = '', extra = {}) {
      return tx(actorId, 'chat.post', (d, u) => {
        const ch = openChat(d, u, channelId)
        if (isClientRoom(ch)) fail('VALIDATION', 'Client messages are sent from the client chat')
        const more = chatExtra(extra, (id) => d.chat.messages.some((m) => m.id === id && m.channelId === channelId && !m.deleted))
        if (!text?.trim() && !more.file) fail('VALIDATION', 'Message is empty')
        if (containsPii(text)) fail('VALIDATION', 'Do not paste PAN or Aadhaar numbers into chat. Refer to the client record instead')
        // only people who can open this chat can be mentioned, because the notification shows part of the message
        const people = isDm(ch) ? [] : chatPeople(d, ch)
        const mentions = [...text.matchAll(/@(\w+)/g)].map((m) => people.find((x) => x.name.toLowerCase().replace(/^ca\s+/, '').startsWith(m[1].toLowerCase()))?.id).filter(Boolean)
        const msg = { id: uid('cm'), channelId, by: u.id, at: now(), text: text.trim(), mentions, ...more }
        d.chat.messages.push(msg)
        for (const m of mentions) if (m !== u.id) notify(d, m, { type: 'mention', title: `${u.name} mentioned you in #${ch.name}`, body: text.slice(0, 100), link: `/comms?tab=team&ch=${channelId}` })
        if (isDm(ch)) notify(d, dmOther(ch, u.id), { type: 'dm', title: `Message from ${u.name}`, body: (msg.text || fileLabel(msg.file)).slice(0, 100), link: chatLink(ch.id) })
        return done(msg.id, { summary: isDm(ch) ? 'Direct message sent' : `Team chat message in #${ch.name}` }) // the text of a DM never goes into the audit log
      })
    },
    // ── Audio and video calls in staff and client chats (the sound and video themselves: lib/callRoom.js) ──
    startCall(actorId, channelId, kind) {
      return tx(actorId, 'call.start', (d, u) => {
        const ch = openChat(d, u, channelId)
        if (!Object.hasOwn(CALL_KINDS, kind)) fail('VALIDATION', 'Choose an audio or a video call')
        d.calls ||= []
        for (const c of d.calls) if (!c.endedAt && !isLive(c, now())) endCall(d, c, { lost: true })
        const live = liveCall(d, channelId, now())
        if (live?.in.some((id) => id !== u.id)) fail('CONFLICT', 'A call is already going on here. Join it instead')
        if (live) endCall(d, live, { lost: true }) // left over from this person's closed browser
        const ring = ringList(d, ch, u); const client = isClientRoom(ch)
        if (client && !ring.length) fail('VALIDATION', u.role === 'client' ? 'Nobody in your CA team can take calls right now. Please send a message' : 'This client has not used the portal yet. Send them a magic link first')
        leaveOthers(d, u.id)
        const c = { id: uid('call'), channelId, dm: isDm(ch), client, kind, by: u.id, startedAt: now(), answeredAt: null, endedAt: null, outcome: null, in: [u.id], ring, declined: [] }
        d.calls.unshift(c)
        if (d.calls.length > 200) d.calls.length = 200
        if (!c.dm && !client) for (const x of chatPeople(d, ch)) if (x.id !== u.id) notify(d, x.id, { type: 'call', title: `${CALL_KINDS[kind]} started in #${ch.name}`, body: `${u.name} started it. Open the channel to join`, link: chatLink(channelId) })
        return done(c.id, { summary: `${CALL_KINDS[kind]} started in ${where(d, c)}` })
      })
    },
    joinCall(actorId, id) {
      return tx(actorId, 'call.join', (d, u) => {
        const c = getCall(d, id)
        openChat(d, u, c.channelId)
        if (!isLive(c, now())) fail('INVALID_TRANSITION', 'This call has ended')
        leaveOthers(d, u.id, c.id)
        if (!c.in.includes(u.id)) c.in.push(u.id)
        if (u.id !== c.by && !c.answeredAt) c.answeredAt = now()
        return done(c.kind, { summary: `Joined a call in ${where(d, c)}` })
      })
    },
    declineCall(actorId, id) {
      return tx(actorId, 'call.decline', (d, u) => {
        const c = getCall(d, id)
        openChat(d, u, c.channelId, { active: false })
        if (!c.ring?.includes(u.id) || c.declined.includes(u.id) || c.answeredAt || c.endedAt) fail('INVALID_TRANSITION', 'This call is no longer ringing')
        c.declined.push(u.id)
        if (c.ring.every((id) => c.declined.includes(id))) endCall(d, c) // the others may still answer
        return done(true, { summary: 'Call declined' })
      })
    },
    // Leaving a call that has already ended does nothing, so closing the tab twice is safe.
    leaveCall(actorId, id) {
      return tx(actorId, 'call.leave', (d, u) => {
        const c = getCall(d, id)
        return done(dropOut(d, c, u.id), { summary: `Left a call in ${where(d, c)}` })
      })
    },
    // ── Client queries (tracked with SLA) ──
    // fromFirm: we are asking the client, so it starts as "Awaiting client"
    raiseQuery(actorId, entityId, { subject, body, priority = 'normal', channel = 'portal', category = 'Other', assigneeId = '', fromFirm = false }) {
      return tx(actorId, 'query.raise', (d, u) => {
        if (u.role === 'client') { if (u.entityId !== entityId) fail('FORBIDDEN', 'Clients raise queries only for their own business') } else { requirePerm(u, 'comms.view', 'log client queries'); requireEntity(d, u, entityId) }
        const client = u.role === 'client'; const ours = !client && !!fromFirm
        if (!subject?.trim()) fail('VALIDATION', 'Add a subject')
        if (!QUERY_CATEGORIES.includes(category)) fail('VALIDATION', 'Choose a category from the list')
        if (!client) noPii(`${subject} ${body || ''}`)
        const e = ent(d, entityId)
        d.queries ||= []
        const q = { id: uid('q'), no: nextQueryNo(d.queries), entityId, subject: subject.trim(), body: (body || '').trim(), category, priority: QUERY_SLA_HOURS[priority] ? priority : 'normal', channel: client || ours ? 'portal' : channel, raisedBy: u.id, raisedByClient: client, fromFirm: ours, assigneeId: !client && assigneeId ? assignee(d, entityId, assigneeId) : preparerOf(d, entityId), status: ours ? 'answered' : 'open', createdAt: now(), slaDueAt: slaDue(priority), replies: [] }
        d.queries.unshift(q)
        if (ours) comm(d, { entityId, channel: 'portal', from: u.id, body: `Question: ${q.subject}${q.body ? `. ${q.body}` : ''}`, template: 'query_reply' })
        if (q.assigneeId !== u.id) notify(d, q.assigneeId, { type: 'query', title: `${ours ? 'Question to client' : 'Client query'} — ${e.tradeName}`, body: q.subject, link: `/comms?c=query:${q.id}` })
        return done(q.id, { target: { type: 'query', id: q.id, label: q.subject }, entityId, summary: ours ? `Query ${queryNo(q)} sent to client: ${q.subject}` : `Query ${queryNo(q)} raised${client ? ' by client' : ''}: ${q.subject} (SLA ${QUERY_SLA_HOURS[q.priority]} business hours)` })
      })
    },
    replyQuery(actorId, id, { text, internal = false }) {
      return tx(actorId, internal ? 'query.note' : 'query.reply', (d, u) => {
        const q = (d.queries || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Query not found')
        if (u.role === 'client') { if (u.entityId !== q.entityId) fail('FORBIDDEN', 'Not your query'); if (internal) fail('FORBIDDEN', 'Clients cannot add internal notes') } else { requirePerm(u, 'comms.view', 'reply to queries'); requireEntity(d, u, q.entityId); noPii(text) }
        if (!text?.trim()) fail('VALIDATION', 'Reply is empty')
        if (u.role !== 'client' && !internal && q.status === 'closed') fail('INVALID_TRANSITION', 'Reopen this query before replying')
        q.replies.push({ by: u.id, at: now(), text: text.trim(), internal: !!internal, client: u.role === 'client' })
        if (u.role !== 'client' && !internal) { if (!q.firstResponseAt) q.firstResponseAt = now(); q.status = 'answered'; comm(d, { entityId: q.entityId, channel: 'portal', from: u.id, body: `Re: ${q.subject} — ${text.trim()}`, template: 'query_reply' }) }
        if (u.role === 'client') { q.status = 'open'; delete q.closedAt; notify(d, q.assigneeId, { type: 'query', title: `Client replied — ${q.subject}`, body: text.slice(0, 80), link: `/comms?c=query:${q.id}` }) }
        return done(true, { target: { type: 'query', id: q.id }, entityId: q.entityId, summary: `${internal ? 'Internal note on' : 'Reply to'} query “${q.subject}”` })
      })
    },
    setQuery(actorId, id, { status, assigneeId }) {
      return tx(actorId, 'query.update', (d, u) => {
        requirePerm(u, 'comms.view', 'manage queries')
        const q = (d.queries || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Query not found'); requireEntity(d, u, q.entityId)
        if (assigneeId) { q.assigneeId = assignee(d, q.entityId, assigneeId); if (q.assigneeId !== u.id) notify(d, q.assigneeId, { type: 'query', title: `Query assigned to you — ${q.subject}`, body: ent(d, q.entityId).tradeName, link: `/comms?c=query:${q.id}` }) }
        if (status) { if (!Object.hasOwn(QUERY_STATUS, status)) fail('VALIDATION', 'Unknown status'); const block = status === 'closed' && resolveBlock(q); if (block) fail('VALIDATION', block); q.status = status; if (status === 'closed') q.closedAt = now(); else delete q.closedAt }
        return done(true, { target: { type: 'query', id: q.id }, entityId: q.entityId, summary: `Query “${q.subject}” ${status ? `→ ${QUERY_STATUS[status][0]}` : ''}${assigneeId ? ` assigned to ${d.users.find((x) => x.id === assigneeId).name}` : ''}` })
      })
    },
    // ── Templates & scheduled messages ──
    saveTemplate(actorId, { id, name, category, channel, body }) {
      return tx(actorId, 'template.save', (d, u) => {
        requirePerm(u, 'comms.view', 'edit message templates')
        if (!name?.trim() || !body?.trim()) fail('VALIDATION', 'Name and body are required')
        if (/\b[A-Z]{5}\d{4}[A-Z]\b|\b\d{9,18}\b/.test(body)) fail('VALIDATION', 'Templates must not contain PAN or account numbers — use placeholders')
        d.msgTemplates ||= []
        let t = id && d.msgTemplates.find((x) => x.id === id)
        if (t) Object.assign(t, { name: name.trim(), category, channel, body: body.trim(), updatedBy: u.id, updatedAt: now(), version: (t.version || 1) + 1 })
        else { t = { id: uid('mt'), name: name.trim(), category: category || 'General', channel: channel || 'whatsapp', body: body.trim(), createdBy: u.id, version: 1, approved: channel !== 'whatsapp' }; d.msgTemplates.push(t) }
        return done(t.id, { summary: `Message template ${id ? 'updated' : 'created'}: ${t.name}${t.channel === 'whatsapp' && !t.approved ? ' (needs WhatsApp template approval)' : ''}` })
      })
    },
    scheduleMessage(actorId, { entityIds, templateId, channel, sendAt, vars = {} }) {
      return tx(actorId, 'message.schedule', (d, u) => {
        requirePerm(u, 'comms.view', 'schedule messages')
        const t = (d.msgTemplates || []).find((x) => x.id === templateId) || fail('VALIDATION', 'Choose a template')
        if (!entityIds?.length) fail('VALIDATION', 'Choose at least one client')
        for (const eid of entityIds) requireEntity(d, u, eid)
        if (!(sendAt > now() - 60000)) fail('VALIDATION', 'Choose a future time')
        const s = { id: uid('sm'), entityIds, templateId, channel: channel || t.channel, sendAt, vars, status: 'scheduled', createdBy: u.id, createdAt: now() }
        d.scheduledMsgs ||= []; d.scheduledMsgs.unshift(s)
        return done(s.id, { summary: `Scheduled “${t.name}” to ${entityIds.length} client(s) on ${new Date(sendAt).toLocaleString('en-IN')}` })
      })
    },
    cancelScheduled(actorId, id) {
      return tx(actorId, 'message.cancel', (d, u) => {
        requirePerm(u, 'comms.view', 'cancel scheduled messages')
        const s = (d.scheduledMsgs || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Not found')
        if (s.status !== 'scheduled') fail('INVALID_TRANSITION', 'Already sent or cancelled')
        s.status = 'cancelled'; s.cancelledBy = u.id
        return done(true, { summary: 'Scheduled message cancelled' })
      })
    },
    // Background job (every minute with the nudge engine): send due messages, honouring WhatsApp consent.
    runScheduled() {
      return tx('system', 'message.run_scheduled', (d) => {
        let sent = 0, fallback = 0
        for (const s of (d.scheduledMsgs || []).filter((x) => x.status === 'scheduled' && x.sendAt <= now())) {
          const t = (d.msgTemplates || []).find((x) => x.id === s.templateId); if (!t) { s.status = 'failed'; continue }
          for (const eid of s.entityIds) {
            const e = d.entities.find((x) => x.id === eid); if (!e) continue
            const wa = s.channel === 'whatsapp' && e.contacts?.[0]?.whatsappConsent?.given
            if (s.channel === 'whatsapp' && !wa) fallback++
            comm(d, { entityId: eid, channel: wa || s.channel !== 'whatsapp' ? s.channel : 'email', from: 'system', subject: t.name, body: fill(t.body, varsFor(d, e, s.vars)), template: t.id, auto: true, status: 'delivered' })
            sent++
          }
          s.status = 'sent'; s.sentAt = now()
        }
        return done({ sent, fallback }, { summary: `Scheduled messages: ${sent} sent${fallback ? `, ${fallback} via email (no WhatsApp consent)` : ''}` })
      })
    },
    // ── Knowledge base & firm memory ──
    saveArticle(actorId, { id, title, category, body, tags = [] }) {
      return tx(actorId, 'knowledge.save', (d, u) => {
        requirePerm(u, 'knowledge.manage', 'edit the knowledge base')
        if (!title?.trim() || !body?.trim()) fail('VALIDATION', 'Title and content are required')
        d.knowledge ||= []
        let a = id && d.knowledge.find((x) => x.id === id)
        if (a) { a.history = [...(a.history || []), { version: a.version, at: a.updatedAt, by: a.updatedBy, body: a.body }].slice(-5); Object.assign(a, { title: title.trim(), category, body: body.trim(), tags, version: a.version + 1, updatedBy: u.id, updatedAt: now() }) }
        else { a = { id: uid('kb'), title: title.trim(), category: category || 'SOP', body: body.trim(), tags, version: 1, owner: u.id, updatedBy: u.id, updatedAt: now(), reads: [] }; d.knowledge.push(a) }
        return done(a.id, { summary: `Knowledge article ${id ? `updated to v${a.version}` : 'published'}: ${a.title}` })
      })
    },
    markRead(actorId, articleId) {
      return tx(actorId, 'knowledge.read', (d, u) => {
        const a = (d.knowledge || []).find((x) => x.id === articleId) || fail('NOT_FOUND', 'Article not found')
        if (!a.reads.some((r) => r.userId === u.id && r.version === a.version)) a.reads.push({ userId: u.id, version: a.version, at: now() })
        return done(true, { summary: `Read & understood: ${a.title} v${a.version}` })
      })
    },
    addClientNote(actorId, entityId, { kind = 'fact', text, pinned = false }) {
      return tx(actorId, 'memory.note', (d, u) => {
        requirePerm(u, 'clients.view', 'add client notes'); requireEntity(d, u, entityId)
        if (!text?.trim()) fail('VALIDATION', 'Note is empty')
        if (/\b[A-Z]{5}\d{4}[A-Z]\b/.test(text)) fail('VALIDATION', 'Keep PAN and IDs in the client master, not in notes')
        if (!['fact', 'preference', 'history', 'risk', 'handover'].includes(kind)) fail('VALIDATION', 'Unknown note type')
        const n = { id: uid('cn'), entityId, kind, text: text.trim(), by: u.id, at: now(), pinned: !!pinned }
        d.clientNotes ||= []; d.clientNotes.unshift(n)
        return done(n.id, { entityId, summary: `Firm memory (${kind}) added for ${ent(d, entityId).tradeName}` })
      })
    },
    togglePin(actorId, noteId) {
      return tx(actorId, 'memory.pin', (d, u) => {
        const n = (d.clientNotes || []).find((x) => x.id === noteId) || fail('NOT_FOUND', 'Note not found'); requireEntity(d, u, n.entityId)
        n.pinned = !n.pinned
        return done(n.pinned, { entityId: n.entityId, summary: `Note ${n.pinned ? 'pinned' : 'unpinned'}` })
      })
    },
    // ── Engagement letters ──
    // for this financial year, or the next one (renewal)
    generateLetter(actorId, entityId, { fy: label = '' } = {}) {
      return tx(actorId, 'letter.generate', (d, u) => {
        requirePerm(u, 'clients.manage', 'issue engagement letters'); requireEntity(d, u, entityId)
        const e = ent(d, entityId); const cur = fyOf(today())
        const fy = [cur, nextFy(cur)].find((f) => f.label === (label || cur.label)) || fail('VALIDATION', 'Letters can be drafted for this financial year or the next one')
        const gs = d.engagements.filter((g) => g.entityId === entityId && g.status === 'active')
        if (!gs.length) fail('VALIDATION', 'No active services to cover')
        d.engagementLetters ||= []
        const prev = d.engagementLetters.filter((l) => l.entityId === entityId && l.fy === fy.label && l.status !== 'superseded')
        if (prev.some((l) => l.status === 'accepted')) fail('CONFLICT', `${fy.label} letter already accepted — add an addendum instead`)
        for (const p of prev) p.status = 'superseded'
        const body = letterBody(d, e, gs, fy)
        const l = { id: uid('el'), entityId, fy: fy.label, version: prev.length + 1, engagementIds: gs.map((g) => g.id), sections: body.sections, total: body.total, status: 'draft', createdBy: u.id, createdAt: now() }
        l.version = d.engagementLetters.filter((x) => x.entityId === entityId && x.fy === fy.label).length + 1
        d.engagementLetters.unshift(l)
        return done(l.id, { target: { type: 'letter', id: l.id }, entityId, summary: `Engagement letter ${fy.label} v${l.version} drafted for ${e.tradeName} — ₹${body.total.toLocaleString('en-IN')} estimated annual fee` })
      })
    },
    sendLetter(actorId, letterId) {
      return tx(actorId, 'letter.send', (d, u) => {
        requirePerm(u, 'clients.manage', 'send engagement letters')
        const l = (d.engagementLetters || []).find((x) => x.id === letterId) || fail('NOT_FOUND', 'Letter not found'); requireEntity(d, u, l.entityId)
        if (l.status !== 'draft') fail('INVALID_TRANSITION', 'Only drafts can be sent')
        l.status = 'sent'; l.sentAt = now(); l.sentBy = u.id
        const e = ent(d, l.entityId)
        comm(d, { entityId: e.id, channel: 'portal', from: u.id, body: `Engagement letter for ${l.fy} is ready for your acceptance in the portal (OTP e-acceptance).`, template: 'engagement_letter', auto: true })
        return done(true, { target: { type: 'letter', id: l.id }, entityId: e.id, summary: `Engagement letter ${l.fy} sent to ${e.tradeName} for OTP acceptance` })
      })
    },
    // ── Other agreements (retainers, NDAs…): add, change, or renew one ──
    saveAgreement(actorId, id, { entityId, name, type, start, end = null, signedOn = null, docId = null, renewsId = null }) {
      return tx(actorId, id ? 'agreement.update' : 'agreement.create', (d, u) => {
        requirePerm(u, 'clients.manage', 'manage agreements')
        d.agreements ||= []
        const old = id ? d.agreements.find((x) => x.id === id) || fail('NOT_FOUND', 'Agreement not found') : null
        const eid = old ? old.entityId : entityId
        requireEntity(d, u, eid)
        const e = ent(d, eid)
        const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
        if (!name?.trim()) fail('VALIDATION', 'Add the agreement name')
        if (containsPii(name)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in the agreement name')
        if (!AGREEMENT_TYPES.includes(type)) fail('VALIDATION', 'Choose the agreement type')
        if (!isDate(start)) fail('VALIDATION', 'Add the start date')
        if (end && !isDate(end)) fail('VALIDATION', 'Check the end date')
        if (end && end < start) fail('VALIDATION', 'The end date is before the start date')
        if (signedOn && !isDate(signedOn)) fail('VALIDATION', 'Check the signed date')
        if (signedOn && signedOn > today()) fail('VALIDATION', 'The signed date cannot be in the future')
        if (docId && !d.documents.some((x) => x.id === docId && x.entityId === eid)) fail('VALIDATION', 'Choose a file that belongs to this client')
        const values = { name: name.trim(), type, start, end: end || null, signedOn: signedOn || null, docId: docId || null }
        if (old) {
          const next = d.agreements.find((x) => x.renewsId === old.id)
          if (next && !values.signedOn) fail('VALIDATION', 'This agreement has been renewed, so its signed date must stay')
          const prev = d.agreements.find((x) => x.id === old.renewsId)
          if (next && (!values.end || values.end >= next.start)) fail('VALIDATION', `This agreement has been renewed from ${fmtDate(next.start)}. It must end before that`)
          if (prev && values.start <= prev.end) fail('VALIDATION', `The earlier agreement ends on ${fmtDate(prev.end)}. This one must start after that`)
          const before = Object.fromEntries(Object.keys(values).map((k) => [k, old[k]]))
          if (values.end !== old.end) old.noRenewal = false // a new end date needs a new decision
          Object.assign(old, values, { updatedBy: u.id, updatedAt: now() })
          return done(old.id, { target: { type: 'agreement', id: old.id, label: old.name }, entityId: eid, before, after: values, summary: `Agreement updated for ${e.tradeName}: ${old.name}` })
        }
        if (renewsId) {
          const prev = d.agreements.find((x) => x.id === renewsId && x.entityId === eid) || fail('NOT_FOUND', 'The agreement to renew was not found')
          if (!prev.signedOn || !prev.end) fail('INVALID_TRANSITION', 'Only a signed agreement with an end date can be renewed')
          if (d.agreements.some((x) => x.renewsId === prev.id)) fail('CONFLICT', 'This agreement already has a renewal')
          if (start <= prev.end) fail('VALIDATION', `The renewal must start after ${fmtDate(prev.end)}`)
          prev.noRenewal = false
        }
        const a = { id: uid('ag'), entityId: eid, ...values, renewsId: renewsId || null, noRenewal: false, createdBy: u.id, createdAt: now() }
        d.agreements.unshift(a)
        return done(a.id, { target: { type: 'agreement', id: a.id, label: a.name }, entityId: eid, after: values, summary: `Agreement ${renewsId ? 'renewed' : 'added'} for ${e.tradeName}: ${a.name}` })
      })
    },
    // It will simply end: stop asking for a renewal.
    skipRenewal(actorId, id) {
      return tx(actorId, 'agreement.no_renewal', (d, u) => {
        requirePerm(u, 'clients.manage', 'manage agreements')
        const a = (d.agreements || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Agreement not found'); requireEntity(d, u, a.entityId)
        if (d.agreements.some((x) => x.renewsId === a.id)) fail('CONFLICT', 'This agreement already has a renewal')
        a.noRenewal = true
        return done(true, { target: { type: 'agreement', id: a.id, label: a.name }, entityId: a.entityId, summary: `Agreement will not be renewed: ${a.name}` })
      })
    },
    // Only one that was never signed, e.g. added by mistake. Signed agreements stay on record.
    removeAgreement(actorId, id) {
      return tx(actorId, 'agreement.remove', (d, u) => {
        requirePerm(u, 'clients.manage', 'manage agreements')
        const a = (d.agreements || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Agreement not found'); requireEntity(d, u, a.entityId)
        if (a.signedOn) fail('INVALID_TRANSITION', 'A signed agreement stays on record. Change its end date instead')
        if (d.agreements.some((x) => x.renewsId === a.id)) fail('CONFLICT', 'This agreement has a renewal')
        d.agreements = d.agreements.filter((x) => x.id !== id)
        return done(true, { target: { type: 'agreement', id, label: a.name }, entityId: a.entityId, before: { name: a.name, type: a.type, start: a.start, end: a.end }, summary: `Unsigned agreement removed: ${a.name}` })
      })
    },
    // ── Data deletion (client offboarding) — two-person rule, retention aware ──
    requestDeletion(actorId, entityId, { reason }) {
      return tx(actorId, 'data.delete_request', (d, u) => {
        requirePerm(u, 'data.delete', 'request data deletion'); requireEntity(d, u, entityId)
        if (!reason?.trim()) fail('VALIDATION', 'Record the reason (client request reference)')
        const e = ent(d, entityId)
        if (d.engagements.some((g) => g.entityId === entityId && g.status === 'active')) fail('VALIDATION', 'End all active engagements first')
        d.deletionRequests ||= []
        if (d.deletionRequests.some((r) => r.entityId === entityId && r.status === 'pending')) fail('DUPLICATE', 'A request is already pending')
        const lastRecord = Math.max(0, ...d.documents.filter((x) => x.entityId === entityId).map((x) => x.versions.at(-1).at), ...d.books.journals.filter((j) => j.entityId === entityId).map((j) => j.postedAt || 0))
        const retainUntil = lastRecord ? addDays(new Date(lastRecord).toISOString().slice(0, 10), 365 * 8) : today()
        const r = { id: uid('dr'), entityId, entityName: e.tradeName, reason: reason.trim(), requestedBy: u.id, requestedAt: now(), retainUntil, status: 'pending' }
        d.deletionRequests.unshift(r)
        return done(r.id, { target: { type: 'client', id: entityId }, entityId, summary: `Deletion requested for ${e.tradeName}: ${reason.trim()} (statutory retention until ${retainUntil})` })
      })
    },
    decideDeletion(actorId, id, approve) {
      return tx(actorId, approve ? 'data.delete_approve' : 'data.delete_reject', (d, u) => {
        requirePerm(u, 'data.delete', 'approve data deletion')
        if (u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can approve deletion')
        const r = (d.deletionRequests || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Request not found')
        if (r.status !== 'pending') fail('INVALID_TRANSITION', 'Already decided')
        if (r.requestedBy === u.id) fail('MAKER_CHECKER', 'A different person must approve the deletion')
        r.decidedBy = u.id; r.decidedAt = now()
        if (!approve) { r.status = 'rejected'; return done('rejected', { entityId: r.entityId, summary: `Deletion request for ${r.entityName} rejected` }) }
        const e = ent(d, r.entityId)
        // Personal data is erased now; financial records are retained (restricted) until the statutory period ends.
        for (const c of e.contacts || []) Object.assign(c, { name: 'Erased contact', phone: '', email: '', whatsappConsent: { given: false, at: null, optedOutAt: now() } })
        e.vault = []; d.portalLinks = d.portalLinks.filter((l) => l.entityId !== e.id)
        d.clientNotes = (d.clientNotes || []).filter((n) => n.entityId !== e.id)
        e.status = 'offboarded'; e.restricted = true
        r.status = r.retainUntil > today() ? 'erased_pii_retained_records' : 'purged'
        return done(r.status, { target: { type: 'client', id: e.id }, entityId: e.id, summary: `Client data deletion approved for ${r.entityName}: contacts, credentials, portal links and notes erased; financial records restricted until ${r.retainUntil}` })
      })
    },
    // ── Licence ──
    updateLicence(actorId, { seats, modules }) {
      return tx(actorId, 'licence.update', (d, u) => {
        requirePerm(u, 'licence.manage', 'change the licence')
        const active = d.users.filter((x) => !['client', 'support'].includes(x.role) && x.active !== false).length
        const s = Number(seats ?? d.licence.seats)
        if (!(s >= active)) fail('VALIDATION', `Cannot reduce seats below the ${active} active staff users`)
        const before = { seats: d.licence.seats, modules: [...d.licence.modules] }
        d.licence.seats = s; if (modules) d.licence.modules = modules
        return done(true, { summary: `Licence updated: ${s} seats, ${d.licence.modules.length} modules`, before, after: { seats: s, modules: d.licence.modules } })
      })
    },
  }
}
