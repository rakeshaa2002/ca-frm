// Client page → Billing: four boxes, this client's invoices and payments, engagement fees, aging and quick actions.
// Uses the same rows as the Billing page, so billed − received = outstanding.
import { useState } from 'react'
import { IndianRupee, Check, Clock, FileText, Plus, Wallet, BellRing, Download, Send, Ban, CalendarDays, Layers, ReceiptText, Scale } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../../store/hooks.js'
import { Tile, Chip, Button, Empty, Seg, Confirm } from '../../../components/ui.jsx'
import CountBox from '../../../components/CountBox.jsx'
import RowMenu from '../../../components/RowMenu.jsx'
import { NewInvoice, PaymentModal } from '../../billing/Billing.jsx'
import { PAID_STATE, EXTRA_STATUS, extraAmount } from '../../../domain/billing.js'
import { invoiceRows, paymentRows, billingTotals, annualFee } from '../../../state/selectors.js'
import { can } from '../../../domain/rbac.js'
import { inr } from '../../../lib/format.js'
import { fmtDate, fyOf, diffDays } from '../../../lib/dates.js'
import { download, toCsv } from '../../../lib/csv.js'
import { Boxes, Panel, KeyLines, useSelection, SelectBar, usePaged } from './kit.jsx'

const AGING = [['Not due', -Infinity, 0], ['1–15 d', 1, 15], ['16–30 d', 16, 30], ['31–60 d', 31, 60], ['60+ d', 61, Infinity]]
const HEAD = ['Invoice no.', 'Period', 'For', 'Invoice date', 'Amount', 'Received (incl. TDS)', 'Balance', 'Status', 'Due date']
const csvRow = (r) => [r.inv.number || 'Draft', r.period, r.inv.lines.map((l) => l.desc).join('; '), r.inv.date, r.inv.total, r.paid, r.balance, PAID_STATE[r.state][0], r.inv.dueDate]

