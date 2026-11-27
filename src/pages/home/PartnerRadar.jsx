import { ActionList } from './ActionCentre.jsx'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LayoutGrid, RotateCcw, ArrowUpRight, AlertTriangle } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Updated } from '../../components/ui.jsx'
import { Ring, Sparkline, StackBar, Funnel, Bento, resetBento } from '../../components/viz.jsx'
import { CapacityHeatmap, TaskLine } from '../../components/work.jsx'
import { visibleTasks, todayBuckets, BUCKETS, approvalsFor, obligationRows, complianceHealth, receivables, leakage, realization, utilizationOf, leadFunnel, partnerRevenue, monthlyBilled, bottlenecks, docsPending, entityName, userName } from '../../state/selectors.js'
import { inr, inrShort, pct, firstName } from '../../lib/format.js'
import { timeAgo, fmtShort } from '../../lib/dates.js'
import { markGuide } from '../../app/DemoGuide.jsx'

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

export default function PartnerRadar() {
  const { db, rev } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [editing, setEditing] = useState(false)
  const [, force] = useState(0)
  useEffect(() => { markGuide('partner_home') }, [])
  const d = useMemo(() => {
    const tasks = visibleTasks(db, user)
    const obRows = obligationRows(db, today, user)
    return {
      b: todayBuckets(tasks, today), approvals: approvalsFor(db, user), health: complianceHealth(obRows, today), obRows,
      rec: receivables(db, today), leak: leakage(db, today), real: realization(db, today), util: utilizationOf(db, today), funnel: leadFunnel(db, today),
      prev: partnerRevenue(db, today), billed: monthlyBilled(db, today), bottle: bottlenecks(db, today, user), docs: docsPending(db, user, today).filter((r) => r.status !== 'uploaded' && r.age >= 3),
      critical: tasks.filter((t) => t.statutory && !['filed', 'completed', 'archived'].includes(t.status) && (t.statutoryDue || t.dueDate) <= addDaysStr(today, 2)).sort((a, b) => (a.statutoryDue || a.dueDate).localeCompare(b.statutoryDue || b.dueDate)),
      staff: db.users.filter((u) => u.billRate > 0 && u.active !== false && u.role !== 'partner').map((u) => u.id),
    }
  }, [db, user, today, rev]) // eslint-disable-line
  const cats = ['GST', 'TDS', 'Income Tax', 'ROC']
  const catHealth = cats.map((c) => ({ c, h: complianceHealth(d.obRows.filter((r) => r.category === c), today) }))
  const realHist = [...db.metricsHistory.map((m) => m.realization), d.real.value]
  const tiles = [
    { id: 'actions', size: 's6', render: ({ tools }) => (<Tile title="Partner Action Centre" tools={tools} action={<Button size="xs" onClick={() => nav('/action-centre')}>Open</Button>}><ActionList max={6} compact /></Tile>) },
    { id: 'today', size: 's6', render: ({ tools }) => (
      <Tile title="Today across the firm" tools={tools} action={<Updated extra="all clients" />}>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(5, minmax(0,1fr))', gap: 8 }}>
          {BUCKETS.map(([k, l, tone]) => <button key={k} className="kpi" onClick={() => nav(`/work?bucket=${k}&scope=firm`)}><span className="v" style={{ color: d.b[k].length && (tone === 'bad') ? 'var(--bad)' : undefined }}>{d.b[k].length}</span><span className="l">{l}</span></button>)}
        </div>
      </Tile>) },
    { id: 'health', size: 's3', render: ({ tools }) => (
      <Tile title="Compliance health" tools={tools} onClick={() => nav('/compliance')}>
        <div className="row"><Ring value={d.health.onTime} size={74} stroke={7} tone={d.health.onTime > 0.9 ? 'ok' : 'warn'}>{pct(d.health.onTime)}</Ring><div className="col gap-s"><span className="small muted">filed on time this FY</span><Chip tone={d.health.overdue ? 'bad' : 'ok'} dot pulse={d.health.overdue > 0}>{d.health.overdue} overdue</Chip></div></div>
        <div className="row mt-s" style={{ justifyContent: 'space-between' }}>{catHealth.map(({ c, h }) => <div key={c} className="col center" style={{ alignItems: 'center', gap: 2 }}><Ring value={h.onTime} size={34} stroke={4} tone={h.overdue ? 'bad' : 'ok'} pulse={h.overdue > 0} /><span className="tiny faint">{c.replace('Income Tax', 'IT')}</span></div>)}</div>
      </Tile>) },
    { id: 'risk', size: 's3', render: ({ tools }) => (
      <Tile title="High-risk flags" tools={tools}>
        {!d.critical.length && <div className="empty small">No statutory deadline within 48 h</div>}
        <div className="col gap-s">{d.critical.slice(0, 4).map((t) => <button key={t.id} className="list-item click" style={{ border: 0, background: 'transparent', textAlign: 'left' }} onClick={() => nav(`/work/task/${t.id}`)}><Chip tone="bad" pulse>{(t.statutoryDue || t.dueDate) < today ? 'Overdue' : '≤ 48 h'}</Chip><span className="grow small ellipsis">{t.title} · {entityName(db, t.entityId)}</span></button>)}</div>
        {d.critical.length > 4 && <button className="btn xs ghost" onClick={() => nav('/work?bucket=critical&scope=firm')}>+{d.critical.length - 4} more</button>}
      </Tile>) },
    { id: 'approvals', size: 's4', render: ({ tools }) => (
      <Tile title={`Pending your approval · ${d.approvals.length}`} tools={tools} action={<Button size="xs" onClick={() => nav('/work/review')}>Review queue</Button>}>
        {!d.approvals.length && <div className="empty small">Nothing waiting on you</div>}
        {d.approvals.slice(0, 5).map((a) => <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone={a.kind === 'task' ? 'violet' : a.kind === 'voucher' ? 'info' : 'warn'}>{a.kind}</Chip><span className="grow"><b className="small ellipsis" style={{ display: 'block' }}>{a.title}</b><span className="tiny muted">{a.entityId ? entityName(db, a.entityId) + ' · ' : ''}{a.sub}</span></span></div>)}
      </Tile>) },
    { id: 'leak', size: 's4', render: ({ tools }) => (
      <Tile title="Revenue leakage" tools={tools} onClick={() => nav('/billing?tab=leakage')}>
        <div className="big">{inrShort(d.leak.total)}</div><div className="small muted">work done but not yet billed</div>
        <div className="col gap-s mt-s">{Object.entries(d.leak.byKind).filter(([, v]) => v).map(([k, v]) => <div key={k} className="row sb small"><span className="muted ellipsis">{k}</span><b className="num">{inr(v)}</b></div>)}</div>
      </Tile>) },
    { id: 'rec', size: 's4', render: ({ tools }) => (
      <Tile title="Receivables" tools={tools} onClick={() => nav('/billing?tab=receivables')}>
        <div className="row sb"><div><div className="big">{inrShort(d.rec.total)}</div><div className="small muted">outstanding · <span style={{ color: 'var(--bad)' }}>{inrShort(d.rec.overdue)} overdue</span></div></div></div>
        <div className="mt-s"><StackBar parts={[{ label: 'Not due', value: d.rec.buckets[0], tone: 'ok' }, { label: '1–30 d', value: d.rec.buckets[1], tone: 'warn' }, { label: '31–60 d', value: d.rec.buckets[2], tone: 'risk' }, { label: '60+ d', value: d.rec.buckets[3], tone: 'bad' }]} /></div>
        <div className="col gap-s mt-s">{d.rec.top.slice(0, 3).map(([eid, v]) => <div key={eid} className="row sb small"><span className="ellipsis">{entityName(db, eid)}</span><b className="num">{inr(v)}</b></div>)}</div>
      </Tile>) },
    { id: 'real', size: 's4', render: ({ tools }) => (
      <Tile title="Realisation & utilisation" tools={tools} onClick={() => nav('/reports')}>
        <div className="row sb"><div><div className="big">{pct(d.real.value)}</div><div className="small muted">realisation · last 6 weeks</div></div><Sparkline data={realHist} width={130} height={40} /></div>
        <div className="row sb mt-s small"><span className="muted">Billable utilisation (4 weeks)</span><b>{pct(d.util.value)}</b></div>
        <div className="tiny faint">Billed fees ÷ standard value of logged hours on tracked clients</div>
      </Tile>) },
    { id: 'prev', size: 's4', render: ({ tools }) => (
      <Tile title="Partner-wise revenue (FY billed)" tools={tools}>
        {d.prev.map((p) => <div key={p.id} className="col gap-s mb-s"><div className="row sb small"><span>{p.name}</span><b className="num">{inrShort(p.value)}</b></div><div className="bar-track"><div className="bar-fill" style={{ width: `${(p.value / (d.prev[0]?.value || 1)) * 100}%` }} /></div></div>)}
        <div className="row sb small mt-s"><span className="muted">Billed by month</span><Sparkline data={d.billed.map((m) => m.value)} width={120} height={28} tone="info" /></div>
      </Tile>) },
    { id: 'leads', size: 's4', render: ({ tools }) => (
      <Tile title="Lead conversions · 90 days" tools={tools} onClick={() => nav('/leads?tab=sources')}>
        <Funnel steps={d.funnel.steps} />
        <div className="row sb small mt-s"><span className="muted">Conversion</span><b>{pct(d.funnel.rate)}</b></div>
        <div className="row sb small"><span className="muted">Onboarding cycle</span><b>{d.funnel.cycleDays ? `${d.funnel.cycleDays.toFixed(1)} days` : '—'}</b></div>
        {d.funnel.slaBreached > 0 && <Chip tone="bad" dot>{d.funnel.slaBreached} new lead(s) past 2-hour SLA</Chip>}
      </Tile>) },
    { id: 'capacity', size: 's8', render: ({ tools }) => (
      <Tile title="Team capacity — next 8 working days" tools={tools} action={<Button size="xs" onClick={() => nav('/work/board')}>Rebalance</Button>}><CapacityHeatmap userIds={d.staff} /></Tile>) },
    { id: 'bottle', size: 's4', render: ({ tools }) => (
      <Tile title="Bottleneck alerts" tools={tools}>
        {!d.bottle.length && <div className="empty small">Flow is healthy</div>}
        <div className="col gap-s">{d.bottle.slice(0, 6).map((b, i) => <button key={i} className="list-item click" style={{ border: 0, background: 'transparent', textAlign: 'left', alignItems: 'flex-start' }} onClick={() => nav(b.link)}><AlertTriangle size={15} style={{ color: `var(--${b.tone})`, flex: 'none', marginTop: 2 }} /><span className="small">{b.text}</span></button>)}</div>
      </Tile>) },
    { id: 'docs', size: 's6', render: ({ tools }) => (
      <Tile title={`Overdue client documents · ${d.docs.length}`} tools={tools} action={<Button size="xs" onClick={() => nav('/documents?view=requests&status=open')}>All requests</Button>}>
        {d.docs.slice(0, 6).map((r) => <div key={r.id} className="list-item click" onClick={() => nav(r.taskId ? `/work/task/${r.taskId}` : '/documents?view=requests')}><span className="grow"><b className="small">{r.title}</b><span className="tiny muted" style={{ display: 'block' }}>{entityName(db, r.entityId)} · requested {r.age} d ago · {r.nudges?.length || 0} auto-reminders</span></span>{r.escalatedAt ? <Chip tone="bad" dot>Escalated</Chip> : <Chip tone="warn" dot>Chasing</Chip>}</div>)}
      </Tile>) },
    { id: 'activity', size: 's6', render: ({ tools }) => (
      <Tile title="Recent activity" tools={tools} action={<Button size="xs" onClick={() => nav('/settings/audit')}>Audit log</Button>}>
        <div className="timeline">{db.audit.slice(0, 7).map((a) => <div key={a.id} className="tl-item"><div className="small"><b>{userName(db, a.actorId)}</b> <span className="muted">{a.summary}</span></div><div className="tiny faint">{timeAgo(a.at)}{a.entityId ? ` · ${entityName(db, a.entityId)}` : ''}</div></div>)}</div>
      </Tile>) },
  ]
  return (
    <>
      <PageHeader title={`${greet()}, ${firstName(user.name)}`} subtitle={`Executive radar — ${d.b.overdue.length} overdue, ${d.approvals.length} waiting for your approval, ${inrShort(d.leak.total)} of unbilled work.`}
        actions={<>{editing && <Button size="sm" icon={RotateCcw} onClick={() => { resetBento('partner'); force((x) => x + 1) }}>Reset layout</Button>}<Button size="sm" icon={LayoutGrid} variant={editing ? 'primary' : ''} onClick={() => setEditing((e) => !e)}>{editing ? 'Done' : 'Customise'}</Button></>} />
      <Bento id="partner" tiles={tiles} editing={editing} />
      {d.b.overdue.length > 0 && <Tile title="Overdue work" className="mt" action={<Button size="xs" icon={ArrowUpRight} onClick={() => nav('/work?bucket=overdue&scope=firm')}>All</Button>}>{d.b.overdue.slice(0, 5).map((t) => <TaskLine key={t.id} task={t} showOwner actions={false} />)}</Tile>}
      <p className="tiny faint mt">All figures are computed live from tasks, books, invoices and timesheets — no estimates. Last refresh {fmtShort(today)}.</p>
    </>
  )
}
function addDaysStr(iso, n) { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
