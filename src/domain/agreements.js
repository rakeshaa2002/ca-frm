// Agreements between the firm and its clients: yearly engagement letters (db.engagementLetters) and every other
// agreement (db.agreements), shown as one list, plus what has to be done next. Pure rules.
import { addDays, addMonths, diffDays, fmtDate, fyOf, isoOfMs, nextFy } from '../lib/dates.js'

export const RENEW_DAYS = 45 // "expiring" and renewal actions start this many days before the end date
export const FOLLOW_UP_DAYS = 7 // days a client has to accept a letter before it needs a follow-up
export const LETTER = 'Engagement letter'
export const AGREEMENT_TYPES = ['Retainer', 'Non-disclosure (NDA)', 'Data processing', 'Authorisation', 'Other']
export const AGREEMENT_STATUS = {
  active: ['Active', 'ok'], expiring: ['Expiring', 'warn'], expired: ['Expired', 'bad'], upcoming: ['Not started', 'info'], unsigned: ['Not signed', 'neutral'],
}
const LETTER_NOTE = { draft: 'Draft, not sent', sent: 'With the client', declined: 'Declined by the client' }
const some = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// Whole months from start to end (both included), and whether they fit exactly.
export function monthsBetween(start, end) {
  let m = 0
  while (addDays(addMonths(start, m + 1), -1) <= end) m++
  return { months: m, exact: m > 0 && addDays(addMonths(start, m), -1) === end }
}
export function periodLabel(start, end) {
  if (!end) return 'No end date'
  const fy = fyOf(start)
  if (start === fy.start && end === fy.end) return fy.label
  const { months, exact } = monthsBetween(start, end)
  if (exact) return months % 12 ? some(months, 'month') : some(months / 12, 'year')
  const days = diffDays(end, addMonths(start, months)) + 1
  return months ? `${some(months, 'month')} ${some(days, 'day')}` : some(days, 'day')
}
// The same length again, starting the day after the old agreement ends.
export function renewalDates({ start, end }) {
  const from = addDays(end, 1); const { months, exact } = monthsBetween(start, end)
  return { start: from, end: exact ? addDays(addMonths(from, months), -1) : addDays(from, diffDays(end, start)) }
}

// `renewed` = a signed agreement already follows this one, so its end date needs no attention.
export function agreementStatus({ signed, start, end, renewed }, today) {
  if (!signed) return 'unsigned'
  if (start > today) return 'upcoming'
  if (!end) return 'active'
  if (end < today) return 'expired'
  return !renewed && diffDays(end, today) <= RENEW_DAYS ? 'expiring' : 'active'
}

export const liveLetter = (db, entityId, fy) => (db.engagementLetters || []).find((l) => l.entityId === entityId && l.fy === fy && l.status !== 'superseded')
const fyOfLabel = (label) => fyOf(`${label.slice(3, 7)}-04-01`) // "FY 2026-27"

// One row per agreement of the given clients, latest start date first. Replaced letter versions are left out.
export function agreementRows(db, ids, today) {
  const rows = []
  const add = (r) => {
    const status = agreementStatus(r, today)
    rows.push({ ...r, status, note: status === 'unsigned' ? r.note || '' : r.renewed ? 'Renewed' : r.agreement?.noRenewal ? 'Not renewing' : '', period: periodLabel(r.start, r.end) })
  }
  for (const l of db.engagementLetters || []) {
    if (!ids.has(l.entityId) || l.status === 'superseded') continue
    const fy = fyOfLabel(l.fy); const next = liveLetter(db, l.entityId, nextFy(fy).label)
    add({ id: l.id, kind: 'letter', entityId: l.entityId, name: `${LETTER}${l.version > 1 ? ` (version ${l.version})` : ''}`, type: LETTER, start: fy.start, end: fy.end, signed: l.status === 'accepted', renewed: next?.status === 'accepted', successor: next, note: LETTER_NOTE[l.status], letter: l })
  }
  for (const a of db.agreements || []) {
    if (!ids.has(a.entityId)) continue
    const next = db.agreements.find((x) => x.renewsId === a.id)
    add({ id: a.id, kind: 'other', entityId: a.entityId, name: a.name, type: a.type, start: a.start, end: a.end || null, signed: !!a.signedOn, renewed: !!next?.signedOn, successor: next, agreement: a })
  }
  return rows.sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId))
}

// What has to be done next, earliest date first. Every client with active services needs a letter for this year,
// and one for the next year once the renewal window opens.
export function agreementActions(db, ids, today) {
  const out = []
  const add = (kind, entityId, title, detail, date, extra = {}) => out.push({ id: `${kind}:${extra.row?.id || `${entityId}:${extra.fy}`}`, kind, entityId, title, detail, date, late: date < today, ...extra })
  const fy = fyOf(today); const next = nextFy(fy)
  for (const e of db.entities) {
    if (!ids.has(e.id)) continue
    const services = db.engagements.filter((g) => g.entityId === e.id && g.status === 'active')
    if (!services.length) continue
    const joined = services.map((g) => g.start || fy.start).sort()[0]
    if (!liveLetter(db, e.id, fy.label)) add('missing', e.id, `Draft the ${fy.label} engagement letter`, `${some(services.length, 'active service')}, no letter`, joined > fy.start ? joined : fy.start, { fy: fy.label })
    if (diffDays(fy.end, today) <= RENEW_DAYS && !liveLetter(db, e.id, next.label)) add('renew_letter', e.id, `Draft the ${next.label} engagement letter`, `This year ends on ${fmtDate(fy.end)}`, fy.end, { fy: next.label })
  }
  for (const r of agreementRows(db, ids, today)) {
    if (r.kind === 'letter') {
      if (r.signed || r.end < today) continue
      const l = r.letter; const what = `${l.fy} engagement letter`
      if (l.status === 'draft') add('send', r.entityId, `Send the ${what}`, 'Draft, not sent', r.start, { row: r })
      else if (l.status === 'declined') add('redo', r.entityId, `Redraft the ${what}`, 'Declined by the client', l.decidedAt ? isoOfMs(l.decidedAt) : r.start, { row: r, fy: l.fy })
      else {
        const sent = isoOfMs(l.sentAt); const days = diffDays(today, sent)
        if (days > FOLLOW_UP_DAYS) add('follow_up', r.entityId, `Follow up on the ${what}`, `Sent ${days} days ago, not accepted yet`, addDays(sent, FOLLOW_UP_DAYS), { row: r })
      }
    } else if (!r.signed) add('sign', r.entityId, `Get “${r.name}” signed`, r.type, r.start, { row: r })
    else if ((r.status === 'expiring' || r.status === 'expired') && !r.successor && !r.agreement.noRenewal) add('renew', r.entityId, `Renew “${r.name}”`, r.status === 'expired' ? 'Expired' : 'Ending soon', r.end, { row: r })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || a.entityId.localeCompare(b.entityId))
}

// The next end date after the renewal window, so an empty action list still says what is coming.
export function nextRenewal(rows) {
  const ahead = rows.filter((r) => r.end && !r.renewed && !r.successor && !r.agreement?.noRenewal && (r.status === 'active' || r.status === 'upcoming'))
  if (!ahead.length) return null
  const date = ahead.map((r) => r.end).sort()[0]
  return { date, count: ahead.filter((r) => r.end === date).length }
}
