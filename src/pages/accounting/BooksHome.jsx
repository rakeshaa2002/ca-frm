// Home of one client's books: what needs attention, then the main figures.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Tile, Chip, Button, Updated } from '../../components/ui.jsx'
import { Sparkline, StackBar, Columns } from '../../components/viz.jsx'
import { AnomalyList } from '../../components/work.jsx'
import * as L from '../../domain/ledger.js'
import * as E from '../../domain/erp.js'
import * as F from '../../domain/finance.js'
import * as S from '../../domain/stockdocs.js'
import { DOC_KINDS, dueRuns, settlement } from '../../domain/trade.js'
import { openBills } from '../../domain/retail.js'
import { notBilledValue } from '../../domain/stock.js'
import { reconciliation, bankState } from '../../domain/bankrec.js'
import { reconcile2b } from '../../domain/gst2b.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fmtMonthShort, monthKey, addMonths, monthStart, fmtDate, addDays } from '../../lib/dates.js'
import { Stat } from './kit.jsx'
import { useBooks } from './useBooks.js'
import VoucherReview from './VoucherReview.jsx'

const TONES = ['ok', 'info', 'warn', 'risk', 'bad']

// Counts of work waiting in these books. Each one opens the list it counts.
function waiting(books, eid, today, inventory) {
  const map = E.taken(books, eid)
  const docs = (books.docs || []).filter((d) => d.entityId === eid)
  const stock = (books.stockDocs || []).filter((d) => d.entityId === eid)
  const open = (kind) => docs.filter((d) => d.kind === kind && DOC_KINDS[kind].ready.includes(d.status) && E.openLines(d, map).some((l) => l.open > 0)).length
  const late = (kind) => stock.filter((s) => s.kind === kind && S.stockStage(books, s, today, map).key === 'late').length
  const sales = settlement(books, eid, { asOf: today, kind: 'sales' })
  return [
    [books.journals.filter((j) => j.entityId === eid && j.status === 'submitted').length, 'Vouchers to approve', 'daybook?status=submitted'],
    [stock.filter((s) => s.status === 'submitted').length, 'Stock documents to approve', `${S.STOCK_KINDS[stock.find((s) => s.status === 'submitted')?.kind || 'adjust'].route}?tab=submitted`],
    [docs.filter((d) => d.kind === 'preq' && d.status === 'submitted').length, 'Requisitions to approve', 'requisitions?tab=open'],
    [(books.paymentRuns || []).filter((r) => r.entityId === eid && r.status === 'submitted').length, 'Payments to approve', 'online-payments'],
    [(books.milestones || []).filter((m) => m.entityId === eid).flatMap((m) => m.steps).filter((s) => ['done', 'certified'].includes(F.milestoneStage(books, s).key)).length, 'Milestones to act on', 'milestones?v=due'],
    [sales.docs.filter((d) => d.status === 'overdue').length, 'Overdue invoices', 'sales?tab=overdue'],
    [F.paymentDues(books, eid, today).filter((d) => d.payBy <= addDays(today, 7)).length, 'Supplier bills due in 7 days', 'payment-dues'],
    [(books.pdcs || []).filter((p) => p.entityId === eid && p.dir === 'in' && ['due', 'stale'].includes(F.pdcStage(books, p, today).key)).length, 'Cheques to bank or replace', 'pdc-received'],
    [(books.pdcs || []).filter((p) => p.entityId === eid && p.dir === 'out' && ['due', 'stale'].includes(F.pdcStage(books, p, today).key)).length, 'Issued cheques due', 'pdc-issued'],
    [F.autoReversals(books, eid, today).filter((r) => r.due).length, 'Journals to reverse', 'reversal-journals'],
    [F.rule37Rows(books, eid, today).length, 'Bills for the 180-day GST check', 'itc-reversals'],
    [docs.filter((d) => ['recurring', 'recurring_jv'].includes(d.kind)).reduce((n, d) => n + dueRuns(d, today).filter((x) => !d.runs.some((r) => r.date === x)).length, 0), 'Recurring entries due', docs.some((d) => d.kind === 'recurring' && dueRuns(d, today).length) ? 'recurring-invoices' : 'recurring'],
    ...(inventory ? [
      [open('dispatch'), 'Dispatched, not invoiced', 'cut-off'],
      [open('grn'), 'Received, not billed', 'cut-off'],
      [new Set(openBills(books, eid).filter((b) => b.date < today).map((b) => b.date)).size, 'Counter days to close', 'pos-bills'],
      [late('rdc'), 'Returnable goods overdue', 'returnable-challans?tab=out'],
      [late('jw_out'), 'Job work past its time limit', 'jobwork-status'],
      [stock.filter((s) => s.kind === 'floor_request' && s.status === 'posted' && S.stockStage(books, s, today, map).key !== 'done').length, 'Floor requests waiting', 'floor-requests?tab=out'],
    ] : []),
  ].filter(([n]) => n > 0)
}

