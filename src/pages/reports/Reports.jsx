import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Download, Info, ArrowUpRight } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Seg, Updated, FilterChips, Empty } from '../../components/ui.jsx'
import { Ring, Sparkline, Columns, Funnel, Bar, StackBar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import { CATEGORIES } from '../../domain/compliance.js'
import { DONE, isOpen } from '../../domain/tasks.js'
import { obligationRows, complianceHealth, receivables, leakage, realization, utilizationOf, leadFunnel, partnerRevenue, monthlyBilled, userName, visibleTasks } from '../../state/selectors.js'
import { inr, inrShort, pct, hrs } from '../../lib/format.js'
import { fmtMonthShort, fyOf, addDays, fmtDate, diffDays, isoOfMs } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'

const SOURCE_LABEL = { website: 'Website form', chatbot: 'Website chatbot', referral: 'Referral', google_ads: 'Google Ads', social: 'Social', walk_in: 'Walk-in', whatsapp: 'WhatsApp', phone: 'Phone' }

function Kpi({ label, value, sub, onClick, spark, tone }) {
  return <Tile onClick={onClick}><div className="row sb"><span className="small muted">{label}</span>{onClick && <ArrowUpRight size={14} className="faint" />}</div><div className="big-num" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</div><div className="row sb"><span className="tiny faint">{sub}</span>{spark && <Sparkline data={spark} width={90} height={26} />}</div></Tile>
}
function Assumptions({ children }) { return <div className="callout tiny row top" style={{ gap: 8 }}><Info size={14} style={{ flex: 'none', marginTop: 1 }} /><div>{children}</div></div> }

function Overview({ days }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const fin = can(user, 'reports.financial')
  const rows = useMemo(() => obligationRows(db, today, user), [db, today, user])
  const h = complianceHealth(rows, today); const rec = receivables(db, today); const lk = leakage(db, today)
  const rz = realization(db, today, days); const ut = utilizationOf(db, today, days); const lf = leadFunnel(db, today, 90)
  const mb = monthlyBilled(db, today, 7); const hist = db.metricsHistory || []
  const pr = partnerRevenue(db, today)
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Kpi label="Compliance on time (FY)" value={pct(h.onTime)} sub={`${h.overdue} overdue now`} tone={h.overdue ? 'warn' : 'ok'} spark={[...hist.map((x) => x.onTime), h.onTime]} onClick={() => nav('/compliance?status=overdue')} />
        <Kpi label={`Billable utilisation (${days}d)`} value={pct(ut.value)} sub="billable h ÷ working-day capacity" spark={[...hist.map((x) => x.utilization), ut.value]} onClick={() => nav('/reports?r=productivity')} />
        {fin && <Kpi label={`Realisation (${days}d)`} value={pct(rz.value)} sub={`${inrShort(rz.billed)} billed ÷ ${inrShort(rz.std)} standard`} spark={[...hist.map((x) => x.realization), rz.value]} onClick={() => nav('/reports?r=profitability')} />}
        {fin && <Kpi label="Revenue leakage" value={inrShort(lk.total)} sub={`${lk.items.length} unbilled items`} tone={lk.total ? 'bad' : undefined} onClick={() => nav('/billing?tab=leakage')} />}
        {fin && <Kpi label="Receivables" value={inrShort(rec.total)} sub={`${inrShort(rec.overdue)} overdue`} onClick={() => nav('/billing?tab=receivables')} />}
        <Kpi label="Lead conversion (90d)" value={pct(lf.rate)} sub={`${lf.won} won of ${lf.total}${lf.cycleDays ? ` · ${lf.cycleDays.toFixed(0)}d cycle` : ''}`} onClick={() => nav('/reports?r=growth')} />
        <Kpi label="Open tasks" value={visibleTasks(db, user).filter(isOpen).length} sub={`${visibleTasks(db, user).filter((t) => isOpen(t) && t.dueDate < today).length} past internal due date`} onClick={() => nav('/work?bucket=overdue')} />
        <Kpi label="Docs awaiting clients" value={db.docRequests.filter((r) => ['requested', 'rejected'].includes(r.status)).length} sub={`${db.docRequests.filter((r) => r.escalatedAt && ['requested', 'rejected'].includes(r.status)).length} escalated`} onClick={() => nav('/documents?view=requests&status=open')} />
      </div>
      {fin && <div className="grid g2">
        <Tile title="Fees billed per month (taxable value)" action={<Updated />}><Columns data={mb.map((m) => ({ label: fmtMonthShort(m.key), value: m.value }))} height={150} format={inrShort} /></Tile>
        <Tile title={`Billing by partner — ${fyOf(today).label}`}>{pr.map((p) => <div key={p.id} className="mb-s"><div className="row sb small"><span>{p.name}</span><b>{inrShort(p.value)}</b></div><Bar value={p.value} max={pr[0]?.value || 1} /></div>)}<p className="tiny faint mt">Attributed to the client’s engagement partner.</p></Tile>
      </div>}
    </div>
  )
}

