// HRMS home: check in, this week, leave balance, requests, holidays and who is where today.
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, House, Briefcase, Wrench, PartyPopper } from 'lucide-react'
import { Tile, Chip, Button, Avatar } from '../../components/ui.jsx'
import { CheckInPanel, useMyDay } from '../../app/CheckInButton.jsx'
import { can } from '../../domain/rbac.js'
import { WORK_MODES, placeLabel, hoursBetween, fmtDuration } from '../../domain/hrms.js'
import { teamToday } from '../../state/selectors.js'
import { myRequests, StatusChip } from './Requests.jsx'
import { fmtShort, fmtWeekday, fmtTime, addDays, weekday } from '../../lib/dates.js'
import '../../styles/hrms.css'

function Week() {
  const { db, user, today } = useMyDay()
  let monday = today; while (weekday(monday) !== 1) monday = addDays(monday, -1)
  const days = Array.from({ length: 6 }, (_, i) => addDays(monday, i))
  const records = days.map((d) => db.attendance.find((a) => a.userId === user.id && a.date === d))
  const total = records.reduce((s, a) => s + (a?.in ? hoursBetween(a.in, a.out || (a.date === today ? Date.now() : a.in)) : 0), 0)
  return (
    <Tile title="My week" action={<span className="small muted">{fmtDuration(total)} worked</span>}>
      <div className="week">{days.map((d, i) => {
        const a = records[i]; const holiday = db.holidays.find((h) => h.date === d)
        const leave = a?.status === 'leave' || db.leaves.some((l) => l.userId === user.id && l.status === 'approved' && d >= l.from && d <= l.to)
        const planned = (db.workRequests || []).find((r) => r.userId === user.id && r.status !== 'rejected' && d >= r.from && d <= r.to)
        return (
          <div key={d} className={`day ${d === today ? 'today' : ''}`}>
            <span className="tiny faint">{fmtWeekday(d)} {Number(d.slice(8))}</span>
            {a?.in ? <Chip tone={WORK_MODES[a.mode || 'office'].tone}>{WORK_MODES[a.mode || 'office'].short}</Chip> : leave ? <Chip tone="info">Leave</Chip> : holiday ? <Chip title={holiday.name}>Holiday</Chip> : d >= today && planned ? <Chip tone={WORK_MODES[planned.mode].tone}>{WORK_MODES[planned.mode].short}{planned.status === 'pending' ? ' ?' : ''}</Chip> : d < today ? <Chip tone="bad">No punch</Chip> : <span className="tiny faint">—</span>}
            <span className="tiny muted">{a?.in ? `${fmtTime(a.in)}–${a.out ? fmtTime(a.out) : d === today ? 'now' : '?'}` : ' '}</span>
          </div>
        )
      })}</div>
    </Tile>
  )
}

function WhoIsWhere() {
  const { db, user, today } = useMyDay()
  const t = teamToday(db, today)
  const groups = [
    ['In office', t.office, 'ok'], ['Work from home', t.wfh, 'info'], ['At client place', t.client, 'violet'], ['On leave', t.leave, 'warn'],
    ...(can(user, 'people.view') || can(user, 'leave.approve') ? [['Not in yet', t.absent, 'bad']] : []),
  ]
  return (
    <Tile title="Who is where today" action={t.closed ? <Chip>Office closed</Chip> : <span className="tiny faint">{t.present.length} of {t.total} working</span>}>
      {groups.map(([label, list, tone]) => (
        <div key={label} className="who-group">
          <span className="who-label small"><Chip tone={tone} dot>{label} · {list.length}</Chip></span>
          {list.map((x) => <span key={x.user.id} className="who-person" title={x.in ? `In at ${fmtTime(x.in)}` : x.user.title}><Avatar name={x.user.name} size={20} />{x.user.name}{x.mode === 'client' && x.status === 'present' && <span className="faint">· {placeLabel(db, x.rec)}</span>}{x.rec?.approval === 'pending' && <span style={{ color: 'var(--warn)' }}>· unapproved</span>}</span>)}
          {!list.length && <span className="tiny faint">Nobody</span>}
        </div>
      ))}
    </Tile>
  )
}

export default function MyDay() {
  const { db, user, today } = useMyDay()
  const nav = useNavigate()
  const pending = myRequests(db, user.id).filter((r) => r.status === 'pending')
  const holidays = db.holidays.filter((h) => h.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
  const ask = (kind) => nav(`/people/leave?new=${kind}`)
  return (
    <div className="col gap-l">
      <div className="grid g2">
        <Tile title="Attendance today"><CheckInPanel /></Tile>
        <Tile title="Leave and requests">
          <div className="row wrap gap-s">{user.leaveBalance ? Object.entries(user.leaveBalance).map(([k, v]) => <Chip key={k} tone="accent">{v} {k} left</Chip>) : <span className="small muted">No leave balance for this role</span>}</div>
          <div className="row wrap gap-s mt">
            <Button size="sm" variant="primary" icon={CalendarPlus} onClick={() => ask('leave')}>Apply leave</Button>
            <Button size="sm" icon={House} onClick={() => ask('wfh')}>Work from home</Button>
            <Button size="sm" icon={Briefcase} onClick={() => ask('client')}>Client visit</Button>
            <Button size="sm" icon={Wrench} onClick={() => ask('fix')}>Fix attendance</Button>
          </div>
          <div className="divider" />
          {pending.length ? pending.slice(0, 3).map((r) => <div key={r.id} className="list-item small click" onClick={() => nav('/people/leave')}><span className="grow"><b>{r.type}</b> · {r.when}</span><StatusChip status={r.status} /></div>) : <div className="small muted">Nothing waiting for approval.</div>}
          {holidays.length > 0 && <><div className="divider" /><div className="tiny faint">Coming holidays</div>{holidays.map((h) => <div key={h.date} className="row small gap-s" style={{ padding: '3px 0' }}><PartyPopper size={13} className="faint" /><span className="grow">{h.name}</span><span className="tiny muted">{fmtWeekday(h.date)} {fmtShort(h.date)}</span></div>)}</>}
        </Tile>
      </div>
      <Week />
      <WhoIsWhere />
    </div>
  )
}
