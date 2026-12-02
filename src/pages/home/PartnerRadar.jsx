// Partner Dashboard (blueprint §12), laid out as the partner asked: date, time and financial year on top; three
// boxes (active clients, total filings, approvals pending); the Action Centre of tasks; then work capacity, client
// risk & dependency, client & business growth, and revenue & collection. Detailed analysis lives in the modules.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { LayoutGrid, RotateCcw, ListChecks, Users, ShieldAlert, TrendingUp, Wallet, ArrowRight, CalendarDays, Clock, ListTodo, FileSignature } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, PageHeader, Empty, HeroKpi, StatusBoard } from '../../components/ui.jsx'
import { StackBar, Bar, Columns, Bento, resetBento } from '../../components/viz.jsx'
import { receivables, leakage, entityName, clientMovement, filingYear, teamToday, teamLoad, pipelineValue, leadFunnel, taskActions, clientGrowth, clientRiskDependency, revenueYear, visibleTasks, todayBuckets } from '../../state/selectors.js'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import { agreementRows, agreementActions } from '../../domain/agreements.js'
import { visibleEntityIds } from '../../domain/rbac.js'
import { isOpen } from '../../domain/tasks.js'
import { inr, inrShort, pct, firstName } from '../../lib/format.js'
import { fmtWeekday, fmtDate, fyOf, prevFy, fmtMonthShort } from '../../lib/dates.js'
import { markGuide } from '../../app/DemoGuide.jsx'
import { useActions } from './ActionCentre.jsx'
import TaskTable from '../../components/TaskTable.jsx'
import { ClientsBox, FilingsBox, ApprovalsBox, Head, Line, Verdict } from './PartnerPulse.jsx'
import '../../styles/dashboard.css'

const greet = (h) => (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening')

// date and a clock that keeps time while the dashboard is open
function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t) }, [])
  return now
}

function TaskCentre({ db, data, tools }) {
  const nav = useNavigate()
  return (
    <Tile title={<Head icon={ListChecks}>Action centre</Head>} tools={tools} action={<Button size="xs" onClick={() => nav('/work')}>All tasks</Button>}>
      <TaskTable db={db} data={data} />
    </Tile>
  )
}

function WorkCapacity({ team, load, tools }) {
  const nav = useNavigate()
  const over = load.filter((x) => x.util > 1).length, spare = load.filter((x) => x.util < 0.5).length
  const chips = [['present', `Present ${team.present.length}/${team.total}`, 'ok'], ['leave', `On leave ${team.leave.length}`, 'info'], ['absent', `Not in ${team.absent.length}`, team.absent.length ? 'bad' : 'neutral'], ['wfh', `Home ${team.wfh.length}`, 'info'], ['client', `Client place ${team.client.length}`, 'violet']]
  return (
    <Tile title={<Head icon={Users}>Work capacity</Head>} tools={tools} action={<Button size="xs" onClick={() => nav('/people')}>Details</Button>}>
      <Verdict level={over ? 'watch' : 'good'} why={over ? `${over} overloaded · ${spare} have spare time` : `${spare} have spare time`} />
      <div className="row wrap gap-s mb">{chips.map(([k, l, t]) => <button key={k} type="button" className={`chip t-${t} chip-btn`} onClick={() => nav('/people')}>{l}</button>)}</div>
      <div className="tiny faint mb-s">Booked next 5 working days</div>
      {load.map(({ user, util, hours, capacity }) => <div key={user.id} className="row click cap-row" title={`${hours.toFixed(1)} h booked of ${capacity} h`} onClick={() => nav(`/work?owner=${user.id}`)}>
        <span className="small ellipsis cap-name">{user.name}</span>
        <div className="grow"><Bar value={Math.min(1, util)} tone={util > 1 ? 'bad' : util > 0.85 ? 'warn' : 'ok'} /></div>
        <b className="small num cap-pct" style={{ color: util > 1 ? 'var(--bad)' : undefined }}>{pct(util)}</b>
      </div>)}
      <div className="tiny faint mt-s">Hours on open tasks ÷ available hours (leave and holidays excluded).</div>
    </Tile>
  )
}