function ComplianceReport() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const rows = useMemo(() => obligationRows(db, today, user), [db, today, user])
  const byCat = CATEGORIES.map((c) => { const r = rows.filter((x) => x.category === c); const h = complianceHealth(r, today); return { c, h, upcoming: r.filter((x) => x.state !== 'filed' && x.days >= 0 && x.days <= 30).length, total: r.length } }).filter((x) => x.total)
  const owners = {}
  for (const r of rows) if (r.task && r.state !== 'filed' && r.days <= 30) { const o = (owners[r.task.assigneeId] ||= { open: 0, overdue: 0, soon: 0 }); o.open++; if (r.overdue) o.overdue++; else if (r.days <= 7) o.soon++ }
  const exp = () => download(`compliance-${today}.csv`, toCsv([['Client', 'Obligation', 'Period', 'Due', 'State', 'Owner', 'Ack'], ...rows.map((r) => [r.entity?.tradeName, r.name, r.period.label, r.due, r.overdue ? 'overdue' : r.state, r.task ? userName(db, r.task.assigneeId) : '', r.filedRef || r.task?.ackRef || ''])]))
  return (
    <div className="col gap-l">
      <Tile title="On-time filing by category (this FY, due so far)" action={<Button size="sm" icon={Download} onClick={exp}>CSV</Button>} pad={false}>
        <table className="table"><thead><tr><th>Category</th><th>On time</th><th className="amt">Filed</th><th className="amt">Overdue</th><th className="amt">Due in 30 days</th></tr></thead>
          <tbody>{byCat.map(({ c, h, upcoming }) => <tr key={c} className="click" onClick={() => nav(`/compliance?cat=${encodeURIComponent(c)}`)}><td className="small"><b>{c}</b></td><td style={{ width: '35%' }}><div className="row"><div className="grow"><Bar value={h.onTime} tone={h.onTime > 0.95 ? 'ok' : h.onTime > 0.85 ? 'warn' : 'bad'} /></div><span className="small num">{pct(h.onTime)}</span></div></td><td className="amt">{h.filed}</td><td className="amt" style={{ color: h.overdue ? 'var(--bad)' : undefined }}>{h.overdue}</td><td className="amt">{upcoming}</td></tr>)}</tbody></table>
      </Tile>
      <Tile title="Open statutory work by owner (next 30 days)" pad={false}><table className="table dense"><thead><tr><th>Owner</th><th>Mix</th><th className="amt">Open</th><th className="amt">Due ≤ 7d</th><th className="amt">Overdue</th></tr></thead>
        <tbody>{Object.entries(owners).sort((a, b) => b[1].overdue - a[1].overdue || b[1].open - a[1].open).map(([id, o]) => <tr key={id} className="click" onClick={() => nav(`/compliance?owner=${id}`)}><td className="small">{userName(db, id)}</td><td style={{ width: '35%' }}><StackBar parts={[{ label: 'Overdue', value: o.overdue, tone: 'bad' }, { label: 'Due ≤ 7d', value: o.soon, tone: 'warn' }, { label: 'Later', value: o.open - o.overdue - o.soon, tone: 'ok' }]} /></td><td className="amt">{o.open}</td><td className="amt">{o.soon}</td><td className="amt" style={{ color: o.overdue ? 'var(--bad)' : undefined }}>{o.overdue}</td></tr>)}</tbody></table></Tile>
    </div>
  )
}

