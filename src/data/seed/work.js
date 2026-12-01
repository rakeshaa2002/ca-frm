// Obligations (from versioned rules), tasks around today with realistic review-chain history,
// and client document requests with automated nudges already sent. ALL DATA IS FICTIONAL.
import { rng } from '../../lib/rng.js'
import { addDays, diffDays, msOf, monthKey, addMonths, monthStart, prevFy } from '../../lib/dates.js'
import { generateObligations, ruleSetsFor } from '../../domain/compliance.js'
import { TEMPLATES, DOC_TYPES } from '../templates.js'
import { coversCategory, teamFor } from './entities.js'

const CAT_SERVICE = { GST: 'gst_monthly', TDS: 'tds', 'Income Tax': 'itr', ROC: 'roc_annual', LLP: 'llp_annual', 'PF/ESI': 'payroll', 'Professional Tax': 'payroll', Notices: 'gst_monthly', Accounting: 'bookkeeping', Audit: 'stat_audit' }
const PATH = ['created', 'start', 'submit', 'levels', 'approved', 'filed']

export function evidenceRef(label, r, date) {
  const mmyy = date.slice(5, 7) + date.slice(2, 4)
  if (label === 'ARN') return `AA29${mmyy}${r.int(1000000, 9999999)}${String.fromCharCode(65 + r.int(0, 25))}`
  if (label === 'SRN') return `AB${r.int(1000000, 9999999)}`
  if (label === 'Token no.' || label === 'Acknowledgement no.') return String(r.int(100000000, 999999999)) + String(r.int(100000, 999999))
  if (label?.startsWith('Challan')) return `0510308${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(2, 4)}${r.int(10000, 99999)}`
  return `REF-${r.int(10000, 99999)}`
}