function RiskDependency({ rd, tools }) {
  const nav = useNavigate()
  const flagged = rd.risk.filter((r) => r.band !== 'healthy').slice(0, 5)
  const heavy = rd.top1 >= 0.25 || rd.top3 >= 0.5
  return (
    <Tile title={<Head icon={ShieldAlert}>Client risk & dependency</Head>} tools={tools} action={<Button size="xs" onClick={() => nav('/compliance?view=control')}>Risk radar</Button>}>
      <Verdict level={rd.atRisk ? 'act' : rd.watch || heavy ? 'watch' : 'good'} why={`${rd.atRisk} at risk · ${rd.watch} to watch`} />
      {flagged.length ? flagged.map((r) => <div key={r.entity.id} className="list-item click" style={{ padding: '6px 8px' }} onClick={() => nav(`/clients/${r.entity.id}`)}>
        <span className="grow" style={{ minWidth: 0 }}><b className="small">{r.entity.tradeName}</b><span className="tiny muted ellipsis" style={{ display: 'block' }}>{r.reason}</span></span>
        <Chip tone={HEALTH_BAND[r.band].tone} title="Client service health score (0–100)">{r.score} · {HEALTH_BAND[r.band].label}</Chip>
      </div>) : <Empty title="Every client is healthy" />}
      <div className="divider" />
      <div className="row sb small"><b>Dependency on biggest clients</b>{heavy ? <Chip tone="warn" dot>High</Chip> : <Chip tone="ok" dot>Spread out</Chip>}</div>
      <div className="tiny muted mb-s">Largest client = <b>{pct(rd.top1)}</b> · top 3 = <b>{pct(rd.top3)}</b> of {inrShort(rd.totalFees)} yearly fees</div>
      {rd.fees.slice(0, 5).map((x) => <div key={x.entity.id} className="row click cap-row" title={`${inr(x.fee)} a year`} onClick={() => nav(`/clients/${x.entity.id}`)}>
        <span className="small ellipsis cap-name">{x.entity.tradeName}</span><div className="grow"><Bar value={x.share} max={rd.fees[0]?.share || 1} tone="info" /></div><b className="small num cap-pct">{pct(x.share)}</b>
      </div>)}
    </Tile>
  )
}

function Growth({ g, mv, pipeline, funnel, current, tools }) {
  const nav = useNavigate()
  const now = g.months.at(-1)?.active ?? mv.active.length
  return (
    <Tile title={<Head icon={TrendingUp}>Client & business growth</Head>} tools={tools} action={<span className="tiny faint">{g.fy.label}</span>}>
      <Verdict level={mv.net < 0 ? 'watch' : 'good'} why={`${g.start} clients at the start of the year → ${now} ${current ? 'now' : 'at year end'}`} />
      <div className="tiny faint mb-s">New clients each month</div>
      <Columns data={g.months.map((m) => ({ label: fmtMonthShort(m.key).split(' ')[0], value: m.added }))} height={96} tone="accent" format={(v) => `${v} new`} highlightLast={current} />
      <div className="mt">
        <Line label="New clients" value={`+${mv.added.length}`} tone="ok" onClick={() => nav(`/clients?show=added${current ? '' : `&fy=${g.fy.id}`}`)} />
        <Line label="Clients left" value={`−${mv.left.length}`} tone={mv.left.length ? 'bad' : undefined} onClick={() => nav(`/clients?show=left${current ? '' : `&fy=${g.fy.id}`}`)} />
        <Line label="Yearly fees added" value={`+${inrShort(mv.feeAdded)}`} tone="ok" />
        <Line label="Yearly fees lost" value={`−${inrShort(mv.feeLost)}`} tone={mv.feeLost ? 'bad' : undefined} />
        <Line label={`Open proposals (${pipeline.count})`} value={inrShort(pipeline.value)} onClick={() => nav('/leads')} />
        <Line label="Enquiries converted (90 days)" value={pct(funnel.rate)} onClick={() => nav('/leads?stage=won')} />
      </div>
    </Tile>
  )
}

