import { lazy, Suspense, useMemo, useState } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Lock, Plus, BookOpen, AlertTriangle } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Kbd, Empty, Updated } from '../../components/ui.jsx'
import { Sparkline, StackBar, Columns } from '../../components/viz.jsx'
import { AnomalyList } from '../../components/work.jsx'
import { canSeeEntity, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { reconciliation, bankState } from '../../domain/bankrec.js'
import { reconcile2b } from '../../domain/gst2b.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { entityOf, userName } from '../../state/selectors.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fyOf, fmtMonthShort, monthKey, addMonths, monthStart, fmtDate, addDays } from '../../lib/dates.js'
import VoucherReview from './VoucherReview.jsx'

const VoucherEntry = lazy(() => import('./VoucherEntry.jsx'))
const DayBook = lazy(() => import('./DayBook.jsx'))
const Ledgers = lazy(() => import('./Ledgers.jsx'))
const Banking = lazy(() => import('./Banking.jsx'))
const GstView = lazy(() => import('./GstView.jsx'))
const Statements = lazy(() => import('./Statements.jsx'))
const Close = lazy(() => import('./Close.jsx'))
const Sales = lazy(() => import('./Trade.jsx').then((m) => ({ default: m.Sales })))
const Purchases = lazy(() => import('./Trade.jsx').then((m) => ({ default: m.Purchases })))
const Inventory = lazy(() => import('./Inventory.jsx'))
const Tds = lazy(() => import('./Tds.jsx'))
const Controls = lazy(() => import('./Controls.jsx'))
const CONTROL_VIEWS = ['assets', 'budgets', 'costcentres', 'recurring', 'quality']

export const DIRTY = { value: false }
export function useBooks() {
  const { eid } = useParams()
  const { db } = useDb(); const today = useToday()
  const st = db.books.settings[eid]
  let fyId = null; try { fyId = sessionStorage.getItem(`caos.fy.${eid}`) } catch { /* ignore */ }
  const fy = st?.fys.find((f) => f.id === fyId) || st?.fys.find((f) => today >= f.start && today <= f.end) || st?.fys.at(-1)
  const asOf = fy && today > fy.end ? fy.end : today
  return { eid, st, fy, asOf, books: db.books, db, today }
}

