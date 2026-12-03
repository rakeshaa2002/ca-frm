// HRMS home: check in, this week, leave balance, requests, holidays and who is where today.
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, House, Briefcase, Wrench, PartyPopper, Users, UserCheck, ClipboardCheck, Banknote, Receipt, UserPlus, BadgeCheck, LogOut, Coffee, ArrowRight } from 'lucide-react'
import { Tile, Chip, Button, Avatar } from '../../components/ui.jsx'
import { CheckInPanel, useMyDay } from '../../app/CheckInButton.jsx'
import { can } from '../../domain/rbac.js'
import { isOpen } from '../../domain/tasks.js'
import { WORK_MODES, placeLabel, hoursBetween, fmtDuration } from '../../domain/hrms.js'
import { teamToday, userName } from '../../state/selectors.js'
import { myRequests, requestsToApprove, StatusChip } from './Requests.jsx'
import { fmtShort, fmtWeekday, fmtTime, addDays, weekday } from '../../lib/dates.js'
import '../../styles/hrms.css'
import { useApi, useRun } from '../../store/hooks.js'
import CountBox from '../../components/CountBox.jsx'
import { isHr, isFinance } from '../../store/api/hrlife.js'
import { onBreak, activeStaff, hrConfig } from '../../domain/hrlife.js'