const AGE = [['Not due', 'ok'], ['1–30 days', 'warn'], ['31–60 days', 'risk'], ['60+ days', 'bad']]
function Revenue({ db, rev, rec, leak, tools }) {
  const nav = useNavigate()
  const max = Math.max(1, ...rev.months.flatMap((m) => [m.billed, m.collected]))
  return (
    <Tile title={<Head icon={Wallet}>Revenue & collection</Head>} tools={tools} action={<Button size="xs" onClick={() => nav('/billing?tab=receivables')}>Billing</Button>}>
      <Verdict level={rec.total && rec.overdue / rec.total > 0.5 ? 'act' : rev.rate < 0.8 ? 'watch' : 'good'} why={`${pct(rev.rate)} of billing collected${rec.overdue ? ` · ${pct(rec.total ? rec.overdue / rec.total : 0)} of unpaid fees overdue` : ''}`} />
      <div className="row mb" style={{ gap: 8 }}>
        <div className="kpi grow"><span className="v">{inrShort(rev.billed)}</span><span className="l"><i className="sw sw-billed" />Billed</span></div>
        <div className="kpi grow"><span className="v">{inrShort(rev.collected)}</span><span className="l"><i className="sw sw-collected" />Collected</span></div>
      </div>
      {rev.months.some((m) => m.billed || m.collected) ? (
        <div className="pair-chart" role="img" aria-label={`Billed and collected by month, ${rev.fy.label}`}>
          {rev.months.map((m) => <div key={m.key} className="pc-group" title={`${fmtMonthShort(m.key)} — billed ${inr(m.billed)}, collected ${inr(m.collected)}`}>
            <div className="pc-bars"><i className="pc-bar sw-billed" style={{ height: `${(m.billed / max) * 100}%` }} /><i className="pc-bar sw-collected" style={{ height: `${(m.collected / max) * 100}%` }} /></div>
            <span className="tiny faint">{fmtMonthShort(m.key).split(' ')[0]}</span>
          </div>)}
        </div>
      ) : <Empty title={`No invoices in ${rev.fy.label}`}>This demo holds billing for the current year only.</Empty>}
      <div className="divider" />
      <div className="row" style={{ alignItems: 'baseline', gap: 8 }}><b style={{ fontSize: 18 }}>{inrShort(rec.total)}</b><span className="small muted">to collect today · <b style={{ color: rec.overdue ? 'var(--bad)' : undefined }}>{inrShort(rec.overdue)} overdue</b></span></div>
      <div className="mt-s"><StackBar parts={AGE.map(([label, tone], i) => ({ label, tone, value: rec.buckets[i], text: inr(rec.buckets[i]) }))} /></div>
      <div className="row wrap tiny muted mt-s" style={{ gap: 10 }}>{AGE.map(([l], i) => <span key={l}>{l}: <b>{inrShort(rec.buckets[i])}</b></span>)}</div>
      <div className="mt-s">{rec.top.slice(0, 3).map(([eid, v]) => <Line key={eid} label={entityName(db, eid)} value={inr(v)} onClick={() => nav(`/clients/${eid}?tab=billing`)} />)}</div>
      <button type="button" className="step mt-s" onClick={() => nav('/billing?tab=leakage')}><span className="grow small">Work done but not yet billed</span><b className="num small" style={{ color: leak.total ? 'var(--warn)' : undefined }}>{inr(leak.total)}</b><ArrowRight size={13} /></button>
    </Tile>
  )
}