function Dashboard() {
  const { eid, fy, asOf, db, st } = useBooks(); const nav = useNavigate()
  const d = useMemo(() => {
    const tb = L.trialBalance(db.books, eid, { to: asOf })
    const pl = L.profitAndLoss(db.books, eid, { from: fy.start, to: asOf })
    const bs = L.balanceSheet(db.books, eid, { to: asOf })
    const series = L.monthlySeries(db.books, eid, fy).filter((m) => m.key <= asOf.slice(0, 7))
    const drafts = db.books.journals.filter((j) => j.entityId === eid && j.status !== 'posted')
    const banks = L.accountsOf(db.books, eid).filter((a) => a.group === 'bank_accounts')
    const recs = banks.filter((b) => bankState(db.books, b.id).statement.startDate).map((b) => reconciliation(db.books, eid, b.id, addDays(asOf, -1)))
    const rec = L.aging(db.books, eid, { asOf, kind: 'receivable' }), pay = L.aging(db.books, eid, { asOf, kind: 'payable' })
    const prevMonth = monthKey(addMonths(monthStart(asOf), -1))
    const r2b = reconcile2b(db.books, eid, prevMonth)
    const anomalies = detectAnomalies(db.books, eid, { from: fy.start, to: asOf })
    return { tb, pl, bs, series, drafts, recs, rec, pay, r2b, prevMonth, anomalies }
  }, [db, eid, fy, asOf])
  return (
    <div className="bento">
      <div className="s4"><Tile title="Unposted vouchers" onClick={() => nav(`/accounting/${eid}/daybook?status=submitted`)}><div className="big">{d.drafts.length}</div><div className="row gap-s mt-s">{['draft', 'submitted', 'approved'].map((s) => <Chip key={s} tone={L.JSTATUS[s].tone}>{d.drafts.filter((j) => j.status === s).length} {s}</Chip>)}</div><div className="tiny faint mt-s">Maker-checker: {st.makerChecker ? 'on' : 'off'} — makers cannot approve their own entries</div></Tile></div>
      <div className="s4"><Tile title="Bank reconciliation" onClick={() => nav(`/accounting/${eid}/banking`)}>{d.recs.length ? d.recs.map((r) => <div key={r.account.id} className="col gap-s"><div className="row sb small"><b className="ellipsis">{r.account.name}</b><Chip tone={r.unmatchedStmt.length + r.unmatchedBook.length ? 'warn' : 'ok'} dot>{r.unmatchedStmt.length + r.unmatchedBook.length} unreconciled</Chip></div><div className="row sb small"><span className="muted">Books</span><b className="num">{inrP(r.bookBalance)}</b></div><div className="row sb small"><span className="muted">Statement</span><b className="num">{inrP(r.stmtBalance)}</b></div></div>) : <div className="small muted">No statement imported yet</div>}</Tile></div>
      <div className="s4"><Tile title={`GST exceptions — ${fmtMonthShort(d.prevMonth)}`} onClick={() => nav(`/accounting/${eid}/gst`)}>{d.r2b.available ? <><div className="big">{d.r2b.summary.exceptions}</div><div className="small muted">2B mismatches · ITC at risk {inrP(d.r2b.summary.atRisk)}</div></> : <div className="small muted">GSTR-2B not imported for {fmtMonthShort(d.prevMonth)}</div>}</Tile></div>
      <div className="s8"><Tile title={`Sales vs expenses — ${fy.label}`} action={<Updated extra={`as of ${fmtDate(asOf)}`} />}>
        <Columns data={d.series.map((m) => ({ label: fmtMonthShort(m.key).split(' ')[0], value: m.sales / 100 }))} format={inrShort} height={130} />
        <div className="row sb small mt-s"><span className="muted">Expenses trend</span><Sparkline data={d.series.map((m) => m.expenses)} width={160} height={28} tone="warn" /><span className="muted">Cash & bank</span><Sparkline data={d.series.map((m) => m.cash)} width={160} height={28} tone="info" /></div>
      </Tile></div>
      <div className="s4"><Tile title="Statements (live)">
        <div className="row sb small"><span>Trial balance</span>{d.tb.balanced ? <Chip tone="ok" dot>Tallied {inrShort(d.tb.totals.debit / 100)}</Chip> : <Chip tone="bad" dot>Difference</Chip>}</div>
        <div className="row sb small mt-s"><span>Revenue (YTD)</span><b className="num">{inrShort(d.pl.revenue / 100)}</b></div>
        <div className="row sb small"><span>Net profit (YTD)</span><b className="num" style={{ color: d.pl.profit < 0 ? 'var(--bad)' : 'var(--ok)' }}>{inrShort(d.pl.profit / 100)}</b></div>
        <div className="row sb small"><span>Balance sheet total</span><b className="num">{inrShort(d.bs.totalAssets / 100)}</b></div>
        <div className="row sb small"><span>BS check</span>{d.bs.balanced ? <Chip tone="ok" dot>Assets = Liabilities</Chip> : <Chip tone="bad">Diff {inrP(d.bs.difference)}</Chip>}</div>
        <div className="row mt"><Button size="sm" onClick={() => nav(`/accounting/${eid}/reports?r=tb`)}>TB</Button><Button size="sm" onClick={() => nav(`/accounting/${eid}/reports?r=pnl`)}>P&L</Button><Button size="sm" onClick={() => nav(`/accounting/${eid}/reports?r=bs`)}>Balance sheet</Button></div>
      </Tile></div>
      <div className="s6"><Tile title="Receivables ageing" onClick={() => nav(`/accounting/${eid}/reports?r=aging`)}><div className="big">{inrShort(d.rec.total / 100)}</div><div className="mt-s"><StackBar parts={d.rec.buckets.map((b, i) => ({ label: b, value: d.rec.totals[i], tone: ['ok', 'info', 'warn', 'risk', 'bad'][i] }))} /></div><div className="row sb tiny faint mt-s">{d.rec.buckets.map((b, i) => <span key={b}>{b}: {inrShort(d.rec.totals[i] / 100)}</span>)}</div></Tile></div>
      <div className="s6"><Tile title="Payables ageing"><div className="big">{inrShort(d.pay.total / 100)}</div><div className="mt-s"><StackBar parts={d.pay.buckets.map((b, i) => ({ label: b, value: d.pay.totals[i], tone: ['ok', 'info', 'warn', 'risk', 'bad'][i] }))} /></div><div className="row sb tiny faint mt-s">{d.pay.buckets.map((b, i) => <span key={b}>{b}: {inrShort(d.pay.totals[i] / 100)}</span>)}</div></Tile></div>
      <div className="s12"><Tile title={`Anomalies to review before sign-off · ${d.anomalies.length}`}><AnomalyAndReview items={d.anomalies} /></Tile></div>
    </div>
  )
}
function AnomalyAndReview({ items }) {
  const [a, setA] = useState(null)
  return <><AnomalyList items={items} max={8} onOpen={(x) => x.journalIds?.length && setA(x)} />{a && <VoucherReview anomaly={a} onClose={() => setA(null)} />}</>
}

