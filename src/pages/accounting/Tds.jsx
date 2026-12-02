// TDS/TCS accounting (blueprint §8 Tax, §9 TDS): deductions by section, challan tracker against the 7th-of-next-month
// due date, and TDS deducted by customers (claimable against the entity's own tax, to be matched with Form 26AS).
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Tabs, Empty, Updated } from '../../components/ui.jsx'
import { Columns } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import { tdsRegister } from '../../domain/trade.js'
import { tdsSection } from '../../domain/gst.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fmtShort, fmtMonth, fmtMonthShort } from '../../lib/dates.js'
import { useBooks } from './useBooks.js'
import { VoucherDrawer } from './DayBook.jsx'

export default function Tds() {
  const { eid, books, fy, asOf, today } = useBooks(); const { user } = useSession(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [tab, setTab] = useState('months'); const [open, setOpen] = useState(null)
  const r = useMemo(() => tdsRegister(books, eid, { from: fy.start, to: asOf }), [books, eid, fy, asOf])
  const deducted = r.byMonth.reduce((s, m) => s + m.deducted, 0), paid = r.deposits.reduce((s, d) => s + d.amount, 0)
  const pending = r.byMonth.filter((m) => m.short > 0)
  const overdue = pending.filter((m) => m.due < today)
  const late = r.byMonth.filter((m) => m.late)
  // Indicative interest u/s 201(1A): 1.5% per month or part on late deposit — shown for review, not computed as liability
  const interest = (m) => Math.round(m.paid * 0.015 * m.monthsLate)
  // Form 16A per deductee per quarter (non-salary); Form 16 annually for salary (section '—' = payroll)
  const qOf = (d) => { const m = Number(d.slice(5, 7)); return `Q${m >= 4 && m <= 6 ? 1 : m <= 9 && m >= 7 ? 2 : m >= 10 ? 3 : 4} ${fy.short}` }
  const issued = (books.tdsCerts || []).filter((c) => c.entityId === eid)
  const certsDue = Object.values(r.deductions.reduce((acc, d) => { const form = d.section === '—' ? '16' : '16A'; const quarter = form === '16' ? `FY ${fy.short}` : qOf(d.date); const k = `${form}|${quarter}|${d.payee}`; const x = (acc[k] ||= { form, quarter, deductee: d.payee, amount: 0, tds: 0 }); x.amount += d.base; x.tds += d.tds; return acc }, {})).map((c) => ({ ...c, issued: issued.find((i) => i.form === c.form && i.quarter === c.quarter && i.deductee === c.deductee) }))
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Tile><div className="small muted">TDS deducted ({fy.label})</div><div className="big-num">{inrShort(deducted / 100)}</div><div className="tiny faint">{r.deductions.length} deductions · {r.bySection.length} section(s)</div></Tile>
        <Tile><div className="small muted">Deposited (challans)</div><div className="big-num">{inrShort(paid / 100)}</div><div className="tiny faint">{r.deposits.length} challan(s)</div></Tile>
        <Tile onClick={() => setTab('months')}><div className="small muted">Pending deposit</div><div className="big-num" style={{ color: overdue.length ? 'var(--bad)' : pending.length ? 'var(--warn)' : undefined }}>{inrShort(pending.reduce((s, m) => s + m.short, 0) / 100)}</div><div className="tiny faint">{overdue.length ? `${overdue.length} month(s) past due date` : pending.length ? `due ${fmtShort(pending[0].due)}` : 'nothing pending'}</div></Tile>
        <Tile><div className="small muted">TDS deducted by customers</div><div className="big-num">{inrShort(r.received.reduce((s, x) => s + x.amount, 0) / 100)}</div><div className="tiny faint">claimable — match with Form 26AS</div></Tile>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['months', 'Monthly challan tracker'], ['deductions', 'Deductions', r.deductions.length], ['sections', 'By section'], ['receivable', 'Deducted by customers', r.received.length], ['certs', 'Forms 16 / 16A', certsDue.filter((c) => !c.issued).length]]} />
      {tab === 'months' && (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 16 }}>
          <Tile pad={false}>{!r.byMonth.length ? <Empty title="No TDS deducted this year" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Month</th><th className="amt">Deducted</th><th className="amt">Deposited</th><th>Due</th><th>Paid on</th><th>Status</th><th className="amt">Indicative interest</th></tr></thead>
            <tbody>{[...r.byMonth].reverse().map((m) => <tr key={m.month}><td className="small"><b>{fmtMonth(m.month)}</b></td><td className="amt">{inrP(m.deducted)}</td><td className="amt">{inrP(m.paid)}</td><td className="small nowrap">{fmtShort(m.due)}</td><td className="small nowrap">{m.paidOn ? fmtShort(m.paidOn) : '—'}</td>
              <td>{m.short > 0 ? <Chip tone={m.due < today ? 'bad' : 'warn'} dot pulse={m.due < today}>{m.due < today ? 'Overdue' : 'Due'} · {inrShort(m.short / 100)}</Chip> : m.late ? <Chip tone="warn" dot>Paid late</Chip> : <Chip tone="ok" dot>On time</Chip>}</td>
              <td className="amt">{m.late ? inrP(interest(m)) : '—'}</td></tr>)}</tbody></table></div>}</Tile>
          <Tile title="Deducted per month" action={<Updated />}>
            <Columns data={r.byMonth.map((m) => ({ label: fmtMonthShort(m.month).split(' ')[0], value: m.deducted / 100, tone: m.short ? 'warn' : 'accent' }))} format={inrShort} height={140} />
            {can(user, 'accounting.create') && pending.length > 0 && <Button className="mt" variant="primary" icon={Plus} onClick={() => nav(`/accounting/${eid}/voucher?type=journal`)}>Record challan payment</Button>}
            <p className="tiny faint mt">Due date: 7th of the following month (30 April for March deductions). {late.length ? `${late.length} month(s) were deposited late — interest shown at 1.5% per month or part, for the reviewer to confirm.` : ''} Quarterly returns (24Q/26Q) are tracked in Compliance.</p>
          </Tile>
        </div>
      )}
      {tab === 'deductions' && <Tile pad={false}>{!r.deductions.length ? <Empty title="No deductions" /> : <div className="table-wrap" style={{ maxHeight: '60vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Date</th><th>Voucher</th><th>Deductee</th><th>Section</th><th className="amt">Amount paid / credited</th><th className="amt">TDS</th></tr></thead>
        <tbody>{r.deductions.map((d, i) => <tr key={i} className="click" onClick={() => setOpen(d.j.id)}><td className="small nowrap">{fmtShort(d.date)}</td><td className="mono tiny">{d.j.number}</td><td className="small">{d.payee}</td><td className="small">{tdsSection(d.section)?.label || (d.section === '—' ? 'Salary (192) / journal' : d.section)}</td><td className="amt">{inrP(d.base)}</td><td className="amt"><b>{inrP(d.tds)}</b></td></tr>)}</tbody></table></div>}</Tile>}
      {tab === 'sections' && <Tile pad={false}>{!r.bySection.length ? <Empty title="No deductions" /> : <table className="table dense"><thead><tr><th>Section</th><th className="amt">Entries</th><th className="amt">Base amount</th><th className="amt">TDS</th><th>Rate</th></tr></thead>
        <tbody>{r.bySection.map((s) => <tr key={s.section}><td className="small">{tdsSection(s.section)?.label || (s.section === '—' ? 'Salary (192) / journal entries' : s.section)}</td><td className="amt">{s.count}</td><td className="amt">{inrP(s.base)}</td><td className="amt">{inrP(s.tds)}</td><td className="small">{tdsSection(s.section) ? `${tdsSection(s.section).rate}%` : 'slab'}</td></tr>)}</tbody></table>}</Tile>}
      {tab === 'receivable' && <Tile pad={false}>{!r.received.length ? <Empty title="No TDS deducted by customers this year" /> : <table className="table dense"><thead><tr><th>Date</th><th>Voucher</th><th>Customer</th><th className="amt">TDS</th><th>26AS</th></tr></thead>
        <tbody>{r.received.map((x, i) => <tr key={i} className="click" onClick={() => setOpen(x.j.id)}><td className="small">{fmtShort(x.date)}</td><td className="mono tiny">{x.j.number}</td><td className="small">{x.from}</td><td className="amt">{inrP(x.amount)}</td><td><Chip tone="neutral">to match</Chip></td></tr>)}</tbody></table>}</Tile>}
      {tab === 'certs' && <Tile pad={false}>{!certsDue.length ? <Empty title="No deductees this year" /> : <table className="table dense"><thead><tr><th>Form</th><th>Period</th><th>Deductee</th><th className="amt">Amount</th><th className="amt">TDS</th><th>Certificate</th></tr></thead>
        <tbody>{certsDue.map((c, i) => <tr key={i}><td className="small">Form {c.form}</td><td className="small">{c.quarter}</td><td className="small">{c.deductee}</td><td className="amt">{inrP(c.amount)}</td><td className="amt">{inrP(c.tds)}</td>
          <td>{c.issued ? <span className="tiny"><Chip tone="ok">issued {fmtShort(c.issued.issuedOn)}</Chip> <span className="mono">{c.issued.certNo}</span></span> : can(user, 'accounting.create') ? <Button size="xs" onClick={() => run(() => api.tax.issueTdsCert(eid, { ...c }), 'Certificate recorded')}>Mark issued</Button> : <Chip tone="warn">due</Chip>}</td></tr>)}</tbody></table>}
        <p className="tiny faint" style={{ padding: '8px 14px' }}>Form 16A is issued quarterly within 15 days of the 26Q due date; Form 16 annually by 15 June. Certificates are downloaded from TRACES — this register records issue to the deductee.</p></Tile>}
      {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
