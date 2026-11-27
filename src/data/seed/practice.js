// HR, communication, knowledge, firm memory, engagement letters and licence. ALL DATA IS FICTIONAL.
import { runPayroll } from '../../domain/hr.js'
import { letterBody } from '../../domain/practice.js'
import { TEMPLATES } from '../templates.js'
import { addDays, msOf, fyOf, monthKey, fmtMonth } from '../../lib/dates.js'

export function seedPractice(db, { today }) {
  const fy = fyOf(today)
  const ago = (d, h = 11, m = 5) => msOf(addDays(today, -d), h, m)
  // ── salaries (partners draw profit share, not salary) ──
  const CTC = { u_arun: [1400000, true, false], u_deepa: [1300000, true, false], u_prakash: [900000, true, true], u_vikram: [840000, true, true], u_sandeep: [780000, true, true], u_meera: [180000, false, false], u_karthik: [180000, false, false], u_fatima: [360000, true, true], u_lakshmi: [600000, true, true], u_anitha: [720000, true, false], u_kavitha: [600000, true, true] }
  db.salaries = Object.fromEntries(Object.entries(CTC).map(([id, [ctc, pf, ot]]) => [id, { ctcAnnual: ctc, pf, otEligible: ot, basicPct: id === 'u_meera' || id === 'u_karthik' ? 1 : 0.4, hraPct: id === 'u_meera' || id === 'u_karthik' ? 0 : 0.5, revisedOn: `${fy.startYear}-04-01`, revisedBy: 'u_anitha' }]))
  // current month payroll prepared by HR, waiting for partner approval
  const month = monthKey(today)
  const run = runPayroll(db, month, { u_prakash: 5000, u_sandeep: 3000 })
  db.payrollRuns = [{ id: 'pr_cur', month, label: fmtMonth(month), lines: run.lines, totals: Object.fromEntries(Object.entries(run.totals).map(([k, v]) => [k, v * 100])), status: 'submitted', preparedBy: 'u_anitha', preparedAt: ago(0, 10) }]
  db.settings.attendance = { qrRequired: false, qrSecret: 'iyermenon-office', geofence: { enabled: false, lat: 12.9756, lng: 77.6066, radiusM: 150, label: 'MG Road office' } }

  // ── appraisals ──
  const G = (id, text, weight, s, m) => ({ id, text, weight, selfRating: s || null, managerRating: m || null })
  const A = (id, userId, stage, goals, extra = {}) => ({ id, cycle: `H1 ${fy.label}`, userId, managerId: db.users.find((u) => u.id === userId)?.managerId, stage, goals, selfComment: '', managerComment: '', ...extra })
  db.appraisals = [
    A('ap_meera', 'u_meera', 'self', [G('g1', 'File GST returns 2 days before due date for assigned clients', 40), G('g2', 'Clear CA Inter group 2', 30), G('g3', 'Zero rework on review for GSTR-3B', 30)]),
    A('ap_prakash', 'u_prakash', 'manager', [G('g1', 'Own tax clients end-to-end incl. notices', 40, 4), G('g2', 'Mentor two articles', 30, 4), G('g3', 'Advance-tax reminders for all clients', 30, 3)], { selfComment: 'Handled the 143(2) for Lakshmi Jewellers; mentoring Meera.', selfAt: ago(6) }),
    A('ap_sandeep', 'u_sandeep', 'hr', [G('g1', 'Close books by the 10th for bookkeeping clients', 50, 4, 4), G('g2', 'Bank reconciliation within 5 days of month end', 30, 4, 3), G('g3', 'Train on Tally import', 20, 3, 3)], { selfComment: 'Books closed on time 5 of 6 months.', selfAt: ago(12), managerComment: 'Strong on closing; BRS slipped in October.', managerAt: ago(5), reviewedBy: 'u_arun', rating: 3.6 }),
    A('ap_vikram', 'u_vikram', 'closed', [G('g1', 'Lead two statutory audits', 50, 4, 4), G('g2', 'Workpapers reviewed within 3 days', 30, 4, 4), G('g3', 'Audit analytics on every file', 20, 3, 4)], { selfComment: 'Led Bluepeak and Sundaram files.', selfAt: ago(30), managerComment: 'Reliable senior; ready for assistant manager.', managerAt: ago(22), reviewedBy: 'u_deepa', rating: 4, finalRating: 4, closedBy: 'u_anitha', closedAt: ago(15) }),
    A('ap_fatima', 'u_fatima', 'self', [G('g1', 'ROC filings with zero late fees', 50), G('g2', 'Maintain DSC expiry tracker', 50)]),
    A('ap_lakshmi', 'u_lakshmi', 'manager', [G('g1', 'Collections: receivables over 60 days below ₹1 L', 60, 3), G('g2', 'Invoice extra work within 7 days of approval', 40, 4)], { selfComment: 'Mehta & Sons still slow to pay.', selfAt: ago(4) }),
  ]
  // ── training ──
  const Q = (q, options, answer) => ({ q, options, answer })
  db.courses = [
    { id: 'c_privacy', title: 'Client confidentiality & data protection', mandatory: true, roles: [], dueDate: addDays(today, 10), articleIds: ['kb_policy_data'], quiz: [Q('Where should a client PAN be stored?', ['In chat for quick reference', 'In the client master (masked in lists)', 'In a personal notebook'], 1), Q('A client emails their bank password. You should…', ['Save it in notes', 'Store it in the credential vault and ask them to rotate', 'Forward it to the team'], 1), Q('Support staff from the vendor can see client books…', ['Always', 'Only with a time-limited partner-approved grant', 'Never under any circumstances'], 1)] },
    { id: 'c_2b', title: 'GSTR-2B reconciliation SOP', mandatory: true, roles: ['article', 'senior'], dueDate: addDays(today, 20), articleIds: ['kb_sop_gst_3b'], quiz: [Q('ITC can be claimed for an invoice that is…', ['Only in books', 'In books and GSTR-2B (conditions met)', 'Only in GSTR-2B'], 1), Q('A blocked credit under 17(5) is…', ['Claimed then reversed later', 'Not claimed', 'Claimed if small'], 1), Q('Mismatch at risk should be…', ['Ignored', 'Followed up with the supplier and flagged to the reviewer', 'Claimed anyway'], 1)] },
    { id: 'c_mc', title: 'Maker-checker & the audit trail', mandatory: true, roles: [], dueDate: addDays(today, -3), articleIds: ['kb_policy_mc'], quiz: [Q('Can you approve your own voucher?', ['Yes if urgent', 'No — a different checker must', 'Yes for small amounts'], 1), Q('A posted voucher has an error. You…', ['Edit it', 'Reverse it and post a correct one', 'Delete it'], 1), Q('Who can see the audit log?', ['Everyone', 'Permitted roles; it cannot be edited', 'Nobody'], 1)] },
    { id: 'c_posh', title: 'POSH awareness', mandatory: true, roles: [], dueDate: addDays(today, 30), articleIds: [], quiz: [Q('Internal Committee complaints are…', ['Shared in team chat', 'Confidential', 'Posted on the notice board'], 1), Q('Retaliation against a complainant is…', ['Allowed', 'Misconduct', 'A manager decision'], 1), Q('Training is required…', ['Once', 'Periodically for all staff', 'Only for managers'], 1)] },
  ]
  db.trainingProgress = { u_vikram: { c_privacy: { attempts: 1, score: 3, passedAt: ago(40) }, c_mc: { attempts: 1, score: 3, passedAt: ago(40) }, c_posh: { attempts: 1, score: 3, passedAt: ago(40) } }, u_prakash: { c_privacy: { attempts: 1, score: 3, passedAt: ago(20) }, c_2b: { attempts: 2, score: 2, passedAt: ago(18) } }, u_meera: { c_privacy: { attempts: 1, score: 2, passedAt: ago(9) } }, u_sandeep: { c_mc: { attempts: 1, score: 3, passedAt: ago(30) } } }

  // ── knowledge base: SOPs from task templates + firm policies ──
  const kb = []
  for (const [key, t] of Object.entries(TEMPLATES)) {
    if (!t.sop?.length || kb.length >= 10) continue
    kb.push({ id: `kb_sop_${key}`, title: `SOP — ${t.name}`, category: 'SOP', body: t.sop.map(([h, b], i) => `${i + 1}. ${h}\n${b}`).join('\n\n') + (t.docs?.length ? `\n\nDocuments needed: ${t.docs.join(', ')}` : '') + (t.portal ? `\n\nPortal: ${t.portal}` : ''), tags: [t.category], version: 1, owner: 'u_arun', updatedBy: 'u_arun', updatedAt: ago(60), reads: [] })
  }
  kb.push(
    { id: 'kb_policy_data', title: 'Policy — client data protection', category: 'Policy', body: 'PAN, GSTIN, bank and ID numbers live only in the client master and are masked everywhere else.\nCredentials go into the vault; reveal needs a reason and is logged.\nNever paste identifiers into chat, email subject lines or notification previews.\nClient files are not used to train AI models.\nOn exit, credentials touched by the leaver are rotated.', tags: ['security'], version: 2, owner: 'u_rajiv', updatedBy: 'u_rajiv', updatedAt: ago(45), reads: [{ userId: 'u_vikram', version: 2, at: ago(40) }, { userId: 'u_prakash', version: 2, at: ago(20) }] },
    { id: 'kb_policy_mc', title: 'Policy — maker-checker and corrections', category: 'Policy', body: 'Whoever prepares an entry, return or workpaper cannot approve it.\nPosted vouchers are never edited — reverse and re-post.\nPeriod locks are set monthly after BRS and GST filing; reopening needs a partner and is audited.', tags: ['accounting'], version: 1, owner: 'u_rajiv', updatedBy: 'u_rajiv', updatedAt: ago(90), reads: [] },
    { id: 'kb_update_gst', title: 'Tax update — GST rate rationalisation (demo note)', category: 'Tax update', body: 'Rates are master data in the system (5% / 18% / 40% plus legacy 12% / 28% for old periods).\nCheck invoices dated on or after the effective date use the new rate.\nThis note is a demo — verify against the official notification before advising clients.', tags: ['GST'], version: 1, owner: 'u_arun', updatedBy: 'u_arun', updatedAt: ago(14), reads: [] },
    { id: 'kb_checklist_onboard', title: 'Checklist — new client onboarding', category: 'Template', body: 'KYC: PAN, GST certificate, COI/LLP deed, address proof.\nEngagement letter accepted on the portal.\nPortal invite sent and WhatsApp consent recorded.\nCredentials stored in the vault.\nCompliance calendar generated and team assigned.\nOpening balances / previous returns collected.', tags: ['onboarding'], version: 1, owner: 'u_kavitha', updatedBy: 'u_kavitha', updatedAt: ago(30), reads: [] },
  )
  db.knowledge = kb

  // ── firm memory ──
  const N = (id, entityId, kind, text, by, d, pinned = false) => ({ id, entityId, kind, text, by, at: ago(d), pinned })
  db.clientNotes = [
    N('cn1', 'e_sharma', 'preference', 'Vinod ji prefers WhatsApp voice notes; call after 7 pm. Bank statements come late — request on the 1st.', 'u_meera', 40, true),
    N('cn2', 'e_sharma', 'history', 'FY 2024-25: TDS short-deduction notice on rent closed after PAN correction (landlord PAN was wrong).', 'u_meera', 30),
    N('cn3', 'e_bluepeak', 'risk', 'Revenue recognition on multi-year subscriptions — deferral schedule must be reviewed every quarter.', 'u_deepa', 50, true),
    N('cn4', 'e_bluepeak', 'fact', 'Board meets in the first week of each quarter; CFO Vivek signs off MIS.', 'u_prakash', 20),
    N('cn5', 'e_mehta', 'risk', 'Chronic late payer — insist on advance for extra work.', 'u_lakshmi', 25, true),
    N('cn6', 'e_lakshmi', 'handover', 'Cash deposit explanations for 143(2): sales register by day + bank deposit slips; client collecting from branch.', 'u_prakash', 5, true),
    N('cn7', 'e_sundaram', 'fact', 'Factory at Tiruppur; stock count first Saturday of each quarter. Plant manager Mr. Velu coordinates.', 'u_vikram', 60),
  ]

  // ── team chat ──
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role)).map((u) => u.id)
  db.chat = {
    channels: [{ id: 'ch_general', name: 'general', kind: 'team', members: null }, { id: 'ch_tax', name: 'tax-team', kind: 'team', members: staff.filter((id) => ['u_rajiv', 'u_arun', 'u_prakash', 'u_sandeep', 'u_meera', 'u_lakshmi'].includes(id)) }, { id: 'ch_audit', name: 'audit-team', kind: 'team', members: ['u_rajiv', 'u_sunita', 'u_deepa', 'u_vikram', 'u_karthik', 'u_fatima'] }, { id: 'ch_sharma', name: 'sharma-traders', kind: 'client', entityId: 'e_sharma', members: null }, { id: 'ch_bluepeak', name: 'bluepeak', kind: 'client', entityId: 'e_bluepeak', members: null }],
    messages: [
      { id: 'm1', channelId: 'ch_general', by: 'u_anitha', at: ago(2, 9, 30), text: 'Reminder: office closed on the coming holiday. Attendance by QR from Monday.', mentions: [] },
      { id: 'm2', channelId: 'ch_general', by: 'u_rajiv', at: ago(1, 10, 2), text: 'Great close on November GST — thanks all. @Prakash please take the Lakshmi 143(2) hearing.', mentions: ['u_prakash'] },
      { id: 'm3', channelId: 'ch_tax', by: 'u_meera', at: ago(1, 15, 10), text: 'Sharma bank statement still pending; auto-reminders went on WhatsApp twice. Calling Vinod ji at 7.', mentions: [] },
      { id: 'm4', channelId: 'ch_tax', by: 'u_arun', at: ago(1, 15, 40), text: 'Ok. If not received by tomorrow noon, file GSTR-3B on provisional data and note it.', mentions: [] },
      { id: 'm5', channelId: 'ch_audit', by: 'u_vikram', at: ago(3, 12, 0), text: 'Bluepeak cut-off finding raised (₹4.2 L). @Deepa pls review C1 when free.', mentions: ['u_deepa'] },
      { id: 'm6', channelId: 'ch_sharma', by: 'u_sandeep', at: ago(4, 17, 20), text: 'Duplicate purchase bill from Sunrise flagged by the quality checker — reversing after confirmation.', mentions: [] },
    ],
  }
  // ── client queries ──
  const Qy = (id, entityId, subject, body, priority, status, by, d, h, extra = {}) => ({ id, entityId, subject, body, priority, channel: by.startsWith('c_') ? 'portal' : 'phone', raisedBy: by, raisedByClient: by.startsWith('c_'), assigneeId: db.engagements.find((g) => g.entityId === entityId)?.team?.preparer || 'u_rajiv', status, createdAt: ago(d, h), slaDueAt: ago(d, h) + ({ high: 4, normal: 16, low: 40 }[priority]) * 3600000 * 1.6, replies: [], ...extra })
  db.queries = [
    Qy('q1', 'e_sharma', 'Why is GST payable higher this month?', 'Our sales were lower but the GST amount is more. Please explain.', 'normal', 'open', 'c_vinod', 1, 12),
    Qy('q2', 'e_bluepeak', 'ESOP perquisite TDS for exercise in December', 'Need the TDS impact for 3 employees exercising options.', 'high', 'open', 'c_vivek', 2, 11),
    Qy('q3', 'e_sundaram', 'Copy of FY 2025-26 tax audit report', 'Bank has asked for the 3CD copy for renewal.', 'normal', 'answered', 'c_ramesh', 6, 10, { firstResponseAt: ago(5, 15), replies: [{ by: 'u_vikram', at: ago(5, 15), text: 'Shared in your documents folder (Income tax).', internal: false, client: false }] }),
    Qy('q4', 'e_mehta', 'Can we pay the ASMT-10 amount in instalments?', '', 'low', 'closed', 'u_arun', 12, 16, { firstResponseAt: ago(11, 11), closedAt: ago(9), replies: [{ by: 'u_arun', at: ago(11, 11), text: 'Instalments are not available at the scrutiny stage; we are contesting the mismatch with supplier invoices.', internal: false, client: false }] }),
  ]
  // ── templates & scheduled messages ──
  db.msgTemplates = [
    { id: 'tpl_docs', name: 'Monthly documents reminder', category: 'Documents', channel: 'whatsapp', body: 'Hello {{contact}}, please upload the sales register, purchase bills and bank statement for {{month}} for {{client}}. Upload from your phone: {{link}} — {{firm}}', version: 2, approved: true },
    { id: 'tpl_gstr1', name: 'GSTR-1 due reminder', category: 'Compliance', channel: 'whatsapp', body: 'Dear {{contact}}, GSTR-1 for {{month}} is due on the 11th. Please share any pending invoices today. — {{firm}}', version: 1, approved: true },
    { id: 'tpl_payment', name: 'Fee payment reminder', category: 'Billing', channel: 'email', body: 'Dear {{contact}}, this is a gentle reminder that our invoice for {{client}} is outstanding. You can pay by UPI from your portal: {{link}}. — {{firm}}', version: 1, approved: true },
    { id: 'tpl_filed', name: 'Return filed confirmation', category: 'Compliance', channel: 'email', body: 'Dear {{contact}}, the return for {{month}} has been filed. The acknowledgement is in your documents. — {{firm}}', version: 1, approved: true },
    { id: 'tpl_adv', name: 'Advance tax instalment', category: 'Compliance', channel: 'whatsapp', body: 'Dear {{contact}}, the next advance-tax instalment is due on the 15th. We will share the amount after reviewing your income to date. — {{firm}}', version: 1, approved: false },
    { id: 'tpl_festival', name: 'Festival greeting', category: 'Relationship', channel: 'whatsapp', body: 'Season’s greetings from all of us at {{firm}} to the {{client}} family!', version: 1, approved: true },
  ]
  const gstClients = db.entities.filter((e) => e.services.includes('gst_monthly')).map((e) => e.id)
  db.scheduledMsgs = [
    { id: 'sm1', entityIds: gstClients, templateId: 'tpl_gstr1', channel: 'whatsapp', sendAt: msOf(addDays(today, 1), 10), vars: {}, status: 'scheduled', createdBy: 'u_arun', createdAt: ago(1) },
    { id: 'sm2', entityIds: gstClients.slice(0, 6), templateId: 'tpl_docs', channel: 'whatsapp', sendAt: ago(26, 10), vars: {}, status: 'sent', sentAt: ago(26, 10), createdBy: 'u_arun', createdAt: ago(28) },
  ]
  // ── engagement letters for the current FY ──
  db.engagementLetters = []
  const status = { e_sharma: 'accepted', e_bluepeak: 'accepted', e_sundaram: 'accepted', e_kavya: 'sent', e_greenfield: 'accepted', e_nova: 'accepted', e_mehta: 'sent', e_anita: 'accepted', e_zenith: 'accepted', e_coastal: 'accepted', e_rao: 'accepted' }
  for (const e of db.entities) {
    const st = status[e.id]; if (!st) continue
    const gs = db.engagements.filter((g) => g.entityId === e.id && g.status === 'active')
    const b = letterBody(db, e, gs, fy)
    db.engagementLetters.push({ id: `el_${e.id.slice(2)}`, entityId: e.id, fy: fy.label, version: 1, engagementIds: gs.map((g) => g.id), sections: b.sections, total: b.total, status: st, createdBy: 'u_kavitha', createdAt: msOf(addDays(fy.start, -5), 11), sentBy: 'u_rajiv', sentAt: st === 'sent' ? ago(12) : msOf(addDays(fy.start, -3), 11), ...(st === 'accepted' ? { decidedAt: msOf(addDays(fy.start, 2), 18), decidedBy: e.contacts?.[0]?.id, method: 'OTP e-acceptance on client portal' } : {}) })
  }
  // ── licence ──
  db.licence = { plan: 'Practice OS — Professional', licensee: db.firm.name, seats: 20, modules: ['CRM & clients', 'Accounting engine', 'Tax & compliance', 'Practice management', 'People & HRMS', 'Communication centre', 'Reports', 'Client portal', 'AI assistant (rule-based)'], validFrom: addDays(today, -165), validTill: addDays(today, 200), support: 'Business hours, 4-hour response', deployment: 'Dedicated tenant (cloud)', issuedOn: addDays(today, -165) }
  db.deletionRequests = []
}
