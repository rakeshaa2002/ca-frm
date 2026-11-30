// Documents: requests, quarantined uploads + scan, review, versioning and automated nudges
// (blueprint §10, §18 "Document portal": client sees own docs, infected file blocked, reminders deduplicated).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import { checkUpload, scanVerdict, dueNudges, docStatus, folderList, homeFor, CATEGORIES, RESTRICTED_CATEGORIES } from '../../domain/documents.js'
import { containsPii } from '../../domain/chatbot.js'
import { DOC_TYPES } from '../../data/templates.js'
import { uid } from '../../lib/rng.js'
import { addDays } from '../../lib/dates.js'
import { newDocRequest } from './helpers.js'

export function docsApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')
  const linkFor = (d, entityId) => d.portalLinks.find((l) => l.entityId === entityId && l.expiresAt > now())?.token || 'secure link'
  const canUseWhatsApp = (e) => !!e.contacts?.[0]?.whatsappConsent?.given

  function ensureClientScope(d, u, entityId) {
    if (u.role === 'client') { if (u.entityId !== entityId) fail('FORBIDDEN', 'Clients can only access their own documents') }
    else requireEntity(d, u, entityId)
  }

  const noPii = (text, what) => { if (containsPii(text)) fail('VALIDATION', `Do not put PAN or Aadhaar numbers in the ${what}`) }
  const checkFolder = (d, name) => { if (!folderList(d).includes(name)) fail('VALIDATION', 'Choose a folder from the list') }
  const checkCategory = (name) => { if (!CATEGORIES.includes(name)) fail('VALIDATION', 'Choose a category from the list') }
  // the person who uploaded a file cannot also approve it
  const notOwnUpload = (u, v) => { if (v?.byType === 'staff' && v.by === u.id) fail('MAKER_CHECKER', 'Someone else must verify a file you uploaded') }

  return {
    request(actorId, { entityId, taskId = null, docTypes = [], title, dueDate, note = '' }) {
      return tx(actorId, 'docs.request', (d, u) => {
        requirePerm(u, 'documents.request', 'request documents')
        requireEntity(d, u, entityId)
        const e = ent(d, entityId)
        const task = taskId ? d.tasks.find((t) => t.id === taskId) : null
        if (!docTypes.length && !title) fail('VALIDATION', 'Choose at least one document')
        const created = (docTypes.length ? docTypes : ['custom']).map((dt) => newDocRequest(d, { entity: e, task, docType: dt, title: dt === 'custom' ? title : `${DOC_TYPES[dt] || dt}${task?.period ? ` — ${task.period}` : ''}`, dueDate: dueDate || addDays(today(), 3), requestedBy: u.id, now: now(), today: today() }))
        const list = created.map((r) => r.title).join(', ')
        comm(d, { entityId, taskId, channel: 'portal', from: u.id, body: `Document request: ${list}.${note ? ` ${note}` : ''}`, template: 'doc_request', auto: true })
        comm(d, { entityId, taskId, channel: canUseWhatsApp(e) ? 'whatsapp' : 'email', from: u.id, subject: 'Documents needed', body: `Hello ${e.contacts?.[0]?.name?.split(' ')[0] || ''}, please share: ${list}. Upload from your phone — no password needed: ${linkFor(d, entityId)}`, template: 'doc_request', auto: true })
        if (task && task.status === 'in_progress') { task.status = 'waiting_client'; task.events.push({ id: uid('ev'), at: now(), by: u.id, type: 'status', from: 'in_progress', to: 'waiting_client', comment: `Requested: ${list}` }) }
        return done(created.map((r) => r.id), { target: { type: 'client', id: entityId }, entityId, summary: `Requested ${list} from ${e.tradeName}${canUseWhatsApp(e) ? ' (portal + WhatsApp)' : ' (portal + email — WhatsApp not consented)'}` })
      })
    },
    // Upload lands in quarantine (scan pending); finishScan releases or blocks it.
    // Staff choose the folder and category; for requests and client uploads they come from the document type.
    upload(actorId, { entityId, requestId = null, file, folder, category, title, period = '', expiresOn = null }) {
      return tx(actorId, 'docs.upload', (d, u) => {
        ensureClientScope(d, u, entityId)
        if (u.role !== 'client') requirePerm(u, 'documents.view', 'upload documents')
        const chk = checkUpload(file)
        if (!chk.ok) fail('VALIDATION', chk.reason)
        const rq = requestId ? d.docRequests.find((r) => r.id === requestId) || fail('NOT_FOUND', 'Request not found') : null
        if (rq && rq.entityId !== entityId) fail('FORBIDDEN', 'Request belongs to another client')
        if (rq && ['accepted', 'expired'].includes(rq.status)) fail('INVALID_TRANSITION', 'This request is already closed')
        let home = homeFor(rq?.docType)
        if (!rq && u.role !== 'client') {
          if (folder) checkFolder(d, folder)
          if (category) checkCategory(category)
          noPii(title, 'document name'); noPii(period, 'period')
          home = { folder: folder || home.folder, category: category || home.category }
        }
        const existing = rq ? d.documents.find((x) => x.requestId === rq.id) : null
        const version = { v: existing ? existing.versions.length + 1 : 1, fileName: file.name, size: file.size, mime: file.type || 'application/octet-stream', sha256: file.sha256 || '', at: now(), by: u.role === 'client' ? u.contactId || u.id : u.id, byType: u.role === 'client' ? 'client' : 'staff', scan: 'pending', note: u.role === 'client' ? 'Uploaded via client portal' : 'Uploaded by staff', sample: file.sample || '' }
        let doc = existing
        if (doc) doc.versions.push(version)
        else {
          doc = { id: uid('d'), entityId, ...home, title: title || rq?.title || file.name, docType: rq?.docType || null, period: period || rq?.period || '', sensitivity: RESTRICTED_CATEGORIES.includes(home.category) ? 'restricted' : 'confidential', retentionYears: 8, expiresOn: (u.role !== 'client' && expiresOn) || null, requestId: rq?.id || null, taskId: rq?.taskId || null, tags: [], versions: [version], ocrText: '' }
          d.documents.push(doc)
          if (rq) rq.documentIds.push(doc.id)
        }
        return done({ docId: doc.id, version: version.v }, { target: { type: 'document', id: doc.id, label: doc.title }, entityId, summary: `Uploaded “${file.name}” (${Math.round(file.size / 1024)} KB, sha256 ${String(file.sha256 || '').slice(0, 12)}…) — quarantined pending malware scan` })
      })
    },
    finishScan(docId, version) {
      return tx('system', 'docs.scan', (d) => {
        const doc = d.documents.find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        const v = doc.versions.find((x) => x.v === version) || doc.versions.at(-1)
        if (v.scan !== 'pending') return done(v.scan, { summary: 'Scan already completed' })
        v.scan = scanVerdict(v.fileName, v.sample || '')
        const rq = doc.requestId && d.docRequests.find((r) => r.id === doc.requestId)
        const e = d.entities.find((x) => x.id === doc.entityId)
        const owner = rq ? (d.tasks.find((t) => t.id === rq.taskId)?.assigneeId || rq.requestedBy) : null
        if (v.scan === 'infected') {
          v.note = 'Blocked: malware signature detected — file quarantined, not available for download'
          if (owner) notify(d, owner, { type: 'security', title: `Upload blocked — ${e.tradeName}`, body: `“${v.fileName}” failed the malware scan`, link: '/documents?view=requests' })
          if (v.byType === 'client') comm(d, { entityId: e.id, channel: 'portal', from: 'system', body: `We couldn’t accept “${v.fileName}” — it failed our security scan. Please upload a clean copy (PDF or photo).`, auto: true })
          return done('infected', { target: { type: 'document', id: doc.id }, entityId: e.id, summary: `Malware scan BLOCKED “${v.fileName}” (quarantined)` })
        }
        if (rq && ['requested', 'rejected'].includes(rq.status)) { rq.status = 'uploaded'; rq.uploadedAt = now() }
        if (owner && owner !== v.by) notify(d, owner, { type: 'upload', title: v.byType === 'client' ? `${e.tradeName} uploaded ${rq?.title || doc.title}` : `Added for ${e.tradeName}: ${rq?.title || doc.title}`, body: 'Scan clean — ready for your review', link: rq?.taskId ? `/work/task/${rq.taskId}` : '/documents?view=requests' })
        if (v.byType === 'client') comm(d, { entityId: e.id, taskId: rq?.taskId || null, channel: 'portal', direction: 'in', from: 'client', body: `Uploaded: ${rq?.title || doc.title} (${v.fileName})`, auto: true })
        return done('clean', { target: { type: 'document', id: doc.id }, entityId: e.id, summary: `Malware scan clean — “${v.fileName}” released` })
      })
    },
    review(actorId, requestId, { accept, reason = '' }) {
      return tx(actorId, accept ? 'docs.accept' : 'docs.reject', (d, u) => {
        requirePerm(u, 'documents.review', 'review client documents')
        const rq = d.docRequests.find((r) => r.id === requestId) || fail('NOT_FOUND', 'Request not found')
        requireEntity(d, u, rq.entityId)
        if (rq.status !== 'uploaded') fail('INVALID_TRANSITION', 'Nothing uploaded to review yet')
        const e = ent(d, rq.entityId)
        const doc = d.documents.find((x) => x.id === rq.documentIds.at(-1))
        const latest = doc?.versions.at(-1)
        if (accept) {
          notOwnUpload(u, latest)
          if (latest && latest.scan !== 'clean') fail('INVALID_TRANSITION', latest.scan === 'pending' ? 'The newest file is still being scanned' : 'The newest file was blocked by the virus scan — ask for a new copy')
          if (doc) doc.verified = { v: latest.v, by: u.id, at: now() }
          rq.status = 'accepted'; rq.acceptedAt = now(); rq.acceptedBy = u.id
          const task = rq.taskId && d.tasks.find((t) => t.id === rq.taskId)
          if (task) {
            const open = d.docRequests.filter((r) => task.docRequestIds.includes(r.id) && r.status !== 'accepted')
            task.events.push({ id: uid('ev'), at: now(), by: u.id, type: 'document', comment: `Accepted ${rq.title}` })
            if (!open.length && task.status === 'waiting_client') notify(d, task.assigneeId, { type: 'task', title: `All documents in — ${task.title}`, body: 'Resume work', link: `/work/task/${task.id}` })
          }
        } else {
          if (!reason.trim()) fail('VALIDATION', 'Tell the client what is wrong with the file')
          rq.status = 'rejected'; rq.rejectionReason = reason; rq.requestedOn = today(); rq.nudges = [...(rq.nudges || []), { on: today(), channel: 'portal', step: 0, auto: true, note: 're-request' }]; rq.escalatedAt = null
          comm(d, { entityId: e.id, taskId: rq.taskId, channel: canUseWhatsApp(e) ? 'whatsapp' : 'email', from: u.id, body: `We couldn’t use the ${rq.title}: ${reason}. Please re-upload: ${linkFor(d, e.id)}`, template: 'doc_rejected', auto: true })
        }
        return done(rq.status, { target: { type: 'docRequest', id: rq.id, label: rq.title }, entityId: rq.entityId, summary: `${accept ? 'Accepted' : 'Rejected'} ${rq.title} from ${e.tradeName}${reason ? ` — ${reason}` : ''}` })
      })
    },
    // Automated chasing — idempotent per request/channel/day; escalates to a human when the deadline is at risk.
    runNudges() {
      return tx('system', 'docs.nudges', (d) => {
        let sent = 0, escalated = 0
        for (const rq of d.docRequests) {
          const e = d.entities.find((x) => x.id === rq.entityId); if (!e) continue
          const task = rq.taskId && d.tasks.find((t) => t.id === rq.taskId)
          const { nudges, escalate } = dueNudges(rq, today(), { whatsappConsent: canUseWhatsApp(e), deadline: task?.statutoryDue || task?.dueDate || rq.dueDate })
          for (const n of nudges) {
            rq.nudges.push({ ...n, auto: true })
            comm(d, { entityId: e.id, taskId: rq.taskId, channel: n.channel, from: 'system', subject: n.channel === 'email' ? `Reminder: ${rq.title}` : '', body: `${n.step >= 7 ? 'Second reminder' : 'Gentle reminder'}: we are still waiting for the ${rq.title}. Upload here: ${linkFor(d, e.id)}`, template: 'auto_reminder', auto: true, status: 'delivered' })
            sent++
          }
          if (escalate) {
            const to = task?.assigneeId || rq.requestedBy
            rq.escalatedTo = to; rq.escalatedAt = now()
            notify(d, to, { type: 'escalation', title: `Deadline at risk — ${rq.title}`, body: `${e.tradeName} hasn’t uploaded yet. Auto-reminders sent: ${rq.nudges.length}. Please call the client.`, link: task ? `/work/task/${task.id}` : '/documents?view=requests' })
            escalated++
          }
        }
        return done({ sent, escalated }, { summary: `Nudge engine run — ${sent} reminder(s) sent, ${escalated} escalation(s)` })
      })
    },
    // Verify a file that did not come through a request (requests are accepted or rejected with review()).
    verify(actorId, docId) {
      return tx(actorId, 'docs.verify', (d, u) => {
        requirePerm(u, 'documents.review', 'verify documents')
        const doc = d.documents.find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        requireEntity(d, u, doc.entityId)
        const rq = doc.requestId ? d.docRequests.find((r) => r.id === doc.requestId) : null
        if (rq?.status === 'uploaded') fail('INVALID_TRANSITION', 'Accept or reject this file on its request')
        if (docStatus(doc, rq) !== 'pending') fail('INVALID_TRANSITION', 'This file is not waiting for review')
        const v = doc.versions.at(-1)
        notOwnUpload(u, v)
        doc.verified = { v: v.v, by: u.id, at: now() }
        return done('verified', { target: { type: 'document', id: docId, label: doc.title }, entityId: doc.entityId, summary: `Verified ${doc.title} (v${v.v})` })
      })
    },
    // Move a document to another folder, or correct its category or period.
    organise(actorId, docId, patch = {}) {
      return tx(actorId, 'docs.organise', (d, u) => {
        requirePerm(u, 'documents.review', 'organise documents')
        const doc = d.documents.find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        requireEntity(d, u, doc.entityId)
        const before = { folder: doc.folder, category: doc.category, period: doc.period }
        if (patch.folder !== undefined) { checkFolder(d, patch.folder); doc.folder = patch.folder }
        if (patch.category !== undefined) {
          checkCategory(patch.category); doc.category = patch.category
          if (RESTRICTED_CATEGORIES.includes(doc.category)) doc.sensitivity = 'restricted' // never lowered automatically
        }
        if (patch.period !== undefined) { const p = String(patch.period).trim().slice(0, 40); noPii(p, 'period'); doc.period = p }
        return done(true, { target: { type: 'document', id: docId, label: doc.title }, entityId: doc.entityId, summary: `Organised ${doc.title}`, before, after: { folder: doc.folder, category: doc.category, period: doc.period } })
      })
    },
    addFolder(actorId, name) {
      return tx(actorId, 'docs.folder_add', (d, u) => {
        requirePerm(u, 'documents.review', 'add folders')
        const clean = String(name || '').replace(/\s+/g, ' ').trim()
        if (clean.length < 2 || clean.length > 40) fail('VALIDATION', 'Use 2 to 40 characters for the folder name')
        noPii(clean, 'folder name')
        if (['all documents', ...folderList(d).map((f) => f.toLowerCase())].includes(clean.toLowerCase())) fail('CONFLICT', 'A folder with this name already exists')
        d.docFolders ||= []
        d.docFolders.push({ id: uid('df'), name: clean, by: u.id, at: now() })
        return done(clean, { summary: `Added document folder “${clean}”` })
      })
    },
    removeFolder(actorId, name) {
      return tx(actorId, 'docs.folder_remove', (d, u) => {
        requirePerm(u, 'documents.review', 'remove folders')
        if (!(d.docFolders || []).some((f) => f.name === name)) fail('NOT_FOUND', 'Only folders your firm added can be removed')
        if (d.documents.some((x) => x.folder === name)) fail('CONFLICT', 'Move the documents in this folder first')
        d.docFolders = d.docFolders.filter((f) => f.name !== name)
        return done(true, { summary: `Removed document folder “${name}”` })
      })
    },
    setExpiry(actorId, docId, expiresOn) {
      return tx(actorId, 'docs.expiry', (d, u) => {
        requirePerm(u, 'documents.review', 'edit documents')
        const doc = d.documents.find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        requireEntity(d, u, doc.entityId)
        doc.expiresOn = expiresOn || null
        return done(true, { target: { type: 'document', id: docId }, entityId: doc.entityId, summary: `Expiry date set to ${expiresOn || 'none'} for ${doc.title}` })
      })
    },
    // Signed, short-lived download (simulated) — logged; blocked if the latest version is not clean.
    downloadLink(actorId, docId) {
      return tx(actorId, 'docs.download', (d, u) => {
        const doc = d.documents.find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        ensureClientScope(d, u, doc.entityId)
        const v = doc.versions.at(-1)
        if (v.scan !== 'clean') fail('FORBIDDEN', v.scan === 'pending' ? 'File is still being scanned' : 'File is quarantined (failed malware scan)')
        if (doc.sensitivity === 'restricted' && u.role !== 'client' && !can(u, 'clients.reveal')) fail('FORBIDDEN', 'Restricted document — your role cannot download it')
        return done({ url: `https://files.iyermenon.demo/signed/${doc.id}?exp=${now() + 300000}`, expiresInSec: 300 }, { target: { type: 'document', id: doc.id, label: doc.title }, entityId: doc.entityId, summary: `Signed download link issued (5 min) for ${doc.title}` })
      })
    },
  }
}
