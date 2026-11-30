// Billing → Invoices & payments: four boxes, the invoice table (All / Unpaid / Part paid / Paid, with checkboxes for
// reminders and export) and the payment history. All three use the same rows, so billed − received = outstanding.
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ReceiptText, Wallet, Hourglass, FileText, Search, BellRing, Download, Send, Ban, X } from 'lucide-react'
import { useApi, useDb, useRun, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, IconButton, Empty, Seg } from '../../components/ui.jsx'
import CountBox from '../../components/CountBox.jsx'
import { PAID_STATE } from '../../domain/billing.js'
import { invoiceRows, paymentRows, billingTotals } from '../../state/selectors.js'
import { inr, inrShort } from '../../lib/format.js'
import { fmtDate, diffDays } from '../../lib/dates.js'
import { download, toCsv } from '../../lib/csv.js'

const PAGE = 25
const PAY_STATUS = { posted: ['Received', 'ok', 'Posted in the firm’s books'], reversed: ['Reversed', 'bad', 'The receipt was reversed in the firm’s books'], missing: ['Not in books', 'warn', 'No posted receipt in the firm’s books'] }
// the filters older links use
const OLD_STATUS = { sent: 'unpaid', partially_paid: 'part' }
const FILTERS = {
  all: (r) => r.live, unpaid: (r) => r.state === 'unpaid', part: (r) => r.state === 'part', paid: (r) => r.state === 'paid',
  open: (r) => r.state === 'unpaid' || r.state === 'part', overdue: (r) => r.overdue, draft: (r) => r.state === 'draft', void: (r) => r.state === 'void',
}
const TITLE = { all: 'Invoices', unpaid: 'Unpaid invoices', part: 'Part-paid invoices', paid: 'Paid invoices', open: 'Outstanding invoices', overdue: 'Overdue invoices', draft: 'Draft invoices', void: 'Void invoices' }

function Check({ checked, some, label, onChange }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !checked }, [some, checked])
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
}

