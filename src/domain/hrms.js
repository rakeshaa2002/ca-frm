// Simple HRMS rules: where someone is working today (office / home / client place) and the approval behind it.
export const WORK_MODES = {
  office: { label: 'Office', short: 'Office', tone: 'ok', letter: 'O' },
  wfh: { label: 'Work from home', short: 'WFH', tone: 'info', letter: 'H' },
  client: { label: 'At client place', short: 'Client', tone: 'violet', letter: 'C' },
}
export const REQUEST_MODES = ['wfh', 'client']
export const LATE_AFTER_MINUTES = 9 * 60 + 45

const covers = (r, date) => date >= r.from && date <= r.to
// the approved (or still pending) WFH / client request covering a date
export function requestFor(db, userId, mode, date, { status = ['approved'], clientId = '' } = {}) {
  return (db.workRequests || []).find((r) => r.userId === userId && r.mode === mode && status.includes(r.status) && covers(r, date) && (mode !== 'client' || !clientId || !r.clientId || r.clientId === clientId))
}
export const placeLabel = (db, rec) => {
  if (!rec) return ''
  if (rec.mode === 'client') return db.entities.find((e) => e.id === rec.clientId)?.tradeName || rec.place || 'Client place'
  return WORK_MODES[rec.mode || 'office'].label
}
export const hoursBetween = (a, b) => (a && b ? Math.max(0, (b - a) / 3600000) : 0)
export const fmtDuration = (hours) => { const m = Math.round(hours * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` }
