// Tax & compliance records (Practice OS 04): ITR records with computation and review, notices register,
// e-invoice / e-way bill records, MCA meetings & resolutions, TDS certificates (Form 16/16A).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity } from '../../domain/rbac.js'
import * as IT from '../../domain/itax.js'
import { uid, hashStr } from '../../lib/rng.js'

const ACK = /^\d{15}$/
export function taxApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')
  const itr = (d, id) => (d.itrRecords || []).find((r) => r.id === id) || fail('NOT_FOUND', 'ITR record not found')
  const num = (v) => Math.round(Number(v) || 0)
  return {
    // ── Income tax ──
    saveItr(actorId, id, patch) {
      return tx(actorId, 'itr.save', (d, u) => {
        requirePerm(u, 'itr.edit', 'prepare income-tax returns')
        const r = itr(d, id); requireEntity(d, u, r.entityId)
        if (['filed', 'processed'].includes(r.status)) fail('IMMUTABLE', 'A filed return cannot be edited — prepare a revised return')
        for (const k of ['income', 'deductions', 'taxesPaid', 'ais']) if (patch[k]) r[k] = Object.fromEntries(Object.entries({ ...r[k], ...patch[k] }).map(([a, b]) => [a, num(b)]))
        if (patch.regime) r.regime = patch.regime === 'old' ? 'old' : 'new'
        if (patch.notes != null) r.notes = patch.notes
        if (r.status !== 'draft') { r.status = 'draft'; r.reviewedBy = null }
        r.updatedBy = u.id; r.updatedAt = now()
        return done(true, { target: { type: 'itr', id, label: `${r.form} ${r.ay}` }, entityId: r.entityId, summary: `ITR data updated for ${ent(d, r.entityId).tradeName} (${r.ay})` })
      })
    },
    computeItr(actorId, id) {
      return tx(actorId, 'itr.compute', (d, u) => {
        requirePerm(u, 'itr.edit', 'compute tax')
        const r = itr(d, id); const e = ent(d, r.entityId); requireEntity(d, u, r.entityId)
        if (['filed', 'processed'].includes(r.status)) fail('IMMUTABLE', 'Return already filed')
        const c = IT.computeTax(r, e.type)
        r.computation = { ...c, ruleset: IT.RULESET, at: now(), by: u.id }
        r.comparison = IT.bestRegime(r, e.type) ? { new: IT.computeTax(r, e.type, 'new').total, old: IT.computeTax(r, e.type, 'old').total } : null
        r.status = 'computed'; r.preparedBy = u.id
        return done({ total: c.total, net: c.net }, { target: { type: 'itr', id, label: `${r.form} ${r.ay}` }, entityId: r.entityId, summary: `Tax computed for ${e.tradeName} ${r.ay}: liability ₹${c.total.toLocaleString('en-IN')}, ${c.net >= 0 ? `payable ₹${c.payable.toLocaleString('en-IN')}` : `refund ₹${c.refund.toLocaleString('en-IN')}`} (${IT.RULESET})` })
      })
    },
    reviewItr(actorId, id) {
      return tx(actorId, 'itr.review', (d, u) => {
        requirePerm(u, 'tasks.review', 'review returns')
        const r = itr(d, id); requireEntity(d, u, r.entityId)
        if (r.status !== 'computed') fail('INVALID_TRANSITION', 'Compute the tax before review')
        if (r.preparedBy === u.id) fail('MAKER_CHECKER', 'The preparer cannot review their own computation')
        const flags = IT.aisDifferences(r).filter((x) => x.flag)
        if (flags.length && !r.notes?.trim()) fail('VALIDATION', `Explain the ${flags.length} AIS/26AS difference(s) in the notes before review`)
        r.status = 'reviewed'; r.reviewedBy = u.id; r.reviewedAt = now()
        notify(d, r.preparedBy, { type: 'review', title: `ITR reviewed — ${ent(d, r.entityId).tradeName}`, body: 'Ready to file on the income-tax portal', link: `/compliance/itr/${r.id}` })
        return done(true, { target: { type: 'itr', id }, entityId: r.entityId, summary: `ITR ${r.ay} reviewed for ${ent(d, r.entityId).tradeName}` })
      })
    },
    fileItr(actorId, id, { ackNo, filedOn }) {
      return tx(actorId, 'itr.file', (d, u) => {
        requirePerm(u, 'tasks.file', 'record filing')
        const r = itr(d, id); requireEntity(d, u, r.entityId)
        if (r.estimate) fail('VALIDATION', 'This is an advance-tax projection — file the return after the year ends')
        if (r.status !== 'reviewed') fail('INVALID_TRANSITION', 'Only reviewed returns can be marked filed')
        if (!ACK.test(String(ackNo || '').trim())) fail('VALIDATION', 'Acknowledgement number must be 15 digits')
        r.status = 'filed'; r.ackNo = String(ackNo).trim(); r.filedOn = filedOn || today(); r.filedBy = u.id
        if (r.computation?.refund > 0) r.refund = { status: 'expected', amount: r.computation.refund }
        return done(true, { target: { type: 'itr', id }, entityId: r.entityId, summary: `ITR ${r.ay} filed for ${ent(d, r.entityId).tradeName} — ack ${r.ackNo} (filed on the income-tax portal; evidence recorded)` })
      })
    },
    setRefund(actorId, id, { status, amount }) {
      return tx(actorId, 'itr.refund', (d, u) => {
        requirePerm(u, 'itr.edit', 'track refunds')
        const r = itr(d, id); requireEntity(d, u, r.entityId)
        if (!['expected', 'issued', 'adjusted', 'failed'].includes(status)) fail('VALIDATION', 'Unknown refund status')
        r.refund = { status, amount: num(amount ?? r.refund?.amount), at: now() }
        if (status === 'issued') r.status = 'processed'
        return done(true, { target: { type: 'itr', id }, entityId: r.entityId, summary: `Refund for ${r.ay}: ${status} ₹${r.refund.amount.toLocaleString('en-IN')}` })
      })
    },
    // ── Notices ──
    addNotice(actorId, entityId, { dept, section, ref, period = '', issuedOn, replyBy, demand = 0, summary = '' }) {
      return tx(actorId, 'notice.add', (d, u) => {
        requirePerm(u, 'itr.edit', 'record notices')
        ent(d, entityId); requireEntity(d, u, entityId)
        if (!['GST', 'Income Tax', 'TDS', 'MCA'].includes(dept)) fail('VALIDATION', 'Choose the department')
        if (!section?.trim() || !replyBy) fail('VALIDATION', 'Section and reply-by date are required')
        const n = { id: uid('nt'), entityId, dept, section: section.trim(), ref: ref?.trim() || `DIN-${hashStr(`${entityId}${now()}`).toString(36).toUpperCase()}`, period, issuedOn: issuedOn || today(), replyBy, demand: num(demand), summary: summary.trim(), status: 'received', ownerId: u.id, history: [{ at: now(), by: u.id, status: 'received', note: 'Notice recorded' }] }
        d.notices ||= []; d.notices.unshift(n)
        return done(n.id, { target: { type: 'notice', id: n.id, label: n.section }, entityId, summary: `${dept} notice ${n.section} recorded — reply by ${replyBy}` })
      })
    },
    updateNotice(actorId, id, { status, note = '' }) {
      return tx(actorId, 'notice.update', (d, u) => {
        requirePerm(u, 'itr.edit', 'update notices')
        const n = (d.notices || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Notice not found'); requireEntity(d, u, n.entityId)
        const flow = { received: ['drafting'], drafting: ['replied'], replied: ['hearing', 'closed'], hearing: ['replied', 'closed'] }
        if (!flow[n.status]?.includes(status)) fail('INVALID_TRANSITION', `Cannot move a notice from ${n.status} to ${status}`)
        if (status === 'closed' && !note.trim()) fail('VALIDATION', 'Record the outcome (order / dropped / demand paid)')
        n.history.push({ at: now(), by: u.id, status, note: note.trim() }); n.status = status
        return done(true, { target: { type: 'notice', id }, entityId: n.entityId, summary: `Notice ${n.section}: ${status}${note ? ` — ${note}` : ''}` })
      })
    },
    // ── e-invoice / e-way records (simulated generation) ──
    recordIrn(actorId, journalId) {
      return tx(actorId, 'gst.irn', (d, u) => {
        requirePerm(u, 'accounting.create', 'record e-invoice details')
        const j = d.books.journals.find((x) => x.id === journalId) || fail('NOT_FOUND', 'Invoice not found'); requireEntity(d, u, j.entityId)
        if (j.status !== 'posted' || j.type !== 'sales') fail('VALIDATION', 'IRN applies to posted sales invoices')
        d.books.einvoice ||= {}
        if (d.books.einvoice[journalId]?.irn) fail('DUPLICATE', 'IRN already recorded for this invoice')
        const h = (s) => Math.abs(hashStr(s)).toString(16).padStart(8, '0')
        const irn = Array.from({ length: 8 }, (_, i) => h(`${journalId}-${i}`)).join('').slice(0, 64)
        d.books.einvoice[journalId] = { ...(d.books.einvoice[journalId] || {}), irn, ackNo: String(112600000000000 + (Math.abs(hashStr(journalId)) % 99999999)), irnAt: now(), by: u.id, simulated: true }
        return done(irn, { target: { type: 'journal', id: journalId, label: j.number }, entityId: j.entityId, summary: `IRN recorded for ${j.number} (sandbox — real generation requires an IRP/GSP connection)` })
      })
    },
    recordEwb(actorId, journalId, { vehicle, distanceKm }) {
      return tx(actorId, 'gst.ewb', (d, u) => {
        requirePerm(u, 'accounting.create', 'record e-way bills')
        const j = d.books.journals.find((x) => x.id === journalId) || fail('NOT_FOUND', 'Invoice not found'); requireEntity(d, u, j.entityId)
        if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(String(vehicle || '').replace(/[\s-]/g, '').toUpperCase())) fail('VALIDATION', 'Enter a vehicle number like KA05AB1234')
        const km = Number(distanceKm); if (!(km > 0)) fail('VALIDATION', 'Enter the distance')
        d.books.einvoice ||= {}
        const ewb = String(100000000000 + (Math.abs(hashStr(`${journalId}ewb`)) % 899999999999)).slice(0, 12)
        const validDays = Math.max(1, Math.ceil(km / 200))
        d.books.einvoice[journalId] = { ...(d.books.einvoice[journalId] || {}), ewb, vehicle: String(vehicle).replace(/[\s-]/g, '').toUpperCase(), distanceKm: km, ewbValidTill: now() + validDays * 86400000 }
        return done(ewb, { target: { type: 'journal', id: journalId, label: j.number }, entityId: j.entityId, summary: `E-way bill ${ewb} recorded for ${j.number} (valid ${validDays} day(s), sandbox)` })
      })
    },
    // ── MCA meetings & resolutions ──
    addMeeting(actorId, entityId, { type, date, agenda = '' }) {
      return tx(actorId, 'mca.meeting', (d, u) => {
        requirePerm(u, 'itr.edit', 'record meetings')
        const e = ent(d, entityId); requireEntity(d, u, entityId)
        if (!(e.cin || e.llpin)) fail('VALIDATION', 'Meetings register applies to companies and LLPs')
        if (!['Board meeting', 'AGM', 'EGM', 'Partners meeting', 'Committee meeting'].includes(type)) fail('VALIDATION', 'Choose the meeting type')
        if (!date) fail('VALIDATION', 'Date is required')
        const m = { id: uid('mt'), entityId, type, date, agenda: agenda.trim(), resolutions: [], minutesSigned: false, createdBy: u.id, at: now() }
        d.meetings ||= []; d.meetings.unshift(m)
        return done(m.id, { target: { type: 'meeting', id: m.id, label: `${type} ${date}` }, entityId, summary: `${type} on ${date} recorded for ${e.tradeName}` })
      })
    },
    addResolution(actorId, meetingId, { text, kind = 'ordinary' }) {
      return tx(actorId, 'mca.resolution', (d, u) => {
        requirePerm(u, 'itr.edit', 'record resolutions')
        const m = (d.meetings || []).find((x) => x.id === meetingId) || fail('NOT_FOUND', 'Meeting not found'); requireEntity(d, u, m.entityId)
        if (m.minutesSigned) fail('IMMUTABLE', 'Minutes are signed — record a fresh meeting')
        if (!text?.trim()) fail('VALIDATION', 'Resolution text is required')
        const r = { id: uid('rs'), text: text.trim(), kind: kind === 'special' ? 'special' : kind === 'board_mgt14' ? 'board_mgt14' : 'ordinary', mgt14Required: kind !== 'ordinary', mgt14: null }
        m.resolutions.push(r)
        return done(r.id, { target: { type: 'meeting', id: m.id }, entityId: m.entityId, summary: `Resolution added (${r.kind}): ${r.text.slice(0, 60)}${r.mgt14Required ? ' — MGT-14 within 30 days' : ''}` })
      })
    },
    signMinutes(actorId, meetingId) {
      return tx(actorId, 'mca.minutes', (d, u) => {
        requirePerm(u, 'itr.edit', 'record minutes')
        const m = (d.meetings || []).find((x) => x.id === meetingId) || fail('NOT_FOUND', 'Meeting not found'); requireEntity(d, u, m.entityId)
        if (!m.resolutions.length) fail('VALIDATION', 'Add the resolutions passed before signing minutes')
        m.minutesSigned = true; m.minutesSignedAt = now()
        return done(true, { target: { type: 'meeting', id: m.id }, entityId: m.entityId, summary: `Minutes signed for ${m.type} ${m.date}` })
      })
    },
    fileMgt14(actorId, meetingId, resolutionId, { srn }) {
      return tx(actorId, 'mca.mgt14', (d, u) => {
        requirePerm(u, 'tasks.file', 'record MCA filings')
        const m = (d.meetings || []).find((x) => x.id === meetingId) || fail('NOT_FOUND', 'Meeting not found'); requireEntity(d, u, m.entityId)
        const r = m.resolutions.find((x) => x.id === resolutionId) || fail('NOT_FOUND', 'Resolution not found')
        if (!r.mgt14Required) fail('VALIDATION', 'This resolution does not need MGT-14')
        if (!/^[A-Z]{1,2}\d{7,9}$/.test(String(srn || '').trim().toUpperCase())) fail('VALIDATION', 'Enter the SRN (e.g. AB1234567)')
        r.mgt14 = { srn: String(srn).trim().toUpperCase(), on: today(), by: u.id }
        return done(true, { target: { type: 'meeting', id: m.id }, entityId: m.entityId, summary: `MGT-14 filed for resolution — SRN ${r.mgt14.srn}` })
      })
    },
    // ── TDS certificates ──
    issueTdsCert(actorId, entityId, { form, quarter, deductee, amount, tds }) {
      return tx(actorId, 'tds.certificate', (d, u) => {
        requirePerm(u, 'accounting.create', 'issue TDS certificates')
        requireEntity(d, u, entityId)
        if (!['16', '16A', '27D'].includes(form)) fail('VALIDATION', 'Form must be 16, 16A or 27D')
        if (!deductee?.trim()) fail('VALIDATION', 'Deductee is required')
        d.books.tdsCerts ||= []
        if (d.books.tdsCerts.some((c) => c.entityId === entityId && c.form === form && c.quarter === quarter && c.deductee === deductee)) fail('DUPLICATE', 'Certificate already issued for this deductee and period')
        const c = { id: uid('tc'), entityId, form, quarter, deductee: deductee.trim(), amount: num(amount), tds: num(tds), issuedOn: today(), by: u.id, certNo: `${form}-${quarter}-${String(d.books.tdsCerts.length + 1).padStart(4, '0')}` }
        d.books.tdsCerts.push(c)
        return done(c.id, { entityId, summary: `Form ${form} ${c.certNo} issued to ${c.deductee} (downloaded from TRACES; record kept here)` })
      })
    },
  }
}
