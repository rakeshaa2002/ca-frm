// Query numbers and categories, and one question the firm has asked a client. ALL DATA IS FICTIONAL.
// Runs last and draws no random numbers.
import { addDays, msOf } from '../../lib/dates.js'
import { respondBy } from '../../domain/comms.js'

const CATEGORY = { q1: 'GST', q2: 'TDS', q3: 'Audit', q4: 'GST' }

export function seedQueries(db, { today }) {
  const at = msOf(addDays(today, -1), 12)
  const team = db.engagements.find((g) => g.entityId === 'e_sundaram' && g.status === 'active')?.team || {}
  db.queries.unshift({
    id: 'q5', entityId: 'e_sundaram', subject: 'Confirm the closing stock value', body: 'Please confirm the closing stock value at the end of last month so we can finish the books.', category: 'Accounts', priority: 'normal', channel: 'portal',
    raisedBy: team.preparer || 'u_rajiv', raisedByClient: false, fromFirm: true, assigneeId: team.preparer || 'u_rajiv', status: 'answered', createdAt: at, slaDueAt: respondBy(at), replies: [],
  })
  db.communications.push({ id: 'cm_q5', entityId: 'e_sundaram', channel: 'portal', direction: 'out', at, body: 'Question: Confirm the closing stock value. Please confirm the closing stock value at the end of last month so we can finish the books.', subject: '', from: team.preparer || 'u_rajiv', status: 'sent', auto: false, taskId: null, leadId: null, template: 'query_reply' })
  for (const q of db.queries) q.category ||= CATEGORY[q.id] || 'Other'
  for (const [i, q] of [...db.queries].sort((a, b) => a.createdAt - b.createdAt).entries()) q.no = i + 1
}
