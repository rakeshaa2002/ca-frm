import { useMemo, useState } from 'react'
import { NavLink, useNavigate, useParams } from 'react-router-dom'
import { LogIn, LogOut, Plus, Check, X, ChevronLeft, ChevronRight, Send, Trash2, UserMinus, KeyRound, ShieldCheck, CalendarDays, Clock } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Modal, Field, Empty, Avatar, Toggle, Updated, Confirm } from '../../components/ui.jsx'
import { Heatmap, Bar } from '../../components/viz.jsx'
import { can, ROLES } from '../../domain/rbac.js'
import { workload, nextWorkingDays, utilization, onLeave, remainingHours } from '../../domain/people.js'
import { isOpen, TASK_STATUS } from '../../domain/tasks.js'
import { userName } from '../../state/selectors.js'
import { Payroll, Payslips, Performance, Training, QrPanel } from './Hr.jsx'
import { fmtDate, fmtShort, fmtTime, fmtWeekday, addDays, weekday, diffDays, isSunday } from '../../lib/dates.js'

const mondayOf = (d) => { let x = d; while (weekday(x) !== 1) x = addDays(x, -1); return x }
const staffOf = (db) => db.users.filter((u) => !['client', 'support'].includes(u.role))
const manages = (db, me, u) => me.role === 'partner' || me.role === 'hr' || u.managerId === me.id

/* ---------- Team directory ---------- */
function Team() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const from = addDays(today, -28)
  const people = staffOf(db)
  return (
    <div className="grid g3">{people.map((u) => {
      const ut = utilization(db, u.id, from, addDays(today, -1)); const leave = onLeave(db, u.id, today)
      const att = db.attendance.find((a) => a.userId === u.id && a.date === today)
      const open = db.tasks.filter((t) => t.assigneeId === u.id && isOpen(t)).length
      return (
        <Tile key={u.id} style={{ opacity: u.active === false ? 0.55 : 1 }}>
          <div className="row top"><Avatar name={u.name} size={40} /><div className="grow"><b>{u.name}</b><div className="tiny muted">{u.title}</div><div className="tiny faint">{ROLES[u.role]?.label} · {u.team}{u.managerId ? ` · reports to ${userName(db, u.managerId)}` : ''}</div></div>
            {u.active === false ? <Chip>Exited {u.exitedOn && fmtShort(u.exitedOn)}</Chip> : leave ? <Chip tone="info" dot>On leave</Chip> : att?.in ? <Chip tone={att.status === 'late' ? 'warn' : 'ok'} dot>In {fmtTime(att.in)}</Chip> : <Chip tone="neutral" dot>Not in yet</Chip>}</div>
          <div className="row wrap gap-s mt-s">{(u.skills || []).map((s) => <span key={s} className="chip t-neutral">{s}</span>)}</div>
          {u.billRate > 0 && <div className="mt-s"><div className="row sb tiny"><span className="muted">Billable utilisation (4 wks)</span><b>{Math.round(ut.util * 100)}%</b></div><Bar value={ut.util} max={1} tone={ut.util > 0.85 ? 'warn' : 'accent'} /></div>}
          <div className="row tiny faint mt-s"><span>{open} open tasks</span><span>·</span><span>Leave left: {u.leaveBalance ? `${u.leaveBalance.casual} CL · ${u.leaveBalance.earned} EL · ${u.leaveBalance.sick} SL` : '—'}</span>{open > 0 && <a className="link" onClick={() => nav(`/work?owner=${u.id}`)}>View work</a>}</div>
        </Tile>
      )
    })}</div>
  )
}

