import { useMemo, useState } from 'react'
import { Download, Info } from 'lucide-react'
import { Tile, Chip, Button, Empty } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { reconcile2b, R2B } from '../../domain/gst2b.js'
import { amtP, inrP } from '../../lib/format.js'
import { fmtMonth, fyMonths, monthEnd, fmtShort } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'

export default function GstView() {
  const { eid, fy, books, asOf } = useBooks()
  const months = fyMonths(fy).filter((m) => `${m}-01` <= asOf)
  const default2b = Object.keys(books.gst2b?.[eid] || {}).sort().pop()
  const [month, setMonth] = useState(default2b && months.includes(default2b) ? default2b : months.at(-2) || months.at(-1))
  const from = `${month}-01`, to = monthEnd(from)
  const sum = useMemo(() => L.gstSummary(books, eid, { from, to }), [books, eid, from, to])
  const rec = useMemo(() => reconcile2b(books, eid, month), [books, eid, month])
  const sales = useMemo(() => L.registers(books, eid, { from, to, kind: 'sales' }), [books, eid, from, to])
  const purch = useMemo(() => L.registers(books, eid, { from, to, kind: 'purchase' }), [books, eid, from, to])
  const exp = (rows, name) => download(`${name}-${month}.csv`, toCsv([['Date', 'Number', 'Party', 'GSTIN', 'Invoice', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'], ...rows.map((r) => [r.date, r.number, r.party, r.gstin, r.invoiceNo, ...[r.taxable, r.cgst, r.sgst, r.igst, r.total].map((x) => (x / 100).toFixed(2))])]))
  const heads = ['igst', 'cgst', 'sgst']
  return (
    <div className="col gap-l">
      <div className="row wrap"><select className="select" style={{ width: 'auto' }} value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}</select><span className="small muted grow">Working data for GSTR-1 / GSTR-3B. Filing happens on the GST portal — the ARN is recorded on the task.</span></div>
      <div className="grid g2">
        <Tile title={`GSTR-3B working — ${fmtMonth(month)}`}>
          <table className="table dense"><thead><tr><th>Head</th><th className="amt">Output + RCM</th><th className="amt">ITC (books)</th></tr></thead>
            <tbody>{heads.map((h) => <tr key={h}><td className="small">{h.toUpperCase()}</td><td className="amt">{amtP(sum.liability[h])}</td><td className="amt">{amtP(sum.input[h])}</td></tr>)}
              <tr className="total"><td>Total</td><td className="amt">{amtP(sum.totalOut)}</td><td className="amt">{amtP(sum.totalIn)}</td></tr></tbody></table>
          <div className="row sb mt"><span className="small muted">Net cash payable (simplified set-off)</span><b className="num">{inrP(sum.netPayable)}</b></div>
          {sum.carryForward > 0 && <div className="row sb small"><span className="muted">ITC carried forward</span><b className="num">{inrP(sum.carryForward)}</b></div>}
          <div className="row sb small"><span className="muted">Taxable outward supplies</span><b className="num">{inrP(sum.taxableSales)}</b></div>
          <p className="tiny faint mt-s"><Info size={11} /> Set-off order and eligibility must be confirmed on the portal; RCM is paid in cash.</p>
        </Tile>
        <Tile title={`GSTR-2B reconciliation — ${fmtMonth(month)}`} action={rec.available && <Chip tone={rec.summary.exceptions ? 'warn' : 'ok'} dot>{rec.summary.matched} matched · {rec.summary.exceptions} exceptions</Chip>}>
          {!rec.available ? <Empty title="2B not imported for this month">In production, 2B is downloaded through an authorised GSP or uploaded as JSON.</Empty> : (
            <>
              <div className="grid g3 mb" style={{ gap: 8 }}><div className="kpi"><span className="l">ITC in books</span><span className="v" style={{ fontSize: 16 }}>{inrP(rec.summary.itcBooks)}</span></div><div className="kpi"><span className="l">ITC in 2B</span><span className="v" style={{ fontSize: 16 }}>{inrP(rec.summary.itc2b)}</span></div><div className="kpi"><span className="l">ITC at risk</span><span className="v" style={{ fontSize: 16, color: rec.summary.atRisk ? 'var(--bad)' : undefined }}>{inrP(rec.summary.atRisk)}</span></div></div>
              <table className="table dense"><thead><tr><th>Supplier</th><th>Invoice</th><th className="amt">Tax (books)</th><th className="amt">Tax (2B)</th><th>Status</th></tr></thead>
                <tbody>{rec.rows.map((r, i) => <tr key={i}><td className="small">{r.book?.party || r.twob?.supplier}<div className="tiny faint">{r.book?.gstin || r.twob?.gstin}</div></td><td className="small mono">{r.book?.invoiceNo || r.twob?.invoiceNo}</td><td className="amt">{r.book ? amtP(r.book.cgst + r.book.sgst + r.book.igst) : '—'}</td><td className="amt">{r.twob ? amtP(r.twob.cgst + r.twob.sgst + r.twob.igst) : '—'}</td><td><Chip tone={R2B[r.status][1]}>{R2B[r.status][0]}</Chip></td></tr>)}</tbody></table>
              <p className="tiny faint mt-s">Imported {fmtShort(rec.importedOn)} · {rec.source}. Follow up with suppliers on “Not in 2B” before claiming.</p>
            </>
          )}
        </Tile>
      </div>
      <Tile title={`Sales register (GSTR-1 data) · ${sales.length}`} action={<Button size="xs" icon={Download} onClick={() => exp(sales, 'sales-register')}>CSV</Button>} pad={false}>
        <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Date</th><th>No.</th><th>Customer</th><th>GSTIN</th><th className="amt">Taxable</th><th className="amt">CGST</th><th className="amt">SGST</th><th className="amt">IGST</th><th className="amt">Total</th></tr></thead>
          <tbody>{sales.map((r) => <tr key={r.j.id}><td className="small">{fmtShort(r.date)}</td><td className="mono">{r.invoiceNo || r.number}</td><td className="small">{r.party}</td><td className="tiny mono">{r.gstin || 'B2C'}</td><td className="amt">{amtP(r.taxable)}</td><td className="amt">{amtP(r.cgst)}</td><td className="amt">{amtP(r.sgst)}</td><td className="amt">{amtP(r.igst)}</td><td className="amt">{amtP(r.total)}</td></tr>)}</tbody></table></div>
      </Tile>
      <Tile title={`Purchase register · ${purch.length}`} action={<Button size="xs" icon={Download} onClick={() => exp(purch, 'purchase-register')}>CSV</Button>} pad={false}>
        <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th className="amt">Taxable</th><th className="amt">Tax</th><th>Flags</th></tr></thead>
          <tbody>{purch.map((r) => <tr key={r.j.id}><td className="small">{fmtShort(r.date)}</td><td className="small">{r.party}</td><td className="mono">{r.invoiceNo}</td><td className="amt">{amtP(r.taxable)}</td><td className="amt">{amtP(r.cgst + r.sgst + r.igst)}</td><td>{r.rcm && <Chip tone="info">RCM</Chip>}{!r.itc && <Chip>No ITC</Chip>}</td></tr>)}</tbody></table></div>
      </Tile>
    </div>
  )
}
