// E-signature: requests sent to an outside signing provider, who has signed, and the signed copy filed back into
// Documents. The provider call itself happens in lib/esignGateway.js; this API records the outcome (in production
// the provider's webhook calls `applyUpdate`). Nothing here puts message text or signer details in the audit log.
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import * as E from '../../domain/esign.js'
import { uid } from '../../lib/rng.js'
import { addDays } from '../../lib/dates.js'

export function esignApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const mine = (d, u, id) => {
    const r = (d.esignRequests || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Signature request not found')
    requireEntity(d, u, r.entityId)
    return r
  }
  const label = (d) => E.PROVIDERS[d.esignConfig?.provider]?.label || 'the signing provider'
  const target = (r) => ({ type: 'esign', id: r.id, label: r.title })
  // signers who are the client's own contacts get the usual client message too
  const tellClient = (d, r, u, body) => {
    const emails = new Set(r.signers.map((s) => s.email.toLowerCase()))
    const e = d.entities.find((x) => x.id === r.entityId)
    if (e?.contacts?.some((c) => emails.has(String(c.email || '').toLowerCase()))) comm(d, { entityId: r.entityId, channel: 'email', from: u.id, subject: r.title, body, auto: true, template: 'esign' })
  }

  return {
    // The firm's connection: which provider, and the address of the firm's own signing server. Never a key.
    saveConfig(actorId, patch) {
      return tx(actorId, 'esign.config', (d, u) => {
        requirePerm(u, 'esign.manage', 'change the e-signature connection')
        const before = d.esignConfig || { ...E.DEFAULT_CONFIG }
        const next = { ...before, ...patch, expiryDays: Number(patch.expiryDays ?? before.expiryDays), remindEveryDays: Number(patch.remindEveryDays ?? before.remindEveryDays) }
        if (next.provider === 'sandbox') next.endpoint = ''
        const err = E.checkConfig(next); if (err) fail('VALIDATION', err)
        d.esignConfig = { provider: next.provider, endpoint: String(next.endpoint || '').trim(), expiryDays: next.expiryDays, remindEveryDays: next.remindEveryDays }
        return done(true, { target: { type: 'esign', id: 'config' }, before, after: d.esignConfig, summary: `E-signature provider set to ${E.PROVIDERS[next.provider].label}` })
      })
    },

    // `provider` is what the gateway answered: { ref, signers: [{ id, url }] }. Without it nothing is recorded,
    // so a request the provider never received cannot appear as sent.
    create(actorId, { entityId, docId, agreementId = null, title, method, ordered = false, message = '', expiresOn, signers, provider }) {
      return tx(actorId, 'esign.create', (d, u) => {
        requirePerm(u, 'esign.use', 'send documents for signature')
        requireEntity(d, u, entityId)
        const doc = d.documents.find((x) => x.id === docId && x.entityId === entityId) || fail('NOT_FOUND', 'Document not found for this client')
        if (doc.versions.at(-1).scan !== 'clean') fail('VALIDATION', 'Only a document that passed the virus scan can be sent')
        const err = E.checkRequest({ docId, title, signers, expiresOn }, today()); if (err) fail('VALIDATION', err)
        if (!E.SIGN_METHODS.includes(method)) fail('VALIDATION', 'Choose how the signers sign')
        if (String(message).length > 500) fail('VALIDATION', 'Keep the message under 500 characters')
        if (!provider?.ref) fail('VALIDATION', 'The signing provider did not accept the request')
        if (!E.signable(d, entityId, today()).some((x) => x.id === docId)) fail('INVALID_TRANSITION', 'This document is already out for signature')
        const agreement = agreementId ? (d.agreements || []).find((a) => a.id === agreementId && a.entityId === entityId) || fail('NOT_FOUND', 'Agreement not found for this client') : null
        if (agreement?.signedOn) fail('INVALID_TRANSITION', 'That agreement is already signed')
        const list = signers.map((s, i) => {
          const hit = provider.signers?.find((x) => x.id === s.id) || fail('VALIDATION', 'The provider did not return a link for every signer')
          return { id: s.id, name: s.name.trim(), email: s.email.trim(), phone: String(s.phone || '').trim(), order: i + 1, role: s.role || 'Client', status: 'pending', url: hit.url || '', reminders: [] }
        })
        const r = { id: uid('es'), entityId, docId, docVersion: doc.versions.at(-1).v, agreementId, title: title.trim(), method, ordered: !!ordered && list.length > 1, message: String(message).trim(), provider: d.esignConfig?.provider || 'sandbox', providerRef: String(provider.ref), signers: list, sentAt: now(), by: u.id, expiresOn, history: [{ at: now(), by: u.id, text: `Sent to ${list.length} signer${list.length === 1 ? '' : 's'}` }] }
        ;(d.esignRequests ||= []).push(r)
        tellClient(d, r, u, `“${r.title}” is ready for your signature. Please sign by ${expiresOn}; the signing link was emailed to you.`)
        return done(r.id, { target: target(r), entityId, summary: `Sent “${r.title}” for signature to ${list.length} signer${list.length === 1 ? '' : 's'} through ${label(d)}` })
      })
    },

    // What the provider says now. In production this is the provider's webhook; in the sandbox the page simulates it.
    applyUpdate(actorId, id, patch) {
      return tx(actorId, 'esign.update', (d, u) => {
        requirePerm(u, 'esign.use', 'update a signature request')
        const r = mine(d, u, id)
        const err = E.checkUpdate(r, patch, today()); if (err) fail(err.includes('wait') ? 'INVALID_TRANSITION' : 'VALIDATION', err)
        const changed = []
        for (const p of patch.signers || []) {
          const s = r.signers.find((x) => x.id === p.id)
          if (s.status === p.status) continue
          s.status = p.status; if (p.status === 'signed' || p.status === 'declined') s.at = p.at || now(); if (p.reason) s.reason = String(p.reason).trim()
          changed.push(s); r.history.push({ at: s.at || now(), by: 'provider', text: `${s.name} ${p.status === 'viewed' ? 'opened the document' : p.status}${s.reason ? `: ${s.reason}` : ''}` })
        }
        const status = E.requestStatus(r, today())
        let summary = `${changed.length} signer update${changed.length === 1 ? '' : 's'} on “${r.title}”`
        if (status === 'completed' && !r.completedAt) {
          const doc = d.documents.find((x) => x.id === r.docId)
          const last = doc.versions.at(-1); const f = patch.signedFile
          doc.versions.push({ v: last.v + 1, fileName: f?.name || last.fileName.replace(/(\.[^.]+)?$/, '_signed.pdf'), size: f?.size || last.size, mime: 'application/pdf', sha256: f?.sha256 || '', at: now(), by: r.by, byType: 'staff', scan: 'clean', note: `Signed via ${E.PROVIDERS[r.provider]?.label || 'e-signature'} (${r.providerRef})`, sample: '' })
          r.completedAt = now(); r.signedVersion = last.v + 1
          const a = r.agreementId && (d.agreements || []).find((x) => x.id === r.agreementId)
          if (a && !a.signedOn) { a.signedOn = today(); a.docId = r.docId }
          if (r.by !== u.id) notify(d, r.by, { type: 'esign', title: `Signed: ${r.title}`, body: `${d.entities.find((e) => e.id === r.entityId)?.tradeName} · the signed copy is in Documents`, link: `/esign?r=${r.id}` })
          summary = `“${r.title}” was signed by everyone; the signed copy is filed in Documents${a ? ' and the agreement is marked signed' : ''}`
        } else if (status === 'declined' && changed.some((s) => s.status === 'declined')) {
          if (r.by !== u.id) notify(d, r.by, { type: 'esign', title: `Declined: ${r.title}`, body: changed.find((s) => s.status === 'declined').reason || '', link: `/esign?r=${r.id}` })
          summary = `A signer declined “${r.title}”`
        }
        return done(status, { target: target(r), entityId: r.entityId, summary })
      })
    },

    // One reminder a day for a signer who can sign now.
    remind(actorId, id, signerId) {
      return tx(actorId, 'esign.remind', (d, u) => {
        requirePerm(u, 'esign.use', 'remind a signer')
        const r = mine(d, u, id)
        if (!E.OPEN.includes(E.requestStatus(r, today()))) fail('INVALID_TRANSITION', 'This request is no longer waiting for signatures')
        const s = r.signers.find((x) => x.id === signerId) || fail('NOT_FOUND', 'Signer not found')
        if (!E.waitingOn(r).some((x) => x.id === s.id)) fail('INVALID_TRANSITION', r.ordered && s.status !== 'signed' ? `${s.name} signs after the signer before them` : `${s.name} has already signed`)
        if (s.reminders.some((day) => day === today())) fail('INVALID_TRANSITION', `${s.name} was already reminded today`)
        s.reminders.push(today()); r.history.push({ at: now(), by: u.id, text: `Reminder sent to ${s.name}` })
        tellClient(d, r, u, `A reminder: “${r.title}” is waiting for your signature until ${r.expiresOn}.`)
        return done(true, { target: target(r), entityId: r.entityId, summary: `Reminded a signer of “${r.title}”` })
      })
    },

    // Give signers more time.
    extend(actorId, id, expiresOn) {
      return tx(actorId, 'esign.extend', (d, u) => {
        requirePerm(u, 'esign.use', 'extend a signature request')
        const r = mine(d, u, id)
        const status = E.requestStatus(r, today())
        if (!E.OPEN.includes(status) && status !== 'expired') fail('INVALID_TRANSITION', 'Only a waiting or expired request can be extended')
        if (!(expiresOn > r.expiresOn)) fail('VALIDATION', 'Choose a date after the current deadline')
        if (expiresOn > addDays(today(), E.MAX_EXPIRY_DAYS)) fail('VALIDATION', `The deadline can be at most ${E.MAX_EXPIRY_DAYS} days away`)
        const before = r.expiresOn; r.expiresOn = expiresOn; r.history.push({ at: now(), by: u.id, text: `Deadline moved to ${expiresOn}` })
        return done(true, { target: target(r), entityId: r.entityId, before: { expiresOn: before }, after: { expiresOn }, summary: `Signing deadline of “${r.title}” extended` })
      })
    },

    cancel(actorId, id, reason) {
      return tx(actorId, 'esign.cancel', (d, u) => {
        requirePerm(u, 'esign.use', 'cancel a signature request')
        const r = mine(d, u, id)
        if (!String(reason || '').trim()) fail('VALIDATION', 'Say why you are cancelling')
        if (!E.OPEN.includes(E.requestStatus(r, today()))) fail('INVALID_TRANSITION', 'Only a request that is waiting for signatures can be cancelled')
        if (r.by !== u.id && !can(u, 'esign.manage')) fail('FORBIDDEN', 'Only the person who sent it, or the owner, can cancel')
        r.cancelledAt = now(); r.cancelReason = String(reason).trim(); r.history.push({ at: now(), by: u.id, text: `Cancelled: ${r.cancelReason}` })
        tellClient(d, r, u, `“${r.title}” no longer needs your signature. We will contact you if it is needed again.`)
        return done(true, { target: target(r), entityId: r.entityId, summary: `Cancelled the signature request “${r.title}”` })
      })
    },
  }
}
