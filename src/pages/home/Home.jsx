import { useMemo, useState } from 'react'
import { AdminHome, ActionList } from './ActionCentre.jsx'
import { useNavigate } from 'react-router-dom'
import {
  LifeBuoy, ShieldCheck, Server, ClipboardCheck, Clock, FileCheck2, ShieldAlert,
  Receipt, FilePlus2, Wallet, TrendingDown, UsersRound, UserCheck, CalendarOff, Bell, Laptop,
} from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Field, Empty } from '../../components/ui.jsx'
import { TaskLine, AnomalyList, CapacityHeatmap } from '../../components/work.jsx'
import { StackBar } from '../../components/viz.jsx'
import { visibleTasks, approvalsFor, receivables, leakage, entityName, userName, upcomingDeadlines, revenueYear } from '../../state/selectors.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { invoiceBalance } from '../../domain/billing.js'
import { inr, inrShort, firstName, pct } from '../../lib/format.js'
import { fyOf, timeAgo, fmtShort, fmtTime, fmtWeekday, fmtMonthShort } from '../../lib/dates.js'
import PartnerRadar from './PartnerRadar.jsx'
import ManagerDesk from './ManagerDesk.jsx'
import StaffToday from './StaffToday.jsx'
import '../../styles/dashboard.css'