/* ---------- Attendance ---------- */
function Correction({ onClose }) {
  const api = useApi(); const run = useRun(); const today = useToday()
  const [f, setF] = useState({ date: addDays(today, -1), field: 'out', time: '18:30', reason: '' })
  return <Modal title="Request an attendance correction" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.reason.trim()} onClick={() => { if (run(() => api.people.requestCorrection(f), 'Sent to your manager for approval')) onClose() }}>Request</Button></>}>
    <div className="form-grid"><Field label="Date"><input type="date" className="input" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Which punch"><select className="select" value={f.field} onChange={(e) => setF({ ...f, field: e.target.value })}><option value="in">Check-in</option><option value="out">Check-out</option></select></Field>
      <Field label="Correct time"><input type="time" className="input" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
      <Field label="Reason"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. At client site, forgot to punch" /></Field></div>
  </Modal>
}
function Attendance() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [corr, setCorr] = useState(false)
  const mine = db.attendance.filter((a) => a.userId === user.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 24)
  const todayA = db.attendance.find((a) => a.userId === user.id && a.date === today)
  const approver = can(user, 'leave.approve')
  const team = staffOf(db).filter((u) => u.active !== false && (user.role === 'partner' || user.role === 'hr' || u.managerId === user.id))
  const pending = db.attendanceCorrections.filter((c) => c.status === 'pending' && c.userId !== user.id && manages(db, user, db.users.find((u) => u.id === c.userId)))
  const days = []; for (let d = addDays(today, -13); d <= today; d = addDays(d, 1)) if (!isSunday(d)) days.push(d)
  const tone = { present: 'var(--ok)', late: 'var(--warn)', leave: 'var(--info)', absent: 'var(--bad)' }
  return (
    <div className="col gap-l">
      <QrPanel />
      <div className="grid g2">
        <Tile title="Today">
          <div className="row"><div className="grow"><div className="big-num">{todayA?.in ? fmtTime(todayA.in) : '—'}{todayA?.out ? ` → ${fmtTime(todayA.out)}` : ''}</div><div className="small muted">{todayA?.status === 'leave' ? 'On approved leave' : todayA?.in ? `Checked in (${todayA.status})${todayA.out ? ' · checked out' : ''}` : 'Not checked in yet'}</div></div>
            {!todayA?.in && todayA?.status !== 'leave' && <Button variant="primary" icon={LogIn} onClick={() => run(() => api.people.checkIn(), (s) => `Checked in — ${s}`)}>Check in</Button>}
            {todayA?.in && !todayA.out && <Button icon={LogOut} onClick={() => run(() => api.people.checkOut(), 'Checked out')}>Check out</Button>}</div>
          <Button size="sm" className="mt" onClick={() => setCorr(true)}>Request correction</Button>
        </Tile>
        <Tile title="My corrections">{db.attendanceCorrections.filter((c) => c.userId === user.id).length ? db.attendanceCorrections.filter((c) => c.userId === user.id).map((c) => <div key={c.id} className="list-item small"><span className="grow">{fmtShort(c.date)} {c.field} → {c.requested} · {c.reason}</span><Chip tone={c.status === 'approved' ? 'ok' : c.status === 'rejected' ? 'bad' : 'warn'}>{c.status}</Chip></div>) : <Empty title="No corrections requested" />}</Tile>
      </div>
      {approver && pending.length > 0 && <Tile title={`Corrections to approve (${pending.length})`}>{pending.map((c) => <div key={c.id} className="list-item"><Avatar name={userName(db, c.userId)} size={24} /><span className="grow small"><b>{userName(db, c.userId)}</b> — {fmtDate(c.date)}: set {c.field === 'in' ? 'check-in' : 'check-out'} to <b>{c.requested}</b><div className="tiny muted">{c.reason}</div></span><Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.people.decideCorrection(c.id, true), 'Approved — attendance updated')}>Approve</Button><Button size="sm" icon={X} onClick={() => run(() => api.people.decideCorrection(c.id, false), 'Rejected')}>Reject</Button></div>)}</Tile>}
      {approver && team.length > 0 && (
        <Tile title="Team attendance — last 2 weeks" action={<span className="row tiny faint">{Object.entries(tone).map(([k, c]) => <span key={k} className="row" style={{ gap: 4 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: c, display: 'inline-block' }} />{k}</span>)}</span>}>
          <div className="x-scroll"><div className="heat" style={{ minWidth: 520, gridTemplateColumns: `150px repeat(${days.length}, minmax(22px, 1fr))` }}>
            <span />{days.map((d) => <span key={d} className="tiny faint center">{fmtWeekday(d)[0]}{Number(d.slice(8))}</span>)}
            {team.map((u) => [<span key={u.id} className="small ellipsis">{u.name}</span>, ...days.map((d) => { const a = db.attendance.find((x) => x.userId === u.id && x.date === d); const c = a ? tone[a.status] : 'var(--sunken)'; return <span key={`${u.id}${d}`} className="cell" title={a ? `${a.status}${a.in ? ` · in ${fmtTime(a.in)}` : ''}${a.out ? ` · out ${fmtTime(a.out)}` : a.in ? ' · no check-out' : ''}` : 'no record'} style={{ background: `color-mix(in oklab, ${c} ${a ? 55 : 100}%, transparent)`, outline: a?.in && !a.out && d !== today ? '2px solid var(--warn)' : 'none' }} /> })])}
          </div></div>
        </Tile>
      )}
      <Tile title="My attendance" pad={false}><table className="table dense"><thead><tr><th>Date</th><th>In</th><th>Out</th><th>Status</th><th>Source</th></tr></thead><tbody>{mine.map((a) => <tr key={a.id}><td className="small">{fmtWeekday(a.date)} {fmtShort(a.date)}</td><td className="small">{a.in ? fmtTime(a.in) : '—'}</td><td className="small">{a.out ? fmtTime(a.out) : a.in && a.date !== today ? <span style={{ color: 'var(--warn)' }}>missing</span> : '—'}</td><td><Chip tone={a.status === 'present' ? 'ok' : a.status === 'late' ? 'warn' : a.status === 'leave' ? 'info' : 'bad'}>{a.status}</Chip></td><td className="tiny faint">{a.source}</td></tr>)}</tbody></table></Tile>
      {corr && <Correction onClose={() => setCorr(false)} />}
    </div>
  )
}

