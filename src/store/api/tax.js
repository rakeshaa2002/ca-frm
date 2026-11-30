// Tax & compliance records (Practice OS 04): ITR records with computation and review, notices register,
// e-invoice / e-way bill records, MCA meetings & resolutions, TDS certificates (Form 16/16A).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity } from '../../domain/rbac.js'
import * as IT from '../../domain/itax.js'
import { CUSTOM, alreadyRecorded, formPeriods, fyOfKey, periodStart, taxForms } from '../../domain/taxrecords.js'
import { containsPii } from '../../domain/chatbot.js'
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
    // ── Records of returns filed outside the app (a previous CA, or years before it). Work still to be filed stays in Compliance. ──
    saveTaxRecord(actorId, id, { entityId, form, name = '', periodKey, gstin = null, dueDate = null, filedOn, ackNo, docId = null }) {
      return tx(actorId, id ? 'taxrecord.update' : 'taxrecord.add', (d, u) => {
        requirePerm(u, 'tasks.file', 'record filed returns')
        d.taxRecords ||= []
        const old = id ? d.taxRecords.find((x) => x.id === id) || fail('NOT_FOUND', 'Record not found') : null
        const eid = old ? old.entityId : entityId
        requireEntity(d, u, eid)
        const e = ent(d, eid)
        const f = taxForms(today()).find((x) => x.id === form) || fail('VALIDATION', 'Choose the return')
        const custom = form === CUSTOM; const title = custom ? name.trim() : f.name
        const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v))
        if (!title) fail('VALIDATION', 'Add the name of the return')
        if (custom && containsPii(title)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in the name')
        if (!/^(\d{4}-(0[1-9]|1[0-2])|FY\d{4}-\d{2}(-[QI][1-4])?)$/.test(periodKey || '')) fail('VALIDATION', 'Choose the period')
        const period = formPeriods(form, fyOfKey(periodKey), e, today()).find((p) => p.key === periodKey) || fail('VALIDATION', 'Choose a period of this return that has started')
        const reg = f.group === 'gst' ? gstin || (e.gstins.length === 1 ? e.gstins[0].gstin : null) : null
        if (f.group === 'gst' && e.gstins.length > 1 && !reg) fail('VALIDATION', 'Choose the GSTIN')
        if (reg && !e.gstins.some((g) => g.gstin === reg)) fail('VALIDATION', 'Choose a GSTIN that belongs to this client')
        if (dueDate && !isDate(dueDate)) fail('VALIDATION', 'Check the due date')
        if (!isDate(filedOn)) fail('VALIDATION', 'Add the date it was filed')
        if (filedOn > today()) fail('VALIDATION', 'The filed date cannot be in the future')
        if (filedOn < periodStart(periodKey)) fail('VALIDATION', 'The filed date is before the period starts')
        const ack = String(ackNo || '').replace(/\s+/g, '').toUpperCase()
        if (!/^[A-Z0-9/-]{5,30}$/.test(ack) || /^[A-Z]{5}\d{4}[A-Z]$/.test(ack)) fail('VALIDATION', 'Enter the acknowledgement number (letters and numbers only)')
        if (form === 'itr' && !ACK.test(ack)) fail('VALIDATION', 'An income tax return acknowledgement number has 15 digits')
        if (docId && !d.documents.some((x) => x.id === docId && x.entityId === eid)) fail('VALIDATION', 'Choose a file that belongs to this client')
        const where = alreadyRecorded(d, eid, { form, periodKey, gstin: reg, name: title }, id)
        if (where) fail('DUPLICATE', `${title} ${period.label} ${{ compliance: 'is already tracked in Compliance. Record its filing there', na: 'is marked not applicable in Compliance. Undo that first', itr: 'already has an ITR record', added: 'has already been added' }[where]}`)
        if (d.taxRecords.some((x) => x.id !== id && x.entityId === eid && x.ackNo === ack) || d.obligations.some((o) => o.entityId === eid && o.filedRef === ack) || (d.itrRecords || []).some((r) => r.entityId === eid && r.ackNo === ack)) fail('DUPLICATE', 'This acknowledgement number is already used for another return of this client')
        const values = { form, name: title, category: f.category, period: { key: period.key, label: period.label }, gstin: reg, dueDate: dueDate || null, filedOn, ackNo: ack, docId: docId || null }
        const target = (rid) => ({ type: 'taxrecord', id: rid, label: `${title} ${period.label}` })
        if (old) {
          const before = structuredClone(Object.fromEntries(Object.keys(values).map((k) => [k, old[k]])))
          Object.assign(old, values, { updatedBy: u.id, updatedAt: now() })
          return done(id, { target: target(id), entityId: eid, before, after: values, summary: `Tax record updated for ${e.tradeName}: ${title} ${period.label}` })
        }
        const r = { id: uid('tr'), entityId: eid, ...values, createdBy: u.id, createdAt: now() }
        d.taxRecords.unshift(r)
        return done(r.id, { target: target(r.id), entityId: eid, after: values, summary: `Tax record added for ${e.tradeName}: ${title} ${period.label}, filed ${filedOn}` })
      })
    },
    removeTaxRecord(actorId, id) {
      return tx(actorId, 'taxrecord.remove', (d, u) => {
        requirePerm(u, 'compliance.override', 'remove tax records')
        const r = (d.taxRecords || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Record not found'); requireEntity(d, u, r.entityId)
        d.taxRecords = d.taxRecords.filter((x) => x.id !== id)
        return done(true, { target: { type: 'taxrecord', id, label: `${r.name} ${r.period.label}` }, entityId: r.entityId, before: { name: r.name, period: r.period.label, filedOn: r.filedOn, ackNo: r.ackNo }, summary: `Tax record removed: ${r.name} ${r.period.label}` })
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
