import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Play, Square, Timer, FileText, BellRing, Crosshair, ListTodo, AlertTriangle } from 'lucide-react'
import { CheckInPanel } from '../../app/CheckInButton.jsx'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Field, DueChip, HeroKpi } from '../../components/ui.jsx'
import { TaskLine, TaskStatus, TaskRing } from '../../components/work.jsx'
import { visibleTasks, todayBuckets, BUCKETS, approvalsFor, entityName } from '../../state/selectors.js'
import { riskOf } from '../../domain/tasks.js'
import { nextNudge } from '../../domain/documents.js'
import { TEMPLATES } from '../../data/templates.js'
import { firstName } from '../../lib/format.js'
import { fmtTime, timeAgo, fmtShort } from '../../lib/dates.js'

const rank = (t, today) => ({ overdue: 0, critical: 1, late: 2, soon: 3, normal: 4 }[riskOf(t, today)] ?? 5) * 1000 + (t.status === 'changes_requested' ? -500 : 0)

export function TimerTile() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [timer, setTimer] = useState(() => { try { return JSON.parse(localStorage.getItem(`caos.timer.${user.id}`)) } catch { return null } })
  const [form, setForm] = useState({ taskId: '', hours: '1', notes: '' })
  const mine = db.tasks.filter((t) => t.assigneeId === user.id && !['filed', 'completed', 'archived'].includes(t.status))
  const logged = db.timesheets.filter((t) => t.userId === user.id && t.date === today).reduce((s, t) => s + t.hours, 0)
  const save = (v) => { setTimer(v); try { localStorage.setItem(`caos.timer.${user.id}`, JSON.stringify(v)) } catch { /* ignore */ } }
  const log = (taskId, hours, notes) => { const t = db.tasks.find((x) => x.id === taskId); return run(() => api.people.logTime({ date: today, entityId: t?.entityId || null, taskId: taskId || null, hours, billable: !!t, notes }), `Logged ${hours} h`) }
  return (
    <Tile title="My day" action={<span className="small muted">{logged.toFixed(2)} h logged today</span>}>
      <div className="mb"><CheckInPanel /></div>
      {timer ? (
        <div className="row"><Timer size={16} style={{ color: 'var(--accent)' }} /><span className="small grow">Timing <b>{db.tasks.find((t) => t.id === timer.taskId)?.title || 'internal work'}</b> since {fmtTime(timer.at)}</span>
          <Button size="sm" icon={Square} onClick={() => { const h = Math.max(0.25, Math.round(((Date.now() - timer.at) / 3600000) * 4) / 4); log(timer.taskId, h, 'Timer'); save(null) }}>Stop & log</Button></div>
      ) : (
        <div className="col gap-s">
          <Field label="Task"><select className="select" value={form.taskId} onChange={(e) => setForm({ ...form, taskId: e.target.value })}><option value="">Internal / non-billable</option>{mine.map((t) => <option key={t.id} value={t.id}>{t.title} — {entityName(db, t.entityId)}</option>)}</select></Field>
          <div className="row"><input className="input" style={{ width: 80 }} value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} aria-label="Hours" /><span className="small muted">h</span><input className="input grow" placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          <div className="row"><Button size="sm" variant="primary" onClick={() => { if (log(form.taskId, Number(form.hours), form.notes) !== undefined) setForm({ ...form, notes: '' }) }}>Log time</Button><Button size="sm" icon={Play} onClick={() => save({ taskId: form.taskId, at: Date.now() })}>Start timer</Button></div>
        </div>
      )}
    </Tile>
  )
}

