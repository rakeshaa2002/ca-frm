import { useMemo } from 'react'
import { AdminHome, ActionList } from './ActionCentre.jsx'
import { useNavigate } from 'react-router-dom'
import { LifeBuoy, ShieldCheck, Server } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Field } from '../../components/ui.jsx'
import { TaskLine, AnomalyList, CapacityHeatmap } from '../../components/work.jsx'
import { visibleTasks, approvalsFor, receivables, leakage, entityName, userName } from '../../state/selectors.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { invoiceBalance } from '../../domain/billing.js'
import { inr, inrShort, firstName } from '../../lib/format.js'
import { fyOf, timeAgo, fmtShort, fmtTime } from '../../lib/dates.js'
import { useState } from 'react'
import PartnerRadar from './PartnerRadar.jsx'
import ManagerDesk from './ManagerDesk.jsx'
import StaffToday from './StaffToday.jsx'

function ReviewerDesk() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const approvals = approvalsFor(db, user)
  const tasks = visibleTasks(db, user)
  const otp = tasks.filter((t) => t.clientApproval === 'pending')
  const signed = db.audit.filter((a) => a.actorId === user.id && a.action === 'task.approve').slice(0, 6)
  const anomalies = useMemo(() => { const fy = fyOf(today); return Object.keys(db.books.settings).filter((e) => tasks.some((t) => t.entityId === e)).flatMap((eid) => detectAnomalies(db.books, eid, { from: fy.start, to: today }).filter((a) => a.severity === 'high').map((a) => ({ ...a, entityName: entityName(db, eid), entityId: eid }))) }, [db, tasks, today])
  return (
    <>
      <PageHeader title={`Review desk — ${firstName(user.name)}`} subtitle={`${approvals.length} item(s) need your sign-off. Approvals are maker-checker enforced and audited.`} />
      <Tile title="Needs your action" className="mb"><ActionList grouped max={6} /></Tile>
      <div className="bento">
        <div className="s7"><Tile title={`Awaiting your approval · ${approvals.length}`}>{approvals.filter((a) => a.kind === 'task').map((a) => <TaskLine key={a.id} task={db.tasks.find((t) => t.id === a.id)} showOwner />)}{approvals.filter((a) => a.kind !== 'task').map((a) => <div key={a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="info">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> <span className="muted">· {a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}{!approvals.length && <div className="empty">Queue clear</div>}</Tile></div>
        <div className="s5"><Tile title="High-severity ledger flags"><AnomalyList items={anomalies} onOpen={(a) => nav(`/accounting/${a.entityId}/dashboard`)} /></Tile></div>
        <div className="s6"><Tile title={`Awaiting client OTP · ${otp.length}`}>{otp.map((t) => <TaskLine key={t.id} task={t} actions={false} />)}{!otp.length && <div className="empty small">None</div>}</Tile></div>
        <div className="s6"><Tile title="Your recent sign-offs"><div className="timeline">{signed.map((a) => <div key={a.id} className="tl-item"><div className="small">{a.summary}</div><div className="tiny faint">{timeAgo(a.at)}</div></div>)}</div>{!signed.length && <div className="empty small">No sign-offs yet</div>}</Tile></div>
      </div>
    </>
  )
}
function BillingHome() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const rec = receivables(db, today); const leak = leakage(db, today)
  const drafts = db.invoices.filter((v) => v.status === 'draft')
  const billable = db.extraWork.filter((x) => x.status === 'billable')
  const recent = db.invoices.flatMap((v) => v.payments.map((p) => ({ v, p }))).sort((a, b) => b.p.date.localeCompare(a.p.date)).slice(0, 6)
  return (
    <>
      <PageHeader title="Billing desk" subtitle="Drafts to send, approved extra work to bill, and collections." actions={<Button variant="primary" onClick={() => nav('/billing?tab=invoices')}>Open billing</Button>} />
      <div className="grid g4 mb">{[['Draft invoices', drafts.length, '/billing?tab=invoices&status=draft'], ['Billable extra work', inr(billable.reduce((s, x) => s + x.hours * x.rate, 0)), '/billing?tab=extra'], ['Outstanding', inrShort(rec.total), '/billing?tab=receivables'], ['Revenue leakage', inrShort(leak.total), '/billing?tab=leakage']].map(([l, v, to]) => <button key={l} className="kpi" onClick={() => nav(to)}><span className="v">{v}</span><span className="l">{l}</span></button>)}</div>
      <div className="grid g2">
        <Tile title="Drafts awaiting approval">{drafts.map((v) => <div key={v.id} className="list-item click" onClick={() => nav('/billing?tab=invoices&status=draft')}><span className="grow small"><b>{entityName(db, v.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{v.lines[0]?.desc}</span></span><b className="num small">{inr(v.total)}</b></div>)}{!drafts.length && <div className="empty small">No drafts</div>}</Tile>
        <Tile title="Recent receipts">{recent.map(({ v, p }) => <div key={p.id} className="list-item"><span className="grow small"><b>{entityName(db, v.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{v.number} · {p.mode} · {fmtShort(p.date)}{p.tds ? ` · TDS ${inr(p.tds)}` : ''}</span></span><b className="num small">{inr(p.amount)}</b></div>)}</Tile>
        <Tile title="Overdue invoices">{rec.rows.filter((r) => r.overdueDays > 0).slice(0, 6).map((r) => <div key={r.inv.id} className="list-item click" onClick={() => nav('/billing?tab=receivables')}><span className="grow small"><b>{entityName(db, r.inv.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{r.inv.number} · {r.overdueDays} d overdue</span></span><b className="num small" style={{ color: 'var(--bad)' }}>{inr(invoiceBalance(r.inv))}</b></div>)}</Tile>
      </div>
    </>
  )
}
function HrHome() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate(); const { user } = useSession()
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const att = db.attendance.filter((a) => a.date === today)
  const present = att.filter((a) => a.in).length
  const pending = approvalsFor(db, user)
  return (
    <>
      <PageHeader title="People desk" subtitle="Attendance, leave, corrections and exits — no access to client tax documents." />
      <div className="grid g4 mb">{[['Headcount', staff.filter((u) => u.active !== false).length, '/people'], ['Present today', `${present}/${staff.filter((u) => u.active !== false).length}`, '/people/attendance'], ['On leave', att.filter((a) => a.status === 'leave').length, '/people/leave'], ['Approvals', pending.length, '/people/leave']].map(([l, v, to]) => <button key={l} className="kpi" onClick={() => nav(to)}><span className="v">{v}</span><span className="l">{l}</span></button>)}</div>
      <div className="grid g2">
        <Tile title="Pending requests">{pending.map((a) => <div key={a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="warn">{a.kind}</Chip><span className="small grow">{a.title} · <span className="muted">{a.sub}</span></span></div>)}{db.attendanceCorrections.filter((c) => c.status === 'pending').map((c) => <div key={c.id} className="list-item click" onClick={() => nav('/people/attendance')}><Chip tone="info">correction</Chip><span className="small grow">{userName(db, c.userId)} · {c.date} {c.field} {c.requested}</span></div>)}</Tile>
        <Tile title="Today’s attendance">{staff.map((u) => { const a = att.find((x) => x.userId === u.id); return <div key={u.id} className="row sb small" style={{ padding: '4px 0' }}><span>{u.name}</span>{a?.status === 'leave' ? <Chip tone="info">Leave</Chip> : a?.in ? <Chip tone={a.status === 'late' ? 'warn' : 'ok'} dot>{fmtTime(a.in)}</Chip> : <Chip>Not in</Chip>}</div> })}</Tile>
        <div style={{ gridColumn: 'span 2' }}><Tile title="Team capacity"><CapacityHeatmap userIds={staff.filter((u) => u.billRate > 0 && u.active !== false).map((u) => u.id)} /></Tile></div>
      </div>
    </>
  )
}
function SupportHome() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [reason, setReason] = useState('')
  const grants = db.supportGrants
  const active = grants.find((g) => g.status === 'active' && g.expiresAt > Date.now())
  return (
    <>
      <PageHeader title="Arquette support console" subtitle={`Tenant: ${db.firm.name}. No default access to client financial data — time-bound access must be approved by a partner.`} />
      <div className="grid g3 mb">
        <Tile title="Tenant health"><div className="col gap-s small"><span className="row"><Server size={15} />App: operational</span><span className="row"><ShieldCheck size={15} />Last backup {timeAgo(db.backups[0]?.at)} · {db.backups[0]?.checksum}</span><span>Restore drill: {db.restoreDrills[0]?.result} ({fmtShort(new Date(db.restoreDrills[0]?.at).toISOString().slice(0, 10))})</span><span>Webhook queue: {db.webhooks.filter((w) => w.status !== 'delivered').length} pending</span></div></Tile>
        <Tile title="Current access">{active ? <><Chip tone="ok" dot>Active until {fmtTime(active.expiresAt)}</Chip><p className="small muted mt-s">Scope: {active.scope.join(', ')}</p></> : <Chip>No active grant</Chip>}</Tile>
        <Tile title="Request time-bound access"><div className="col gap-s"><Field label="Reason"><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. investigate failed WhatsApp deliveries" /></Field><Button variant="primary" icon={LifeBuoy} disabled={!reason.trim()} onClick={() => { if (run(() => api.admin.requestSupport({ reason, hours: 2 }), 'Request sent to the managing partner') !== undefined) setReason('') }}>Request 2 hours</Button></div></Tile>
      </div>
      <Tile title="Request history">{grants.map((g) => <div key={g.id} className="list-item"><Chip tone={g.status === 'active' ? 'ok' : g.status === 'pending' ? 'warn' : 'neutral'}>{g.status}</Chip><span className="small grow">{g.reason}</span><span className="tiny faint">{timeAgo(g.requestedAt)}</span></div>)}</Tile>
    </>
  )
}
export default function Home() {
  const { user } = useSession()
  if (!user) return null
  if (user.role === 'partner') return <PartnerRadar />
  if (user.role === 'manager') return <ManagerDesk />
  if (user.role === 'ca') return <ReviewerDesk />
  if (user.role === 'billing') return <BillingHome />
  if (user.role === 'hr') return <HrHome />
  if (user.role === 'support') return <SupportHome />
  if (user.role === 'admin') return <AdminHome />
  return <StaffToday />
}
