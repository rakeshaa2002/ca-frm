// Document library, communication threads and notifications. ALL DATA IS FICTIONAL.
import { rng, fakeSha256 } from '../../lib/rng.js'
import { homeFor } from '../../domain/documents.js'
import { addDays, msOf, fmtMonth, monthKey, addMonths, monthStart, dateOf } from '../../lib/dates.js'

const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }

export function seedDocuments(db, { curFy, today, focus }) {
  const r = rng('docs-v2')
  const docs = []
  let n = 0
  const add = (e, folder, title, ext, o = {}) => {
    const id = `d_${(++n).toString().padStart(3, '0')}`
    const versions = []
    const vcount = o.versions || 1
    for (let v = 1; v <= vcount; v++) {
      const at = msOf(addDays(o.date || addDays(today, -r.int(20, 300)), (v - 1) * 9), 11 + v, 15)
      versions.push({ v, fileName: `${title.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}${v > 1 ? `_v${v}` : ''}.${ext}`, size: r.int(80, 2400) * 1024, mime: MIME[ext], sha256: fakeSha256(`${id}-${v}`), at, by: o.by || 'u_meera', byType: o.byType || 'staff', scan: 'clean', note: v === 1 ? 'Initial upload' : r.pick(['Signed copy', 'Revised figures', 'Client re-uploaded clearer scan']) })
    }
    docs.push({ id, entityId: e.id, folder, category: o.category || 'Other', title, docType: o.docType || null, period: o.period || '', sensitivity: o.sensitivity || 'normal', retentionYears: o.retention || 8, expiresOn: o.expiresOn || null, requestId: o.requestId || null, taskId: o.taskId || null, tags: o.tags || [], versions, ocrText: o.ocr || '' })
    return docs.at(-1)
  }
  const prevLabel = `FY ${curFy.startYear - 1}-${String(curFy.startYear).slice(2)}`
  for (const e of db.entities) {
    add(e, 'Client onboarding', `PAN — ${e.legalName}`, 'jpg', { category: 'PAN', sensitivity: 'restricted', docType: 'pan', ocr: `INCOME TAX DEPARTMENT Permanent Account Number ${e.pan} ${e.legalName.toUpperCase()}` })
    if (e.gstins.length) add(e, 'Client onboarding', 'GST registration certificate (REG-06)', 'pdf', { category: 'GST registration', docType: 'gst_reg', ocr: `Form GST REG-06 Registration Certificate GSTIN ${e.gstins[0].gstin} Legal name ${e.legalName}` })
    if (e.cin) add(e, 'Client onboarding', 'Certificate of incorporation', 'pdf', { category: 'Incorporation / deed', docType: 'coi', ocr: `Certificate of Incorporation ${e.legalName} CIN ${e.cin}` })
    if (e.llpin) add(e, 'Client onboarding', 'LLP incorporation certificate & agreement', 'pdf', { category: 'Incorporation / deed', docType: 'llp_agreement', versions: 2, ocr: `LLPIN ${e.llpin} ${e.legalName}` })
    if (e.type === 'Partnership') add(e, 'Client onboarding', 'Partnership deed (registered)', 'pdf', { category: 'Incorporation / deed', versions: 2 })
    if (e.type === 'Trust') add(e, 'Client onboarding', 'Trust deed & 12A/80G registration', 'pdf', { category: 'Incorporation / deed' })
    if (e.type !== 'Individual') add(e, 'Client onboarding', 'Rent agreement — registered office', 'pdf', { category: 'Agreement', expiresOn: e.id === 'e_kavya' ? addDays(today, -12) : e.id === 'e_orbit' ? addDays(today, 21) : addDays(today, r.int(90, 500)), ocr: 'Leave and licence agreement' })
    for (const d of e.dscs) add(e, 'Client onboarding', `DSC certificate — ${d.holder}`, 'pdf', { category: 'DSC certificate', expiresOn: d.expiresOn, sensitivity: 'confidential', docType: 'dsc' })
    add(e, 'Client onboarding', `Engagement letter — ${curFy.label}`, 'pdf', { category: 'Engagement letter', period: curFy.label, date: addDays(curFy.start, r.int(0, 20)), by: 'u_rajiv', ocr: `Engagement letter ${e.legalName} scope of services fees` })
    if (['Pvt Ltd', 'Public Ltd', 'LLP', 'Trust'].includes(e.type) || e.flags?.taxAudit) add(e, 'Financials', `Audited financial statements — ${prevLabel}`, 'pdf', { category: 'Financial statement', period: prevLabel, date: dateOf(curFy.startYear, 9, 20), versions: 2, ocr: `Balance sheet as at 31 March ${curFy.startYear} ${e.legalName}` })
    if (e.services.includes('itr')) add(e, 'Income tax', `ITR-V acknowledgement — ${prevLabel}`, 'pdf', { category: 'Filing acknowledgement', period: prevLabel, date: dateOf(curFy.startYear, e.flags?.taxAudit || e.cin ? 10 : 7, 24) })
    if (e.gstins.length && e.services.includes('gst_monthly')) for (const k of [2, 3]) { const mk = monthKey(addMonths(monthStart(today), -k)); add(e, 'GST', `GSTR-3B acknowledgement — ${fmtMonth(mk)}`, 'pdf', { category: 'Filing acknowledgement', date: addDays(`${monthKey(addMonths(`${mk}-01`, 1))}-01`, 18), period: fmtMonth(mk) }) }
  }
  // Uploads attached to document requests that were uploaded/accepted
  for (const rq of db.docRequests) {
    if (!['uploaded', 'accepted'].includes(rq.status)) continue
    const e = db.entities.find((x) => x.id === rq.entityId)
    const home = homeFor(rq.docType)
    const d = add(e, home.folder, rq.title, rq.docType === 'bank_statement' ? 'pdf' : 'xlsx', { category: home.category, by: e.contacts[0]?.id || 'client', byType: 'client', date: addDays(rq.requestedOn, 1), requestId: rq.id, taskId: rq.taskId, period: rq.period, docType: rq.docType })
    if (rq.status === 'uploaded') { d.versions[0].scan = 'clean'; d.versions[0].note = 'Uploaded from phone (portal)' }
    rq.documentIds.push(d.id)
  }
  db.documents = docs
}

