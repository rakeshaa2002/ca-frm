// Client conversations: which messages still need a reply, and by when. Pure rules.
import { addBusinessHours } from '../lib/dates.js'

export const RESPONSE_HOURS = { high: 4, normal: 16, low: 40 } // business hours (Mon–Sat, 10:00–19:00)
export const CHANNELS = { whatsapp: 'WhatsApp', email: 'Email', portal: 'Portal & queries', internal: 'Internal' }
export const CLIENT_CHANNELS = ['whatsapp', 'email', 'portal'] // messages the client can see
export const SEND_CHANNELS = [...CLIENT_CHANNELS, 'note'] // a note stays inside the firm
export const respondBy = (ms, priority = 'normal') => addBusinessHours(ms, RESPONSE_HOURS[priority] || RESPONSE_HOURS.normal)

// Client messages since the last real reply, oldest first. Automatic messages and failed sends are not replies;
// automatic client events (an upload, an approval) and messages marked "no reply needed" do not need one.
export function unanswered(messages) {
  let waiting = []
  for (const m of messages) {
    if (m.direction === 'in') { if (!m.auto && !m.noReply) waiting.push(m) }
    else if (!m.auto && m.status !== 'failed') waiting = []
  }
  return waiting
}

// A query waits for the firm while it is open: from when the client raised it, or from the client's first unanswered reply.
export function queryWait(q) {
  if (q.status !== 'open') return null
  let since = q.fromFirm ? null : q.createdAt
  for (const r of q.replies.filter((x) => !x.internal)) since = r.client ? since ?? r.at : null
  since ??= q.replies.at(-1)?.at ?? q.createdAt // reopened by staff
  return { since, dueAt: q.firstResponseAt || q.fromFirm ? respondBy(since, q.priority) : q.slaDueAt }
}

// One client's messages on one channel, oldest first. Query replies are also copied to the portal history;
// they belong to their query, so they are left out here and never count as an answer to another message.
export const channelMessages = (db, entityId, channel) => db.communications.filter((m) => m.entityId === entityId && m.channel === channel && m.template !== 'query_reply').sort((a, b) => a.at - b.at)