/* ---------- Leave ---------- */
function Leave() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ type: 'Casual leave', from: addDays(today, 7), to: addDays(today, 7), reason: '' })
  const [rej, setRej] = useState(null)
  const mine = db.leaves.filter((l) => l.userId === user.id)
  const pending = db.leaves.filter((l) => l.status === 'pending' && l.userId !== user.id && can(user, 'leave.approve') && manages(db, user, db.users.find((u) => u.id === l.userId)))
  const upcoming = db.leaves.filter((l) => l.status === 'approved' && l.to >= today).sort((a, b) => a.from.localeCompare(b.from))
  const clash = (l) => { const u = db.users.find((x) => x.id === l.userId); return db.tasks.filter((t) => t.assigneeId === l.userId && isOpen(t) && t.dueDate >= l.from && t.dueDate <= addDays(l.to, 1)).map((t) => t.title).slice(0, 3).concat(u ? [] : []) }
  return (
    <div className="col gap-l">
      {pending.length > 0 && <Tile title={`Leave requests to decide (${pending.length})`}>{pending.map((l) => { const c = clash(l); return (
        <div key={l.id} className="list-item top"><Avatar name={userName(db, l.userId)} size={26} /><div className="grow small"><b>{userName(db, l.userId)}</b> — {l.type}, {fmtDate(l.from)} → {fmtDate(l.to)} ({l.days} d)<div className="tiny muted">{l.reason}</div>{c.length > 0 && <div className="tiny" style={{ color: 'var(--warn)' }}>Deadlines in this window: {c.join(' · ')} — reassign before approving</div>}</div>
          <Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.people.decideLeave(l.id, true), 'Leave approved')}>Approve</Button><Button size="sm" icon={X} onClick={() => setRej(l)}>Reject</Button></div>) })}</Tile>}
      <div className="grid g2">
        <Tile title="Apply for leave">
          <div className="row wrap gap-s mb">{user.leaveBalance && Object.entries(user.leaveBalance).map(([k, v]) => <Chip key={k} tone="accent">{v} {k}</Chip>)}</div>
          <div className="form-grid"><Field label="Type"><select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['Casual leave', 'Earned leave', 'Sick leave', 'Exam leave (articles)', 'Work from home'].map((x) => <option key={x}>{x}</option>)}</select></Field>
            <Field label="Reason"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
            <Field label="From"><input type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></Field>
            <Field label="To"><input type="date" className="input" min={f.from} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field></div>
          <Button variant="primary" className="mt" icon={Send} onClick={() => run(() => api.people.requestLeave(f), 'Leave requested — your manager and HR are notified')}>Request {diffDays(f.to, f.from) + 1} day(s)</Button>
        </Tile>
        <Tile title="Who's away">{upcoming.length ? upcoming.map((l) => <div key={l.id} className="list-item small"><CalendarDays size={14} className="faint" /><span className="grow"><b>{userName(db, l.userId)}</b> · {l.type}</span><span className="tiny">{l.from <= today ? <Chip tone="info" dot>Away now</Chip> : `${fmtShort(l.from)} → ${fmtShort(l.to)}`}</span></div>) : <Empty title="Everyone is in" />}</Tile>
      </div>
      <Tile title="My leave" pad={false}>{mine.length ? <table className="table dense"><thead><tr><th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th>Decided by</th></tr></thead><tbody>{mine.map((l) => <tr key={l.id}><td className="small">{l.type}</td><td className="small">{fmtShort(l.from)} → {fmtShort(l.to)}</td><td className="small">{l.days}</td><td><Chip tone={l.status === 'approved' ? 'ok' : l.status === 'rejected' ? 'bad' : 'warn'}>{l.status}</Chip></td><td className="small">{l.decidedBy ? userName(db, l.decidedBy) : '—'}{l.note ? ` · ${l.note}` : ''}</td></tr>)}</tbody></table> : <Empty title="No leave taken this year" />}</Tile>
      {rej && <Confirm title={`Reject leave for ${userName(db, rej.userId)}?`} body="Add a short note — the employee sees it." input={{ label: 'Reason', placeholder: 'e.g. Year-end peak — please move to next month' }} confirmLabel="Reject" tone="danger" onClose={() => setRej(null)} onConfirm={(note) => { run(() => api.people.decideLeave(rej.id, false, note || ''), 'Leave rejected'); setRej(null) }} />}
    </div>
  )
}