export function seedComms(db, { today, focus }) {
  const msgs = []
  let n = 0
  const m = (entityId, channel, direction, daysAgo, hh, body, o = {}) => msgs.push({ id: `cm_${(++n).toString().padStart(3, '0')}`, entityId, channel, direction, at: msOf(addDays(today, -daysAgo), hh, o.mm || 10), body, subject: o.subject || '', from: o.from || (direction === 'out' ? 'u_meera' : 'client'), status: o.status || (direction === 'out' ? 'read' : 'received'), auto: !!o.auto, taskId: o.taskId || null, leadId: o.leadId || null, template: o.template || null })
  const fm = fmtMonth(focus)
  const sharma3b = db.tasks.find((t) => t.entityId === 'e_sharma' && t.title.startsWith('GSTR-3B'))?.id
  m('e_sharma', 'portal', 'out', 6, 10, `Document request: Purchase register & bills and Bank statement for ${fm}. Upload here — no password needed.`, { auto: true, template: 'doc_request', taskId: sharma3b, status: 'read' })
  m('e_sharma', 'whatsapp', 'out', 6, 10, `Hello Vinod ji, to file GSTR-3B for ${fm} please share the purchase register and bank statement. Tap your secure link to upload from your phone.`, { auto: true, template: 'doc_request', taskId: sharma3b, mm: 12 })
  m('e_sharma', 'whatsapp', 'in', 5, 19, 'Purchase register uploaded. Bank statement I will send after visiting the branch.', { taskId: sharma3b })
  m('e_sharma', 'whatsapp', 'out', 2, 10, `Gentle reminder: the bank statement for ${fm} is still pending. Upload here: secure link.`, { auto: true, template: 'reminder', taskId: sharma3b, status: 'delivered' })
  m('e_sharma', 'email', 'out', 10, 16, `GSTR-1 for ${fm} has been filed. ARN is saved in your documents.`, { subject: `GSTR-1 filed — ${fm}`, from: 'u_meera' })
  m('e_sharma', 'note', 'out', 3, 15, 'Called Vinod — he will visit HDFC Chickpet branch for the statement. Follow up Friday.', { from: 'u_meera', status: 'logged' })
  m('e_bluepeak', 'email', 'in', 4, 11, 'Hi team, please find attached the purchase register for last month. Also need help on an ESOP valuation note for the board.', { subject: 'Purchase register + ESOP query', from: 'client' })
  m('e_bluepeak', 'email', 'out', 4, 15, 'Thanks Vivek — received. The ESOP memo is outside the current retainer; we have sent a fee note for your approval on the portal.', { subject: 'Re: Purchase register + ESOP query', from: 'u_prakash' })
  m('e_mehta', 'whatsapp', 'out', 40, 11, 'WhatsApp message not sent — client opted out of WhatsApp. Using email.', { status: 'failed', auto: true, from: 'system' })
  m('e_mehta', 'email', 'out', 2, 17, `Your GSTR-3B for ${fm} is ready. Please approve the tax payable with the OTP link we sent you.`, { subject: `Approve GSTR-3B — ${fm}`, from: 'u_meera', status: 'delivered' })
  m('e_mehta', 'email', 'out', 9, 12, 'Reminder: invoices IMA/… are overdue. Pay online by UPI from your client portal.', { subject: 'Payment reminder', from: 'u_lakshmi', status: 'read' })
  m('e_nova', 'portal', 'out', 6, 18, 'Your uploaded purchase invoices were unreadable (blurry photo). Please re-upload a clearer scan.', { auto: true, from: 'u_sandeep' })
  m('e_lakshmi', 'whatsapp', 'out', 3, 10, 'Reminder: bank statements for the full year are needed to reply to the income-tax notice. Reply is due in 2 days.', { auto: true, from: 'u_prakash', status: 'read' })
  m('e_lakshmi', 'whatsapp', 'in', 3, 18, 'Bank manager on leave, will try tomorrow.', {})
  m('e_greenfield', 'email', 'out', 7, 11, 'Following up on the signed financial statements needed for AOC-4. The filing is now overdue.', { subject: 'AOC-4 — signed financials pending', from: 'u_fatima' })
  m('e_sundaram', 'portal', 'in', 10, 11, 'Approved the additional stock audit fee.', { from: 'client', auto: true })
  m('e_kavya', 'whatsapp', 'out', 5, 12, 'Your DSC has expired. We have started the renewal — please complete the video KYC link from the CA.', { from: 'u_fatima', status: 'read' })
  db.communications = msgs
}