export default function BillingTab({ entity, extra, go }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [show, setShow] = useState('all')
  const [creating, setCreating] = useState(false); const [paying, setPaying] = useState(null); const [voiding, setVoiding] = useState(null)
  const manage = can(user, 'billing.manage'); const view = can(user, 'billing.view')

  const mine = view ? invoiceRows(db, today).filter((r) => r.entityId === entity.id) : []
  const t = billingTotals(mine)
  const FILTERS = { all: () => true, unpaid: (r) => r.state === 'unpaid', part: (r) => r.state === 'part', paid: (r) => r.state === 'paid', open: (r) => r.state === 'unpaid' || r.state === 'part', draft: (r) => r.state === 'draft' }
  const rows = mine.filter(FILTERS[show])
  const { shown, pager, reset } = usePaged(rows, 6, 'invoices')
  const sel = useSelection(shown)
  const pick = (v) => { setShow(v); reset(); sel.clear() }
  const owing = mine.filter(FILTERS.open)
  const oldest = [...owing].sort((a, b) => a.inv.dueDate.localeCompare(b.inv.dueDate))[0]
  const payments = paymentRows(db, mine)
  const fy = fyOf(today)
  const yearly = db.engagements.filter((g) => g.entityId === entity.id && g.status === 'active').reduce((s, g) => s + annualFee(g), 0)
  const billedFy = mine.filter((r) => r.live && r.inv.date >= fy.start && r.inv.date <= fy.end).reduce((s, r) => s + (r.inv.taxable ?? r.inv.total), 0)
  const aging = AGING.map(([label, from, to]) => [label, owing.reduce((s, r) => { const d = diffDays(today, r.inv.dueDate); return d >= from && d <= to ? s + r.balance : s }, 0)])
  const remind = (list) => run(() => api.billing.sendReminders(list.map((r) => r.id)), (x) => `Reminder sent for ${x.invoices} invoice${x.invoices === 1 ? '' : 's'}`)
  const items = (r) => (!manage ? [] : [
    r.state === 'draft' && { label: 'Approve & send', icon: Send, onClick: () => run(() => api.billing.approveInvoice(r.id), (x) => `Invoice ${x} sent and posted to firm books`) },
    FILTERS.open(r) && { label: 'Record payment', icon: Wallet, onClick: () => setPaying(r.inv) },
    FILTERS.open(r) && { label: 'Send reminder', icon: BellRing, onClick: () => remind([r]) },
    !(r.inv.payments || []).length && r.state !== 'void' && { label: r.state === 'draft' ? 'Discard draft' : 'Void invoice', icon: Ban, onClick: () => setVoiding(r.inv) },
  ].filter(Boolean))

  const extraWork = (
    <Panel title="Extra work">
      {!extra.length && <div className="small muted">None logged</div>}
      {extra.map((x) => <div key={x.id} className="cl-line small"><span className="ellipsis" style={{ textAlign: 'left' }}>{x.description}</span><span className="row gap-s nowrap"><b>{inr(extraAmount(x))}</b><Chip tone={EXTRA_STATUS[x.status].tone}>{EXTRA_STATUS[x.status].label}</Chip></span></div>)}
    </Panel>
  )
  if (!view) return extraWork
  return (
    <div className="cl-col">
      <Boxes>
        <CountBox icon={IndianRupee} label="Total billed" value={inr(t.billed)} sub="GST included" on={show === 'all'} onClick={() => pick('all')} />
        <CountBox icon={Check} label="Amount received" value={inr(t.received)} sub={t.tds ? `includes ${inr(t.tds)} TDS` : 'from payments below'} on={show === 'paid'} onClick={() => pick('paid')} />
        <CountBox icon={Clock} label="Outstanding" value={inr(t.outstanding)} tone={t.outstanding ? 'bad' : undefined} sub={t.overdue ? `${inr(t.overdue)} overdue` : 'nothing overdue'} on={show === 'open'} onClick={() => pick('open')} />
        <CountBox icon={FileText} label="Invoices" value={t.invoices} sub={`${t.paid} paid · ${t.part} part · ${t.unpaid} unpaid`} onClick={() => pick('all')} />
      </Boxes>
      <div className="cl-split">
        <div className="cl-col">
          <Tile pad={false}>
            <div className="row wrap cl-head"><b>Invoices ({rows.length})</b><span className="grow" />{manage && <Button size="sm" variant="primary" icon={Plus} onClick={() => setCreating(true)}>Create invoice</Button>}</div>
            <div className="x-scroll cl-pills"><Seg value={show} onChange={pick} options={[['all', 'All'], ['unpaid', 'Unpaid'], ['part', 'Part paid'], ['paid', 'Paid'], ...(mine.some(FILTERS.draft) ? [['draft', 'Draft']] : [])].map(([k, l]) => [k, `${l} (${mine.filter(FILTERS[k]).length})`])} /></div>
            <SelectBar sel={sel} file={`invoices-${entity.id}-${today}.csv`} header={HEAD} row={csvRow}>
              {manage && <Button size="sm" variant="primary" icon={BellRing} disabled={!sel.chosen.some(FILTERS.open)} onClick={() => remind(sel.chosen.filter(FILTERS.open))}>Send reminder</Button>}
            </SelectBar>
            {!rows.length ? <Empty icon={FileText} title="No invoices here" /> : <div className="table-wrap"><table className="table dense">
              <thead><tr><th>{sel.head}</th><th>Invoice no.</th><th>Period / for</th><th className="amt">Amount</th><th>Status</th><th>Due date</th><th /></tr></thead>
              <tbody>{shown.map((r) => { const [label, tone] = PAID_STATE[r.state]; return (
                <tr key={r.id}>
                  <td>{sel.box(r.id, r.inv.number || 'draft')}</td>
                  <td className="mono small nowrap">{r.inv.number || 'Draft'}</td>
                  <td className="small" style={{ maxWidth: 0, width: '40%' }}><div className="ellipsis">{r.period || r.inv.lines[0]?.desc}</div>{r.period && <div className="tiny muted ellipsis">{r.inv.lines[0]?.desc}</div>}</td>
                  <td className="amt">{inr(r.inv.total)}</td>
                  <td><Chip tone={tone} dot>{label}</Chip>{r.overdue && <div className="tiny" style={{ color: 'var(--bad)' }}>overdue</div>}</td>
                  <td className="small nowrap">{fmtDate(r.inv.dueDate)}</td>
                  <td><RowMenu label={`Actions for ${r.inv.number || 'draft'}`} items={items(r)} /></td>
                </tr>
              ) })}</tbody>
            </table></div>}
            {pager}
          </Tile>
          <Panel icon={Wallet} title="Payment history" pad={false}>
            {!payments.length ? <Empty title="No payments yet" /> : <div className="table-wrap"><table className="table dense">
              <thead><tr><th>Date</th><th>Reference / mode</th><th className="amt">Amount</th><th>Applied to</th><th>Status</th></tr></thead>
              <tbody>{payments.slice(0, 8).map((p) => <tr key={p.id}>
                <td className="small nowrap">{fmtDate(p.date)}</td><td className="small">{p.mode}<div className="tiny faint mono">{p.ref}</div></td><td className="amt">{inr(p.settled)}</td><td className="mono small">{p.inv.number}</td>
                <td><Chip tone={p.status === 'posted' ? 'ok' : 'bad'} dot>{p.status === 'posted' ? 'Received' : p.status === 'reversed' ? 'Reversed' : 'Not in books'}</Chip></td>
              </tr>)}</tbody>
            </table></div>}
          </Panel>
          {extraWork}
        </div>
        <div className="cl-col">
          <Panel title="Engagement & fees" action={<Button size="xs" onClick={() => go('agreements')}>Agreement</Button>}>
            <KeyLines lines={[[CalendarDays, 'Period', fy.label], [Layers, 'Annual fee', inr(yearly)], [ReceiptText, 'Billed this year', inr(billedFy)], [Scale, 'Still to bill', inr(Math.max(0, yearly - billedFy))]]} />
            <div className="tiny faint mt-s">Fees and billed amounts are before GST.</div>
          </Panel>
          <Panel title={`Outstanding aging · ${inr(t.outstanding)}`}>
            <div className="cl-aging">{aging.map(([label, v], i) => <div key={label}><span className="tiny muted">{label}</span><span className="tiny num" style={{ fontWeight: v ? 700 : 400, color: v && i ? 'var(--bad)' : undefined }}>{v ? inr(v) : '—'}</span></div>)}</div>
          </Panel>
          <Panel title="Quick actions">
            <div className="cl-actions">
              {manage && <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>Create invoice</Button>}
              {manage && <Button size="sm" icon={Wallet} disabled={!oldest} onClick={() => setPaying(oldest.inv)}>Record payment</Button>}
              {manage && <Button size="sm" icon={BellRing} disabled={!owing.length} onClick={() => remind(owing)}>Send reminder</Button>}
              <Button size="sm" icon={Download} disabled={!mine.length} onClick={() => download(`statement-${entity.id}-${today}.csv`, toCsv([HEAD, ...mine.map(csvRow)]))}>Statement</Button>
            </div>
          </Panel>
        </div>
      </div>
      {creating && <NewInvoice preset={{ entityId: entity.id }} onClose={() => setCreating(false)} />}
      {paying && <PaymentModal inv={paying} onClose={() => setPaying(null)} />}
      {voiding && <Confirm title={`Void ${voiding.number || 'draft'}?`} body={<span className="small">{voiding.journalId ? 'The posting in the firm’s books will be reversed (never deleted).' : 'The draft will be discarded.'}</span>} input={{ label: 'Reason', required: true }} tone="danger" confirmLabel="Void" onClose={() => setVoiding(null)} onConfirm={(reason) => { run(() => api.billing.voidInvoice(voiding.id, reason), 'Voided'); setVoiding(null) }} />}
    </div>
  )
}
