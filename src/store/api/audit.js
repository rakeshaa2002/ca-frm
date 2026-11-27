// Audit files: planning, programme steps, workpapers (preparer/reviewer), sampling, findings and sign-offs.
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import * as A from '../../domain/audit.js'
import { uid } from '../../lib/rng.js'
import { fyOf, prevFy } from '../../lib/dates.js'

export function auditApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const get = (d, u, id, { edit = true } = {}) => {
    const f = (d.auditFiles || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Audit file not found')
    requireEntity(d, u, f.entityId)
    if (edit && f.signoffs.partner) fail('IMMUTABLE', 'The file is signed off and locked — raise a post-signing note instead')
    return f
  }
  const area = (f, key) => f.areas.find((a) => a.key === key) || fail('NOT_FOUND', 'Audit area not found')
  const ename = (d, id) => d.entities.find((e) => e.id === id)?.tradeName || id
  return {
    create(actorId, entityId, { type = 'statutory', title = '' }) {
      return tx(actorId, 'audit.create', (d, u) => {
        requirePerm(u, 'tasks.review', 'open audit files')
        requireEntity(d, u, entityId)
        const fy = prevFy(fyOf(today()))
        d.auditFiles ||= []
        if (d.auditFiles.some((x) => x.entityId === entityId && x.type === type && x.fyLabel === fy.label)) fail('DUPLICATE', `A ${A.AUDIT_TEMPLATES[type].label.toLowerCase()} file for ${fy.label} already exists`)
        const g = d.engagements.find((x) => x.entityId === entityId && x.service === 'stat_audit')
        const f = A.newAuditFile({ id: uid('af'), entityId, engagementId: g?.id || null, type, fyLabel: fy.label, title, by: u.id, at: now() })
        d.auditFiles.unshift(f)
        return done(f.id, { target: { type: 'auditFile', id: f.id, label: f.title }, entityId, summary: `Audit file opened: ${f.title} — ${ename(d, entityId)}` })
      })
    },
    setPlanning(actorId, id, { materiality, performanceMateriality, basis, risks }) {
      return tx(actorId, 'audit.planning', (d, u) => {
        requirePerm(u, 'tasks.review', 'approve audit planning')
        const f = get(d, u, id)
        const m = Math.round(Number(materiality) || 0), pm = Math.round(Number(performanceMateriality) || 0)
        if (m <= 0) fail('VALIDATION', 'Overall materiality must be a positive amount')
        if (pm <= 0 || pm > m) fail('VALIDATION', 'Performance materiality must be positive and not above overall materiality')
        if (!basis?.trim()) fail('VALIDATION', 'Record the benchmark and percentage used')
        const before = { ...f.planning, risks: undefined }
        f.planning = { materiality: m, performanceMateriality: pm, basis: basis.trim(), risks: (risks || f.planning.risks).filter((r) => r.area?.trim()), approvedBy: u.id, approvedAt: now() }
        return done(true, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Materiality set: ₹${(m / 100).toLocaleString('en-IN')} overall, ₹${(pm / 100).toLocaleString('en-IN')} performance (${f.planning.basis})`, before, after: { materiality: m, performanceMateriality: pm } })
      })
    },
    toggleStep(actorId, id, areaKey, stepId, doneFlag) {
      return tx(actorId, 'audit.step', (d, u) => {
        const f = get(d, u, id)
        if (f.signoffs.senior && !doneFlag) fail('INVALID_TRANSITION', 'Senior has signed — ask the reviewer to reopen the file')
        const s = area(f, areaKey).steps.find((x) => x.id === stepId) || fail('NOT_FOUND', 'Step not found')
        s.done = !!doneFlag; s.by = doneFlag ? u.id : null; s.at = doneFlag ? now() : null
        return done(true, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `${doneFlag ? 'Completed' : 'Reopened'} audit step ${s.id}: ${s.text}` })
      })
    },
    addWorkpaper(actorId, id, areaKey, { title, conclusion = '', docId = null }) {
      return tx(actorId, 'audit.workpaper', (d, u) => {
        const f = get(d, u, id)
        if (!title?.trim()) fail('VALIDATION', 'Give the workpaper a title')
        if (docId) { const doc = d.documents.find((x) => x.id === docId); if (!doc || doc.entityId !== f.entityId) fail('CROSS_ENTITY', 'Evidence must belong to the audited entity') }
        const a = area(f, areaKey)
        f.wpCounter[areaKey] = (f.wpCounter[areaKey] || 0) + 1
        const wp = { id: uid('wp'), ref: `${areaKey}${f.wpCounter[areaKey]}`, title: title.trim(), conclusion: conclusion.trim(), docId, preparedBy: u.id, preparedAt: now(), status: 'prepared', reviewedBy: null, reviewedAt: null, reviewNotes: [] }
        a.workpapers.push(wp)
        const reviewer = d.engagements.find((g) => g.id === f.engagementId)?.team?.manager
        if (reviewer && reviewer !== u.id) notify(d, reviewer, { type: 'review', title: `Workpaper ${wp.ref} ready for review`, body: `${ename(d, f.entityId)} — ${wp.title}`, link: `/compliance/audit/${f.id}` })
        return done(wp.id, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Workpaper ${wp.ref} prepared: ${wp.title}` })
      })
    },
    reviewWorkpaper(actorId, id, wpId, { ok, note = '' }) {
      return tx(actorId, ok ? 'audit.wp_review' : 'audit.wp_return', (d, u) => {
        requirePerm(u, 'tasks.review', 'review workpapers')
        const f = get(d, u, id)
        const wp = f.areas.flatMap((a) => a.workpapers).find((w) => w.id === wpId) || fail('NOT_FOUND', 'Workpaper not found')
        if (wp.preparedBy === u.id) fail('MAKER_CHECKER', 'You cannot review a workpaper you prepared')
        if (!ok && !note.trim()) fail('VALIDATION', 'Add a review note explaining what to fix')
        wp.status = ok ? 'reviewed' : 'returned'; wp.reviewedBy = ok ? u.id : null; wp.reviewedAt = ok ? now() : null
        if (note.trim()) wp.reviewNotes.push({ by: u.id, at: now(), text: note.trim() })
        if (!ok) notify(d, wp.preparedBy, { type: 'changes', title: `Review note on ${wp.ref}`, body: note, link: `/compliance/audit/${f.id}` })
        return done(wp.status, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Workpaper ${wp.ref} ${ok ? 'reviewed' : 'returned with review note'}${note ? ` — ${note}` : ''}` })
      })
    },
    resubmitWorkpaper(actorId, id, wpId, { conclusion }) {
      return tx(actorId, 'audit.wp_resubmit', (d, u) => {
        const f = get(d, u, id)
        const wp = f.areas.flatMap((a) => a.workpapers).find((w) => w.id === wpId) || fail('NOT_FOUND', 'Workpaper not found')
        if (wp.status !== 'returned') fail('INVALID_TRANSITION', 'Only returned workpapers can be resubmitted')
        if (conclusion?.trim()) wp.conclusion = conclusion.trim()
        wp.status = 'prepared'; wp.preparedBy = u.id; wp.preparedAt = now()
        return done(true, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Workpaper ${wp.ref} resubmitted after review notes` })
      })
    },
    addSample(actorId, id, areaKey, { population, populationValue = 0, size, method, exceptions = 0, notes = '' }) {
      return tx(actorId, 'audit.sample', (d, u) => {
        const f = get(d, u, id)
        const n = Number(size), pop = Number(population)
        if (!(pop > 0) || !(n > 0) || n > pop) fail('VALIDATION', 'Sample size must be between 1 and the population')
        if (!method) fail('VALIDATION', 'Choose the selection method')
        const s = { id: uid('sm'), population: pop, populationValue: Math.round(Number(populationValue) || 0), size: n, method, exceptions: Math.max(0, Number(exceptions) || 0), notes: notes.trim(), by: u.id, at: now() }
        area(f, areaKey).samples.push(s)
        return done(s.id, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Sample recorded in area ${areaKey}: ${n} of ${pop} (${method}), ${s.exceptions} exception(s)` })
      })
    },
    raiseFinding(actorId, id, { areaKey, severity = 'medium', title, detail = '', recommendation = '' }) {
      return tx(actorId, 'audit.finding', (d, u) => {
        const f = get(d, u, id)
        if (!title?.trim()) fail('VALIDATION', 'Summarise the finding')
        if (!A.FINDING_SEVERITY[severity]) fail('VALIDATION', 'Choose a severity')
        const x = { id: uid('fd'), areaKey, severity, title: title.trim(), detail: detail.trim(), recommendation: recommendation.trim(), managementResponse: '', status: 'open', raisedBy: u.id, at: now() }
        f.findings.unshift(x)
        return done(x.id, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Finding raised (${severity}): ${x.title}` })
      })
    },
    updateFinding(actorId, id, findingId, { status, managementResponse }) {
      return tx(actorId, 'audit.finding_update', (d, u) => {
        const f = get(d, u, id)
        const x = f.findings.find((y) => y.id === findingId) || fail('NOT_FOUND', 'Finding not found')
        const before = { status: x.status }
        if (managementResponse != null) x.managementResponse = managementResponse.trim()
        if (status) {
          if (!A.FINDING_STATUS[status]) fail('VALIDATION', 'Unknown status')
          if (status === 'resolved' && !can(u, 'tasks.review')) fail('FORBIDDEN', 'Only a reviewer can close findings')
          if (status !== 'open' && !x.managementResponse) fail('VALIDATION', 'Record management’s response first')
          x.status = status; x.closedBy = u.id; x.closedAt = now()
        }
        return done(true, { target: { type: 'auditFile', id }, entityId: f.entityId, summary: `Finding “${x.title}” ${status ? `→ ${status}` : 'response recorded'}`, before, after: { status: x.status } })
      })
    },
    signoff(actorId, id, level, { udin = '' } = {}) {
      return tx(actorId, `audit.signoff_${level}`, (d, u) => {
        const f = get(d, u, id)
        if (!A.SIGNOFF_LEVELS.some(([k]) => k === level)) fail('VALIDATION', 'Unknown sign-off level')
        const blockers = A.signoffBlockers(f, level, u, { udin })
        if (blockers.length) fail(blockers.some((b) => b.startsWith('Maker-checker')) ? 'MAKER_CHECKER' : blockers.some((b) => b.startsWith('Only')) ? 'FORBIDDEN' : 'VALIDATION', blockers[0], blockers)
        f.signoffs[level] = { by: u.id, at: now(), ...(level === 'partner' ? { udin: udin.trim().toUpperCase() } : {}) }
        if (level === 'partner') { f.signedAt = now() }
        const next = level === 'senior' ? d.engagements.find((g) => g.id === f.engagementId)?.team?.manager : level === 'manager' ? d.entities.find((e) => e.id === f.entityId)?.partnerId : null
        if (next && next !== u.id) notify(d, next, { type: 'review', title: `Audit file ready for ${level === 'senior' ? 'manager review' : 'partner approval'}`, body: `${ename(d, f.entityId)} — ${f.title}`, link: `/compliance/audit/${f.id}` })
        return done(true, { target: { type: 'auditFile', id, label: f.title }, entityId: f.entityId, summary: `Audit sign-off — ${A.SIGNOFF_LEVELS.find(([k]) => k === level)[1]}${level === 'partner' ? ` · UDIN ${udin.trim().toUpperCase()} · file locked` : ''}` })
      })
    },
  }
}
