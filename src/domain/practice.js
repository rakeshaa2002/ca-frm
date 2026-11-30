// Practice intelligence (Practice OS signature features): Client Service Health Score, Compliance Risk Radar,
// Partner Action Centre and engagement letter text. Pure functions over the shared client record.
import { agreementActions } from './agreements.js'
import { queryWait } from './comms.js'
import { visibleEntityIds, can } from './rbac.js'
import { obligationState, effectiveDue } from './compliance.js'
import { invoiceBalance } from './billing.js'
import { diffDays, fyOf } from '../lib/dates.js'
import { approvalsFor } from '../state/selectors.js'

const OPEN_REQ = ['requested', 'rejected']
const clamp = (x) => Math.max(0, Math.min(1, x))

// ── Client Service Health Score (0–100) with transparent factors ──
export function clientHealth(db, entityId, today) {
  const obs = db.obligations.filter((o) => o.entityId === entityId)
  const tasks = new Map(db.tasks.map((t) => [t.id, t]))
  let due = 0, onTime = 0, overdue = 0
  for (const o of obs) {
    const st = obligationState(o, o.taskId ? tasks.get(o.taskId) : null, today); const d = effectiveDue(o)
    if (st === 'na') continue
    if (d <= today) { due++; if (st === 'filed' && !o.filedLate) onTime++ }
    if (st !== 'filed' && d < today) overdue++
  }
  const compliance = clamp((due ? onTime / due : 1) - overdue * 0.1)
  const reqs = db.docRequests.filter((r) => r.entityId === entityId)
  const doneReqs = reqs.filter((r) => r.uploadedAt || r.acceptedAt)
  const avgDays = doneReqs.length ? doneReqs.reduce((s, r) => s + Math.max(0, diffDays(new Date(r.uploadedAt || r.acceptedAt).toISOString().slice(0, 10), r.requestedOn)), 0) / doneReqs.length : 2
  const lateOpen = reqs.filter((r) => OPEN_REQ.includes(r.status) && r.dueDate < today).length
  const docs = clamp(1 - Math.max(0, avgDays - 2) / 10 - lateOpen * 0.15)
  const inv = db.invoices.filter((v) => v.entityId === entityId && v.status === 'sent')
  const bal = inv.reduce((s, v) => s + invoiceBalance(v), 0)
  const late = inv.filter((v) => v.dueDate < today).reduce((s, v) => s + invoiceBalance(v), 0)
  const old = inv.some((v) => invoiceBalance(v) > 0.5 && diffDays(today, v.dueDate) > 60)
  const payments = clamp(1 - (bal ? late / bal : 0) * 0.7 - (old ? 0.3 : 0))
  const queries = (db.queries || []).filter((q) => q.entityId === entityId && q.status === 'open') // the ones waiting for us
  const breached = queries.filter((q) => queryWait(q).dueAt < Date.now()).length
  const service = clamp(1 - breached * 0.3 - Math.max(0, queries.length - breached) * 0.05)
  const fy = fyOf(today)
  const letter = (db.engagementLetters || []).find((l) => l.entityId === entityId && l.fy === fy.label)
  const relationship = letter?.status === 'accepted' ? 1 : letter?.status === 'sent' ? 0.7 : 0.4
  const factors = [
    { key: 'compliance', label: 'Filings on time', weight: 35, score: compliance, detail: `${onTime}/${due} due filings on time${overdue ? ` · ${overdue} overdue` : ''}` },
    { key: 'docs', label: 'Document responsiveness', weight: 20, score: docs, detail: `avg ${avgDays.toFixed(1)} days to upload${lateOpen ? ` · ${lateOpen} late request(s)` : ''}` },
    { key: 'payments', label: 'Payments', weight: 20, score: payments, detail: bal ? `₹${Math.round(late).toLocaleString('en-IN')} of ₹${Math.round(bal).toLocaleString('en-IN')} overdue` : 'nothing outstanding' },
    { key: 'service', label: 'Query service level', weight: 10, score: service, detail: queries.length ? `${queries.length} open quer${queries.length > 1 ? 'ies' : 'y'}${breached ? ` · ${breached} past SLA` : ''}` : 'no open queries' },
    { key: 'relationship', label: 'Engagement letter', weight: 15, score: relationship, detail: letter ? `${fy.label} letter ${letter.status}` : `no ${fy.label} letter — renewal due` },
  ]
  const score = Math.round(factors.reduce((s, f) => s + f.score * f.weight, 0))
  return { score, band: score >= 80 ? 'healthy' : score >= 60 ? 'watch' : 'at_risk', factors }
}
export const HEALTH_BAND = { healthy: { label: 'Healthy', tone: 'ok' }, watch: { label: 'Watch', tone: 'warn' }, at_risk: { label: 'At risk', tone: 'bad' } }