/* ---------- Timesheets ---------- */
function Timesheets() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [week, setWeek] = useState(mondayOf(today))
  const end = addDays(week, 6)
  const entries = db.timesheets.filter((t) => t.userId === user.id && t.date >= week && t.date <= end).sort((a, b) => a.date.localeCompare(b.date))
  const myEnts = useMemo(() => { const ids = new Set(db.tasks.filter((t) => t.assigneeId === user.id || Object.values(t.reviewers || {}).includes(user.id)).map((t) => t.entityId)); return db.entities.filter((e) => ids.has(e.id)) }, [db, user])
  const [f, setF] = useState({ date: today, entityId: myEnts[0]?.id || '', taskId: '', hours: 1, billable: true, notes: '', outOfScope: false })
  const tasks = db.tasks.filter((t) => t.entityId === f.entityId && isOpen(t))
  const total = entries.reduce((s, e) => s + e.hours, 0); const bill = entries.filter((e) => e.billable).reduce((s, e) => s + e.hours, 0)
  const drafts = entries.filter((e) => e.status === 'draft').length
  const approverQueue = can(user, 'timesheet.approve') ? Object.values(db.timesheets.filter((t) => t.status === 'submitted' && t.userId !== user.id && manages(db, user, db.users.find((u) => u.id === t.userId))).reduce((m, t) => { const k = `${t.userId}|${mondayOf(t.date)}`; (m[k] ||= { userId: t.userId, from: mondayOf(t.date), list: [] }).list.push(t); return m }, {})) : []
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  return (
    <div className="col gap-l">
      {approverQueue.length > 0 && <Tile title={`Timesheets to approve (${approverQueue.length})`}>{approverQueue.map((g) => { const h = g.list.reduce((s, x) => s + x.hours, 0), b = g.list.filter((x) => x.billable).reduce((s, x) => s + x.hours, 0), oos = g.list.filter((x) => x.outOfScope).length; return (
        <div key={`${g.userId}${g.from}`} className="list-item"><Avatar name={userName(db, g.userId)} size={24} /><span className="grow small"><b>{userName(db, g.userId)}</b> · week of {fmtShort(g.from)} · {h.toFixed(1)} h ({Math.round((b / (h || 1)) * 100)}% billable){oos > 0 && <span style={{ color: 'var(--warn)' }}> · {oos} out-of-scope entries</span>}</span>
          <Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.people.approveTime(g.userId, g.from, addDays(g.from, 6), true), (n) => `Approved ${n} entries`)}>Approve</Button><Button size="sm" onClick={() => run(() => api.people.approveTime(g.userId, g.from, addDays(g.from, 6), false), 'Returned to draft')}>Return</Button></div>) })}</Tile>}
      <Tile title="Log time" action={<span className="tiny faint">Time on work outside the engagement scope feeds Billing → Leakage</span>}>
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          <Field label="Date"><input type="date" className="input" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value, taskId: '', billable: !!e.target.value })}><option value="">Internal (non-billable)</option>{(myEnts.length ? myEnts : db.entities).map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
          <Field label="Task"><select className="select" value={f.taskId} onChange={(e) => setF({ ...f, taskId: e.target.value })} disabled={!f.entityId}><option value="">—</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
          <Field label="Hours"><input type="number" step="0.25" min="0.25" max="16" className="input" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
          <Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <div className="row mt"><label className="row small"><Toggle on={f.billable} onChange={(v) => setF({ ...f, billable: v })} label="Billable" disabled={!f.entityId} /> Billable</label><label className="row small"><Toggle on={f.outOfScope} onChange={(v) => setF({ ...f, outOfScope: v })} label="Out of scope" disabled={!f.entityId} /> Outside engagement scope</label><span className="grow" /><Button variant="primary" icon={Plus} onClick={() => run(() => api.people.logTime({ ...f, entityId: f.entityId || null, taskId: f.taskId || null, billable: !!f.entityId && f.billable }), 'Time logged')}>Add entry</Button></div>
      </Tile>
      <Tile title={<span className="row"><Button size="xs" icon={ChevronLeft} onClick={() => setWeek(addDays(week, -7))} />Week of {fmtDate(week)}<Button size="xs" icon={ChevronRight} disabled={week >= mondayOf(today)} onClick={() => setWeek(addDays(week, 7))} /></span>} action={<div className="row"><span className="small"><b>{total.toFixed(2)} h</b> · {bill.toFixed(2)} billable</span>{drafts > 0 && <Button size="sm" variant="primary" icon={Send} onClick={() => run(() => api.people.submitWeek(week, end), (n) => `Submitted ${n} entries for approval`)}>Submit week</Button>}</div>} pad={false}>
        <div className="row" style={{ padding: '10px 14px', gap: 6 }}>{days.map((d) => { const h = entries.filter((e) => e.date === d).reduce((s, e) => s + e.hours, 0); return <div key={d} className="col grow center" style={{ gap: 2 }}><span className="tiny faint">{fmtWeekday(d)}</span><div style={{ height: 40, width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}><div style={{ width: 22, height: Math.min(40, h * 4.5), background: 'var(--accent)', borderRadius: 5, opacity: d === today ? 1 : 0.6 }} /></div><span className="tiny">{h ? h.toFixed(1) : '·'}</span></div> })}</div>
        {!entries.length ? <Empty icon={Clock} title="No time logged this week" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Day</th><th>Client / task</th><th className="amt">Hours</th><th>Type</th><th>Status</th><th /></tr></thead><tbody>{entries.map((e) => <tr key={e.id}><td className="small nowrap">{fmtWeekday(e.date)} {fmtShort(e.date)}</td><td className="small">{e.entityId ? db.entities.find((x) => x.id === e.entityId)?.tradeName : e.portfolio ? 'Portfolio clients (summarised)' : 'Internal'}{e.taskId && <div className="tiny faint">{db.tasks.find((t) => t.id === e.taskId)?.title}</div>}{e.notes && <div className="tiny muted">{e.notes}</div>}</td><td className="amt">{e.hours.toFixed(2)}</td><td>{e.outOfScope ? <Chip tone="warn">Out of scope</Chip> : e.billable ? <Chip tone="ok">Billable</Chip> : <Chip>Non-billable</Chip>}</td><td><Chip tone={e.status === 'approved' ? 'ok' : e.status === 'submitted' ? 'info' : 'neutral'}>{e.status}</Chip></td><td>{e.status === 'draft' && <button className="icon-btn sm" title="Delete" onClick={() => run(() => api.people.deleteTime(e.id), 'Deleted')}><Trash2 size={13} /></button>}</td></tr>)}</tbody></table></div>}
      </Tile>
    </div>
  )
}

