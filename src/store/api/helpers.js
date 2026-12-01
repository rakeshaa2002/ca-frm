// Cross-module helpers used by several services (engagement creation, task spawning, obligations).
import { uid } from '../../lib/rng.js'
import { addDays, msOf, fyOf, diffDays } from '../../lib/dates.js'
import { SERVICES, TEMPLATES, DOC_TYPES } from '../../data/templates.js'
import { generateObligations, ruleSetsFor } from '../../domain/compliance.js'
import { TEAMS } from '../../data/seed/entities.js'
import { checkChatFile } from '../../domain/chat.js'
import { fail } from '../../domain/errors.js'


const SERVICE_TEAM = { llp_registration: 'roc', company_incorporation: 'roc', roc_annual: 'roc', llp_annual: 'roc', stat_audit: 'audit', bookkeeping: 'books' }
export function defaultTeam(service, ownerId) {
  const key = SERVICE_TEAM[service] || 'taxA'
  const t = { ...(TEAMS[key] || TEAMS.taxA) }
  if (ownerId && ['article', 'senior'].includes(ownerId.role)) t.preparer = ownerId.id
  return t
}
export function createEngagement(d, entity, service, { fee, team, partnerId, now }) {
  const base = SERVICES[service] || { name: service, frequency: 'annual', billing: 'On completion', sla: '', scope: [] }
  const g = { id: uid('g'), entityId: entity.id, service, name: base.name, frequency: base.frequency, fee: fee ?? base.fee ?? 0, billingTerms: base.billing, sla: base.sla, scope: base.scope, start: new Date(now).toISOString().slice(0, 10), end: null, status: 'active', team, partnerId: partnerId || 'u_rajiv', outOfScopeRate: 1500, createdAt: now }
  d.engagements.push(g)
  if (!entity.services.includes(service)) entity.services.push(service)
  return g
}
export function newTask(d, { entity, engagement, templateId, title, team, dueDate, statutoryDue = null, priority = 'normal', fileReceivedOn = null, allocatedOn = null, now, dependsOn = [], obligation = null, period = '', createdBy = 'system', comment = '' }) {
  const tpl = TEMPLATES[templateId]
  const id = uid('t')
  const t = {
    id, title: title || tpl.name, entityId: entity.id, engagementId: engagement?.id || null, obligationId: obligation?.id || null, templateId, category: tpl.category,
    statutory: tpl.statutory !== false, status: 'not_started', assigneeId: team.preparer, reviewers: { senior: team.senior, manager: team.manager, ca: team.approver },
    chain: tpl.chain, level: 0, approvals: [], dueDate, statutoryDue, priority, fileReceivedOn, allocatedOn, estHours: tpl.estHours, evidenceLabel: tpl.evidenceLabel || '', portal: tpl.portal || '',
    checklist: tpl.checklist.map((c, i) => ({ id: `${id}_c${i}`, text: c.text, ...(c.required ? { required: true } : {}), done: false })),
    docRequestIds: [], clientApprovalRequired: !!tpl.clientApproval, clientApproval: null, ackRef: '', filedAt: null, filedBy: null,
    events: [{ id: uid('ev'), at: now, by: createdBy, type: 'created', comment: comment || (obligation ? `Auto-generated from rule ${obligation.ruleCode} (${obligation.ruleVersion})` : `Created from ${engagement?.name || 'template'}`) }],
    comments: [], blockedReason: '', dependsOn, createdAt: now, period: period || obligation?.period?.label || '', gstin: obligation?.gstin || null,
  }
  d.tasks.push(t)
  if (obligation) obligation.taskId = id
  return t
}
export function newDocRequest(d, { entity, task = null, docType, title, dueDate, requestedBy, now, today }) {
  const rq = { id: uid('rq'), entityId: entity.id, taskId: task?.id || null, engagementId: task?.engagementId || null, docType, title: title || DOC_TYPES[docType] || docType, period: task?.period || '', requestedBy, requestedOn: today, dueDate, status: 'requested', nudges: [{ on: today, channel: 'portal', step: 0, auto: true }], escalatedTo: null, escalatedAt: null, documentIds: [], contactId: entity.contacts?.[0]?.id || null, rejectionReason: '' }
  d.docRequests.push(rq)
  if (task) task.docRequestIds.push(rq.id)
  return rq
}
// Obligations for the current FY from the versioned rules; tasks for anything due in the next 30 days.
export function generateForEntity(d, entity, { today, now, coversCategory }) {
  const fy = fyOf(today)
  const obs = generateObligations(entity, fy, ruleSetsFor(fy)).filter((o) => coversCategory(entity, o.category) && o.dueDate >= today)
  const created = []
  for (const o of obs) {
    if (d.obligations.some((x) => x.id === o.id)) continue
    d.obligations.push(o)
    if (diffDays(o.dueDate, today) <= 30) {
      const svc = { GST: 'gst_monthly', TDS: 'tds', 'Income Tax': 'itr', ROC: 'roc_annual', LLP: 'llp_annual' }[o.category]
      const g = d.engagements.find((x) => x.entityId === entity.id && x.service === svc)
      created.push(newTask(d, { entity, engagement: g, templateId: o.template, title: `${o.name} — ${o.period.label}`, team: g?.team || TEAMS.taxA, dueDate: o.internalDue, statutoryDue: o.dueDate, now, obligation: o }))
    }
  }
  return { obligations: obs.length, tasks: created }
}
export const portalToken = () => `ml_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
export const daysFromNow = (today, n) => addDays(today, n)
export const tsOf = msOf

// The attachment and quoted message of a chat message, keeping only known fields. `inChat(id)`: the quoted message is in the same chat.
export function chatExtra({ file = null, replyTo = null } = {}, inChat) {
  const out = {}
  if (file) {
    const problem = checkChatFile(file)
    if (problem) fail('VALIDATION', problem)
    out.file = file.voice ? { id: file.id, type: file.type, size: file.size, voice: true, secs: Math.round(file.secs) } : { id: file.id, name: file.name.trim().slice(0, 120), type: file.type, size: file.size }
  }
  if (replyTo) {
    if (!inChat(replyTo)) fail('VALIDATION', 'The message you are replying to is no longer available')
    out.replyTo = replyTo
  }
  return out
}