export default function Invoices({ manage, onPay, onVoid }) {
  const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [limit, setLimit] = useState(PAGE); const [payLimit, setPayLimit] = useState(PAGE)
  const [picked, setPicked] = useState(() => new Set())
  const history = useRef(null)
  const asked = OLD_STATUS[sp.get('status')] || sp.get('status') || 'all'
  const show = FILTERS[asked] ? asked : 'all'
  const client = sp.get('client') || ''
  const reset = () => { setLimit(PAGE); setPayLimit(PAGE); setPicked(new Set()) }
  const set = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v && v !== 'all') n.set(k, v); else n.delete(k); setSp(n); reset() }
  const search = (v) => { setQ(v); reset() }

  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const base = invoiceRows(db, today).filter((r) => (!client || r.entityId === client)
    && (!words.length || ((text) => words.every((w) => text.includes(w)))(`${r.inv.number || 'draft'} ${r.client} ${r.period} ${r.inv.lines.map((l) => l.desc).join(' ')}`.toLowerCase())))
  const t = billingTotals(base)
  const payments = paymentRows(db, base)
  const rows = base.filter(FILTERS[show])
  const shown = rows.slice(0, limit)
  const n = (k) => base.filter(FILTERS[k]).length
  const tabs = [['all', 'All'], ['unpaid', 'Unpaid'], ['part', 'Part paid'], ['paid', 'Paid'], ...['draft', 'void'].filter((k) => n(k) || show === k).map((k) => [k, PAID_STATE[k][0]])]

  // only rows still on screen count as selected, so a bulk action never touches something hidden
  const chosen = shown.filter((r) => picked.has(r.id))
  const owing = chosen.filter((r) => r.state === 'unpaid' || r.state === 'part')
  const toggle = (id, on) => setPicked((s) => { const x = new Set(s); if (on) x.add(id); else x.delete(id); return x })
  const remind = (ids) => run(() => api.billing.sendReminders(ids), (r) => `Reminder sent: ${r.invoices} invoice${r.invoices === 1 ? '' : 's'}, ${r.clients} client${r.clients === 1 ? '' : 's'}`)
  const exportCsv = () => download(`invoices-${today}.csv`, toCsv([['Invoice no.', 'Client', 'Period', 'For', 'Invoice date', 'Amount', 'Received (incl. TDS)', 'Balance', 'Status', 'Due date'],
    ...chosen.map((r) => [r.inv.number || 'Draft', r.client, r.period, r.inv.lines.map((l) => l.desc).join('; '), r.inv.date, r.inv.total, r.paid, r.balance, `${PAID_STATE[r.state][0]}${r.overdue ? ' (overdue)' : ''}`, r.inv.dueDate])]))
  const clients = [...new Map(db.invoices.map((v) => [v.entityId, db.entities.find((e) => e.id === v.entityId)?.tradeName || '—']))].sort((a, b) => a[1].localeCompare(b[1]))
  return (
    <div className="col gap-l">
      <div className="cw-boxes">
        <CountBox icon={ReceiptText} label="Total billing" value={inrShort(t.billed)} sub="invoices sent, GST included" on={show === 'all'} onClick={() => set({ status: 'all' })} />
        <CountBox icon={Wallet} label="Amount received" value={inrShort(t.received)} tone="ok" sub={t.tds ? `includes ${inrShort(t.tds)} TDS deducted by clients` : 'from payments below'} onClick={() => history.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
        <CountBox icon={Hourglass} label="Outstanding" value={inrShort(t.outstanding)} tone={t.overdue ? 'bad' : t.outstanding ? 'warn' : undefined} sub={t.overdue ? `${inrShort(t.overdue)} overdue` : 'nothing overdue'} on={show === 'open'} onClick={() => set({ status: 'open' })} />
        <CountBox icon={FileText} label="Invoices" value={t.invoices} sub={`${t.paid} paid / ${t.part} part paid / ${t.unpaid} unpaid`} onClick={() => set({ status: 'all' })} />
      </div>

      <Tile pad={false}>
        <div className="row wrap" style={{ padding: '12px 16px', gap: 10 }}>
          <b style={{ fontSize: 15 }} className="inv-title">{TITLE[show]} ({rows.length})</b>
          {['open', 'overdue'].includes(show) && <IconButton icon={X} size={13} className="sm" label="Show all invoices" onClick={() => set({ status: 'all' })} />}
          <span className="grow" />
          <label className="search-pill" style={{ flex: '0 1 230px', minWidth: 150 }}><Search size={15} /><input aria-label="Search invoices" style={{ border: 0, outline: 0, background: 'transparent', flex: 1, minWidth: 0, color: 'var(--text)' }} value={q} onChange={(e) => search(e.target.value)} placeholder="Invoice no., client, period" /></label>
          <select className="select" style={{ width: 'auto', maxWidth: 190 }} aria-label="Client" value={client} onChange={(e) => set({ client: e.target.value })}><option value="">All clients</option>{clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </div>
        <div className="x-scroll" style={{ padding: '0 16px 12px' }}><Seg value={show} onChange={(v) => set({ status: v })} options={tabs.map(([k, l]) => [k, `${l} (${n(k)})`])} /></div>
        {chosen.length > 0 && <div className="row wrap inv-bulk" role="status">
          <b className="small">{chosen.length} selected · {inr(chosen.reduce((s, r) => s + r.inv.total, 0))}{owing.length ? ` · ${inr(owing.reduce((s, r) => s + r.balance, 0))} to collect` : ''}</b><span className="grow" />
          {manage && <Button size="sm" variant="primary" icon={BellRing} disabled={!owing.length} title={owing.length ? '' : 'Select unpaid or part-paid invoices'} onClick={() => { if (remind(owing.map((r) => r.id)) !== undefined) setPicked(new Set()) }}>Send reminder ({owing.length})</Button>}
          <Button size="sm" icon={Download} onClick={exportCsv}>Export</Button>
          <Button size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>}
        {!rows.length ? <Empty icon={FileText} title="No invoices here">Try another filter or search.</Empty> : (
          <div className="table-wrap"><table className="table dense inv-table">
            <thead><tr><th><Check label="Select all invoices shown" checked={chosen.length === shown.length} some={chosen.length > 0} onChange={(on) => setPicked(new Set(on ? shown.map((r) => r.id) : []))} /></th><th>Invoice no.</th><th>Period / for</th><th className="amt">Amount</th><th>Status</th><th>Due date</th><th /></tr></thead>
            <tbody>{shown.map((r) => { const v = r.inv; const [label, tone] = PAID_STATE[r.state]; const name = v.number || 'draft'; return (
              <tr key={v.id}>
                <td><Check label={`Select ${name} ${r.client}`} checked={picked.has(v.id)} onChange={(on) => toggle(v.id, on)} /></td>
                <td className="small"><b className="mono nowrap">{v.number || 'Draft'}</b><div className="tiny muted">{r.client}</div></td>
                <td className="small"><b>{r.period || '—'}</b><div className="tiny muted inv-for" title={v.lines.map((l) => l.desc).join('\n')}>{v.lines[0]?.desc}{v.lines.length > 1 ? ` + ${v.lines.length - 1} more` : ''}</div></td>
                <td className="amt">{inr(v.total)}{r.state === 'part' && <div className="tiny muted nowrap">{inr(r.balance)} left</div>}</td>
                <td><span className="row wrap" style={{ gap: 4 }}><Chip tone={tone} dot>{label}</Chip>{r.overdue && <Chip tone="bad">Overdue</Chip>}</span></td>
                <td className="small nowrap" style={{ color: r.overdue ? 'var(--bad)' : undefined }}>{fmtDate(v.dueDate)}{r.overdue && <div className="tiny">{diffDays(today, v.dueDate)} days late</div>}</td>
                <td>{manage && <span className="row nowrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  {r.state === 'draft' && <><Button size="xs" variant="primary" icon={Send} onClick={() => run(() => api.billing.approveInvoice(v.id), (x) => `Invoice ${x} sent and posted to firm books`)}>Approve & send</Button><IconButton icon={Ban} size={14} className="sm" label={`Discard draft for ${r.client}`} onClick={() => onVoid(v)} /></>}
                  {(r.state === 'unpaid' || r.state === 'part') && <><Button size="xs" icon={Wallet} onClick={() => onPay(v)}>Payment</Button><IconButton icon={BellRing} size={14} className="sm" label={`Send reminder for ${name}`} onClick={() => remind([v.id])} /></>}
                </span>}</td>
              </tr>
            ) })}</tbody>
          </table></div>
        )}
        {rows.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((x) => x + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>}
      </Tile>

      <div ref={history} className="inv-history"><Tile pad={false}>
        <div className="row wrap sb" style={{ padding: '12px 16px' }}><b style={{ fontSize: 15 }} className="pay-title">Payment history ({payments.length})</b><span className="small muted">{inr(t.received)} received{t.tds ? `, including ${inr(t.tds)} TDS` : ''}</span></div>
        {!payments.length ? <Empty icon={Wallet} title="No payments yet" /> : <div className="table-wrap"><table className="table dense pay-table">
          <thead><tr><th>Payment date</th><th>Ref / mode</th><th className="amt">Amount</th><th>Applied to</th><th>Status</th></tr></thead>
          <tbody>{payments.slice(0, payLimit).map((p) => { const [label, tone, why] = PAY_STATUS[p.status]; return (
            <tr key={`${p.inv.id}-${p.id}`}>
              <td className="small nowrap">{fmtDate(p.date)}</td>
              <td className="small"><span className="mono">{p.ref || '—'}</span><div className="tiny muted">{p.mode}</div></td>
              <td className="amt">{inr(p.settled)}{p.tds > 0 && <div className="tiny muted nowrap">{inr(p.amount)} + {inr(p.tds)} TDS</div>}</td>
              <td className="small"><b className="mono nowrap">{p.inv.number}</b><div className="tiny muted">{p.client}</div></td>
              <td><Chip tone={tone} dot title={why}>{label}</Chip></td>
            </tr>
          ) })}</tbody>
        </table></div>}
        {payments.length > payLimit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setPayLimit((x) => x + PAGE)}>Show {Math.min(PAGE, payments.length - payLimit)} more payments</Button></div>}
      </Tile></div>
    </div>
  )
}