/* ---------- Workload heatmap ---------- */
function Workload() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const days = nextWorkingDays(db, today, 12)
  const team = staffOf(db).filter((u) => u.active !== false && u.billRate > 0)
  const grid = useMemo(() => workload(db, team.map((u) => u.id), days, today), [db, today])
  const [sel, setSel] = useState(null)
  return (
    <div className="col gap-l">
      <Tile title="Capacity heatmap — next 12 working days" action={<Updated extra="hours booked / capacity" />}>
        <div className="x-scroll"><div style={{ minWidth: 560 }}><Heatmap rows={team.map((u) => ({ key: u.id, label: u.name, title: u.title }))} cols={days.map((d) => ({ key: d, label: `${fmtWeekday(d)[0]}${Number(d.slice(8))}`, title: fmtDate(d) }))}
          cell={(r, c) => { const v = grid[r.key][c.key]; return { util: v.util, capacity: v.capacity, text: v.capacity ? Math.round(v.hours) || '' : v.leave ? 'L' : '', title: v.leave ? 'On leave' : v.holiday ? 'Holiday' : `${v.hours.toFixed(1)} h of ${v.capacity} h · ${v.tasks.length} task(s)` } }}
          labelWidth={150} onCell={(r, c) => setSel({ userId: r.key, day: c.key })} /></div></div>
        <div className="row tiny faint mt"><span>Green → amber → red as booking passes 85% and 105%. Hatched = leave/holiday. Click a cell to see what fills it; rebalance from Home → Manager desk (drag & drop).</span></div>
      </Tile>
      {sel && <Tile title={`${userName(db, sel.userId)} — ${fmtDate(sel.day)}`} action={<Button size="xs" onClick={() => setSel(null)}>Close</Button>}>{grid[sel.userId][sel.day].tasks.length ? [...new Set(grid[sel.userId][sel.day].tasks)].map((id) => { const t = db.tasks.find((x) => x.id === id); return <div key={id} className="list-item click" onClick={() => nav(`/work/task/${id}`)}><span className="grow small"><b>{t.title}</b> · {db.entities.find((e) => e.id === t.entityId)?.tradeName}</span><Chip tone={TASK_STATUS[t.status]?.tone}>{TASK_STATUS[t.status]?.label}</Chip><span className="tiny faint">{remainingHours(t)} h left · due {fmtShort(t.dueDate)}</span></div> }) : <Empty title="Nothing booked" />}</Tile>}
    </div>
  )
}