export default function BooksHome() {
  const { eid, fy, asOf, books, db, st, today } = useBooks(); const nav = useNavigate()
  const go = (to) => nav(`/accounting/${eid}/${to}`)
  const [review, setReview] = useState(null); const [all, setAll] = useState(false)
  const todo = useMemo(() => waiting(books, eid, today, st.inventory), [books, eid, today, st.inventory])
  const d = useMemo(() => {
    const banks = L.accountsOf(books, eid).filter((a) => a.group === 'bank_accounts')
    const prevMonth = monthKey(addMonths(monthStart(asOf), -1))
    return {
      tb: L.trialBalance(books, eid, { to: asOf }), pl: L.profitAndLoss(books, eid, { from: fy.start, to: asOf }), bs: L.balanceSheet(books, eid, { to: asOf }),
      series: L.monthlySeries(books, eid, fy).filter((m) => m.key <= asOf.slice(0, 7)),
      recs: banks.filter((b) => bankState(books, b.id).statement.startDate).map((b) => reconciliation(books, eid, b.id, addDays(asOf, -1))),
      rec: L.aging(books, eid, { asOf, kind: 'receivable' }), pay: L.aging(books, eid, { asOf, kind: 'payable' }),
      prevMonth, r2b: reconcile2b(books, eid, prevMonth), anomalies: detectAnomalies(books, eid, { from: fy.start, to: asOf }), notBilled: st.inventory ? notBilledValue(books, eid, asOf) : 0,
    }
  }, [books, eid, fy, asOf, st.inventory])
  const ageing = (title, a) => <Tile title={title} onClick={() => go('reports?r=aging')}><div className="big">{inrShort(a.total / 100)}</div><div className="mt-s"><StackBar parts={a.buckets.map((b, i) => ({ label: b, value: a.totals[i], tone: TONES[i] }))} /></div><div className="row wrap sb tiny faint mt-s">{a.buckets.map((b, i) => <span key={b}>{b}: {inrShort(a.totals[i] / 100)}</span>)}</div></Tile>
  const shown = all ? todo : todo.slice(0, 6)
  return (
    <>
      {todo.length > 0 && <>
        <div className="row sb mb-s"><b className="small">Needs attention</b>{todo.length > 6 && <button type="button" className="bk-link small" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${todo.length}`}</button>}</div>
        <div className="bk-stats">{shown.map(([n, label, to]) => <Stat key={label} label={label} value={n} onClick={() => go(to)} />)}</div>
      </>}
      <div className="bento">
        <div className="s4"><Tile title="Statements" action={<Updated />}>
          <div className="row sb small"><span>Trial balance</span>{d.tb.balanced ? <Chip tone="ok" dot>Tallied</Chip> : <Chip tone="bad" dot>Difference</Chip>}</div>
          <div className="row sb small mt-s"><span>Balance sheet</span>{d.bs.balanced ? <Chip tone="ok" dot>Balanced</Chip> : <Chip tone="bad">Difference {inrP(d.bs.difference)}</Chip>}</div>
          <div className="row sb small mt-s"><span>Sales this year</span><b className="num">{inrShort(d.pl.revenue / 100)}</b></div>
          <div className="row sb small"><span>Net profit this year</span><b className="num" style={{ color: d.pl.profit < 0 ? 'var(--bad)' : 'var(--ok)' }}>{inrShort(d.pl.profit / 100)}</b></div>
          {st.inventory && <div className="row sb small"><span>Closing stock</span><b className="num">{inrShort(d.pl.closingStock / 100)}</b></div>}
          <div className="row mt"><Button size="sm" onClick={() => go('reports?r=tb')}>Trial balance</Button><Button size="sm" onClick={() => go('reports?r=pnl')}>P&L</Button><Button size="sm" onClick={() => go('reports?r=bs')}>Balance sheet</Button></div>
        </Tile></div>
        <div className="s8"><Tile title={`Sales by month, ${fy.label}`} action={<Updated extra={`as of ${fmtDate(asOf)}`} />}>
          <Columns data={d.series.map((m) => ({ label: fmtMonthShort(m.key).split(' ')[0], value: m.sales / 100 }))} format={inrShort} height={120} />
          <div className="row wrap sb small mt-s"><span className="muted">Expenses</span><Sparkline data={d.series.map((m) => m.expenses)} width={150} height={26} tone="warn" /><span className="muted">Cash and bank</span><Sparkline data={d.series.map((m) => m.cash)} width={150} height={26} tone="info" /></div>
        </Tile></div>
        <div className="s6">{ageing('To receive, by age of bill', d.rec)}</div>
        <div className="s6">{ageing('To pay, by age of bill', d.pay)}</div>
        <div className="s6"><Tile title="Bank reconciliation" onClick={() => go('banking')}>{d.recs.length ? d.recs.map((r) => <div key={r.account.id} className="col gap-s"><div className="row sb small"><b className="ellipsis">{r.account.name}</b><Chip tone={r.unmatchedStmt.length + r.unmatchedBook.length ? 'warn' : 'ok'} dot>{r.unmatchedStmt.length + r.unmatchedBook.length} to match</Chip></div><div className="row sb small"><span className="muted">Books {inrP(r.bookBalance)}</span><span className="muted">Statement {inrP(r.stmtBalance)}</span></div></div>) : <div className="small muted">No bank statement imported yet</div>}</Tile></div>
        <div className="s6"><Tile title={`GSTR-2B match, ${fmtMonthShort(d.prevMonth)}`} onClick={() => go('gst')}>{d.r2b.available ? <div className="row sb small"><span><b>{d.r2b.summary.exceptions}</b> differences</span><span className="muted">Credit at risk {inrP(d.r2b.summary.atRisk)}</span></div> : <div className="small muted">GSTR-2B is not imported for {fmtMonthShort(d.prevMonth)}</div>}</Tile></div>
        {d.anomalies.length > 0 && <div className="s12"><Tile title={`Check before sign-off (${d.anomalies.length})`}><AnomalyList items={d.anomalies} max={6} onOpen={(x) => x.journalIds?.length && setReview(x)} /></Tile></div>}
      </div>
      {review && <VoucherReview anomaly={review} onClose={() => setReview(null)} />}
      <p className="tiny faint mt">{db.books.journals.filter((j) => j.entityId === eid && j.status === 'posted').length} posted vouchers. Drafts are not included in any figure.</p>
    </>
  )
}