function Productivity({ days }) {
  const { db } = useDb(); const today = useToday()
  const ut = utilizationOf(db, today, days); const from = addDays(today, -days)
  const per = ut.per.map((p) => {
    const done = db.tasks.filter((t) => t.assigneeId === p.user.id && DONE.includes(t.status) && t.events.some((e) => e.type === 'status' && DONE.includes(e.to) && isoOfMs(e.at) >= from)).length
    const reviews = db.tasks.flatMap((t) => t.events.filter((e) => e.by === p.user.id && e.type === 'level_approved' && isoOfMs(e.at) >= from)).length
    const reworks = db.tasks.filter((t) => t.assigneeId === p.user.id && t.events.some((e) => e.to === 'changes_requested' && isoOfMs(e.at) >= from)).length
    return { ...p, done, reviews, reworks }
  }).sort((a, b) => b.util - a.util)
  const exp = () => download(`utilisation-${today}.csv`, toCsv([['Staff', 'Role', 'Logged h', 'Billable h', 'Capacity h', 'Utilisation', 'Tasks completed', 'Sent back for changes'], ...per.map((p) => [p.user.name, p.user.role, p.logged.toFixed(1), p.billable.toFixed(1), p.capacity, (p.util * 100).toFixed(1) + '%', p.done, p.reworks])]))
  return (
    <div className="col gap-l">
      <Tile title={`Utilisation & throughput — last ${days} days`} action={<div className="row"><Updated /><Button size="sm" icon={Download} onClick={exp}>CSV</Button></div>} pad={false}>
        <table className="table"><thead><tr><th>Staff</th><th>Billable utilisation</th><th className="amt">Logged</th><th className="amt">Billable</th><th className="amt">Tasks done</th><th className="amt">Reviews done</th><th className="amt">Sent back</th></tr></thead>
          <tbody>{per.map((p) => <tr key={p.user.id}><td className="small"><b>{p.user.name}</b><div className="tiny faint">{p.user.title}</div></td><td style={{ width: '30%' }}><div className="row"><div className="grow"><Bar value={p.util} tone={p.util > 0.9 ? 'warn' : p.util < 0.5 ? 'bad' : 'ok'} /></div><span className="small num">{pct(p.util)}</span></div></td><td className="amt">{hrs(p.logged)}</td><td className="amt">{hrs(p.billable)}</td><td className="amt">{p.done}</td><td className="amt">{p.reviews}</td><td className="amt" style={{ color: p.reworks > 1 ? 'var(--warn)' : undefined }}>{p.reworks}</td></tr>)}</tbody></table>
      </Tile>
      <Assumptions>Utilisation = billable hours ÷ (working days in the window, excluding Sundays, holidays and approved leave × daily capacity of 8 h). Includes time on summarised portfolio clients. "Sent back" counts tasks returned by a reviewer with changes requested — a quality signal, not a penalty.</Assumptions>
    </div>
  )
}