/* ---------- Handover (staff exit) ---------- */
function Handover() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const leavers = staffOf(db).filter((u) => u.active !== false && u.id !== user.id && u.role !== 'partner')
  const [who, setWho] = useState(''); const [exitDate, setExit] = useState(today); const [def, setDef] = useState(''); const [assign, setAssign] = useState({}); const [notes, setNotes] = useState(''); const [confirm, setConfirm] = useState(false)
  const leaver = db.users.find((u) => u.id === who)
  const open = db.tasks.filter((t) => t.assigneeId === who && isOpen(t))
  const others = staffOf(db).filter((u) => u.active !== false && u.id !== who && u.billRate > 0)
  const load = useMemo(() => Object.fromEntries(others.map((u) => [u.id, db.tasks.filter((t) => t.assigneeId === u.id && isOpen(t)).reduce((s, t) => s + remainingHours(t), 0)])), [db, who])
  const suggest = (t) => [...others].filter((u) => !t.category || u.skills?.includes(t.category)).sort((a, b) => load[a.id] - load[b.id])[0]?.id || ''
  const leads = db.leads.filter((l) => l.ownerId === who && !['won', 'lost'].includes(l.stage)).length
  const reqs = db.docRequests.filter((r) => r.requestedBy === who && ['requested', 'uploaded', 'rejected'].includes(r.status)).length
  const vault = db.entities.filter((e) => open.some((t) => t.entityId === e.id)).reduce((s, e) => s + (e.vault || []).length, 0)
  const ready = who && open.every((t) => assign[t.id] || def)
  return (
    <div className="col gap-l">
      {can(user, 'handover.manage') && (
        <Tile title="Start an exit handover">
          <div className="form-grid"><Field label="Leaving employee"><select className="select" value={who} onChange={(e) => { setWho(e.target.value); setAssign({}); setDef('') }}><option value="">Choose…</option>{leavers.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.title}</option>)}</select></Field><Field label="Last working day"><input type="date" className="input" value={exitDate} onChange={(e) => setExit(e.target.value)} /></Field></div>
          {leaver && (<>
            <div className="grid g4 mt">{[['Open tasks', open.length], ['Open leads', leads], ['Document requests', reqs], ['Shared credentials to rotate', vault]].map(([k, v]) => <div key={k} className="tile" style={{ padding: 10 }}><div className="big-num">{v}</div><div className="tiny muted">{k}</div></div>)}</div>
            <div className="row mt"><Field label="Default new owner (leads, reviews, anything not set below)" className="grow"><select className="select" value={def} onChange={(e) => setDef(e.target.value)}><option value="">—</option>{others.map((u) => <option key={u.id} value={u.id}>{u.name} ({Math.round(load[u.id])} h open)</option>)}</select></Field><Button size="sm" onClick={() => setAssign(Object.fromEntries(open.map((t) => [t.id, suggest(t)])))}>Suggest by skill & load</Button></div>
            {open.length > 0 && <div className="table-wrap mt"><table className="table dense"><thead><tr><th>Task</th><th>Due</th><th>Status</th><th>New owner</th></tr></thead><tbody>{open.map((t) => <tr key={t.id}><td className="small"><b>{t.title}</b><div className="tiny faint">{db.entities.find((e) => e.id === t.entityId)?.tradeName}</div></td><td className="small">{fmtShort(t.dueDate)}</td><td><Chip tone={TASK_STATUS[t.status]?.tone}>{TASK_STATUS[t.status]?.label}</Chip></td><td><select className="select" value={assign[t.id] || ''} onChange={(e) => setAssign({ ...assign, [t.id]: e.target.value })}><option value="">{def ? `Default (${userName(db, def)})` : 'Choose…'}</option>{others.map((u) => <option key={u.id} value={u.id}>{u.name}{t.category && !u.skills?.includes(t.category) ? ' (no skill)' : ''}</option>)}</select></td></tr>)}</tbody></table></div>}
            <Field label="Handover notes" className="mt"><textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Client context, passwords to change, pending calls…" /></Field>
            <div className="row mt"><span className="small muted grow">On confirm: tasks move with history, the account is deactivated immediately (no data is deleted), and shared portal credentials for affected clients are flagged for rotation.</span><Button variant="danger" icon={UserMinus} disabled={!ready} onClick={() => setConfirm(true)}>Run handover</Button></div>
          </>)}
        </Tile>
      )}
      <Tile title="Handover records">{db.handovers.length ? db.handovers.map((h) => (
        <div key={h.id} className="list-item top"><UserMinus size={16} className="faint" /><div className="grow small"><b>{userName(db, h.userId)}</b> — exit {fmtDate(h.exitDate)} · {h.moved.length} task(s) moved · {h.credentialsToRotate} credential(s) to rotate · by {userName(db, h.by)}
          {h.notes && <div className="tiny muted">{h.notes}</div>}
          <div className="row wrap gap-s mt-s">{Object.entries(h.checklist).map(([k, v]) => <label key={k} className="row tiny" style={{ gap: 4 }}><input type="checkbox" checked={v} disabled={h.status === 'completed' || !can(user, 'handover.manage')} onChange={(e) => run(() => api.people.updateHandoverChecklist(h.id, k, e.target.checked))} />{{ accessRevoked: 'Access revoked', tasksTransferred: 'Tasks transferred', devicesCollected: 'Laptop & DSC tokens collected', documentsVerified: 'Physical files verified' }[k] || k}</label>)}</div></div>
          {h.status === 'completed' ? <Chip tone="ok" dot>Signed off by {userName(db, h.signoff.by)}</Chip> : can(user, 'handover.manage') && <Button size="sm" icon={ShieldCheck} onClick={() => run(() => api.people.signoffHandover(h.id), 'Handover signed off')}>Sign off</Button>}
        </div>)) : <Empty icon={KeyRound} title="No exits yet">Run a handover above; it is fully audited and needs a second person to sign off.</Empty>}</Tile>
      {confirm && <Confirm title={`Hand over and deactivate ${leaver?.name}?`} body={`${open.length} task(s) will be reassigned and ${leaver?.name} loses access immediately. History is kept.`} confirmLabel="Run handover" tone="danger" onClose={() => setConfirm(false)} onConfirm={() => { const r = run(() => api.people.handover(who, { assignments: Object.fromEntries(Object.entries(assign).filter(([, v]) => v)), defaultTo: def || null, notes, exitDate }), 'Handover done — access revoked, work transferred'); setConfirm(false); if (r) { setWho(''); setAssign({}); setNotes('') } }} />}
    </div>
  )
}

