// Leads & conversion (blueprint §6 website → chatbot → CRM → client; §15 POST /api/public/leads,
// POST /api/leads/{id}/convert; §18 "Lead from GST page", "Lead conversion").
import { fail } from '../../domain/errors.js'
import { requirePerm } from '../../domain/rbac.js'
import { validatePublicLead, spamSignals, findDuplicate, pickOwner, conversionReady, stageLabel } from '../../domain/leads.js'
import { addBusinessHours, addDays, fyOf } from '../../lib/dates.js'
import { uid } from '../../lib/rng.js'
import { normalizePhone, isPan, isGstin, isMobile } from '../../lib/validate.js'
import { SERVICES, TEMPLATES } from '../../data/templates.js'
import { invoiceTotals, SAC } from '../../domain/billing.js'
import { createEngagement, newTask, newDocRequest, defaultTeam, portalToken } from './helpers.js'
import { TEAMS } from '../../data/seed/entities.js'

const CONSENT_TEXT = 'I agree to be contacted about my enquiry by phone, WhatsApp or email. I can opt out any time.'

export function leadsApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const getLead = (d, id) => d.leads.find((l) => l.id === id) || fail('NOT_FOUND', 'Lead not found')
  const event = (l, by, type, text) => l.events.push({ at: now(), type, by, text })
  const webhook = (d, ev, ref) => {
    const key = `${ev}:${ref}`
    if (d.webhooks.some((w) => w.dedupeKey === key)) return
    d.webhooks.unshift({ id: uid('wh'), event: ev, ref, at: now(), target: 'https://hooks.iyermenon.demo/crm-sync', status: 'delivered', attempts: 1, lastError: '', dedupeKey: key })
  }
  const userName = (d, id) => d.users.find((u) => u.id === id)?.name || '—'

  function buildLead(d, p, { channel, ownerId, team, skipped, utm, pageUrl, referrer, ip, by = 'system' }) {
    const t = now()
    const lead = {
      id: uid('l'), name: p.name.trim(), phone: normalizePhone(p.phone), email: (p.email || '').trim(), company: (p.company || '').trim(), service: p.service,
      entityType: p.entityType || 'Not yet registered', city: p.city || '', callbackTime: p.callbackTime || 'Any time', message: p.message || '',
      consent: { given: !!p.consent, at: p.consent ? t : null, text: CONSENT_TEXT, ip },
      source: { channel, pageUrl: pageUrl || '', referrer: referrer || '', utm: utm || {} }, ownerId, stage: 'new',
      followUpAt: addBusinessHours(t, 2), slaDueAt: addBusinessHours(t, 2), firstResponseAt: null, notes: [], spam: { flagged: false, reasons: [] },
      idempotencyKey: null, createdAt: t, proposal: null, convertedEntityId: null, convertedAt: null, lostReason: '', conversation: p.conversation || null,
      events: [{ at: t, type: 'created', by, text: `Enquiry via ${channel.replace('_', ' ')}${utm?.campaign ? ` · campaign ${utm.campaign}` : ''}${pageUrl ? ` · ${pageUrl.replace(/^https?:\/\//, '')}` : ''}` }],
    }
    if (ownerId) lead.events.push({ at: t + 1, type: 'assigned', by: 'system', text: `Assigned to ${userName(d, ownerId)} — round-robin within ${team} team${skipped?.length ? ` (skipped ${skipped.map((s) => userName(d, s)).join(', ')}: on leave)` : ''}` })
    return lead
  }

  return {
    // Public endpoint — website form & chatbot. Tenant comes from the verified domain only.
    createPublic(payload, { domain, idempotencyKey, ip = '0.0.0.0', elapsedMs = 5000, channel = 'website', utm = {}, pageUrl = '', referrer = '' } = {}) {
      return ctx.store.transact((d) => {
        if (!d.firm.domains.includes(domain)) fail('UNKNOWN_DOMAIN', 'This form is not linked to a verified firm domain')
        if (idempotencyKey && d.idempotency[idempotencyKey]) return { ok: true, leadId: d.idempotency[idempotencyKey].leadId, replay: true }
        const signals = spamSignals(payload, { elapsedMs })
        if (signals.includes('Honeypot field filled')) {
          d.spamLeads.unshift({ id: uid('sp'), at: now(), payload: { name: payload.name, phone: payload.phone, email: payload.email, message: payload.message || '' }, reasons: signals, ip, page: pageUrl })
          ctx.audit(d, null, 'lead.spam_quarantined', { summary: `Submission quarantined — ${signals.join(', ')}` })
          return { ok: true, quarantined: true }
        }
        const recent = (d.rateLimits[ip] || []).filter((t) => now() - t < 3600000)
        if (recent.length >= 5) fail('RATE_LIMITED', 'Too many enquiries from this network. Please try again in a while or call us.')
        d.rateLimits[ip] = [...recent, now()]
        const errors = validatePublicLead(payload)
        if (Object.keys(errors).length) fail('VALIDATION', 'Please correct the highlighted fields', errors)
        const dup = findDuplicate(d.leads, payload, now())
        if (dup) {
          event(dup, 'system', 'duplicate', `Repeat enquiry via ${channel.replace('_', ' ')} merged (same ${normalizePhone(dup.phone) === normalizePhone(payload.phone) ? 'phone' : 'email'})${utm?.campaign ? ` · campaign ${utm.campaign}` : ''}`)
          notify(d, dup.ownerId, { type: 'lead', title: `Repeat enquiry — ${dup.name}`, body: 'Merged into the existing lead — no duplicate created', link: `/leads/${dup.id}` })
          if (idempotencyKey) d.idempotency[idempotencyKey] = { leadId: dup.id, at: now() }
          ctx.audit(d, null, 'lead.duplicate_merged', { target: { type: 'lead', id: dup.id }, summary: `Duplicate enquiry merged into ${dup.name}` })
          return { ok: true, leadId: dup.id, duplicate: true }
        }
        const { ownerId, team, skipped } = pickOwner(d, payload.service, now())
        const lead = buildLead(d, payload, { channel, ownerId, team, skipped, utm, pageUrl, referrer, ip })
        lead.idempotencyKey = idempotencyKey || null
        if (signals.length) lead.spam = { flagged: true, reasons: signals }
        d.leads.unshift(lead)
        if (idempotencyKey) d.idempotency[idempotencyKey] = { leadId: lead.id, at: now() }
        notify(d, ownerId, { type: 'lead', title: `New lead — ${lead.company || lead.name}`, body: `${SERVICES[lead.service]?.name || lead.service} · ${channel.replace('_', ' ')} · call back within 2 business hours`, link: `/leads/${lead.id}` })
        webhook(d, 'lead.created', lead.id); webhook(d, 'lead.assigned', lead.id)
        ctx.audit(d, null, 'lead.created', { target: { type: 'lead', id: lead.id, label: lead.name }, summary: `Lead captured from ${channel.replace('_', ' ')} (${utm?.source || 'direct'}/${utm?.medium || 'none'}) and assigned to ${userName(d, ownerId)}` })
        return { ok: true, leadId: lead.id, ownerId }
      })
    },
    create(actorId, p) {
      return tx(actorId, 'lead.create', (d, u) => {
        requirePerm(u, 'leads.manage', 'create leads')
        if (!p.name || p.name.trim().length < 2) fail('VALIDATION', 'Name is required', { name: 'Required' })
        if (!isMobile(p.phone)) fail('VALIDATION', 'Enter a valid mobile number', { phone: 'Invalid' })
        const routed = p.ownerId ? { ownerId: p.ownerId, team: 'manual' } : pickOwner(d, p.service, now())
        const lead = buildLead(d, { ...p, consent: p.consent !== false }, { channel: p.channel || 'walkin', ...routed, by: u.id })
        if (p.stage && ['new', 'contacted', 'consultation', 'proposal'].includes(p.stage)) {
          lead.stage = p.stage
          if (p.stage !== 'new') {
            lead.firstResponseAt = now()
            event(lead, u.id, 'stage', `New → ${stageLabel(p.stage)}`)
          }
        }
        if (p.note?.trim()) event(lead, u.id, 'note', p.note.trim())
        d.leads.unshift(lead)
        if (lead.ownerId && lead.ownerId !== u.id) notify(d, lead.ownerId, { type: 'lead', title: `Lead assigned — ${lead.company || lead.name}`, body: `Added by ${u.name}`, link: `/leads/${lead.id}` })
        webhook(d, 'lead.created', lead.id)
        return done(lead.id, { target: { type: 'lead', id: lead.id }, summary: `Lead added manually: ${lead.name}` })
      })
    },
    update(actorId, id, p = {}) {
      return tx(actorId, 'lead.update', (d, u) => {
        requirePerm(u, 'leads.manage', 'update leads')
        const l = getLead(d, id)
        if (p.name !== undefined) {
          if (!p.name || p.name.trim().length < 2) fail('VALIDATION', 'Name is required', { name: 'Required' })
          l.name = p.name.trim()
        }
        if (p.phone !== undefined) {
          if (!isMobile(p.phone)) fail('VALIDATION', 'Enter a valid mobile number', { phone: 'Invalid' })
          l.phone = normalizePhone(p.phone)
        }
        if (p.email !== undefined) l.email = p.email.trim()
        if (p.company !== undefined) l.company = p.company.trim()
        if (p.service !== undefined && p.service) l.service = p.service
        if (p.entityType !== undefined && p.entityType) l.entityType = p.entityType
        if (p.city !== undefined) l.city = p.city.trim()
        if (p.channel !== undefined && p.channel) l.source = { ...(l.source || {}), channel: p.channel }
        if (p.ownerId !== undefined && p.ownerId !== l.ownerId) {
          const prev = l.ownerId; l.ownerId = p.ownerId || null
          event(l, u.id, 'assigned', `Reassigned from ${userName(d, prev)} to ${userName(d, l.ownerId)}`)
          if (l.ownerId && l.ownerId !== u.id) notify(d, l.ownerId, { type: 'lead', title: `Lead assigned — ${l.company || l.name}`, body: `By ${u.name}`, link: `/leads/${id}` })
        }
        if (p.stage !== undefined && p.stage !== l.stage) {
          if (l.convertedEntityId) fail('INVALID_TRANSITION', 'Converted leads are closed')
          if (p.stage === 'won') fail('VALIDATION', 'Use “Convert to client” to win a lead')
          if (p.stage === 'lost' && !p.lostReason?.trim() && !p.note?.trim()) fail('VALIDATION', 'Give a reason for marking this lead lost')
          const from = l.stage; l.stage = p.stage
          if (!l.firstResponseAt && p.stage !== 'new') l.firstResponseAt = now()
          if (p.stage === 'lost') l.lostReason = (p.lostReason || p.note).trim()
          else l.lostReason = ''
          event(l, u.id, 'stage', `${stageLabel(from)} → ${stageLabel(p.stage)}${p.note?.trim() ? ` — ${p.note.trim()}` : p.lostReason ? ` — ${p.lostReason}` : ''}`)
        } else if (p.note?.trim()) {
          event(l, u.id, 'note', p.note.trim())
        }
        if (p.note?.trim() || (p.stage && !['new', 'lost'].includes(p.stage))) l.followUpAt = addBusinessHours(now(), 24)
        return done(l.id, { target: { type: 'lead', id: l.id, label: l.name }, summary: `Updated lead: ${l.name}` })
      })
    },
    remove(actorId, id) {
      return tx(actorId, 'lead.delete', (d, u) => {
        requirePerm(u, 'leads.manage', 'delete leads')
        const idx = d.leads.findIndex((l) => l.id === id)
        if (idx < 0) fail('NOT_FOUND', 'Lead not found')
        const l = d.leads[idx]
        if (l.convertedEntityId) fail('CONFLICT', 'Converted leads cannot be deleted')
        d.leads.splice(idx, 1)
        return done(true, { target: { type: 'lead', id, label: l.name }, summary: `Deleted lead: ${l.name}` })
      })
    },
    setStage(actorId, id, stage, note = '') {
      return tx(actorId, 'lead.stage', (d, u) => {
        requirePerm(u, 'leads.manage', 'update leads')
        const l = getLead(d, id)
        if (l.convertedEntityId) fail('INVALID_TRANSITION', 'Converted leads are closed')
        if (stage === 'won') fail('VALIDATION', 'Use “Convert to client” to win a lead')
        const from = l.stage; l.stage = stage
        if (!l.firstResponseAt && stage !== 'new') l.firstResponseAt = now()
        event(l, u.id, 'stage', `${stageLabel(from)} → ${stageLabel(stage)}${note ? ` — ${note}` : ''}`)
        return done(true, { target: { type: 'lead', id }, summary: `Lead ${l.name}: ${stageLabel(from)} → ${stageLabel(stage)}` })
      })
    },
    assign(actorId, id, ownerId) {
      return tx(actorId, 'lead.assign', (d, u) => {
        requirePerm(u, 'leads.manage', 'reassign leads')
        const l = getLead(d, id)
        const prev = l.ownerId; l.ownerId = ownerId
        event(l, u.id, 'assigned', `Reassigned from ${userName(d, prev)} to ${userName(d, ownerId)}`)
        notify(d, ownerId, { type: 'lead', title: `Lead assigned — ${l.company || l.name}`, body: `By ${u.name}`, link: `/leads/${id}` })
        webhook(d, 'lead.assigned', `${id}:${now()}`)
        return done(true, { target: { type: 'lead', id }, summary: `Lead reassigned to ${userName(d, ownerId)}` })
      })
    },
    addNote(actorId, id, text, type = 'note') {
      return tx(actorId, 'lead.note', (d, u) => {
        requirePerm(u, 'leads.view', 'add notes')
        const l = getLead(d, id)
        if (!text.trim()) fail('VALIDATION', 'Write something first')
        event(l, u.id, type, text.trim())
        if (!l.firstResponseAt && (type === 'call' || type === 'meeting')) l.firstResponseAt = now()
        if (l.stage === 'new' && (type === 'call' || type === 'meeting')) { l.stage = type === 'meeting' ? 'consultation' : 'contacted'; event(l, u.id, 'stage', `New → ${stageLabel(l.stage)}`) }
        l.followUpAt = addBusinessHours(now(), 24)
        return done(true, { target: { type: 'lead', id }, summary: `${type} logged on lead ${l.name}` })
      })
    },
    sendProposal(actorId, id, { fee, scope = [] }) {
      return tx(actorId, 'lead.proposal', (d, u) => {
        requirePerm(u, 'leads.manage', 'send proposals')
        const l = getLead(d, id)
        if (!(fee > 0)) fail('VALIDATION', 'Enter the proposed fee')
        l.proposal = { fee: Number(fee), scope, sentAt: now(), status: 'sent' }
        l.stage = 'proposal'
        event(l, u.id, 'proposal', `Proposal sent — ₹${Number(fee).toLocaleString('en-IN')} (${scope.length} scope items)`)
        comm(d, { leadId: id, channel: l.consent?.given ? 'whatsapp' : 'email', from: u.id, body: `Hello ${l.name.split(' ')[0]}, sharing our proposal for ${SERVICES[l.service]?.name || l.service}: ₹${Number(fee).toLocaleString('en-IN')} + government fees at actuals. Reply YES to proceed.`, template: 'proposal' })
        return done(true, { target: { type: 'lead', id }, summary: `Proposal sent to ${l.name}` })
      })
    },
    acceptProposal(actorId, id, note = 'Client confirmed acceptance') {
      return tx(actorId, 'lead.proposal_accepted', (d, u) => {
        requirePerm(u, 'leads.manage', 'record acceptance')
        const l = getLead(d, id)
        if (!l.proposal) fail('VALIDATION', 'Send a proposal first')
        l.proposal.status = 'accepted'; l.proposal.acceptedAt = now(); l.proposal.acceptedNote = note
        event(l, u.id, 'proposal_accepted', `Proposal accepted — ${note}`)
        return done(true, { target: { type: 'lead', id }, summary: `Proposal accepted by ${l.name}` })
      })
    },
    markLost(actorId, id, reason) {
      return tx(actorId, 'lead.lost', (d, u) => {
        requirePerm(u, 'leads.manage', 'close leads')
        const l = getLead(d, id)
        if (!reason?.trim()) fail('VALIDATION', 'Give a reason — it feeds the source report')
        l.stage = 'lost'; l.lostReason = reason
        event(l, u.id, 'stage', `Closed as lost — ${reason}`)
        return done(true, { target: { type: 'lead', id }, summary: `Lead lost: ${l.name} — ${reason}` })
      })
    },
    // Transactional conversion: client created once; lead + attribution preserved; engagement,
    // checklist, task chain, billing schedule and portal invite generated together.
    convert(actorId, id, f) {
      return tx(actorId, 'lead.convert', (d, u) => {
        requirePerm(u, 'leads.convert', 'convert leads')
        const l = getLead(d, id)
        if (l.convertedEntityId) fail('CONFLICT', 'This lead has already been converted — the client exists', { entityId: l.convertedEntityId })
        const issues = conversionReady(l)
        if (issues.length) fail('VALIDATION', issues.join('; '))
        if (!f.legalName?.trim()) fail('VALIDATION', 'Legal / proposed name is required')
        if (f.pan && !isPan(f.pan)) fail('VALIDATION', 'PAN format is invalid')
        if (f.gstin && !isGstin(f.gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        const services = (f.services || []).filter((s) => s.service)
        if (!services.length) fail('VALIDATION', 'Select at least one service')
        const t = now(); const td = today()
        const contact = { id: uid('ct'), name: f.contactName || l.name, designation: f.designation || 'Primary contact', phone: l.phone, email: l.email, primary: true, whatsappConsent: { given: !!l.consent?.given, at: l.consent?.at || null }, emailConsent: true }
        const entity = {
          id: uid('e'), legalName: f.legalName.trim(), tradeName: f.tradeName?.trim() || f.legalName.trim(), type: f.type || 'LLP', industry: f.industry || '', pan: f.pan || '', gstins: f.gstin ? [{ gstin: f.gstin, stateCode: f.gstin.slice(0, 2), frequency: 'monthly', primary: true }] : [],
          cin: '', llpin: '', tan: '', address: f.address || '', city: f.city || l.city || '', stateCode: f.stateCode || '29', branchId: (f.stateCode || '29') === '33' ? 'br_che' : 'br_blr', status: 'onboarding', partnerId: f.partnerId || 'u_rajiv',
          since: Number(td.slice(0, 4)), turnoverCr: 0, flags: {}, contacts: [contact], vault: [], dscs: [], banks: [], directors: [], booksEnabled: false, services: [], sourceLeadId: l.id, createdAt: t,
        }
        d.entities.push(entity)
        const owner = d.users.find((x) => x.id === l.ownerId)
        const taskIds = [], requestIds = []
        let invoiceId = null
        for (const s of services) {
          const base = SERVICES[s.service] || {}
          const team = { ...(s.service === 'llp_registration' || s.service === 'company_incorporation' ? TEAMS.roc : defaultTeam(s.service)) }
          if (owner && ['article', 'senior'].includes(owner.role) && team === TEAMS.roc) team.preparer = owner.id
          if (owner && ['article', 'senior'].includes(owner.role) && (s.service === 'llp_registration' || s.service === 'company_incorporation')) team.preparer = owner.id
          const g = createEngagement(d, entity, s.service, { fee: Number(s.fee ?? base.fee ?? 0), team, partnerId: entity.partnerId, now: t })
          g.billingSchedule = base.frequency === 'one_time' ? [{ label: 'Advance on acceptance', pct: 50, status: 'draft invoice' }, { label: 'On incorporation', pct: 50, status: 'scheduled — triggers when FiLLiP is filed' }] : [{ label: base.billing || 'Recurring', pct: 100, status: 'starts next cycle' }]
          let prev = null
          ;(base.chain || []).forEach((tid, i) => {
            const offsets = [2, 5, 7, 12, 15, 18, 22]
            const task = newTask(d, { entity, engagement: g, templateId: tid, title: `${TEMPLATES[tid].name} — ${entity.tradeName}`, team, dueDate: addDays(td, offsets[i] ?? 10 + i * 3), now: t + i, dependsOn: prev ? [prev.id] : [], createdBy: u.id, comment: `Generated on conversion of lead (${l.source.channel})` })
            taskIds.push(task.id)
            if (i === 0) for (const doc of TEMPLATES[tid].docs) requestIds.push(newDocRequest(d, { entity, task, docType: doc, dueDate: addDays(td, 3), requestedBy: team.preparer, now: t, today: td }).id)
            prev = task
          })
          if (base.frequency === 'one_time') {
            const amt = Math.round(Number(s.fee ?? base.fee) * 0.5)
            const lines = [{ desc: `${base.name} — advance (50%) as per accepted proposal`, sac: SAC, qty: 1, rate: amt, amount: amt, source: 'engagement', refId: g.id }]
            const inv = { id: uid('inv'), number: '', entityId: entity.id, date: td, dueDate: addDays(td, 3), lines, ...invoiceTotals(lines, d.firm.stateCode, entity.stateCode), status: 'draft', payments: [], createdBy: u.id, approvedBy: null, extraWorkIds: [], notes: 'Generated on lead conversion' }
            d.invoices.push(inv); invoiceId = inv.id
            notify(d, 'u_lakshmi', { type: 'billing', title: `Draft advance invoice — ${entity.tradeName}`, body: `₹${amt.toLocaleString('en-IN')} + GST · review and send`, link: '/billing?tab=invoices' })
          }
        }
        // Portal invite (magic link) — WhatsApp only with consent
        const clientUser = { id: uid('c'), name: contact.name, role: 'client', title: `${contact.designation}, ${entity.tradeName}`, entityId: entity.id, contactId: contact.id, email: contact.email, phone: contact.phone, active: true, status: 'active' }
        d.users.push(clientUser)
        let token = null
        if (f.invitePortal !== false) {
          token = portalToken()
          d.portalLinks.push({ token, entityId: entity.id, userId: clientUser.id, createdAt: t, expiresAt: t + 30 * 86400000, createdBy: u.id, lastUsedAt: null, channel: contact.whatsappConsent.given ? 'whatsapp' : 'email' })
          comm(d, { entityId: entity.id, channel: contact.whatsappConsent.given ? 'whatsapp' : 'email', from: u.id, body: `Welcome to ${d.firm.name}, ${contact.name.split(' ')[0]}! Your secure link to upload documents for ${entity.tradeName} (no password needed): ${token}. Checklist: ${requestIds.length} documents.`, template: 'portal_invite', auto: true })
        }
        l.stage = 'won'; l.convertedEntityId = entity.id; l.convertedAt = t
        event(l, u.id, 'converted', `Converted to client ${entity.legalName} — ${services.length} engagement(s), ${taskIds.length} tasks, ${requestIds.length} document requests`)
        if (l.ownerId) notify(d, l.ownerId, { type: 'lead', title: `Converted: ${entity.tradeName}`, body: `${taskIds.length} tasks generated — first: collect KYC`, link: `/clients/${entity.id}` })
        webhook(d, 'lead.converted', l.id)
        return done({ entityId: entity.id, taskIds, requestIds, invoiceId, token, clientUserId: clientUser.id }, { target: { type: 'lead', id }, entityId: entity.id, summary: `Lead ${l.name} converted to client ${entity.legalName}; attribution preserved (${l.source.channel}${l.source.utm?.campaign ? ` / ${l.source.utm.campaign}` : ''})`, before: { stage: 'proposal' }, after: { stage: 'won', entityId: entity.id } })
      })
    },
  }
}
export const fyLabelOf = (iso) => fyOf(iso).label
