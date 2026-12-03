// Timesheet, which is the article's work diary: what work was done, kept apart from attendance (when).
import { useState } from 'react'
import { Plus, Send, Trash2, Check, X } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Field } from '../../components/ui.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { articleOf } from '../../domain/hrlife.js'
import { userName } from '../../state/selectors.js'
import { hrs } from '../../lib/format.js'
import { fmtShort, fmtWeekday, addDays, weekday } from '../../lib/dates.js'
import { Table, ExportButton } from './parts.jsx'

export default function Diary() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  let monday = today; while (weekday(monday) !== 1) monday = addDays(monday, -1)
  const [week, setWeek] = useState(monday)
  const end = addDays(week, 6)
  const [f, setF] = useState({ date: today, entityId: '', taskId: '', hours: '', billable: true, notes: '' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const clients = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id))
  const tasks = db.tasks.filter((t) => t.assigneeId === user.id && t.entityId === f.entityId)
  const mine = db.timesheets.filter((t) => t.userId === user.id && t.date >= week && t.date <= end).sort((a, b) => b.date.localeCompare(a.date))
  const total = mine.reduce((s, t) => s + t.hours, 0)
  const drafts = mine.filter((t) => t.status === 'draft').length
  const client = (id) => db.entities.find((e) => e.id === id)?.tradeName || 'Internal'
  const task = (id) => db.tasks.find((t) => t.id === id)?.title
  const approver = can(user, 'timesheet.approve')
  const team = approver ? [...new Set(db.timesheets.filter((t) => t.status === 'submitted' && t.userId !== user.id && (can(user, 'people.manage') || db.users.find((u) => u.id === t.userId)?.managerId === user.id)).map((t) => t.userId))] : []
  const submitted = (id) => db.timesheets.filter((t) => t.userId === id && t.status === 'submitted').sort((a, b) => a.date.localeCompare(b.date))
  const add = () => { if (run(() => api.people.logTime({ ...f, entityId: f.entityId || null, taskId: f.taskId || null, billable: !!f.entityId && f.billable }), 'Added') !== undefined) set({ hours: '', notes: '' }) }
  const title = articleOf(db, user.id) ? 'Work diary' : 'Timesheet'
  return (
    <div className="col gap-l">
      {team.length > 0 && <Tile title={`Timesheets to approve (${team.length})`} pad={false}>{team.map((id) => { const list = submitted(id); const from = list[0].date; const to = list.at(-1).date; return (
        <div key={id} className="list-item"><span className="grow small"><b>{userName(db, id)}</b><span className="tiny muted" style={{ display: 'block' }}>{list.length} entries · {fmtShort(from)} to {fmtShort(to)} · {list.slice(0, 2).map((t) => t.notes || client(t.entityId)).join(', ')}</span></span><b className="small num">{hrs(list.reduce((s, t) => s + t.hours, 0))}</b>
          <Button size="xs" variant="primary" icon={Check} onClick={() => run(() => api.people.approveTime(id, from, to, true), 'Approved')}>Approve</Button><Button size="xs" icon={X} onClick={() => run(() => api.people.approveTime(id, from, to, false), 'Returned')}>Return</Button></div>) })}</Tile>}
      <Tile title="Add an entry">
        <div className="form-grid">
          <Field label="Date"><input type="date" className="input" max={today} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => set({ entityId: e.target.value, taskId: '' })}><option value="">Internal work</option>{clients.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
          <Field label="Task"><select className="select" value={f.taskId} disabled={!tasks.length} onChange={(e) => set({ taskId: e.target.value })}><option value="">—</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
          <Field label="Hours"><input className="input num" inputMode="decimal" value={f.hours} onChange={(e) => set({ hours: e.target.value })} /></Field>
          <Field label="Activity" className="span2"><input className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="What you did" /></Field>
        </div>
        <div className="row wrap gap-s mt"><Button variant="primary" icon={Plus} disabled={!f.hours} onClick={add}>Add</Button>{f.entityId && <label className="row small gap-s"><input type="checkbox" checked={f.billable} onChange={(e) => set({ billable: e.target.checked })} /> Billable</label>}</div>
      </Tile>
      <Tile title={`${title} — ${fmtShort(week)} to ${fmtShort(end)} · ${hrs(total)}`} action={<span className="row wrap gap-s">
        <Button size="sm" onClick={() => setWeek(addDays(week, -7))}>Previous</Button><Button size="sm" disabled={week >= monday} onClick={() => setWeek(addDays(week, 7))}>Next</Button>
        <ExportButton name={`diary-${week}`} data={{ head: ['Date', 'Client', 'Task', 'Activity', 'Hours', 'Billable', 'Status'], rows: mine.map((t) => [t.date, client(t.entityId), task(t.taskId) || '', t.notes || '', t.hours, t.billable ? 'Yes' : 'No', t.status]) }} />
        <Button size="sm" variant="primary" icon={Send} disabled={!drafts} onClick={() => run(() => api.people.submitWeek(week, end), 'Sent for approval')}>Submit week</Button></span>} pad={false}>
        <Table head={['Date', 'Client', 'Activity', 'Hours', 'Status', '']} empty="No entries this week" rows={mine.map((t) => [`${fmtWeekday(t.date)} ${fmtShort(t.date)}`, client(t.entityId), [task(t.taskId), t.notes].filter(Boolean).join(' — '), hrs(t.hours),
          <Chip key="s" tone={t.status === 'approved' ? 'ok' : t.status === 'submitted' ? 'warn' : 'neutral'}>{t.status}</Chip>,
          t.status === 'draft' ? <button key="d" type="button" className="icon-btn sm" aria-label="Delete entry" onClick={() => run(() => api.people.deleteTime(t.id), 'Deleted')}><Trash2 size={13} /></button> : ''])} />
      </Tile>
      <p className="tiny faint">Hours here do not change salary or stipend.</p>
    </div>
  )
}