const TABS = [
  ['', 'Team', (u) => can(u, 'people.view')],
  ['attendance', 'Attendance', () => true],
  ['leave', 'Leave', () => true],
  ['timesheets', 'Timesheets', (u) => can(u, 'timesheet.self')],
  ['workload', 'Workload', (u) => can(u, 'people.view') || can(u, 'tasks.view_team')],
  ['handover', 'Exit handover', (u) => can(u, 'handover.manage')],
  ['payroll', 'Payroll', (u) => can(u, 'payroll.view') || u.role === 'partner'],
  ['payslips', 'My payslips', (u) => can(u, 'payslip.self')],
  ['performance', 'Performance', (u) => can(u, 'appraisal.self')],
  ['training', 'Training', (u) => can(u, 'knowledge.view')],
]

export default function People() {
  const { user } = useSession()
  const tab = (useParams()['*'] || '').split('/')[0]
  const tabs = TABS.filter(([, , ok]) => ok(user))
  const active = tab === '' && !can(user, 'people.view') ? 'attendance' : tab
  const View = { '': Team, attendance: Attendance, leave: Leave, timesheets: Timesheets, workload: Workload, handover: Handover, payroll: Payroll, payslips: Payslips, performance: Performance, training: Training }[active]
  const allowed = tabs.some(([k]) => k === active)
  return (
    <>
      <PageHeader title="People" subtitle="Attendance, leave, timesheets, team capacity and audited exit handovers." />
      <div className="tabs mb">{tabs.map(([k, label]) => <NavLink key={k} to={k ? `/people/${k}` : '/people'} end className={() => `tab ${active === k ? 'active' : ''}`}>{label}</NavLink>)}</div>
      {allowed && View ? <View /> : <Empty title="Not available for your role" />}
    </>
  )
}
