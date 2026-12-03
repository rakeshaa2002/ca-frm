// Less frequent HR screens: assets, reviews and training, reports, and the firm's HR rules.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Button, Field, Empty, Seg } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import { REPORTS, report, hrConfig, STATUTORY } from '../../domain/hrlife.js'
import { isFinance, isHr } from '../../store/api/hrlife.js'
import { fmtDate, fmtMonth, monthKey, addMonths } from '../../lib/dates.js'
import { Performance, Training } from './Hr.jsx'
import { Table, ExportButton } from './parts.jsx'

const allowedReports = (user) => Object.entries(REPORTS).filter(([, r]) => (r.perm === 'people' ? isHr(user) || can(user, 'leave.approve') : can(user, 'payroll.view') || isFinance(user)))

function Reports() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday()
  const list = allowedReports(user)
  const months = Array.from({ length: 12 }, (_, i) => monthKey(addMonths(`${monthKey(today)}-01`, -i)))
  const [key, setKey] = useState(list[0]?.[0]); const [month, setMonth] = useState(months[0])
  if (!list.length) return <Empty title="No reports for your role" />
  const data = report(db, key, month)
  return (
    <div className="col gap-l">
      <div className="row wrap gap-s">
        <select className="select" style={{ width: 'auto' }} aria-label="Report" value={key} onChange={(e) => setKey(e.target.value)}>{list.map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}</select>
        {REPORTS[key].monthly && <select className="select" style={{ width: 'auto' }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}</select>}
        <span className="grow" /><ExportButton name={`${key}-${month}`} data={data} />
      </div>
      <Tile title={`${REPORTS[key].label} (${data.rows.length})`} pad={false}><Table head={data.head} rows={data.rows} empty="No records for this period" /></Tile>
    </div>
  )
}

function Rules() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const saved = hrConfig(db)
  const [f, setF] = useState(() => structuredClone(saved)); const [h, setH] = useState({ date: '', name: '' })
  const set = (group, patch) => setF((x) => ({ ...x, [group]: { ...x[group], ...patch } }))
  const number = (group, k, label) => <Field key={k} label={label}><input className="input num" value={f[group][k]} onChange={(e) => set(group, { [k]: Number(e.target.value) || 0 })} /></Field>
  const may = isHr(user)
  return (
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <Tile title="Work and pay rules">
        <div className="form-grid">
          <Field label="Shift starts"><input type="time" className="input" value={f.shift.start} onChange={(e) => set('shift', { start: e.target.value })} /></Field>
          <Field label="Shift ends"><input type="time" className="input" value={f.shift.end} onChange={(e) => set('shift', { end: e.target.value })} /></Field>
          {number('shift', 'grace', 'Grace minutes')}
          {number('shift', 'halfDayHours', 'Half day below (hours)')}
          {number('leaveYear', 'casual', 'Casual leave a year')}
          {number('leaveYear', 'earned', 'Earned leave a year')}
          {number('leaveYear', 'sick', 'Sick leave a year')}
          <Field label="Notice period (days)"><input className="input num" value={f.noticeDays} onChange={(e) => setF({ ...f, noticeDays: Number(e.target.value) || 0 })} /></Field>
          {Object.entries(STATUTORY).map(([k, label]) => number('statutoryDueDay', k, `${label} due day`))}
        </div>
        <label className="row small gap-s mt"><input type="checkbox" checked={f.stipend.deductUnpaidLeave} onChange={(e) => set('stipend', { deductUnpaidLeave: e.target.checked })} /> Deduct unpaid days from stipend</label>
        {may && <Button className="mt" variant="primary" onClick={() => run(() => api.hrlife.saveRules(f), 'Rules saved')}>Save rules</Button>}
        <p className="tiny faint mt-s">Leave a year applies to people who join from now on. Sample values: confirm them against current law and ICAI requirements.</p>
      </Tile>
      <Tile title="Holiday calendar">
        {may && <div className="row wrap gap-s mb"><input type="date" className="input" style={{ width: 'auto' }} aria-label="Holiday date" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} /><input className="input grow" aria-label="Holiday name" placeholder="Holiday name" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} /><Button size="sm" disabled={!h.date || !h.name.trim()} onClick={() => { if (run(() => api.hrlife.addHoliday(h), 'Added')) setH({ date: '', name: '' }) }}>Add</Button></div>}
        {db.holidays.filter((x) => x.date >= `${today.slice(0, 4)}-01-01`).map((x) => <div key={x.date} className="row small gap-s" style={{ padding: '3px 0' }}><span style={{ width: 110 }}>{fmtDate(x.date)}</span><span className="grow">{x.name}</span>{may && x.date >= today && <button type="button" className="icon-btn sm" aria-label={`Remove ${x.name}`} onClick={() => run(() => api.hrlife.removeHoliday(x.date), 'Removed')}><Trash2 size={13} /></button>}</div>)}
      </Tile>
    </div>
  )
}

function Reviews() {
  return <div className="col gap-l"><Performance /><Training /></div>
}

export default function More({ view = 'assets', Assets }) {
  const { user } = useSession(); const nav = useNavigate()
  const options = [['assets', 'Assets'], ['reviews', 'Reviews & training'], ...(allowedReports(user).length ? [['reports', 'Reports']] : []), ...(isHr(user) ? [['rules', 'Rules & holidays']] : [])]
  const current = options.some(([k]) => k === view) ? view : 'assets'
  const View = { assets: Assets, reviews: Reviews, reports: Reports, rules: Rules }[current]
  return (
    <div className="col gap-l">
      <div className="x-scroll"><Seg value={current} onChange={(v) => nav(`/people/more/${v}`)} options={options} /></div>
      <View />
    </div>
  )
}