export default function StaffToday() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const tasks = useMemo(() => visibleTasks(db, user), [db, user])
  const b = todayBuckets(tasks, today, user.id)
  const queue = tasks.filter((t) => t.assigneeId === user.id && !['filed', 'completed', 'archived'].includes(t.status) && t.status !== 'ready_for_review').sort((a, c) => rank(a, today) - rank(c, today) || (a.dueDate || '').localeCompare(c.dueDate || ''))
  const next = queue[0]
  const reviews = approvalsFor(db, user).filter((a) => a.kind === 'task' || a.kind === 'voucher')
  const waiting = db.docRequests.filter((r) => ['requested', 'rejected'].includes(r.status) && tasks.some((t) => t.id === r.taskId && t.assigneeId === user.id))
  const files = db.documents.filter((d) => tasks.some((t) => t.entityId === d.entityId && t.assigneeId === user.id)).map((d) => ({ d, at: d.versions.at(-1).at })).sort((a, c) => c.at - a.at).slice(0, 5)
  const tpl = next && TEMPLATES[next.templateId]
  const stepIdx = next ? Math.min((tpl?.sop.length || 1) - 1, Math.floor((next.checklist.filter((c) => c.done).length / Math.max(1, next.checklist.length)) * (tpl?.sop.length || 1))) : 0
  const loggedToday = db.timesheets.filter((t) => t.userId === user.id && t.date === today).reduce((s, t) => s + t.hours, 0)
  return (
    <>
      <PageHeader eyebrow="MY DESK" title={`Hello ${firstName(user.name)} — here’s your day`} subtitle={`${queue.length} open task(s): ${b.overdue.length} overdue, ${b.dueToday.length} due today, ${b.waitingClient.length} waiting on clients.`} live />
      <div className="grid g4 mb">
        <HeroKpi icon={ListTodo} label="Open Queue" value={queue.length} sub={`${reviews.length} waiting on review`} tag="Active" tone="indigo" onClick={() => nav('/work')} />
        <HeroKpi icon={AlertTriangle} label="Due Today & Overdue" value={b.overdue.length + b.dueToday.length} sub={`${b.overdue.length} overdue · ${b.dueToday.length} due today`} tag={b.overdue.length ? 'Urgent' : 'Today'} tone="red" onClick={() => nav('/work?bucket=overdue')} />
        <HeroKpi icon={BellRing} label="Waiting on Clients" value={waiting.length} sub={`${b.waitingClient.length} task(s) on hold for files`} tag="Follow up" tone="amber" onClick={() => nav('/documents?view=requests&status=open')} />
        <HeroKpi icon={Timer} label="Logged Today" value={`${loggedToday.toFixed(1)} h`} sub="Timesheet entries today" tag="Time" tone="teal" onClick={() => nav('/people')} />
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', alignItems: 'start' }}>
        <div className="col gap-l">
          {next && (
            <Tile title="Up next" action={<DueChip date={next.statutoryDue || next.dueDate} today={today} statutory={next.statutory} />}>
              <div className="row top" style={{ gap: 14 }}>
                <TaskRing task={next} today={today} size={56} />
                <div className="grow col gap-s">
                  <div><b style={{ fontSize: 16 }}>{next.title}</b><div className="small muted">{entityName(db, next.entityId)} · <TaskStatus task={next} today={today} /></div></div>
                  {tpl && <div className="tile" style={{ background: 'var(--sunken)', boxShadow: 'none' }}><div className="tile-b"><div className="tiny faint">SOP step {stepIdx + 1} of {tpl.sop.length}</div><b className="small">{tpl.sop[stepIdx][0]}</b><div className="small muted">{tpl.sop[stepIdx][1]}</div></div></div>}
                  {next.status === 'changes_requested' && <Chip tone="risk" dot>Reviewer: {next.events.filter((e) => e.to === 'changes_requested').at(-1)?.comment}</Chip>}
                  <div className="row"><Button variant="primary" icon={Crosshair} onClick={() => nav(`/work/task/${next.id}`)}>Open focus mode</Button><span className="tiny faint">Communication · checklist · AI summary, side by side</span></div>
                </div>
              </div>
            </Tile>
          )}
          <Tile title="My queue">
            <div className="row wrap mb-s">{BUCKETS.map(([k, l, tone]) => <Chip key={k} tone={b[k].length ? tone : 'neutral'}>{l}: {b[k].length}</Chip>)}</div>
            {!queue.length && <div className="empty">Nothing assigned — enjoy the calm.</div>}
            {queue.slice(0, 12).map((t) => <TaskLine key={t.id} task={t} />)}
          </Tile>
          {reviews.length > 0 && <Tile title={`Waiting for your review · ${reviews.length}`}>{reviews.slice(0, 6).map((a) => <div key={a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="violet">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> · <span className="muted">{a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}</Tile>}
        </div>
        <div className="col gap-l">
          <TimerTile />
          <Tile title="Waiting for clients">
            {!waiting.length && <div className="empty small">No pending client documents</div>}
            {waiting.slice(0, 6).map((r) => { const nn = nextNudge(r, today); return <div key={r.id} className="list-item click" onClick={() => nav(`/work/task/${r.taskId}`)} style={{ alignItems: 'flex-start' }}><BellRing size={15} style={{ color: r.escalatedAt ? 'var(--bad)' : 'var(--warn)', marginTop: 3 }} /><span className="grow"><b className="small">{r.title}</b><span className="tiny muted" style={{ display: 'block' }}>{entityName(db, r.entityId)} · {r.nudges.length} auto-reminder(s){nn ? ` · next ${nn.channel} ${fmtShort(nn.on)}` : ''}{r.escalatedAt ? ' · escalated to you' : ''}</span></span></div> })}
          </Tile>
          <Tile title="Recent client files">
            {files.map(({ d, at }) => <div key={d.id} className="list-item click" onClick={() => nav(`/documents?entity=${d.entityId}`)}><FileText size={15} className="faint" /><span className="grow small ellipsis">{d.title}<span className="tiny muted" style={{ display: 'block' }}>{entityName(db, d.entityId)} · {timeAgo(at)}</span></span></div>)}
          </Tile>
        </div>
      </div>
    </>
  )
}