// ── Compliance Risk Radar: points per client with reasons ──
export function riskRadar(db, user, today) {
  const ids = user ? visibleEntityIds(db, user) : new Set(db.entities.map((e) => e.id))
  const tasks = new Map(db.tasks.map((t) => [t.id, t]))
  const out = []
  for (const e of db.entities.filter((x) => ids.has(x.id))) {
    const reasons = []
    for (const o of db.obligations.filter((x) => x.entityId === e.id)) {
      const t = o.taskId ? tasks.get(o.taskId) : null; const st = obligationState(o, t, today); const d = effectiveDue(o)
      if (st === 'filed' || st === 'na') continue
      if (d < today) reasons.push({ pts: 25, cat: o.category, text: `${o.name} ${o.period.label} overdue ${diffDays(today, d)}d`, link: t ? `/work/task/${t.id}` : '/compliance?status=overdue' })
      else if (diffDays(d, today) <= 7 && (t?.status === 'waiting_client' || db.docRequests.some((r) => r.entityId === e.id && OPEN_REQ.includes(r.status) && (!t || r.taskId === t.id)))) reasons.push({ pts: 15, cat: o.category, text: `${o.name} due in ${diffDays(d, today)}d — documents pending`, link: t ? `/work/task/${t.id}` : '/documents?view=requests' })
    }
    for (const dsc of e.dscs || []) { const n = diffDays(dsc.expiresOn, today); if (n < 0) reasons.push({ pts: 10, cat: 'ROC', text: `DSC of ${dsc.holder} expired`, link: `/clients/${e.id}` }); else if (n <= 30) reasons.push({ pts: 5, cat: 'ROC', text: `DSC of ${dsc.holder} expires in ${n}d`, link: `/clients/${e.id}` }) }
    for (const n of (db.notices || []).filter((x) => x.entityId === e.id && x.status !== 'closed')) reasons.push({ pts: diffDays(n.replyBy, today) <= 3 ? 20 : 10, cat: n.dept === 'GST' ? 'GST' : 'Income Tax', text: `${n.dept} notice ${n.ref} — reply by ${n.replyBy}`, link: '/compliance?view=gst&desk=notices' })
    const score = Math.min(100, reasons.reduce((s, r) => s + r.pts, 0))
    out.push({ entity: e, score, level: score >= 50 ? 'high' : score >= 20 ? 'medium' : 'low', reasons: reasons.sort((a, b) => b.pts - a.pts) })
  }
  return out.sort((a, b) => b.score - a.score)
}

