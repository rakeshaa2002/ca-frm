// Clients: onboarding (zero-touch ingestion with human verification), protected fields, magic links,
// communications with consent checks (blueprint §5, §10, §16).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import { isPan, isGstin, isTan, isCin, isLlpin } from '../../lib/validate.js'
import { CLIENT_CHANNELS, SEND_CHANNELS, channelMessages, unanswered } from '../../domain/comms.js'
import { containsPii } from '../../domain/chatbot.js'
import { uid } from '../../lib/rng.js'
import { SERVICES } from '../../data/templates.js'
import { coversCategory } from '../../data/seed/entities.js'
import { createEngagement, defaultTeam, generateForEntity, portalToken, chatExtra } from './helpers.js'

export function clientsApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')

  return {
    create(actorId, f, { provenance = [], services = [] } = {}) {
      return tx(actorId, 'client.create', (d, u) => {
        requirePerm(u, 'clients.manage', 'onboard clients')
        if (!f.legalName?.trim()) fail('VALIDATION', 'Legal name is required')
        if (f.pan && !isPan(f.pan)) fail('VALIDATION', 'PAN format is invalid')
        if (f.gstin && !isGstin(f.gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (f.tan && !isTan(f.tan)) fail('VALIDATION', 'TAN format is invalid')
        if (f.cin && !isCin(f.cin)) fail('VALIDATION', 'CIN format is invalid')
        if (f.llpin && !isLlpin(f.llpin)) fail('VALIDATION', 'LLPIN format is invalid')
        if (f.pan && d.entities.some((e) => e.pan === f.pan)) fail('DUPLICATE', 'A client with this PAN already exists')
        const unverified = provenance.filter((p) => p.confidence < 0.9 && !p.verified)
        if (unverified.length) fail('VALIDATION', `Verify low-confidence fields first: ${unverified.map((p) => p.label).join(', ')}`)
        const contact = { id: uid('ct'), name: f.contactName || '', designation: f.designation || 'Director', phone: f.phone || '', email: f.email || '', primary: true, whatsappConsent: { given: !!f.whatsappConsent, at: f.whatsappConsent ? now() : null }, emailConsent: true }
        const e = {
          id: uid('e'), legalName: f.legalName.trim(), tradeName: f.tradeName?.trim() || f.legalName.trim(), type: f.type || 'Pvt Ltd', industry: f.industry || '', pan: f.pan || '',
          gstins: f.gstin ? [{ gstin: f.gstin, stateCode: f.gstin.slice(0, 2), frequency: f.gstFrequency || 'monthly', primary: true }] : [], cin: f.cin || '', llpin: f.llpin || '', tan: f.tan || '',
          address: f.address || '', city: f.city || '', stateCode: f.stateCode || '29', branchId: f.stateCode === '33' ? 'br_che' : 'br_blr', status: 'active', partnerId: f.partnerId || 'u_rajiv',
          since: Number(today().slice(0, 4)), turnoverCr: Number(f.turnoverCr || 0), flags: { employees: !!f.employees, advanceTax: true }, contacts: f.contactName ? [contact] : [], vault: [], dscs: [], banks: [], directors: f.directors || [],
          booksEnabled: false, services: [], incorporatedOn: f.incorporatedOn || null, ingestion: { at: now(), by: u.id, fields: provenance.map((p) => ({ key: p.key, label: p.label, value: p.value, confidence: p.confidence, source: p.source, verified: !!p.verified, edited: !!p.edited })) }, createdAt: now(),
        }
        d.entities.push(e)
        for (const s of services) createEngagement(d, e, s, { fee: SERVICES[s]?.fee, team: defaultTeam(s), partnerId: e.partnerId, now: now() })
        const gen = generateForEntity(d, e, { today: today(), now: now(), coversCategory })
        for (const t of gen.tasks) notify(d, t.assigneeId, { type: 'task', title: `New client task: ${t.title}`, body: e.tradeName, link: `/work/task/${t.id}` })
        return done({ entityId: e.id, obligations: gen.obligations, tasks: gen.tasks.length }, { target: { type: 'client', id: e.id, label: e.legalName }, entityId: e.id, summary: `Client onboarded from ${provenance.length ? `${new Set(provenance.map((p) => p.source.split(' · ')[0])).size} document(s) — ${provenance.length} extracted fields verified` : 'manual entry'}; ${gen.obligations} obligations mapped from rule set`, after: { pan: e.pan ? `${e.pan.slice(0, 3)}•••` : '', gstin: e.gstins[0]?.gstin ? 'set' : 'none' } })
      })
    },
    // POST /api/clients/{id}/engagements — add a service: engagement + recurring obligations + near-term tasks
    addEngagement(actorId, entityId, { service, fee, billingTerms = '', notes = '' }) {
      return tx(actorId, 'engagement.create', (d, u) => {
        requirePerm(u, 'clients.manage', 'add engagements')
        const e = ent(d, entityId); requireEntity(d, u, entityId)
        if (!SERVICES[service]) fail('VALIDATION', 'Choose a service')
        if (d.engagements.some((g) => g.entityId === entityId && g.service === service && g.status === 'active')) fail('DUPLICATE', `${SERVICES[service].name} is already an active engagement`)
        const amount = Math.round(Number(fee) || 0)
        if (amount < 0) fail('VALIDATION', 'Fee cannot be negative')
        const g = createEngagement(d, e, service, { fee: amount || SERVICES[service].fee, team: defaultTeam(service), partnerId: e.partnerId, now: now() })
        if (billingTerms) g.billingTerms = billingTerms
        if (notes) g.notes = notes
        if (e.status === 'former') { e.status = 'active'; delete e.leftOn; delete e.leftReason }
        const gen = generateForEntity(d, e, { today: today(), now: now(), coversCategory })
        for (const t of gen.tasks) notify(d, t.assigneeId, { type: 'task', title: `New task: ${t.title}`, body: e.tradeName, link: `/work/task/${t.id}` })
        return done({ engagementId: g.id, tasks: gen.tasks.length }, { target: { type: 'engagement', id: g.id, label: g.name }, entityId, summary: `Engagement added: ${g.name} for ${e.tradeName} — ₹${g.fee.toLocaleString('en-IN')} ${g.frequency}; ${gen.tasks.length} task(s) generated` })
      })
    },
    endEngagement(actorId, engagementId, { reason, endDate }) {
      return tx(actorId, 'engagement.end', (d, u) => {
        requirePerm(u, 'clients.manage', 'end engagements')
        const g = d.engagements.find((x) => x.id === engagementId) || fail('NOT_FOUND', 'Engagement not found')
        requireEntity(d, u, g.entityId)
        if (g.status !== 'active') fail('INVALID_TRANSITION', 'Engagement is not active')
        if (!reason?.trim()) fail('VALIDATION', 'Record why the engagement is ending')
        const end = endDate || today()
        const open = d.tasks.filter((t) => t.engagementId === g.id && !['filed', 'completed', 'archived'].includes(t.status))
        g.status = 'ended'; g.end = end; g.endReason = reason.trim()
        // keep history; future obligations of an ended service no longer generate tasks
        const e = ent(d, g.entityId); e.services = e.services.filter((s) => s !== g.service || d.engagements.some((x) => x.id !== g.id && x.entityId === e.id && x.service === s && x.status === 'active'))
        if (!d.engagements.some((x) => x.entityId === e.id && x.status === 'active')) { e.status = 'former'; e.leftOn = end; e.leftReason = reason.trim() }
        return done({ openTasks: open.length }, { target: { type: 'engagement', id: g.id, label: g.name }, entityId: g.entityId, summary: `Engagement ended: ${g.name} (${reason.trim()}) — ${open.length} open task(s) left for the team to close or archive`, before: { status: 'active' }, after: { status: 'ended', end } })
      })
    },
    update(actorId, id, patch) {
      return tx(actorId, 'client.update', (d, u) => {
        requirePerm(u, 'clients.manage', 'edit client masters')
        const e = ent(d, id)
        const before = {}; const after = {}
        for (const k of ['legalName', 'tradeName', 'address', 'city', 'industry', 'tan', 'cin', 'llpin']) if (k in patch && patch[k] !== e[k]) { before[k] = e[k]; after[k] = patch[k]; e[k] = patch[k] }
        if (patch.tan && !isTan(patch.tan)) fail('VALIDATION', 'TAN format is invalid')
        return done(true, { target: { type: 'client', id }, entityId: id, summary: `Client master updated: ${Object.keys(after).join(', ') || 'no changes'}`, before, after })
      })
    },
    addGstin(actorId, id, { gstin, frequency = 'monthly' }) {
      return tx(actorId, 'client.gstin', (d, u) => {
        requirePerm(u, 'clients.manage', 'edit registrations')
        const e = ent(d, id)
        if (!isGstin(gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (gstin.slice(2, 12) !== e.pan && e.pan) fail('VALIDATION', 'GSTIN does not belong to this PAN')
        if (e.gstins.some((g) => g.gstin === gstin)) fail('DUPLICATE', 'GSTIN already added')
        e.gstins.push({ gstin, stateCode: gstin.slice(0, 2), frequency, primary: false })
        return done(true, { target: { type: 'client', id }, entityId: id, summary: `Additional GST registration added (${gstin.slice(0, 2)} — ${frequency})` })
      })
    },
    revealSecret(actorId, entityId, vaultId, reason) {
      return tx(actorId, 'vault.reveal', (d, u) => {
        requirePerm(u, 'vault.view', 'reveal portal credentials')
        requireEntity(d, u, entityId)
        if (!reason?.trim()) fail('VALIDATION', 'State why you need the credential — it is logged')
        const v = ent(d, entityId).vault.find((x) => x.id === vaultId) || fail('NOT_FOUND', 'Credential not found')
        return done({ username: v.username, secret: v.secret, ttlSec: 30 }, { target: { type: 'vault', id: vaultId, label: v.portal }, entityId, summary: `Revealed ${v.portal} credential — reason: ${reason}` })
      })
    },
    revealId(actorId, entityId, field) {
      return tx(actorId, 'client.reveal_id', (d, u) => {
        requirePerm(u, 'clients.reveal', 'view full identifiers')
        requireEntity(d, u, entityId)
        const e = ent(d, entityId)
        const value = field === 'gstin' ? e.gstins.map((g) => g.gstin).join(', ') : field === 'bank' ? e.banks.map((b) => `${b.bank} ${b.acc} (${b.ifsc})`).join('; ') : e[field]
        return done(value, { target: { type: 'client', id: entityId }, entityId, summary: `Viewed full ${field.toUpperCase()} of ${e.tradeName}` })
      })
    },
    sendMagicLink(actorId, entityId) {
      return tx(actorId, 'portal.invite', (d, u) => {
        requirePerm(u, 'documents.request', 'invite clients to the portal')
        requireEntity(d, u, entityId)
        const e = ent(d, entityId)
        const c = e.contacts?.[0] || fail('VALIDATION', 'Add a contact first')
        let user = d.users.find((x) => x.role === 'client' && x.entityId === entityId)
        if (!user) { user = { id: uid('c'), name: c.name, role: 'client', title: `${c.designation}, ${e.tradeName}`, entityId, contactId: c.id, email: c.email, phone: c.phone, active: true, status: 'active' }; d.users.push(user) }
        const token = portalToken()
        d.portalLinks.push({ token, entityId, userId: user.id, createdAt: now(), expiresAt: now() + 30 * 86400000, createdBy: u.id, lastUsedAt: null, channel: c.whatsappConsent?.given ? 'whatsapp' : 'email' })
        comm(d, { entityId, channel: c.whatsappConsent?.given ? 'whatsapp' : 'email', from: u.id, body: `Your secure ${d.firm.shortName} link (no password, OTP on your phone): ${token}`, template: 'magic_link', auto: true })
        return done(token, { target: { type: 'client', id: entityId }, entityId, summary: `Magic-link portal invite sent to ${c.name} via ${c.whatsappConsent?.given ? 'WhatsApp' : 'email'} (valid 30 days)` })
      })
    },
    sendMessage(actorId, { entityId, channel, body = '', subject = '', taskId = null, file = null, replyTo = null }) {
      return tx(actorId, 'comm.send', (d, u) => {
        requirePerm(u, 'comms.view', 'send messages to clients')
        requireEntity(d, u, entityId)
        if (!SEND_CHANNELS.includes(channel)) fail('VALIDATION', 'Choose WhatsApp, email, the portal or an internal note')
        if (file && channel !== 'portal') fail('VALIDATION', 'Files can be sent only in the client chat')
        const more = chatExtra({ file, replyTo }, (id) => channelMessages(d, entityId, channel).some((m) => m.id === id))
        if (!body?.trim() && !more.file) fail('VALIDATION', 'Message is empty')
        if (containsPii(`${subject} ${body}`)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in messages or notes')
        const e = ent(d, entityId)
        const c = e.contacts?.[0]
        if (channel === 'whatsapp' && !c?.whatsappConsent?.given) fail('CONSENT', `${c?.name || 'Client'} has not consented to WhatsApp (or opted out) — use email or the portal`)
        const m = comm(d, { entityId, taskId, channel, from: u.id, body: body.trim(), subject, status: channel === 'note' ? 'logged' : 'sent' })
        Object.assign(m, more)
        return done(m.id, { target: { type: 'client', id: entityId }, entityId, summary: channel === 'note' ? `Internal note added for ${e.tradeName}` : `${channel} message sent to ${e.tradeName}` })
      })
    },
    // The client's last messages on a channel need no answer (e.g. "Thanks").
    noReplyNeeded(actorId, entityId, channel) {
      return tx(actorId, 'comm.no_reply', (d, u) => {
        requirePerm(u, 'comms.view', 'manage client messages')
        requireEntity(d, u, entityId)
        if (!CLIENT_CHANNELS.includes(channel)) fail('VALIDATION', 'Choose a client channel')
        const waiting = unanswered(channelMessages(d, entityId, channel))
        if (!waiting.length) fail('INVALID_TRANSITION', 'Nothing here is waiting for a reply')
        for (const m of waiting) m.noReply = { by: u.id, at: now() }
        return done(waiting.length, { target: { type: 'client', id: entityId }, entityId, summary: `${waiting.length} ${channel} message(s) from ${ent(d, entityId).tradeName} marked as needing no reply` })
      })
    },
    setConsent(actorId, entityId, { whatsapp }) {
      return tx(actorId, 'client.consent', (d, u) => {
        requirePerm(u, 'clients.manage', 'change consent')
        const c = ent(d, entityId).contacts?.[0] || fail('VALIDATION', 'No contact')
        c.whatsappConsent = whatsapp ? { given: true, at: now() } : { given: false, at: null, optedOutAt: now() }
        return done(true, { target: { type: 'client', id: entityId }, entityId, summary: `WhatsApp consent ${whatsapp ? 'recorded' : 'withdrawn'} for ${c.name}` })
      })
    },
    canReveal: (user) => can(user, 'clients.reveal'),
  }
}