function ReviewerDesk() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const approvals = approvalsFor(db, user)
  const tasks = visibleTasks(db, user)
  const otp = tasks.filter((t) => t.clientApproval === 'pending')
  const signed = db.audit.filter((a) => a.actorId === user.id && a.action === 'task.approve').slice(0, 6)
  const deadlines = useMemo(() => upcomingDeadlines(db, today, user, 14), [db, today, user])
  const anomalies = useMemo(() => {
    const fy = fyOf(today)
    return Object.keys(db.books.settings).filter((e) => tasks.some((t) => t.entityId === e)).flatMap((eid) => detectAnomalies(db.books, eid, { from: fy.start, to: today }).filter((a) => a.severity === 'high').map((a) => ({ ...a, entityName: entityName(db, eid), entityId: eid })))
  }, [db, tasks, today])

  const kpis = [
    [ClipboardCheck, 'Awaiting review', approvals.length, approvals.length ? 'Sign-off needed' : 'Queue clear', approvals.length ? 'var(--violet)' : undefined, '/work/review'],
    [Clock, 'Client OTP pending', otp.length, otp.length ? 'Awaiting client sign-off' : 'None waiting', otp.length ? 'var(--warn)' : undefined, '/work?status=approved'],
    [ShieldAlert, 'High ledger flags', anomalies.length, anomalies.length ? 'Check before signing' : 'No critical flags', anomalies.length ? 'var(--bad)' : undefined, '/accounting'],
    [FileCheck2, 'Recent sign-offs', signed.length, 'By you recently', 'var(--ok)', '/compliance'],
  ]

  return (
    <>
      <PageHeader title={`Review desk — ${firstName(user.name)}`} subtitle={`${approvals.length} item(s) need your sign-off. Approvals are maker-checker enforced and audited.`} />
      <div className="grid g4 mb">
        {kpis.map(([I, l, v, sub, color, to]) => (
          <Tile key={l} onClick={() => nav(to)}>
            <div className="row sb"><span className="small muted">{l}</span><I size={15} className="faint" /></div>
            <div className="big-num" style={{ color }}>{v}</div>
            <div className="tiny faint">{sub}</div>
          </Tile>
        ))}
      </div>
      <Tile title="Needs your action" className="mb"><ActionList grouped max={6} /></Tile>
      <div className="bento">
        <div className="s7"><Tile title={`Awaiting your approval · ${approvals.length}`}>{approvals.filter((a) => a.kind === 'task').map((a) => <TaskLine key={a.id} task={db.tasks.find((t) => t.id === a.id)} showOwner />)}{approvals.filter((a) => a.kind !== 'task').map((a) => <div key={a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="info">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> <span className="muted">· {a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}{!approvals.length && <div className="empty">Queue clear</div>}</Tile></div>
        <div className="s5"><Tile title="High-severity ledger flags"><AnomalyList items={anomalies} onOpen={(a) => nav(`/accounting/${a.entityId}/dashboard`)} /></Tile></div>
        <div className="s4">
          <Tile title="Upcoming statutory deadlines" action={<Button size="xs" onClick={() => nav('/compliance')}>Calendar</Button>}>
            {!deadlines.length ? <div className="empty small">None in the next 14 days</div> : deadlines.slice(0, 5).map((d) => (
              <div key={d.date} className="due-row" onClick={() => nav('/compliance')}>
                <div className={`due-date ${d.days <= 2 ? 'soon' : ''}`}><b>{d.date.slice(8)}</b><span>{fmtWeekday(d.date).slice(0, 3)}</span></div>
                <div className="grow" style={{ minWidth: 0 }}><div className="small bold ellipsis">{d.names.slice(0, 2).map(([n, c]) => `${n}${c > 1 ? ` (${c})` : ''}`).join(' · ')}</div><div className="tiny muted">{d.count} filings due</div></div>
              </div>
            ))}
          </Tile>
        </div>
        <div className="s4"><Tile title={`Awaiting client OTP · ${otp.length}`}>{otp.map((t) => <TaskLine key={t.id} task={t} actions={false} />)}{!otp.length && <div className="empty small">None</div>}</Tile></div>
        <div className="s4"><Tile title="Your recent sign-offs"><div className="timeline">{signed.map((a) => <div key={a.id} className="tl-item"><div className="small">{a.summary}</div><div className="tiny faint">{timeAgo(a.at)}</div></div>)}</div>{!signed.length && <div className="empty small">No sign-offs yet</div>}</Tile></div>
      </div>
    </>
  )
}

const AGE = [['Not due', 'ok'], ['1–30 days', 'warn'], ['31–60 days', 'risk'], ['60+ days', 'bad']]

function BillingHome() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const rec = receivables(db, today); const leak = leakage(db, today)
  const rev = useMemo(() => revenueYear(db, today, fyOf(today)), [db, today])
  const drafts = db.invoices.filter((v) => v.status === 'draft')
  const billable = db.extraWork.filter((x) => x.status === 'billable')
  const recent = db.invoices.flatMap((v) => v.payments.map((p) => ({ v, p }))).sort((a, b) => b.p.date.localeCompare(a.p.date)).slice(0, 6)
  const maxChart = Math.max(1, ...rev.months.flatMap((m) => [m.billed, m.collected]))

  const kpis = [
    [Receipt, 'Draft invoices', drafts.length, drafts.length ? 'Ready to approve & send' : 'No drafts pending', drafts.length ? 'var(--accent)' : undefined, '/billing?tab=invoices&status=draft'],
    [FilePlus2, 'Billable extra work', inr(billable.reduce((s, x) => s + x.hours * x.rate, 0)), `${billable.length} approved item(s)`, billable.length ? 'var(--ok)' : undefined, '/billing?tab=extra'],
    [Wallet, 'Outstanding', inrShort(rec.total), `${inrShort(rec.overdue)} overdue`, rec.overdue ? 'var(--bad)' : undefined, '/billing?tab=receivables'],
    [TrendingDown, 'Revenue leakage', inrShort(leak.total), 'Unbilled extra work', leak.total ? 'var(--warn)' : undefined, '/billing?tab=leakage'],
  ]

  return (
    <>
      <PageHeader title="Billing desk" subtitle="Collections, invoices, extra work and receivables health." actions={<Button variant="primary" onClick={() => nav('/billing?tab=invoices')}>Open billing</Button>} />
      <div className="grid g4 mb">
        {kpis.map(([I, l, v, sub, color, to]) => (
          <Tile key={l} onClick={() => nav(to)}>
            <div className="row sb"><span className="small muted">{l}</span><I size={15} className="faint" /></div>
            <div className="big-num" style={{ color }}>{v}</div>
            <div className="tiny faint">{sub}</div>
          </Tile>
        ))}
      </div>
      <div className="bento">
        <div className="s6">
          <Tile title={`Billed vs collected · ${rev.fy.label}`} action={<Chip tone={rev.rate >= 0.8 ? 'ok' : 'warn'}>{pct(rev.rate)} collected</Chip>}>
            <div className="row mb" style={{ gap: 8 }}>
              <div className="kpi grow"><span className="v">{inrShort(rev.billed)}</span><span className="l"><i className="sw sw-billed" />Billed YTD</span></div>
              <div className="kpi grow"><span className="v">{inrShort(rev.collected)}</span><span className="l"><i className="sw sw-collected" />Collected YTD</span></div>
            </div>
            {rev.months.some((m) => m.billed || m.collected) ? (
              <div className="pair-chart" role="img" aria-label={`Billed and collected by month, ${rev.fy.label}`}>
                {rev.months.map((m) => (
                  <div key={m.key} className="pc-group" title={`${fmtMonthShort(m.key)} — billed ${inr(m.billed)}, collected ${inr(m.collected)}`}>
                    <div className="pc-bars"><i className="pc-bar sw-billed" style={{ height: `${(m.billed / maxChart) * 100}%` }} /><i className="pc-bar sw-collected" style={{ height: `${(m.collected / maxChart) * 100}%` }} /></div>
                    <span className="tiny faint">{fmtMonthShort(m.key).split(' ')[0]}</span>
                  </div>
                ))}
              </div>
            ) : <Empty title={`No invoices issued in ${rev.fy.label}`} />}
          </Tile>
        </div>

        <div className="s6">
          <Tile title="Receivables ageing" action={<Button size="xs" onClick={() => nav('/billing?tab=receivables')}>Details</Button>}>
            <div className="row mb-s" style={{ alignItems: 'baseline', gap: 8 }}><b style={{ fontSize: 22 }}>{inrShort(rec.total)}</b><span className="small muted">total to collect · <b style={{ color: rec.overdue ? 'var(--bad)' : undefined }}>{inrShort(rec.overdue)} overdue</b></span></div>
            <StackBar parts={AGE.map(([label, tone], i) => ({ label, tone, value: rec.buckets[i], text: inr(rec.buckets[i]) }))} />
            <div className="row wrap tiny muted mt mb" style={{ gap: 12 }}>{AGE.map(([l], i) => <span key={l}>{l}: <b>{inrShort(rec.buckets[i])}</b></span>)}</div>
            <div className="col gap-s">
              {rec.top.slice(0, 3).map(([eid, v]) => <div key={eid} className="row sb small click" onClick={() => nav(`/clients/${eid}?tab=billing`)}><span className="muted">{entityName(db, eid)}</span><b className="num">{inr(v)}</b></div>)}
            </div>
          </Tile>
        </div>

        <div className="s4"><Tile title="Drafts awaiting approval">{drafts.map((v) => <div key={v.id} className="list-item click" onClick={() => nav('/billing?tab=invoices&status=draft')}><span className="grow small"><b>{entityName(db, v.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{v.lines[0]?.desc}</span></span><b className="num small">{inr(v.total)}</b></div>)}{!drafts.length && <div className="empty small">No drafts</div>}</Tile></div>
        <div className="s4"><Tile title="Recent receipts">{recent.map(({ v, p }) => <div key={p.id} className="list-item"><span className="grow small"><b>{entityName(db, v.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{v.number} · {p.mode} · {fmtShort(p.date)}{p.tds ? ` · TDS ${inr(p.tds)}` : ''}</span></span><b className="num small">{inr(p.amount)}</b></div>)}</Tile></div>
        <div className="s4"><Tile title="Overdue invoices">{rec.rows.filter((r) => r.overdueDays > 0).slice(0, 6).map((r) => <div key={r.inv.id} className="list-item click" onClick={() => nav('/billing?tab=receivables')}><span className="grow small"><b>{entityName(db, r.inv.entityId)}</b><span className="tiny muted" style={{ display: 'block' }}>{r.inv.number} · {r.overdueDays} d overdue</span></span><b className="num small" style={{ color: 'var(--bad)' }}>{inr(invoiceBalance(r.inv))}</b></div>)}{!rec.rows.filter((r) => r.overdueDays > 0).length && <div className="empty small">No overdue invoices</div>}</Tile></div>
      </div>
    </>
  )
}

function HrHome() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate(); const { user } = useSession()
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  const att = db.attendance.filter((a) => a.date === today)
  const present = att.filter((a) => a.in).length
  const onLeave = att.filter((a) => a.status === 'leave').length
  const pending = approvalsFor(db, user)
  const assets = db.assets || []
  const assignedAssets = assets.filter((a) => a.assignedTo).length
  const repairAssets = assets.filter((a) => a.status === 'repair').length
  const availableAssets = Math.max(0, assets.length - assignedAssets - repairAssets)

  const kpis = [
    [UsersRound, 'Active staff', staff.length, 'In firm roster', undefined, '/people'],
    [UserCheck, 'Present today', `${present}/${staff.length}`, staff.length ? `${pct(present / staff.length)} checked in` : '', 'var(--ok)', '/people/attendance'],
    [CalendarOff, 'On leave today', onLeave, onLeave ? 'Approved leave' : 'Full team scheduled', onLeave ? 'var(--info)' : undefined, '/people/leave'],
    [Bell, 'Pending approvals', pending.length + db.attendanceCorrections.filter((c) => c.status === 'pending').length, 'Leave, WFH & corrections', pending.length ? 'var(--warn)' : undefined, '/people/leave'],
  ]

  return (
    <>
      <PageHeader title="People desk" subtitle="Attendance, leave requests, staff workload and firm assets." actions={<Button variant="primary" icon={Laptop} onClick={() => nav('/people/assets')}>Manage assets</Button>} />
      <div className="grid g4 mb">
        {kpis.map(([I, l, v, sub, color, to]) => (
          <Tile key={l} onClick={() => nav(to)}>
            <div className="row sb"><span className="small muted">{l}</span><I size={15} className="faint" /></div>
            <div className="big-num" style={{ color }}>{v}</div>
            <div className="tiny faint">{sub}</div>
          </Tile>
        ))}
      </div>
      <div className="bento">
        <div className="s8"><Tile title="Team workload — next 5 working days"><CapacityHeatmap userIds={staff.filter((u) => u.billRate > 0).map((u) => u.id)} /></Tile></div>
        <div className="s4">
          <Tile title="Staff assets" action={<Button size="xs" onClick={() => nav('/people/assets')}>Open</Button>}>
            <div className="row mb-s" style={{ alignItems: 'baseline', gap: 8 }}><b style={{ fontSize: 22 }}>{assets.length}</b><span className="small muted">tracked devices &amp; keys</span></div>
            <StackBar parts={[{ label: 'Assigned', value: assignedAssets, tone: 'ok' }, { label: 'In stock', value: availableAssets, tone: 'info' }, { label: 'In repair', value: repairAssets, tone: 'warn' }]} />
            <div className="col gap-s mt small">
              <div className="row sb"><span className="muted">Assigned to staff</span><b>{assignedAssets}</b></div>
              <div className="row sb"><span className="muted">Available in stock</span><b>{availableAssets}</b></div>
              <div className="row sb"><span className="muted">Under repair</span><b style={{ color: repairAssets ? 'var(--warn)' : undefined }}>{repairAssets}</b></div>
            </div>
          </Tile>
        </div>
        <div className="s6"><Tile title="Pending leave & attendance requests">{pending.map((a) => <div key={a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="warn">{a.kind}</Chip><span className="small grow">{a.title} · <span className="muted">{a.sub}</span></span></div>)}{db.attendanceCorrections.filter((c) => c.status === 'pending').map((c) => <div key={c.id} className="list-item click" onClick={() => nav('/people/attendance')}><Chip tone="info">correction</Chip><span className="small grow">{userName(db, c.userId)} · {c.date} {c.field} {c.requested}</span></div>)}{!pending.length && !db.attendanceCorrections.some((c) => c.status === 'pending') && <Empty title="No pending requests" />}</Tile></div>
        <div className="s6"><Tile title="Today’s attendance">{staff.map((u) => { const a = att.find((x) => x.userId === u.id); return <div key={u.id} className="row sb small" style={{ padding: '4px 0' }}><span>{u.name}</span>{a?.status === 'leave' ? <Chip tone="info">Leave</Chip> : a?.in ? <Chip tone={a.status === 'late' ? 'warn' : 'ok'} dot>{fmtTime(a.in)}</Chip> : <Chip>Not in</Chip>}</div> })}</Tile></div>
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