export default function PartnerRadar() {
  const { db, rev: version } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const now = useNow()
  const [sp, setSp] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const [, force] = useState(0)
  useEffect(() => { markGuide('partner_home') }, [])
  const thisFy = fyOf(today)
  const years = [thisFy, prevFy(thisFy)]
  const fy = years.find((y) => y.id === sp.get('fy')) || thisFy
  const current = fy.id === thisFy.id
  const actions = useActions()
  const d = useMemo(() => ({
    mv: clientMovement(db, today, user, fy), filings: filingYear(db, today, user, fy), tasks: taskActions(db, today, user),
    team: teamToday(db, today), load: teamLoad(db, today), rd: clientRiskDependency(db, today, user, clientHealth),
    growth: clientGrowth(db, today, user, fy), pipeline: pipelineValue(db), funnel: leadFunnel(db, today),
    rev: revenueYear(db, today, fy), rec: receivables(db, today), leak: leakage(db, today),
  }), [db, user, today, version, fy.id])
  const tiles = [
    { id: 'clients', size: 's4', render: ({ tools }) => <ClientsBox mv={d.mv} current={current} tools={tools} /> },
    { id: 'filings', size: 's4', render: ({ tools }) => <FilingsBox f={d.filings} tools={tools} /> },
    { id: 'approvals', size: 's4', render: ({ tools }) => <ApprovalsBox actions={actions} tools={tools} /> },
    { id: 'tasks', size: 's12', render: ({ tools }) => <TaskCentre db={db} data={d.tasks} tools={tools} /> },
    { id: 'capacity', size: 's6', render: ({ tools }) => <WorkCapacity team={d.team} load={d.load} tools={tools} /> },
    { id: 'risk', size: 's6', render: ({ tools }) => <RiskDependency rd={d.rd} tools={tools} /> },
    { id: 'growth', size: 's6', render: ({ tools }) => <Growth g={d.growth} mv={d.mv} pipeline={d.pipeline} funnel={d.funnel} current={current} tools={tools} /> },
    { id: 'revenue', size: 's6', render: ({ tools }) => <Revenue db={db} rev={d.rev} rec={d.rec} leak={d.leak} tools={tools} /> },
  ]
  const visibleIds = useMemo(() => visibleEntityIds(db, user), [db, user, version])
  const agreements = useMemo(() => agreementRows(db, visibleIds, today), [db, visibleIds, today, version])
  const agreementDue = useMemo(() => agreementActions(db, visibleIds, today).length, [db, visibleIds, today, version])
  const tasksAll = useMemo(() => visibleTasks(db, user), [db, user, version])
  const buckets = useMemo(() => todayBuckets(tasksAll, today), [tasksAll, today])
  const pendingCount = tasksAll.filter(isOpen).length
  const stages = useMemo(() => [
    { key: 'not_started', label: 'Not Started', count: tasksAll.filter((t) => t.status === 'not_started').length, color: '#818cf8', to: '/work?status=not_started' },
    { key: 'in_progress', label: 'In Progress', count: tasksAll.filter((t) => ['in_progress', 'waiting_client', 'blocked', 'changes_requested'].includes(t.status)).length, color: '#6366f1', to: '/work?status=in_progress' },
    { key: 'under_review', label: 'Under Review', count: tasksAll.filter((t) => t.status === 'ready_for_review' && t.chain?.[t.level] !== 'partner').length, color: '#4f46e5', to: '/work/review' },
    { key: 'partner_review', label: 'Partner Review', count: tasksAll.filter((t) => (t.status === 'ready_for_review' && t.chain?.[t.level] === 'partner') || t.status === 'approved').length, color: '#4338ca', focus: true, to: '/work/review' },
    { key: 'completed', label: 'Completed', count: tasksAll.filter((t) => !isOpen(t)).length, color: '#312e81', to: '/work?done=1' },
  ], [tasksAll])
  const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  return (
    <>
      <PageHeader eyebrow="DAILY DASHBOARD" title={`${greet(now.getHours())}, ${firstName(user.name)}`}
        subtitle="Your firm's engagements, productivity and pending items — at a glance."
        live
        actions={<>
          <label className="row gap-s small dash-fy"><span className="muted">Financial year</span><select className="select" value={fy.id} onChange={(e) => setSp(e.target.value === thisFy.id ? {} : { fy: e.target.value }, { replace: true })}>{years.map((y) => <option key={y.id} value={y.id}>{y.label}{y.id === thisFy.id ? ' (current)' : ''}</option>)}</select></label>
          {editing && <Button size="sm" icon={RotateCcw} onClick={() => { resetBento('partner5'); force((x) => x + 1) }}>Reset layout</Button>}
          <Button size="sm" icon={LayoutGrid} variant={editing ? 'primary' : ''} onClick={() => setEditing((e) => !e)}>{editing ? 'Done' : 'Customise'}</Button>
        </>}>
        <div className="row wrap dash-when"><span className="row gap-s"><CalendarDays size={14} />{fmtWeekday(today)}, {fmtDate(today)}</span><span className="row gap-s"><Clock size={14} /><b className="num">{time}</b></span>{!current && <Chip tone="warn">Showing {fy.label} · tasks, team, risk and money to collect are as of today</Chip>}</div>
      </PageHeader>
      <div className="grid g4 mb">
        <HeroKpi icon={Users} label="Team Members" value={d.team.total} sub="Active staff" tag="Today" tone="indigo" onClick={() => nav('/people')} />
        <HeroKpi icon={ListTodo} label="Pending Tasks" value={pendingCount} sub="Awaiting action" tag="Today" tone="amber" onClick={() => nav('/work')} />
        <HeroKpi icon={ShieldAlert} label="Overdue" value={buckets.overdue.length} sub="Needs attention" tag="Today" tone="red" onClick={() => nav('/work?bucket=overdue')} />
        <HeroKpi icon={FileSignature} label="Agreements" value={agreements.length} sub={agreementDue ? `${agreementDue} action${agreementDue === 1 ? '' : 's'} due` : 'All letters & retainers current'} tag="Today" tone="green" onClick={() => nav('/clients?tab=agreements')} />
      </div>
      <StatusBoard className="mb" title="Status Board" subtitle="Where every assignment currently stands" stages={stages} onSelect={(s) => nav(s.to)} />
      <Bento id="partner5" tiles={tiles} editing={editing} />
    </>
  )
}
