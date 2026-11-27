// Communication Centre, Knowledge & Training Centre, Firm Memory, engagement letters, data deletion and licence
// (Practice OS 02 / 05 / 07 / 08).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import { letterBody } from '../../domain/practice.js'
import { uid } from '../../lib/rng.js'
import { fyOf, addDays } from '../../lib/dates.js'

export const QUERY_SLA_HOURS = { high: 4, normal: 16, low: 40 } // business hours
export const fill = (body, vars) => String(body).replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`)

export function practiceApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')
  const slaDue = (priority) => { let t = now(); let h = QUERY_SLA_HOURS[priority] || 16; while (h > 0) { t += 3600000; const dt = new Date(t); if (dt.getDay() !== 0 && dt.getHours() >= 10 && dt.getHours() < 19) h-- } return t }
  const preparerOf = (d, eid) => d.engagements.find((g) => g.entityId === eid && g.status === 'active')?.team?.preparer || 'u_rajiv'
  const linkFor = (d, eid) => d.portalLinks.find((l) => l.entityId === eid)?.token || 'secure link'
  const varsFor = (d, e, extra = {}) => ({ client: e.tradeName, contact: e.contacts?.[0]?.name?.split(' ')[0] || 'Sir/Madam', firm: d.firm.name, link: linkFor(d, e.id), month: new Date(today()).toLocaleString('en-IN', { month: 'long', year: 'numeric' }), ...extra })
  return {
    // ── Internal team chat ──
    postChat(actorId, channelId, text) {
      return tx(actorId, 'chat.post', (d, u) => {
        requirePerm(u, 'chat.use', 'use team chat')
        const ch = (d.chat?.channels || []).find((c) => c.id === channelId) || fail('NOT_FOUND', 'Channel not found')
        if (ch.entityId) requireEntity(d, u, ch.entityId)
        if (ch.members && !ch.members.includes(u.id)) fail('FORBIDDEN', 'You are not a member of this channel')
        if (!text?.trim()) fail('VALIDATION', 'Message is empty')
        if (/\b[A-Z]{5}\d{4}[A-Z]\b/.test(text)) fail('VALIDATION', 'Do not paste PAN numbers into chat — refer to the client record instead')
        const mentions = [...text.matchAll(/@(\w+)/g)].map((m) => d.users.find((x) => x.name.toLowerCase().replace(/^ca\s+/, '').startsWith(m[1].toLowerCase()))?.id).filter(Boolean)
        const msg = { id: uid('cm'), channelId, by: u.id, at: now(), text: text.trim(), mentions }
        d.chat.messages.push(msg)
        for (const m of mentions) if (m !== u.id) notify(d, m, { type: 'mention', title: `${u.name} mentioned you in #${ch.name}`, body: text.slice(0, 100), link: `/comms?tab=team&ch=${channelId}` })
        return done(msg.id, { summary: `Team chat message in #${ch.name}` })
      })
    },
    // ── Client queries (tracked with SLA) ──
    raiseQuery(actorId, entityId, { subject, body, priority = 'normal', channel = 'portal' }) {
      return tx(actorId, 'query.raise', (d, u) => {
        if (u.role === 'client') { if (u.entityId !== entityId) fail('FORBIDDEN', 'Clients raise queries only for their own business') } else { requirePerm(u, 'comms.view', 'log client queries'); requireEntity(d, u, entityId) }
        if (!subject?.trim()) fail('VALIDATION', 'Add a subject')
        const e = ent(d, entityId)
        const q = { id: uid('q'), entityId, subject: subject.trim(), body: (body || '').trim(), priority: QUERY_SLA_HOURS[priority] ? priority : 'normal', channel, raisedBy: u.id, raisedByClient: u.role === 'client', assigneeId: preparerOf(d, entityId), status: 'open', createdAt: now(), slaDueAt: slaDue(priority), replies: [] }
        d.queries ||= []; d.queries.unshift(q)
        notify(d, q.assigneeId, { type: 'query', title: `Client query — ${e.tradeName}`, body: q.subject, link: `/comms?tab=queries&q=${q.id}` })
        return done(q.id, { target: { type: 'query', id: q.id, label: q.subject }, entityId, summary: `Query raised${u.role === 'client' ? ' by client' : ''}: ${q.subject} (SLA ${QUERY_SLA_HOURS[q.priority]} business hours)` })
      })
    },
    replyQuery(actorId, id, { text, internal = false }) {
      return tx(actorId, internal ? 'query.note' : 'query.reply', (d, u) => {
        const q = (d.queries || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Query not found')
        if (u.role === 'client') { if (u.entityId !== q.entityId) fail('FORBIDDEN', 'Not your query'); if (internal) fail('FORBIDDEN', 'Clients cannot add internal notes') } else requireEntity(d, u, q.entityId)
        if (!text?.trim()) fail('VALIDATION', 'Reply is empty')
        q.replies.push({ by: u.id, at: now(), text: text.trim(), internal: !!internal, client: u.role === 'client' })
        if (u.role !== 'client' && !internal) { if (!q.firstResponseAt) q.firstResponseAt = now(); q.status = 'answered'; comm(d, { entityId: q.entityId, channel: 'portal', from: u.id, body: `Re: ${q.subject} — ${text.trim()}`, template: 'query_reply' }) }
        if (u.role === 'client') { q.status = 'open'; notify(d, q.assigneeId, { type: 'query', title: `Client replied — ${q.subject}`, body: text.slice(0, 80), link: `/comms?tab=queries&q=${q.id}` }) }
        return done(true, { target: { type: 'query', id: q.id }, entityId: q.entityId, summary: `${internal ? 'Internal note on' : 'Reply to'} query “${q.subject}”` })
      })
    },
    setQuery(actorId, id, { status, assigneeId }) {
      return tx(actorId, 'query.update', (d, u) => {
        requirePerm(u, 'comms.view', 'manage queries')
        const q = (d.queries || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Query not found'); requireEntity(d, u, q.entityId)
        if (assigneeId) { const a = d.users.find((x) => x.id === assigneeId && x.active !== false) || fail('VALIDATION', 'Choose an active staff member'); q.assigneeId = a.id; notify(d, a.id, { type: 'query', title: `Query assigned to you — ${q.subject}`, body: ent(d, q.entityId).tradeName, link: `/comms?tab=queries&q=${q.id}` }) }
        if (status) { if (!['open', 'answered', 'closed'].includes(status)) fail('VALIDATION', 'Unknown status'); if (status === 'closed' && !q.replies.some((r) => !r.internal && !r.client)) fail('VALIDATION', 'Reply to the client before closing'); q.status = status; if (status === 'closed') q.closedAt = now() }
        return done(true, { target: { type: 'query', id: q.id }, entityId: q.entityId, summary: `Query “${q.subject}” ${status ? `→ ${status}` : ''}${assigneeId ? ` assigned to ${d.users.find((x) => x.id === assigneeId).name}` : ''}` })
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
    generateLetter(actorId, entityId) {
      return tx(actorId, 'letter.generate', (d, u) => {
        requirePerm(u, 'clients.manage', 'issue engagement letters'); requireEntity(d, u, entityId)
        const e = ent(d, entityId); const fy = fyOf(today())
        const gs = d.engagements.filter((g) => g.entityId === entityId && g.status === 'active')
        if (!gs.length) fail('VALIDATION', 'No active services to cover')
        d.engagementLetters ||= []
        const prev = d.engagementLetters.filter((l) => l.entityId === entityId && l.fy === fy.label && l.status !== 'superseded')
        if (prev.some((l) => l.status === 'accepted')) fail('CONFLICT', `${fy.label} letter already accepted — add an addendum instead`)
        for (const p of prev) p.status = 'superseded'
        const body = letterBody(d, e, gs, fy)
        const l = { id: uid('el'), entityId, fy: fy.label, version: prev.length + 1, engagementIds: gs.map((g) => g.id), sections: body.sections, total: body.total, status: 'draft', createdBy: u.id, createdAt: now() }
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