// ── Partner Action Centre: everything waiting on this person, most urgent first ──
export function partnerActions(db, user, today) {
  if (!user) return []
  const out = []
  const push = (kind, urgency, title, detail, link) => out.push({ kind, urgency, title, detail, link })
  const clientOf = (id) => db.entities.find((e) => e.id === id)?.tradeName || (id && id === db.firmEntity?.id ? 'Firm books' : '')
  // support requests are listed once, as Security below
  for (const a of approvalsFor(db, user).filter((x) => x.kind !== 'support')) push(a.kind === 'task' ? 'Review' : a.kind === 'voucher' ? 'Voucher' : 'Approval', a.designated ? 2 : 1, a.title.charAt(0).toUpperCase() + a.title.slice(1), [clientOf(a.entityId), a.sub].filter(Boolean).join(' · '), a.link)
  if (['partner', 'ca'].includes(user.role)) {
    const mine = visibleEntityIds(db, user)
    for (const n of (db.notices || []).filter((x) => x.status !== 'closed' && x.status !== 'replied' && mine.has(x.entityId) && diffDays(x.replyBy, today) <= 7)) push('Notice', diffDays(n.replyBy, today) <= 3 ? 3 : 2, `Reply to ${n.dept} notice — ${clientOf(n.entityId)}`, `${n.section} · reply by ${n.replyBy}`, '/compliance?view=gst&desk=notices')
    for (const q of (db.queries || []).filter((x) => queryWait(x)?.dueAt < Date.now() && mine.has(x.entityId))) push('Query', 2, `Client waiting for a reply — ${clientOf(q.entityId)}`, q.subject, `/comms?c=query:${q.id}`)
  }
  if (can(user, 'support.grant')) for (const g of db.supportGrants.filter((x) => x.status === 'pending')) push('Security', 3, 'Support access request', g.reason, '/settings/support')
  if (['partner', 'ca'].includes(user.role)) for (const f of (db.auditFiles || []).filter((x) => x.signoffs.manager && !x.signoffs.partner)) push('Audit', 2, `Sign audit report — ${db.entities.find((e) => e.id === f.entityId)?.tradeName}`, 'Manager review complete; UDIN needed', `/compliance/audit/${f.id}`)
  if (can(user, 'billing.manage')) for (const v of db.invoices.filter((x) => x.status === 'draft')) push('Billing', 1, `Approve invoice draft — ${db.entities.find((e) => e.id === v.entityId)?.tradeName}`, `₹${Math.round(v.total).toLocaleString('en-IN')}`, '/billing')
  if (can(user, 'data.delete') && user.role === 'partner') for (const r of (db.deletionRequests || []).filter((x) => x.status === 'pending' && x.requestedBy !== user.id)) push('Data', 2, `Client data deletion request — ${r.entityName}`, r.reason, '/settings/data')
  if (can(user, 'payroll.manage') || user.role === 'partner') for (const p of (db.payrollRuns || []).filter((x) => x.status === 'submitted' && x.preparedBy !== user.id)) push('Payroll', 2, `Approve payroll — ${p.month}`, `Net ₹${Math.round(p.totals.net / 100).toLocaleString('en-IN')} for ${p.lines.length} staff`, '/people/payroll')
  if (can(user, 'clients.manage')) for (const x of agreementActions(db, visibleEntityIds(db, user), today).slice(0, 5)) push('Renewal', x.kind === 'missing' ? 1 : 0, `${x.title} — ${clientOf(x.entityId)}`, x.detail, `/clients/${x.entityId}?tab=agreements`)
  if (user.role === 'partner') for (const r of riskRadar(db, user, today).filter((x) => x.level === 'high').slice(0, 3)) push('Risk', 3, `High compliance risk — ${r.entity.tradeName}`, r.reasons[0]?.text || '', `/clients/${r.entity.id}?tab=compliance`)
  return out.sort((a, b) => b.urgency - a.urgency)
}

// ── Engagement letters (agreement list and next actions: agreements.js) ──
export function letterBody(db, entity, engagements, fy) {
  const total = engagements.reduce((s, g) => s + (g.frequency === 'monthly' ? g.fee * 12 : g.frequency === 'quarterly' ? g.fee * 4 : g.fee), 0)
  return {
    total,
    sections: [
      ['Parties', `${db.firm.name}, Chartered Accountants ("the Firm") and ${entity.legalName} ("the Client").`],
      ['Period', `${fy.label} (${fy.start} to ${fy.end}), renewable annually.`],
      ['Scope of services', engagements.map((g) => `${g.name}${g.scope?.length ? ` — ${g.scope.join(', ')}` : ''}`).join('; ')],
      ['Fees', engagements.map((g) => `${g.name}: ₹${g.fee.toLocaleString('en-IN')} ${g.frequency === 'monthly' ? 'per month' : g.frequency === 'quarterly' ? 'per quarter' : g.frequency === 'one_time' ? 'one-time' : 'per year'} (${g.billingTerms})`).join('; ') + `. Estimated annual fee ₹${total.toLocaleString('en-IN')} plus GST and government fees. Work outside this scope is quoted and approved separately before billing.`],
      ['Client responsibilities', 'Provide complete and accurate records by the requested dates; keep portal credentials and DSCs valid; approve returns before filing.'],
      ['Firm responsibilities', 'Perform the services with professional care, maintain confidentiality, and file within statutory timelines when complete information is received on time.'],
      ['Data & confidentiality', 'Records are stored with encryption, access-controlled and retained for 8 years unless law requires otherwise. The client may request export or deletion subject to retention law.'],
    ],
  }
}