function Profitability({ days }) {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const rz = realization(db, today, days)
  const rows = Object.entries(rz.byEntity).map(([id, v]) => ({ id, e: db.entities.find((x) => x.id === id), ...v, margin: v.billed - v.cost, real: v.std ? v.billed / v.std : null })).filter((r) => r.e).sort((a, b) => a.margin - b.margin)
  const fees = (id) => db.engagements.filter((g) => g.entityId === id && g.status === 'active').reduce((s, g) => s + (g.frequency === 'monthly' ? g.fee * 12 : g.frequency === 'quarterly' ? g.fee * 4 : g.fee), 0)
  const exp = () => download(`profitability-${today}.csv`, toCsv([['Client', 'Hours', 'Standard value', 'Cost of time', 'Billed (taxable)', 'Realisation', 'Contribution', 'Annual contracted fees'], ...rows.map((r) => [r.e.tradeName, r.hours.toFixed(1), Math.round(r.std), Math.round(r.cost), Math.round(r.billed), r.real == null ? '' : (r.real * 100).toFixed(0) + '%', Math.round(r.margin), fees(r.id)])]))
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Kpi label="Standard value of time" value={inrShort(rz.std)} sub={`${hrs(rz.hours)} on tracked clients`} />
        <Kpi label="Billed in window" value={inrShort(rz.billed)} sub="taxable value of issued invoices" />
        <Kpi label="Realisation" value={pct(rz.value)} sub="billed ÷ standard value" tone={rz.value < 0.75 ? 'warn' : 'ok'} />
        <Kpi label="Clients below cost" value={rows.filter((r) => r.margin < 0).length} sub="contribution negative in window" tone={rows.some((r) => r.margin < 0) ? 'bad' : undefined} />
      </div>
      <Tile title={`Profitability by client — last ${days} days`} action={<Button size="sm" icon={Download} onClick={exp}>CSV</Button>} pad={false}>
        <div className="table-wrap"><table className="table"><thead><tr><th>Client</th><th className="amt">Hours</th><th className="amt">Standard value</th><th className="amt">Cost of time</th><th className="amt">Billed</th><th>Realisation</th><th className="amt">Contribution</th><th className="amt">Contracted fees / yr</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id} className="click" onClick={() => nav(`/clients/${r.id}?tab=billing`)}><td className="small"><b>{r.e.tradeName}</b></td><td className="amt">{r.hours.toFixed(1)}</td><td className="amt">{inr(r.std)}</td><td className="amt">{inr(r.cost)}</td><td className="amt">{inr(r.billed)}</td><td>{r.real == null ? '—' : <Chip tone={r.real >= 0.9 ? 'ok' : r.real >= 0.6 ? 'warn' : 'bad'}>{pct(r.real)}</Chip>}</td><td className="amt" style={{ color: r.margin < 0 ? 'var(--bad)' : 'var(--ok)' }}>{inr(r.margin)}</td><td className="amt">{inrShort(fees(r.id))}</td></tr>)}</tbody></table></div>
      </Tile>
      <Assumptions>
        <b>How this is calculated (all assumptions visible):</b> standard value = hours × each person’s bill rate; cost of time = hours × cost rate (salary + overhead loading per hour, set in HRMS); billed = taxable value of invoices issued in the window (GST excluded, write-offs not netted). Time on the ~90 summarised portfolio clients is excluded. Annual fees are often billed on filing, so short windows swing. Demo timesheets cover the last 6 weeks. This is a management estimate, not accounting profit.
      </Assumptions>
    </div>
  )
}