export function seedNotifications(db, { today }) {
  const N = (userId, hoursAgo, type, title, body, link, read = false) => ({ id: `nt_${userId}_${hoursAgo}_${type}`, userId, at: Date.now() - hoursAgo * 3600000, type, title, body, link, read })
  const t = (pred) => db.tasks.find(pred)?.id
  db.notifications = [
    N('u_meera', 2, 'escalation', 'Bank statement still pending — Sharma Traders', 'GSTR-3B is waiting on the client. Auto-reminders sent on portal and WhatsApp.', `/work/task/${t((x) => x.entityId === 'e_sharma' && x.title.startsWith('GSTR-3B'))}`),
    N('u_meera', 20, 'review', 'Extra work logged — awaiting manager review', 'Sharma Traders · 6 h · ₹9,000', '/billing?tab=extra'),
    N('u_sandeep', 5, 'changes', 'Changes requested — Nova Fintech GSTR-3B', 'Show ITC on capital goods separately; recheck 2B mismatch.', `/work/task/${t((x) => x.entityId === 'e_nova' && x.title.startsWith('GSTR-3B'))}`),
    N('u_prakash', 3, 'review', 'Bluepeak Software — GSTR-3B ready for your review', 'Submitted by Meera Subramanian', `/work/task/${t((x) => x.entityId === 'e_bluepeak' && x.title.startsWith('GSTR-3B'))}`),
    N('u_prakash', 25, 'voucher', 'Voucher awaiting approval — Sharma Traders', 'Purchase bill submitted by Meera (maker-checker)', '/accounting/e_sharma/daybook?status=submitted'),
    N('u_arun', 4, 'review', 'Orbit Logistics — GSTR-3B awaiting manager review', 'Senior review done by Prakash Nair', `/work/task/${t((x) => x.entityId === 'e_orbit' && x.title.startsWith('GSTR-3B'))}`),
    N('u_arun', 30, 'extra', 'Extra work to review — Sharma Traders (₹9,000)', 'Logged by Meera Subramanian', '/billing?tab=extra'),
    N('u_sunita', 6, 'review', 'Aarav Infra — GSTR-3B awaiting CA approval', 'Senior and manager reviews complete', `/work/task/${t((x) => x.entityId === 'e_aarav' && x.title.startsWith('GSTR-3B'))}`),
    N('u_rajiv', 1, 'agreement', 'Engagement renewals pending', 'Annual engagement letters need drafting and client OTP confirmation', '/clients?tab=agreements'),
    N('u_rajiv', 8, 'risk', 'Statutory deadlines at risk', 'Notice replies due within 48 hours for Mehta & Sons and Lakshmi Jewellers', '/work?bucket=critical'),
    N('u_lakshmi', 10, 'billing', 'Overdue invoices — Mehta & Sons', 'Three invoices past due. Reminder sent by email.', '/billing?tab=receivables'),
    N('u_anitha', 12, 'leave', 'Leave request — Meera Subramanian', '2 days casual leave next week', '/people/leave'),
    N('u_fatima', 30, 'lead', 'New lead assigned — Helios Solar LLP', 'Source: Google Ads · LLP registration', '/leads'),
  ]
}