// HR and the partners see where the people side of the firm stands.
function HrBoxes() {
  const { db, user, today } = useMyDay(); const nav = useNavigate()
  const staff = activeStaff(db)
  const t = teamToday(db, today)
  const articles = (db.articles || []).filter((a) => a.status === 'active').length
  const run = (db.payrollRuns || []).find((r) => r.month === today.slice(0, 7) && r.status !== 'rejected')
  const claims = (db.claims || []).filter((c) => ['submitted', 'reviewed', 'approved'].includes(c.status)).length
  const joiners = (db.candidates || []).filter((c) => c.stage === 'joining').length
  const soon = addDays(today, 45)
  const confirm = staff.filter((u) => { const p = db.hrProfiles?.[u.id]; return p?.probationEnds && !p.confirmedOn && p.probationEnds <= soon }).length
  const exits = (db.exits || []).filter((x) => x.status !== 'closed').length
  const box = (icon, label, value, sub, to) => <CountBox icon={icon} label={label} value={value} sub={sub} onClick={() => nav(to)} />
  return (
    <div className="grid g4">
      {box(Users, 'Headcount', staff.length, `${staff.length - articles} staff · ${articles} articles`, '/people/team')}
      {box(UserCheck, 'In today', t.present.length, `${t.leave.length} on leave`, '/people/attendance')}
      {box(ClipboardCheck, 'To approve', requestsToApprove(db, user).length, 'Leave, WFH and punch fixes', '/people/leave')}
      {box(Banknote, 'Payroll this month', run ? (run.status === 'approved' ? 'Approved' : 'To approve') : 'Not run', run ? run.label : 'Prepare it under Pay', '/people/pay/run')}
      {box(Receipt, 'Open claims', claims, 'Not yet paid', '/people/claims')}
      {box(UserPlus, 'Joining', joiners, 'Being onboarded', '/people/team/joining')}
      {box(BadgeCheck, 'Confirmations due', confirm, 'Probation ends in 45 days', '/people/team')}
      {box(LogOut, 'Exits', exits, 'Notice and settlement', '/people/team/exits')}
    </div>
  )
}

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
  const api = useApi(); const run = useRun()
  const now = db.attendance.find((a) => a.userId === user.id && a.date === today)
  const month = today.slice(0, 7)
  const { shift } = hrConfig(db)
  const monthPresent = db.attendance.filter((a) => a.userId === user.id && a.date.slice(0, 7) === month && a.in).length
  const monthLate = db.attendance.filter((a) => a.userId === user.id && a.date.slice(0, 7) === month && a.status === 'late').length
  const monthHours = db.timesheets.filter((t) => t.userId === user.id && t.date.slice(0, 7) === month).reduce((s, t) => s + t.hours, 0)
  const myTasks = db.tasks.filter((t) => t.assigneeId === user.id && isOpen(t))
  const overdueTasks = myTasks.filter((t) => t.dueDate && t.dueDate < today && t.status !== 'approved').length
  const openClaims = (db.claims || []).filter((c) => c.userId === user.id && !['paid', 'rejected'].includes(c.status))
  const myAssets = (db.staffAssets || []).filter((a) => a.assignedTo === user.id)
  const teamApprovals = can(user, 'leave.approve') ? requestsToApprove(db, user).length : 0

  return (
    <div className="col gap-l">
      {(isHr(user) || (isFinance(user) && can(user, 'people.view'))) && <HrBoxes />}
      <div className="myday-top">
        <div className="col gap-l">
          <Tile title="Attendance today" action={now?.in && !now.out && <Button size="xs" icon={Coffee} onClick={() => run(() => api.hrlife.toggleBreak(), onBreak(now) ? 'Break ended' : 'Break started')}>{onBreak(now) ? 'End break' : 'Start break'}</Button>}>
            <CheckInPanel />
            <div className="divider" />
            <div className="row wrap sb small gap-s">
              <span className="muted">Shift <b style={{ color: 'var(--text)' }}>{shift.start}–{shift.end}</b></span>
              <button type="button" className="link small" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => nav('/people/attendance')}>
                {monthPresent}d present this month{monthLate ? ` · ${monthLate} late` : ''} →
              </button>
            </div>
          </Tile>
          <Tile title="Coming holidays">
            {holidays.length > 0
              ? holidays.map((h) => <div key={h.date} className="row small gap-s" style={{ padding: '4px 0' }}><PartyPopper size={13} className="faint" /><span className="grow">{h.name}</span><span className="tiny muted">{fmtWeekday(h.date)} {fmtShort(h.date)}</span></div>)
              : <div className="small muted">No upcoming holidays scheduled.</div>}
          </Tile>
        </div>
        <div className="col gap-l">
          <Tile title="Leave and requests" action={<Button size="xs" onClick={() => nav('/people/leave')}>All requests</Button>}>
            <div className="row wrap gap-s">{user.leaveBalance ? Object.entries(user.leaveBalance).map(([k, v]) => <Chip key={k} tone="accent">{v} {k} left</Chip>) : <span className="small muted">No leave balance for this role</span>}</div>
            <div className="row wrap gap-s mt">
              <Button size="sm" variant="primary" icon={CalendarPlus} onClick={() => ask('leave')}>Apply leave</Button>
              <Button size="sm" icon={House} onClick={() => ask('wfh')}>Work from home</Button>
              <Button size="sm" icon={Briefcase} onClick={() => ask('client')}>Client visit</Button>
              <Button size="sm" icon={Wrench} onClick={() => ask('fix')}>Fix attendance</Button>
            </div>
            <div className="divider" />
            {pending.length ? pending.slice(0, 3).map((r) => <div key={r.id} className="list-item small click" onClick={() => nav('/people/leave')}><span className="grow"><b>{r.type}</b> · {r.when}</span><StatusChip status={r.status} /></div>) : <div className="small muted">Nothing waiting for approval.</div>}
          </Tile>
          <Tile title="Work & HR snapshot" action={<Button size="xs" onClick={() => nav('/people/claims')}>Expense claims</Button>}>
            <div className="col" style={{ gap: 2 }}>
              <div className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav('/work')}>
                <span className="small muted grow">Open tasks</span>
                <b className="small num">{myTasks.length}</b>
                {overdueTasks > 0 && <Chip tone="bad">{overdueTasks} overdue</Chip>}
                <ArrowRight size={13} className="faint" />
              </div>
              <div className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav(can(user, 'timesheet.self') ? '/people/diary' : '/work')}>
                <span className="small muted grow">Hours logged this month</span>
                <b className="small num">{fmtDuration(monthHours)}</b>
                <ArrowRight size={13} className="faint" />
              </div>
              <div className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav('/people/claims')}>
                <span className="small muted grow">Expense claims</span>
                <b className="small">{openClaims.length ? `${openClaims.length} open` : 'None pending'}</b>
                <ArrowRight size={13} className="faint" />
              </div>
              {can(user, 'leave.approve') && (
                <div className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav('/people/leave')}>
                  <span className="small muted grow">Team requests to approve</span>
                  <Chip tone={teamApprovals ? 'warn' : 'neutral'}>{teamApprovals}</Chip>
                  <ArrowRight size={13} className="faint" />
                </div>
              )}
              {user.managerId && (
                <div className="row sb small" style={{ padding: '6px 8px' }}>
                  <span className="muted">Reporting to</span>
                  <b>{userName(db, user.managerId)}</b>
                </div>
              )}
              <div className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav('/people/more/assets')}>
                <span className="small muted grow">Issued assets</span>
                <b className="small ellipsis" style={{ maxWidth: 190 }}>{myAssets.length ? `${myAssets.length} · ${myAssets[0].name}` : 'None assigned'}</b>
                <ArrowRight size={13} className="faint" />
              </div>
            </div>
          </Tile>
        </div>
      </div>
      <Week />
      <WhoIsWhere />
    </div>
  )
}
