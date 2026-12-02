import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, Printer, CheckCircle2, AlertTriangle } from 'lucide-react'
import { Tile, Chip, Button, Seg } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { amtP, inrP } from '../../lib/format.js'
import { fmtDate, prevFy } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'
import { markGuide } from '../../app/DemoGuide.jsx'

const amt = (p) => (p < 0 ? `(${amtP(-p)})` : amtP(p))
export default function Statements() {
  const { eid, fy, asOf, books, st } = useBooks()
  const [sp, setSp] = useSearchParams()
  const r = sp.get('r') || 'tb'
  const [to, setTo] = useState(asOf)
  const [detail, setDetail] = useState(true)
  useEffect(() => { markGuide('reports') }, [])
  const pfy = st.fys.find((f) => f.id === prevFy(fy).id)
  const data = useMemo(() => {
    if (r === 'tb') return L.trialBalance(books, eid, { from: fy.start, to })
    if (r === 'pnl') return { cur: L.profitAndLoss(books, eid, { from: fy.start, to }), prev: pfy ? L.profitAndLoss(books, eid, { from: pfy.start, to: pfy.end }) : null }
    if (r === 'bs') return { cur: L.balanceSheet(books, eid, { to }), prev: pfy ? L.balanceSheet(books, eid, { to: pfy.end }) : null }
    if (r === 'cf') return L.cashFlow(books, eid, { from: fy.start, to })
    return { rec: L.aging(books, eid, { asOf: to, kind: 'receivable' }), pay: L.aging(books, eid, { asOf: to, kind: 'payable' }) }
  }, [books, eid, fy, to, r, pfy])
  const title = { tb: 'Trial balance', pnl: 'Statement of profit and loss', bs: 'Balance sheet', cf: 'Cash flow (direct method)', aging: 'Receivables & payables ageing' }[r]
  const exportCsv = () => {
    let rows = []
    if (r === 'tb') rows = [['Ledger', 'Group', 'Opening', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr'], ...data.rows.map((x) => [x.acc.name, L.GROUPS[x.acc.group].label, (x.opening / 100).toFixed(2), (x.dr / 100).toFixed(2), (x.cr / 100).toFixed(2), (x.debit / 100).toFixed(2), (x.credit / 100).toFixed(2)])]
    if (r === 'pnl') rows = [['Section', 'Ledger', 'Current', 'Previous'], ...data.cur.sections.flatMap((s) => [[s.label, '', (s.amount / 100).toFixed(2), data.prev ? (data.prev.sections.find((p) => p.key === s.key).amount / 100).toFixed(2) : ''], ...s.accounts.map((a) => ['', a.acc.name, (a.amount / 100).toFixed(2), ''])]), ['Profit before tax', '', (data.cur.profit / 100).toFixed(2), data.prev ? (data.prev.profit / 100).toFixed(2) : '']]
    if (r === 'bs') rows = [['Side', 'Section', 'Group', 'Amount'], ...[['Equity & liabilities', data.cur.liabilities], ['Assets', data.cur.assets]].flatMap(([side, secs]) => secs.flatMap((s) => s.groups.map((g) => [side, s.label, g.label, (g.amount / 100).toFixed(2)])))]
    if (r === 'cf') rows = [['Activity', 'Line', 'Amount'], ...['operating', 'investing', 'financing'].flatMap((k) => Object.entries(data.lines[k]).map(([l, v]) => [k, l, (v / 100).toFixed(2)]))]
    download(`${r}-${eid}-${to}.csv`, toCsv(rows))
  }
  return (
    <Tile>
      <div className="row wrap mb">
        <Seg value={r} onChange={(v) => setSp({ r: v })} options={[['tb', 'Trial balance'], ['pnl', 'P&L'], ['bs', 'Balance sheet'], ['cf', 'Cash flow'], ['aging', 'Ageing']]} />
        <span className="small muted">as of</span><input type="date" className="input" style={{ width: 150 }} value={to} min={fy.start} max={fy.end} onChange={(e) => setTo(e.target.value)} />
        <label className="row small"><input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} />Ledger detail</label>
        <span className="grow" /><Button size="sm" icon={Download} onClick={exportCsv}>CSV</Button><Button size="sm" icon={Printer} onClick={() => window.print()}>Print</Button>
      </div>
      <div className="center mb"><b style={{ fontSize: 16 }}>{st.name}</b><div className="small muted">{title} · {r === 'bs' ? `as at ${fmtDate(to)}` : `${fmtDate(fy.start)} to ${fmtDate(to)}`} · amounts in ₹</div></div>
      {r === 'tb' && (
        <>
          <div className="center mb">{data.balanced ? <Chip tone="ok" dot><CheckCircle2 size={12} />Debits equal credits</Chip> : <Chip tone="bad">Out of balance</Chip>}</div>
          <table className="table dense report"><thead><tr><th>Ledger</th><th className="amt">Opening</th><th className="amt">Debit</th><th className="amt">Credit</th><th className="amt">Closing Dr</th><th className="amt">Closing Cr</th></tr></thead>
            <tbody>{data.rows.map((x) => <tr key={x.acc.id}><td className="small">{x.acc.name}<span className="tiny faint"> · {L.GROUPS[x.acc.group].label}</span></td><td className="amt">{x.opening ? amt(x.opening) : ''}</td><td className="amt">{x.dr ? amtP(x.dr) : ''}</td><td className="amt">{x.cr ? amtP(x.cr) : ''}</td><td className="amt">{x.debit ? amtP(x.debit) : ''}</td><td className="amt">{x.credit ? amtP(x.credit) : ''}</td></tr>)}
              <tr className="total"><td>Total</td><td /><td className="amt">{amtP(data.totals.dr)}</td><td className="amt">{amtP(data.totals.cr)}</td><td className="amt">{amtP(data.totals.debit)}</td><td className="amt">{amtP(data.totals.credit)}</td></tr></tbody></table>
        </>
      )}
      {r === 'pnl' && (
        <table className="table dense report"><thead><tr><th>Particulars</th><th className="amt">{fy.label} (to {fmtDate(to)})</th><th className="amt">{pfy ? pfy.label : 'Previous'}</th></tr></thead>
          <tbody>{data.cur.sections.map((s, i) => [
            i === 2 && <tr key="ti" className="total"><td>Total income</td><td className="amt">{amtP(data.cur.totalIncome)}</td><td className="amt">{data.prev ? amtP(data.prev.totalIncome) : ''}</td></tr>,
            i === 2 && <tr key="exph" className="grp"><td colSpan={3}>Expenses</td></tr>,
            <tr key={s.key} className={s.kind === 'income' ? 'grp' : 'lvl1'}><td>{s.label}</td><td className="amt">{amt(s.amount)}</td><td className="amt">{data.prev ? amt(data.prev.sections.find((p) => p.key === s.key).amount) : ''}</td></tr>,
            ...(detail ? s.accounts.map((a) => <tr key={`${s.key}-${a.acc.id}`} className="lvl2"><td>{a.acc.name}</td><td className="amt">{amt(a.amount)}</td><td /></tr>) : []),
          ])}
            <tr className="total"><td>Total expenses</td><td className="amt">{amtP(data.cur.totalExpenses)}</td><td className="amt">{data.prev ? amtP(data.prev.totalExpenses) : ''}</td></tr>
            <tr className="total"><td>Profit / (loss) before tax</td><td className="amt" style={{ color: data.cur.profit < 0 ? 'var(--bad)' : 'var(--ok)' }}>{amt(data.cur.profit)}</td><td className="amt">{data.prev ? amt(data.prev.profit) : ''}</td></tr>
            {st.inventory && <tr className="lvl2"><td>Opening stock {amtP(data.cur.openingStock)} · closing stock {amtP(data.cur.closingStock)} (weighted average from inventory)</td><td colSpan={2} /></tr>}
          </tbody></table>
      )}
      {r === 'bs' && (
        <>
          <div className="center mb">{data.cur.balanced ? <Chip tone="ok" dot><CheckCircle2 size={12} />Assets equal equity + liabilities</Chip> : <Chip tone="bad"><AlertTriangle size={12} />Difference {inrP(data.cur.difference)}</Chip>}</div>
          <table className="table dense report"><thead><tr><th>Particulars</th><th className="amt">As at {fmtDate(to)}</th><th className="amt">{pfy ? `As at ${fmtDate(pfy.end)}` : ''}</th></tr></thead>
            <tbody>{[['EQUITY AND LIABILITIES', data.cur.liabilities, data.prev?.liabilities, data.cur.totalLiabilities, data.prev?.totalLiabilities], ['ASSETS', data.cur.assets, data.prev?.assets, data.cur.totalAssets, data.prev?.totalAssets]].map(([head, secs, prevSecs, tot, ptot]) => [
              <tr key={head} className="grp"><td colSpan={3}>{head}</td></tr>,
              ...secs.flatMap((s) => [<tr key={s.key} className="lvl1"><td><b>{s.label}</b></td><td className="amt"><b>{amt(s.amount)}</b></td><td className="amt">{prevSecs ? amt(prevSecs.find((p) => p.key === s.key)?.amount || 0) : ''}</td></tr>,
                ...s.groups.map((g) => <tr key={`${s.key}-${g.group}`} className="lvl2"><td>{g.label}{detail && g.accounts.length > 0 && <div className="tiny faint">{g.accounts.slice(0, 4).map((a) => a.acc.name).join(', ')}{g.accounts.length > 4 ? ` +${g.accounts.length - 4}` : ''}</div>}</td><td className="amt">{amt(g.amount)}</td><td /></tr>)]),
              <tr key={`${head}-t`} className="total"><td>Total</td><td className="amt">{amtP(tot)}</td><td className="amt">{ptot != null ? amtP(ptot) : ''}</td></tr>,
            ])}</tbody></table>
        </>
      )}
      {r === 'cf' && (
        <>
          <div className="center mb">{data.reconciles ? <Chip tone="ok" dot>Opening + net flow = closing cash</Chip> : <Chip tone="bad">Does not reconcile</Chip>}</div>
          <table className="table dense report"><tbody>
            <tr><td>Opening cash & bank</td><td className="amt">{amt(data.opening)}</td></tr>
            {['operating', 'investing', 'financing'].map((k) => [<tr key={k} className="grp"><td style={{ textTransform: 'capitalize' }}>{k} activities</td><td className="amt">{amt(data[k])}</td></tr>, ...(detail ? Object.entries(data.lines[k]).map(([l, v]) => <tr key={k + l} className="lvl1"><td>{l}</td><td className="amt">{amt(v)}</td></tr>) : [])])}
            <tr className="total"><td>Net change</td><td className="amt">{amt(data.net)}</td></tr>
            <tr className="total"><td>Closing cash & bank</td><td className="amt">{amt(data.closing)}</td></tr>
          </tbody></table>
        </>
      )}
      {r === 'aging' && (
        <div className="grid g2">{[['Receivables', data.rec], ['Payables', data.pay]].map(([t, a]) => (
          <div key={t}><b className="small">{t} — total {inrP(a.total)}</b>
            <table className="table dense mt-s"><thead><tr><th>Party</th>{a.buckets.map((b) => <th key={b} className="amt">{b}</th>)}</tr></thead><tbody>{a.rows.map((x) => <tr key={x.acc.id}><td className="small">{x.acc.name}</td>{x.buckets.map((v, i) => <td key={i} className="amt" style={{ color: i >= 3 && v ? 'var(--bad)' : undefined }}>{v ? amtP(v) : ''}</td>)}</tr>)}<tr className="total"><td>Total</td>{a.totals.map((v, i) => <td key={i} className="amt">{amtP(v)}</td>)}</tr></tbody></table>
          </div>))}</div>
      )}
      <p className="tiny faint mt">Generated from posted journals only (drafts excluded). Presentation follows a simplified Schedule III layout — apply the firm’s approved accounting policies before issuing.</p>
    </Tile>
  )
}