function Growth() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const [win, setWin] = useState(90)
  const lf = leadFunnel(db, today, win)
  const src = Object.entries(lf.bySource).sort((a, b) => b[1].leads - a[1].leads)
  const pages = (db.site?.pages || []).map((p) => ({ p, leads: db.leads.filter((l) => (l.source?.pageUrl || '').endsWith(`/${p.slug}`)).length }))
  return (
    <div className="col gap-l">
      <div className="row"><Seg value={win} onChange={setWin} options={[[30, '30 days'], [90, '90 days'], [365, '12 months']]} /><span className="grow" /><FilterChips filters={{ window: `${win} days` }} onClear={() => setWin(90)} /><Updated /></div>
      <div className="grid g4">
        <Kpi label="Enquiries" value={lf.total} sub={`${lf.open} still open`} onClick={() => nav('/leads')} />
        <Kpi label="Converted" value={lf.won} sub={pct(lf.rate)} tone="ok" onClick={() => nav('/leads?stage=won')} />
        <Kpi label="Avg. cycle" value={lf.cycleDays ? `${lf.cycleDays.toFixed(0)} d` : '—'} sub="enquiry → client" />
        <Kpi label="SLA breached now" value={lf.slaBreached} sub="new leads not contacted in time" tone={lf.slaBreached ? 'bad' : undefined} onClick={() => nav('/leads')} />
      </div>
      <div className="grid g2">
        <Tile title="Funnel"><Funnel steps={lf.steps} /></Tile>
        <Tile title="By source" pad={false}>{!src.length ? <Empty title="No leads in window" /> : <table className="table dense"><thead><tr><th>Source</th><th className="amt">Leads</th><th className="amt">Won</th><th>Conversion</th></tr></thead><tbody>{src.map(([k, v]) => <tr key={k} className="click" onClick={() => nav(`/leads?source=${k}`)}><td className="small">{SOURCE_LABEL[k] || k}</td><td className="amt">{v.leads}</td><td className="amt">{v.won}</td><td style={{ width: '35%' }}><div className="row"><div className="grow"><Bar value={v.leads ? v.won / v.leads : 0} /></div><span className="small num">{pct(v.leads ? v.won / v.leads : 0)}</span></div></td></tr>)}</tbody></table>}</Tile>
      </div>
      {pages.some((x) => x.leads) && <Tile title="Website pages that generate enquiries" pad={false}><table className="table dense"><thead><tr><th>Page</th><th className="amt">Leads</th></tr></thead><tbody>{pages.filter((x) => x.leads).sort((a, b) => b.leads - a.leads).map(({ p, leads }) => <tr key={p.slug}><td className="small">{p.h1} <span className="mono tiny faint">/{p.slug}</span></td><td className="amt">{leads}</td></tr>)}</tbody></table></Tile>}
    </div>
  )
}

function AccountingLinks() {
  const { db } = useDb(); const nav = useNavigate()
  const ents = db.entities.filter((e) => e.booksEnabled)
  return (
    <Tile title="Client financial statements" pad={false}>
      {ents.map((e) => <div key={e.id} className="list-item"><span className="grow small"><b>{e.tradeName}</b> · {e.type}</span>{[['tb', 'Trial balance'], ['pnl', 'P&L'], ['bs', 'Balance sheet'], ['cf', 'Cash flow'], ['aging', 'Ageing']].map(([k, l]) => <Button key={k} size="xs" onClick={() => nav(`/accounting/${e.id}/reports?r=${k}`)}>{l}</Button>)}</div>)}
      <p className="tiny faint" style={{ padding: '8px 14px' }}>Statements are generated live from posted, approved vouchers in each client’s own ledger — the firm’s reports never mix client books.</p>
    </Tile>
  )
}

const TABS = [['overview', 'Firm overview'], ['compliance', 'Compliance'], ['productivity', 'Productivity'], ['profitability', 'Profitability', 'reports.financial'], ['growth', 'Growth'], ['accounting', 'Client statements', 'accounting.view']]

export default function Reports() {
  const { user } = useSession()
  const [sp, setSp] = useSearchParams()
  const tabs = TABS.filter(([, , p]) => !p || can(user, p))
  const r = tabs.some(([k]) => k === sp.get('r')) ? sp.get('r') : 'overview'
  const [days, setDays] = useState(42)
  const V = { overview: Overview, compliance: ComplianceReport, productivity: Productivity, profitability: Profitability, growth: Growth, accounting: AccountingLinks }[r]
  return (
    <>
      <PageHeader title="Reports" subtitle="Every number links back to the records behind it. Windows and assumptions are shown with each report."
        actions={['overview', 'productivity', 'profitability'].includes(r) && <Seg value={days} onChange={setDays} options={[[28, '4 weeks'], [42, '6 weeks']]} />} />
      <Tabs value={r} onChange={(k) => setSp({ r: k })} tabs={tabs.map(([k, l]) => [k, l])} />
      <div className="page-enter" key={r}><V days={days} /></div>
    </>
  )
}