export default function Books() {
  const { eid, st, fy, db, today } = useBooks()
  const { user } = useSession(); const nav = useNavigate(); const loc = useLocation()
  if (!st) return <Empty title="Books not found" />
  if (!canSeeEntity(db, user, eid)) return <Empty title="You don’t have access to these books">Entity isolation: books are visible only to the client’s engagement team.</Empty>
  const entity = entityOf(db, eid)
  const options = [...db.entities.filter((e) => e.booksEnabled && canSeeEntity(db, user, e.id)), ...(can(user, 'accounting.firm_books') ? [db.firmEntity] : [])]
  const switchEntity = (id) => { if (DIRTY.value && !confirm('You have an unsaved voucher. Switch client anyway? The draft stays saved on this device.')) return; DIRTY.value = false; nav(`/accounting/${id}`) }
  const switchFy = (id) => { try { sessionStorage.setItem(`caos.fy.${eid}`, id) } catch { /* ignore */ } nav(0) }
  const tabs = [['', 'Dashboard'], ['voucher', 'New voucher'], ['sales', 'Sales'], ['purchases', 'Purchases'], ...(st.inventory ? [['inventory', 'Inventory']] : []), ['daybook', 'Day book'], ['ledgers', 'Ledgers'], ['banking', 'Banking'], ['gst', 'GST'], ['tds', 'TDS'], ['assets', 'Assets & controls'], ['quality', 'Quality check'], ['reports', 'Reports'], ['close', 'Close & masters']]
  return (
    <>
      <div className="ctx-bar">
        <BookOpen size={18} style={{ color: 'var(--accent)' }} />
        <span className="small muted">Books of</span>
        <select className="select" style={{ width: 'auto', fontWeight: 650 }} value={eid} onChange={(e) => switchEntity(e.target.value)} aria-label="Client books">{options.map((e) => <option key={e.id} value={e.id}>{e.id === db.firm.entityId ? `${e.legalName} — firm’s own books` : e.tradeName}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={fy.id} onChange={(e) => switchFy(e.target.value)} aria-label="Financial year">{st.fys.map((f) => <option key={f.id} value={f.id}>{f.label}{f.status === 'closed' ? ' (closed)' : ''}</option>)}</select>
        {st.lockedUpTo && <Chip tone="neutral"><Lock size={12} />Locked to {fmtDate(st.lockedUpTo)}</Chip>}
        {st.inventory && <Chip tone="info">Inventory</Chip>}
        <span className="grow" />
        <span className="tiny faint desktop-only"><Kbd>F4</Kbd> contra <Kbd>F5</Kbd> payment <Kbd>F6</Kbd> receipt <Kbd>F7</Kbd> journal <Kbd>F8</Kbd> sales <Kbd>F9</Kbd> purchase</span>
        {can(user, 'accounting.create') && <Button size="sm" variant="primary" icon={Plus} onClick={() => nav(`/accounting/${eid}/voucher?type=payment`)}>Voucher</Button>}
      </div>
      <div className="tabs">{tabs.map(([p, l]) => <NavLink key={p} to={`/accounting/${eid}${p ? `/${p}` : ''}`} end className={({ isActive }) => (isActive || (p === 'assets' && CONTROL_VIEWS.slice(0, 4).some((v) => loc.pathname.endsWith(`/${v}`))) ? 'active' : '')}>{l}</NavLink>)}</div>
      {entity?.id === db.firm.entityId && <div className="row small mb" style={{ color: 'var(--info)' }}><AlertTriangle size={14} />These are the firm’s own books — client invoices and receipts post here automatically from Billing. Client books are separate entities.</div>}
      <Suspense fallback={<div className="empty">Loading…</div>}>
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="voucher" element={<VoucherEntry />} />
          <Route path="daybook" element={<DayBook />} />
          <Route path="ledgers" element={<Ledgers />} />
          <Route path="banking" element={<Banking />} />
          <Route path="gst" element={<GstView />} />
          <Route path="reports" element={<Statements />} />
          <Route path="close" element={<Close />} />
          <Route path="sales" element={<Sales />} />
          <Route path="purchases" element={<Purchases />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="tds" element={<Tds />} />
          {CONTROL_VIEWS.map((v) => <Route key={v} path={v} element={<Controls />} />)}
        </Routes>
      </Suspense>
      <div className="tiny faint mt">FY {fy.label} · {fy.status === 'closed' ? 'closed' : 'open'} · {db.books.journals.filter((j) => j.entityId === eid && j.status === 'posted').length} posted vouchers · last posting by {userName(db, [...db.books.journals].filter((j) => j.entityId === eid && j.postedBy).sort((a, b) => (b.postedAt || 0) - (a.postedAt || 0))[0]?.postedBy)} · as of {fmtDate(today)}</div>
    </>
  )
}
export { fyOf }
