// Date helpers. Business dates are local "YYYY-MM-DD" strings (no timezone drift);
// event timestamps are epoch milliseconds.
const pad = (n) => String(n).padStart(2, '0')
export const DAY_MS = 86400000
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const fromIso = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const todayIso = () => toIso(new Date())
export const isoOfMs = (ms) => toIso(new Date(ms))
export const msOf = (iso, hh = 10, mm = 0) => { const d = fromIso(iso); d.setHours(hh, mm, 0, 0); return d.getTime() }
export const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return toIso(d) }
export const addMonths = (s, n) => {
  const d = fromIso(s); const day = d.getDate()
  d.setDate(1); d.setMonth(d.getMonth() + n)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, last)); return toIso(d)
}
export const diffDays = (a, b) => Math.round((fromIso(a) - fromIso(b)) / DAY_MS)
export const dateOf = (y, m, d) => toIso(new Date(y, m - 1, d)) // m is 1-based
export const monthKey = (s) => String(s).slice(0, 7)
export const monthStart = (s) => `${String(s).slice(0, 7)}-01`
export const monthEnd = (s) => { const d = fromIso(s); return toIso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) }
export const weekday = (s) => fromIso(s).getDay()
export const isSunday = (s) => weekday(s) === 0
export const isWeekend = (s) => { const w = weekday(s); return w === 0 || w === 6 }
export const minIso = (a, b) => (a < b ? a : b)
export const maxIso = (a, b) => (a > b ? a : b)
export const inRange = (s, from, to) => (!from || s >= from) && (!to || s <= to)

export const fmtDate = (s) => { if (!s) return '—'; const d = fromIso(s); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` }
export const fmtDmy = (v) => {
  if (!v) return '—'
  const s = typeof v === 'number' ? isoOfMs(v) : String(v).slice(0, 10)
  const [y, m, d] = s.split('-')
  return y && m && d ? `${d}/${m}/${y}` : '—'
}
export const fmtShort = (s) => { if (!s) return '—'; const d = fromIso(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}` }
export const fmtMonth = (key) => { if (!key) return '—'; const [y, m] = key.split('-').map(Number); return `${MONTHS[m - 1]} ${y}` }
export const fmtMonthShort = (key) => { const [y, m] = key.split('-').map(Number); return `${MONTHS[m - 1]} ${String(y).slice(2)}` }
export const fmtWeekday = (s) => WEEKDAYS[weekday(s)]
export const fmtTime = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
export const fmtDateTime = (ms) => { if (!ms) return '—'; const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}` }

export function relDays(s, today) {
  const n = diffDays(s, today)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  return n > 0 ? `in ${n} days` : `${-n} days ago`
}
export function dueLabel(s, today) {
  const n = diffDays(s, today)
  if (n === 0) return 'Due today'
  if (n === 1) return 'Due tomorrow'
  if (n < 0) return `${-n}d overdue`
  return `Due in ${n}d`
}
export function timeAgo(ms, nowMs = Date.now()) {
  const s = Math.max(0, Math.round((nowMs - ms) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24); if (d < 30) return `${d} d ago`
  return fmtDate(isoOfMs(ms))
}

// Indian financial year (April–March)
export function fyOf(s) {
  const d = fromIso(s)
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  const short = `${String(y).slice(2)}-${String(y + 1).slice(2)}`
  return { id: `FY${y}-${String(y + 1).slice(2)}`, start: `${y}-04-01`, end: `${y + 1}-03-31`, label: `FY ${y}-${String(y + 1).slice(2)}`, short, startYear: y }
}
export const prevFy = (fy) => fyOf(addDays(fy.start, -1))
export const nextFy = (fy) => fyOf(addDays(fy.end, 1))
export const ayOfFy = (fy) => `AY ${fy.startYear + 1}-${String(fy.startYear + 2).slice(2)}`
export function fyMonths(fy) {
  const out = []; let m = fy.start
  while (m <= fy.end) { out.push(monthKey(m)); m = addMonths(m, 1) }
  return out
}
export function quarterOf(s) { const m = fromIso(s).getMonth() + 1; return m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4 }

// Business days (Mon–Sat working, Sunday off — typical for Indian CA offices)
export function addWorkingDays(s, n, holidays = []) {
  let d = s; let left = n
  const step = n >= 0 ? 1 : -1
  while (left !== 0) { d = addDays(d, step); if (!isSunday(d) && !holidays.includes(d)) left -= step }
  return d
}
export function workingDays(from, count, holidays = []) {
  const out = []; let d = from
  while (out.length < count) { if (!isSunday(d) && !holidays.includes(d)) out.push(d); d = addDays(d, 1) }
  return out
}
export function workingDaysBetween(from, to, holidays = []) {
  if (to < from) return 0
  let n = 0; let d = from
  while (d <= to) { if (!isSunday(d) && !holidays.includes(d)) n++; d = addDays(d, 1) }
  return n
}
// Add business hours (10:00–19:00, Mon–Sat) to a timestamp — used for the lead follow-up SLA.
export function addBusinessHours(ms, hours) {
  let t = new Date(ms); let left = hours * 60
  const open = 10 * 60, close = 19 * 60
  while (left > 0) {
    const dayIso = toIso(t)
    if (isSunday(dayIso)) { t = new Date(fromIso(addDays(dayIso, 1)).setHours(10, 0, 0, 0)); continue }
    const mins = t.getHours() * 60 + t.getMinutes()
    if (mins < open) { t.setHours(10, 0, 0, 0); continue }
    if (mins >= close) { t = new Date(fromIso(addDays(dayIso, 1)).setHours(10, 0, 0, 0)); continue }
    const use = Math.min(left, close - mins)
    t = new Date(t.getTime() + use * 60000); left -= use
  }
  return t.getTime()
}