export function buildTask({ id, entity, title, templateId, category, statutory = true, status, team, dueDate, statutoryDue, createdOn, today, r, ob = null, level = 0, comment = '', clientApproval = null, checklistDone, blockedReason = '', engagementId, period = null }) {
  const tpl = TEMPLATES[templateId]
  const chain = tpl.chain
  const reviewers = { senior: team.senior, manager: team.manager, ca: team.approver }
  const t = {
    id, title, entityId: entity.id, engagementId, obligationId: ob?.id || null, templateId, category, statutory: statutory && tpl.statutory !== false,
    status: 'not_started', assigneeId: team.preparer, reviewers, chain, level: 0, approvals: [], dueDate, statutoryDue: statutoryDue || null,
    priority: 'normal', estHours: tpl.estHours, evidenceLabel: tpl.evidenceLabel || '', portal: tpl.portal || '',
    checklist: tpl.checklist.map((c, i) => ({ id: `${id}_c${i}`, text: c.text, ...(c.required ? { required: true } : {}), done: false })),
    docRequestIds: [], clientApprovalRequired: !!tpl.clientApproval, clientApproval: null, ackRef: '', filedAt: null, filedBy: null,
    events: [], comments: [], blockedReason: '', dependsOn: [], createdAt: msOf(createdOn, 9, 30), period: period || ob?.period?.label || '', gstin: ob?.gstin || null,
  }
  const now = Date.now()
  const span = Math.max(1, now - t.createdAt)
  let step = 0
  const at = (k) => Math.min(now - 3600000, t.createdAt + Math.round(span * k))
  const push = (by, type, data, k) => t.events.push({ id: `${id}_e${step++}`, at: at(k), by, type, ...data })
  push('system', 'created', { comment: ob ? `Auto-generated from rule ${ob.ruleCode} (${ob.ruleVersion})` : 'Created from engagement template' }, 0)
  const ord = { not_started: 0, in_progress: 1, waiting_client: 1, blocked: 1, ready_for_review: 2, changes_requested: 2, approved: 4, filed: 5, completed: 5 }
  const o = ord[status] ?? 0
  if (o >= 1) push(t.assigneeId, 'status', { from: 'not_started', to: 'in_progress' }, 0.15)
  if (status === 'waiting_client') push(t.assigneeId, 'status', { from: 'in_progress', to: 'waiting_client', comment: comment || 'Awaiting documents from client' }, 0.4)
  if (status === 'blocked') { push(t.assigneeId, 'status', { from: 'in_progress', to: 'blocked', comment: blockedReason }, 0.45); t.blockedReason = blockedReason }
  if (o >= 2) push(t.assigneeId, 'status', { from: 'in_progress', to: 'ready_for_review', level: chain[0] }, 0.5)
  if (status === 'changes_requested') push(reviewers[chain[0]], 'status', { from: 'ready_for_review', to: 'changes_requested', comment }, 0.7)
  const lvls = status === 'ready_for_review' ? level : o >= 4 ? chain.length : 0
  for (let i = 0; i < lvls; i++) { push(reviewers[chain[i]], 'level_approved', { level: chain[i] }, 0.55 + i * 0.08); t.approvals.push({ level: chain[i], by: reviewers[chain[i]], at: t.events.at(-1).at }) }
  if (status === 'ready_for_review') t.level = level
  if (o >= 4) { push(reviewers[chain.at(-1)] || t.assigneeId, 'status', { from: 'ready_for_review', to: 'approved' }, 0.8); if (t.clientApprovalRequired) t.clientApproval = clientApproval || (o >= 5 ? 'approved' : 'pending') }
  if (o >= 4 && t.clientApprovalRequired && t.clientApproval === 'approved') push(entity.id, 'client_approval', { approved: true, comment: 'Approved with OTP on the client portal' }, 0.85)
  if (status === 'filed') {
    const filedOn = statutoryDue && statutoryDue < today ? addDays(statutoryDue, -r.int(0, 3)) : addDays(today, -r.int(0, 1))
    t.ackRef = evidenceRef(t.evidenceLabel, r, filedOn); t.filedAt = msOf(filedOn, 16, 20); t.filedBy = t.assigneeId
    t.events.push({ id: `${id}_e${step++}`, at: Math.min(now - 1800000, t.filedAt), by: t.assigneeId, type: 'status', from: 'approved', to: 'filed', ackRef: t.ackRef })
  }
  if (status === 'completed') t.events.push({ id: `${id}_e${step++}`, at: now - 7200000, by: t.assigneeId, type: 'status', from: 'approved', to: 'completed' })
  t.status = status
  const done = checklistDone ?? (o >= 2 ? 1 : status === 'in_progress' ? 0.4 : status === 'waiting_client' || status === 'blocked' ? 0.2 : 0)
  const n = Math.round(t.checklist.length * done)
  t.checklist.forEach((c, i) => { if (i < n) { c.done = true; c.by = t.assigneeId; c.at = at(0.3) } })
  return t
}

export function seedWork(db, { curFy, today }) {
  const r = rng('work-v2')
  const focus = monthKey(addMonths(monthStart(today), -1))
  const pfy = prevFy(curFy)
  const sets = ruleSetsFor(curFy), psets = ruleSetsFor(pfy)
  const obs = []
  for (const e of db.entities) {
    const list = [...generateObligations(e, pfy, psets).filter((o) => o.dueDate >= curFy.start), ...generateObligations(e, curFy, sets)]
    for (const o of list) if (coversCategory(e, o.category) && !obs.some((x) => x.id === o.id)) obs.push(o)
  }
  const F = focus, Q2 = `${curFy.id}-Q2`, PREV = pfy.id
  const SPECIAL = {
    [`e_sharma|gstr1_m|${F}`]: { status: 'filed' },
    [`e_sharma|gstr3b_m|${F}`]: { status: 'waiting_client', docs: [['purchase_register', 'accepted', 6], ['bank_statement', 'requested', 4]], comment: 'Purchase register received; bank statement awaited' },
    [`e_bluepeak|gstr3b_m|${F}`]: { status: 'ready_for_review', level: 0 },
    [`e_lakshmi|gstr3b_m|${F}`]: { status: 'in_progress', checklistDone: 0.4, docs: [['purchase_register', 'uploaded', 3], ['bank_statement', 'accepted', 5]] },
    [`e_aarav|gstr3b_m|${F}`]: { status: 'ready_for_review', level: 2 },
    [`e_nova|gstr3b_m|${F}`]: { status: 'changes_requested', comment: 'Show ITC on capital goods separately and recheck the 2B mismatch on the cloud-hosting invoice.' },
    [`e_mehta|gstr3b_m|${F}`]: { status: 'approved', clientApproval: 'pending' },
    [`e_kavya|gstr3b_m|${F}`]: { status: 'blocked', blockedReason: 'Designated partner DSC expired — renewal in progress' },
    [`e_rao|gstr3b_m|${F}`]: { status: 'filed' },
    [`e_orbit|gstr3b_m|${F}`]: { status: 'ready_for_review', level: 1 },
    [`e_greenfield|gstr3b_m|${F}`]: { status: 'waiting_client', docs: [['purchase_register', 'requested', 7]], comment: 'Purchase register for Chennai plant awaited' },
    [`e_sundaram|gstr3b_m|${F}`]: { status: 'in_progress' },
    [`e_nova|gstr1_m|${F}`]: { status: 'filed' },
    [`e_zenith|tds_26q|${Q2}`]: { status: 'in_progress' },
    [`e_greenfield|aoc4|${PREV}`]: { status: 'waiting_client', comment: 'Signed board-approved financials awaited' },
    [`e_nova|mgt7|${PREV}`]: { status: 'ready_for_review', level: 0 },
    [`e_bluepeak|mgt7|${PREV}`]: { status: 'in_progress' },
    [`e_rao|mgt7|${PREV}`]: { status: 'in_progress' },
    [`e_kavya|llp_f8|${PREV}`]: { status: 'changes_requested', comment: 'Solvency statement figures do not match the finalised books — please refresh.' },
    [`e_kavya|itr_audit|${PREV}`]: { status: 'in_progress' },
  }
  const W_FROM = addDays(today, -30), W_TO = addDays(today, 24)
  const tasks = []; const requests = []
  let tn = 0, rn = 0
  for (const ob of obs) {
    const e = db.entities.find((x) => x.id === ob.entityId)
    const key = `${ob.entityId}|${ob.ruleCode}|${ob.period.key}`
    const sp = SPECIAL[key]
    const dd = diffDays(ob.dueDate, today)
    if (!sp && ob.dueDate < W_FROM) {
      const late = r.chance(0.05)
      const filedOn = late ? addDays(ob.dueDate, r.int(1, 6)) : addDays(ob.dueDate, -r.int(0, 4))
      Object.assign(ob, { status: 'filed', filedRef: evidenceRef(ob.evidenceLabel, r, filedOn), filedAt: msOf(filedOn, 16), filedBy: teamFor(e, CAT_SERVICE[ob.category]).preparer, filedLate: late })
      continue
    }
    if (!sp && ob.dueDate > W_TO) continue
    let status = sp?.status
    if (!status) {
      if (dd < 0) status = r.chance(0.82) ? 'filed' : r.pick(['in_progress', 'waiting_client', 'ready_for_review'])
      else if (dd <= 2) status = r.chance(0.35) ? 'filed' : r.pick(['in_progress', 'waiting_client', 'ready_for_review', 'approved'])
      else if (dd <= 8) status = r.pick(['not_started', 'in_progress', 'in_progress', 'waiting_client', 'ready_for_review'])
      else status = r.chance(0.6) ? 'not_started' : 'in_progress'
    }
    const tpl = TEMPLATES[ob.template]
    const level = sp?.level ?? (status === 'ready_for_review' ? r.int(0, Math.max(0, tpl.chain.length - 1)) : 0)
    const team = teamFor(e, CAT_SERVICE[ob.category])
    const id = `t_${(++tn).toString().padStart(3, '0')}`
    const t = buildTask({ id, entity: e, ob, title: `${ob.name} — ${ob.period.label}`, templateId: ob.template, category: ob.category, status, team, dueDate: ob.internalDue, statutoryDue: ob.dueDate, createdOn: addDays(ob.internalDue, -14) < addDays(today, -40) ? addDays(today, -40) : addDays(ob.internalDue, -14), today, r, level, comment: sp?.comment || '', clientApproval: sp?.clientApproval, checklistDone: sp?.checklistDone, blockedReason: sp?.blockedReason || '', engagementId: db.engagements.find((g) => g.entityId === e.id && g.service === CAT_SERVICE[ob.category])?.id })
    t.priority = t.statutory && (dd <= 3) && status !== 'filed' ? 'high' : 'normal'
    ob.taskId = id
    if (status === 'filed') Object.assign(ob, { status: 'filed', filedRef: t.ackRef, filedAt: t.filedAt, filedBy: t.filedBy })
    // client documents for open GST work
    const docSpecs = sp?.docs || (status !== 'filed' && ob.category === 'GST' && ob.ruleCode.startsWith('gstr3b') ? tpl.docs.map((d) => [d, ['waiting_client'].includes(status) ? 'requested' : 'accepted', r.int(3, 9)]) : [])
    for (const [docType, rs, ago] of docSpecs) {
      const reqOn = addDays(today, -ago)
      const rq = { id: `rq_${(++rn).toString().padStart(3, '0')}`, entityId: e.id, taskId: id, engagementId: t.engagementId, docType, title: `${DOC_TYPES[docType]} — ${ob.period.label}`, period: ob.period.label, requestedBy: t.assigneeId, requestedOn: reqOn, dueDate: addDays(ob.dueDate, -5), status: rs, nudges: [], escalatedTo: null, escalatedAt: null, documentIds: [], contactId: e.contacts[0]?.id, rejectionReason: '' }
      rq.nudges.push({ on: reqOn, channel: 'portal', step: 0, auto: true })
      if (rs === 'requested' && ago >= 2) rq.nudges.push({ on: addDays(reqOn, 2), channel: e.contacts[0]?.whatsappConsent?.given ? 'whatsapp' : 'email', step: 2, auto: true })
      if (rs === 'requested' && ago >= 4 && docType !== 'bank_statement') rq.nudges.push({ on: addDays(reqOn, 4), channel: 'email', step: 4, auto: true })
      if (rs === 'uploaded') rq.uploadedAt = msOf(addDays(reqOn, 2), 19, 10)
      if (rs === 'accepted') { rq.uploadedAt = msOf(addDays(reqOn, 1), 18); rq.acceptedAt = msOf(addDays(reqOn, 2), 11); rq.acceptedBy = t.assigneeId }
      requests.push(rq); t.docRequestIds.push(rq.id)
    }
    tasks.push(t)
  }
  // Ad-hoc statutory work (notices) and non-statutory engagement work
  const ent = (id) => db.entities.find((x) => x.id === id)
  const adhoc = (eid, title, templateId, category, statutory, status, due, statDue, extra = {}) => {
    const e = ent(eid); const team = { ...teamFor(e, CAT_SERVICE[category] || 'gst_monthly'), ...(extra.team || {}) }
    const t = buildTask({ id: `t_${(++tn).toString().padStart(3, '0')}`, entity: e, title, templateId, category, statutory, status, team, dueDate: due, statutoryDue: statDue, createdOn: addDays(today, -extra.age || -10), today, r, level: extra.level || 0, comment: extra.comment || '', engagementId: db.engagements.find((g) => g.entityId === eid && g.service === (CAT_SERVICE[category] || 'gst_monthly'))?.id, period: extra.period || '' })
    t.priority = statutory && diffDays(statDue || due, today) <= 3 ? 'high' : 'normal'
    tasks.push(t); return t
  }
  adhoc('e_mehta', 'Reply to GST notice ASMT-10 — FY 2024-25', 'notice_reply', 'Notices', true, 'in_progress', addDays(today, 0), addDays(today, 1), { team: { preparer: 'u_arun', approver: 'u_rajiv' }, age: 9 })
  const n2 = adhoc('e_lakshmi', 'Reply to income-tax notice u/s 143(2)', 'notice_reply', 'Notices', true, 'waiting_client', addDays(today, 1), addDays(today, 2), { team: { preparer: 'u_prakash', approver: 'u_rajiv' }, age: 12, comment: 'Bank statements for the year awaited from client' })
  requests.push({ id: `rq_${(++rn).toString().padStart(3, '0')}`, entityId: 'e_lakshmi', taskId: n2.id, docType: 'bank_statement', title: 'Bank statements — full year (for 143(2) reply)', period: '', requestedBy: 'u_prakash', requestedOn: addDays(today, -5), dueDate: addDays(today, 0), status: 'requested', nudges: [{ on: addDays(today, -5), channel: 'portal', step: 0, auto: true }, { on: addDays(today, -3), channel: 'whatsapp', step: 2, auto: true }, { on: addDays(today, -1), channel: 'email', step: 4, auto: true }], escalatedTo: 'u_prakash', escalatedAt: msOf(addDays(today, -1), 10), documentIds: [], contactId: 'ct_lakshmi_1', rejectionReason: '' })
  n2.docRequestIds.push(requests.at(-1).id)
  adhoc('e_sharma', `Bookkeeping & bank reconciliation — ${focus}`, 'bookkeeping', 'Accounting', false, 'in_progress', addDays(today, 3), null, { age: 15, period: focus })
  adhoc('e_bluepeak', `Bookkeeping & bank reconciliation — ${focus}`, 'bookkeeping', 'Accounting', false, 'ready_for_review', addDays(today, 1), null, { age: 15, period: focus })
  adhoc('e_sundaram', 'Internal audit — Q2 (stores & purchase cycle)', 'stat_audit', 'Audit', false, 'in_progress', addDays(today, 10), null, { age: 20 })
  adhoc('e_greenfield', `Statutory audit ${curFy.label} — planning & interim visit`, 'stat_audit', 'Audit', false, 'not_started', addDays(today, 20), null, { age: 3 })
  // Nova rejected upload (blurry photo) and Zenith expired request
  requests.push({ id: `rq_${(++rn).toString().padStart(3, '0')}`, entityId: 'e_nova', taskId: tasks.find((t) => t.entityId === 'e_nova' && t.title.startsWith('GSTR-3B'))?.id || null, docType: 'purchase_register', title: `Purchase invoices — ${focus}`, period: focus, requestedBy: 'u_sandeep', requestedOn: addDays(today, -8), dueDate: addDays(today, 2), status: 'rejected', rejectionReason: 'Photo blurry — invoice numbers unreadable; please re-upload', nudges: [{ on: addDays(today, -8), channel: 'portal', step: 0, auto: true }], escalatedTo: null, escalatedAt: null, documentIds: [], contactId: 'ct_nova_1' })
  requests.push({ id: `rq_${(++rn).toString().padStart(3, '0')}`, entityId: 'e_zenith', taskId: null, docType: 'donation_receipts', title: 'Donation receipts register — Q1', period: 'Q1', requestedBy: 'u_karthik', requestedOn: addDays(today, -48), dueDate: addDays(today, -30), status: 'expired', rejectionReason: 'Superseded — collected during audit visit', nudges: [{ on: addDays(today, -48), channel: 'portal', step: 0, auto: true }, { on: addDays(today, -46), channel: 'whatsapp', step: 2, auto: true }], escalatedTo: null, escalatedAt: null, documentIds: [], contactId: 'ct_zenith_1' })
  db.obligations = obs
  db.tasks = tasks
  db.docRequests = requests
  return { focus }
}
