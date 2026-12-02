// List, form and details for one kind of sales or purchase document. The address says what is open: ?new=1 (with from=
// or against=), ?edit=<id>, ?open=<id>. Invoices and bills also show what is due.
import { useMemo } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, X } from 'lucide-react'
import { Button, Chip } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import * as E from '../../domain/erp.js'
import { DOC_KINDS, INV_STATUS, settlement } from '../../domain/trade.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fmtDate, fmtShort } from '../../lib/dates.js'
import { DataTable, Head, Stage, Stat, useCan } from './kit.jsx'
import { DocDrawer, nextSteps } from './DocView.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import DocForm from './DocForm.jsx'
import { useBooks } from './useBooks.js'

const HELP = {
  estimate: 'Prices offered to a customer. An accepted estimate becomes an order or an invoice.', so: 'What customers have ordered, and how much is still to be delivered.',
  dispatch: 'Goods sent to customers, before or along with the invoice.', sales_rc: 'Goods customers have sent back. Make a sales return next to reduce what they owe.',
  preq: 'What the business needs to buy. Someone else approves it before it can be ordered.', po: 'Orders placed with suppliers, and how much is still to come.',
  grn: 'Goods received from suppliers. They enter stock here, before the bill arrives.', purchase_rc: 'Goods sent back to suppliers. Make a purchase return next to reduce what you owe.',
  invoice: 'Invoices to customers and what they still owe.', bill: 'Bills from suppliers and what is still to be paid.',
}
const MOVED = { docs: 'estimates', recurring: 'recurring-invoices', parties: 'customers', notes: 'sales-credit-notes' }
const MOVED_BUY = { docs: 'purchase-orders', parties: 'suppliers', notes: 'purchase-debit-notes' }

export default function DocScreen({ kind }) {
  const { eid } = useBooks()
  const [sp] = useSearchParams()
  // addresses used before these became separate screens
  const old = kind === 'invoice' ? MOVED[sp.get('tab')] : kind === 'bill' ? MOVED_BUY[sp.get('tab')] : null
  if (old) return <Navigate to={`/accounting/${eid}/${old}`} replace />
  if (sp.get('new') || sp.get('edit')) return <FormFor key={sp.toString()} kind={kind} id={sp.get('edit')} from={sp.get('from')} against={sp.get('against')} party={sp.get('party')} />
  return E.BILL_KINDS[kind] ? <BillList kind={kind} /> : <DocList kind={kind} />
}
function FormFor(props) {
  const { eid, fy } = useBooks(); const create = useCan('accounting.create')
  const back = `/accounting/${eid}/${E.kindConfig(props.kind).route}`
  return create && fy.status !== 'closed' ? <DocForm {...props} /> : <Navigate to={back} replace />
}

function useOpen() {
  const [sp, setSp] = useSearchParams()
  const change = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); setSp(n) }
  return { sp, change, open: sp.get('open'), show: (id) => change({ open: id }), hide: () => change({ open: '' }), tab: sp.get('tab') || 'all', setTab: (t) => change({ tab: t === 'all' ? '' : t }) }
}
function NewButton({ kind }) {
  const { eid, fy } = useBooks(); const nav = useNavigate(); const k = E.kindConfig(kind)
  if (!useCan('accounting.create')) return null
  return <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} title={fy.status === 'closed' ? 'This financial year is closed' : undefined} onClick={() => nav(`/accounting/${eid}/${k.route}?new=1`)}>New {k.label.toLowerCase()}</Button>
}

function DocList({ kind }) {
  const { eid, books, fy, st, today } = useBooks(); const nav = useNavigate()
  const { open, show, hide, tab, setTab } = useOpen()
  const create = useCan('accounting.create')
  const k = DOC_KINDS[kind]
  const rows = useMemo(() => {
    const map = E.taken(books, eid)
    return (books.docs || []).filter((d) => d.entityId === eid && d.kind === kind).map((d) => {
      const left = E.openLines(d, map), stage = E.stageOf(d, map, today)
      return { id: d.id, d, stage, party: books.accounts.find((a) => a.id === d.partyId)?.name || d.requestedBy || '', items: d.lines.map((l) => books.items.find((i) => i.id === l.itemId)?.name || l.desc).filter(Boolean), ready: k.ready.includes(d.status) && d.status !== 'draft' && left.some((l) => l.open > 0) }
    })
      // older documents stay in the list while something is still open on them
      .filter((r) => (r.d.date >= fy.start && r.d.date <= fy.end) || (r.ready && r.d.date < fy.start)).sort((a, b) => b.d.date.localeCompare(a.d.date) || b.d.createdAt - a.d.createdAt)
  }, [books, eid, kind, fy, today, k])
  const step = nextSteps(kind, !!st.inventory)[0]
  const finished = (r) => ['done', 'closed'].includes(r.stage.key)
  return (
    <>
      <Head title={k.plural} help={HELP[kind]}><NewButton kind={kind} /></Head>
      <DataTable rows={rows} onRow={(r) => show(r.id)} file={`${k.route}-${fy.short}`} placeholder={k.noParty ? 'Number or item' : 'Number, name or item'} empty={`No ${k.plural.toLowerCase()} yet`}
        search={(r) => `${r.d.number} ${r.party} ${r.d.refNo || ''} ${r.d.notes} ${r.items.join(' ')}`}
        tab={tab} onTab={setTab} tabs={[['all', 'All'], ['open', kind === 'preq' ? 'Waiting' : 'Open', (r) => (kind === 'preq' ? r.d.status === 'submitted' : !finished(r) && r.d.status !== 'draft' && !['cancelled', 'declined', 'rejected'].includes(r.d.status))], ['done', 'Completed', finished], ['draft', 'Drafts', (r) => r.d.status === 'draft']]}
        cols={[
          { h: 'Number', c: (r) => <b className="mono">{r.d.number}</b>, csv: (r) => r.d.number },
          { h: 'Date', c: (r) => <span className="nowrap">{fmtShort(r.d.date)}</span>, csv: (r) => r.d.date },
          { h: k.noParty ? 'Requested by' : k.side === 'sales' ? 'Customer' : 'Supplier', c: (r) => r.party, csv: (r) => r.party },
          { h: 'Items', c: (r) => <span className="muted">{r.items.slice(0, 2).join(', ')}{r.items.length > 2 ? ` +${r.items.length - 2}` : ''}</span>, csv: (r) => r.items.join('; ') },
          { h: 'Total', amt: true, c: (r) => inrP(r.d.total), csv: (r) => (r.d.total / 100).toFixed(2) },
          { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label },
          { h: '', c: (r) => create && r.ready && step && <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/${step.route}?new=1&from=${r.id}`) }}>{step.label}</Button> },
        ]} />
      {open && <DocDrawer id={open} onClose={hide} />}
    </>
  )
}

function BillList({ kind }) {
  const { eid, books, fy, asOf } = useBooks(); const nav = useNavigate()
  const { sp, change, open, show, hide, tab, setTab } = useOpen()
  const create = useCan('accounting.create')
  const k = E.BILL_KINDS[kind], sales = k.side === 'sales', money = ['invoice', 'bill'].includes(kind)
  const s = useMemo(() => (money ? settlement(books, eid, { asOf, kind: sales ? 'sales' : 'purchase' }) : null), [books, eid, asOf, money, sales])
  const rows = useMemo(() => {
    const name = (id) => books.accounts.find((a) => a.id === id)?.name || '—'
    const paid = new Set()
    const due = (s?.docs || []).map((d) => {
      paid.add(d.j.id)
      const lump = d.j.type === 'opening'
      return { id: `${d.j.id}|${d.party.id}`, j: d.j, date: d.date, no: lump ? 'Opening balance' : d.invoiceNo || d.number, voucher: lump ? '' : d.number, party: d.party.name, partyId: d.party.id, total: d.total, open: d.open, due: d.dueDate, late: d.status === 'overdue' ? d.days : 0, key: d.status, status: INV_STATUS[d.status], carried: d.isOpening && !lump }
    })
    // this kind's vouchers that are not in the list above: drafts, reversed ones, and every note
    const rest = books.journals.filter((j) => j.entityId === eid && E.billKindOf(j) === kind && j.meta?.gst && !paid.has(j.id) && j.date >= fy.start && j.date <= fy.end)
      .map((j) => ({ id: j.id, j, date: j.date, no: j.meta.gst.invoiceNo || j.ref || '', voucher: j.number || '', party: name(j.partyId), partyId: j.partyId, total: j.meta.gst.total, open: null, key: j.reversedById ? 'reversed' : j.status, status: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : L.JSTATUS[j.status], against: books.journals.find((x) => x.id === j.meta.against) }))
    return [...due, ...rest].sort((a, b) => b.date.localeCompare(a.date) || (b.j.createdAt || 0) - (a.j.createdAt || 0))
  }, [books, eid, kind, fy, s])
  const onlyParty = sp.get('party'), partyName = onlyParty && books.accounts.find((a) => a.id === onlyParty)?.name
  const view = sp.get('status') && tab === 'all' ? sp.get('status') : tab // older links use ?status=
  const waiting = (r) => ['draft', 'submitted', 'approved'].includes(r.key)
  const tabs = money
    ? [['all', 'All'], ['open', sales ? 'To receive' : 'To pay', (r) => r.open > 0], ['overdue', 'Overdue', (r) => r.key === 'overdue'], ['paid', 'Settled', (r) => r.key === 'paid'], ['draft', 'Not posted', waiting]]
    : [['all', 'All'], ['posted', 'Posted', (r) => r.key === 'posted'], ['draft', 'Not posted', waiting]]
  return (
    <>
      <Head title={k.plural} help={HELP[kind] || k.effect}><NewButton kind={kind} /></Head>
      {money && <div className="bk-stats">
        <Stat label={sales ? 'To receive' : 'To pay'} value={inrShort(s.totals.outstanding / 100)} hint={`${s.docs.filter((d) => d.open > 0).length} open`} on={view === 'open'} onClick={() => setTab('open')} />
        <Stat label="Overdue" value={inrShort(s.totals.overdue / 100)} tone={s.totals.overdue ? 'bad' : undefined} hint={`${s.docs.filter((d) => d.status === 'overdue').length} past the due date`} on={view === 'overdue'} onClick={() => setTab('overdue')} />
        <Stat label={sales ? 'Advances from customers' : 'Advances to suppliers'} value={inrShort(s.totals.advance / 100)} hint="not linked to a bill" onClick={() => nav(`/accounting/${eid}/bill-adjustments${sales ? '' : '?v=payable'}`)} />
      </div>}
      {partyName && <div className="mb-s"><Chip tone="accent">{partyName}<button type="button" className="bk-link" aria-label="Show everyone" onClick={() => change({ party: '' })}><X size={12} /></button></Chip></div>}
      <DataTable rows={onlyParty ? rows.filter((r) => r.partyId === onlyParty) : rows} onRow={(r) => show(r.j.id)} file={`${k.route}-${fy.short}`} placeholder="Number or name" empty={`No ${k.plural.toLowerCase()} yet`}
        search={(r) => `${r.no} ${r.voucher} ${r.party} ${r.j.meta?.refNo || ''} ${r.j.narration}`} tabs={tabs} tab={tabs.some((t) => t[0] === view) ? view : 'all'} onTab={(t) => change({ tab: t === 'all' ? '' : t, status: '' })}
        cols={[
          { h: 'Date', c: (r) => <span className="nowrap">{r.carried ? fmtDate(r.date) : fmtShort(r.date)}</span>, csv: (r) => r.date },
          { h: kind === 'bill' ? 'Bill no.' : sales && kind === 'invoice' ? 'Invoice no.' : 'Note no.', c: (r) => <b className="mono">{r.no || '—'}</b>, csv: (r) => r.no },
          { h: 'Voucher', c: (r) => <span className="mono tiny muted">{r.voucher || '—'}</span>, csv: (r) => r.voucher },
          { h: sales ? 'Customer' : 'Supplier', c: (r) => r.party, csv: (r) => r.party },
          ...(money ? [] : [{ h: 'Against', c: (r) => r.against?.meta.gst.invoiceNo || r.against?.number || '—', csv: (r) => r.against?.meta.gst.invoiceNo || '' }]),
          { h: 'Total', amt: true, c: (r) => <>{inrP(r.total)}{r.carried && <div className="tiny faint">brought forward</div>}</>, csv: (r) => (r.total / 100).toFixed(2) },
          ...(money ? [
            { h: sales ? 'To receive' : 'To pay', amt: true, c: (r) => (r.open ? <b>{inrP(r.open)}</b> : '—'), csv: (r) => ((r.open || 0) / 100).toFixed(2) },
            { h: 'Due', c: (r) => (r.due && r.open ? <span className="nowrap" style={r.late ? { color: 'var(--bad)' } : undefined}>{fmtShort(r.due)}{r.late ? ` (${r.late} days late)` : ''}</span> : '—'), csv: (r) => r.due || '' },
          ] : []),
          { h: 'Status', c: (r) => <Stage stage={r.status} />, csv: (r) => r.status.label },
          ...(money ? [{ h: '', c: (r) => create && r.open > 0 && <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/${sales ? 'payment-receipts' : 'bill-payments'}?new=1&party=${encodeURIComponent(r.partyId)}&bill=${r.j.id}`) }}>{sales ? 'Receive' : 'Pay'}</Button> }] : []),
        ]} />
      {money && <p className="tiny faint mt">Money goes to the bills chosen on the receipt or payment. If none are chosen, it goes to the oldest bill first.</p>}
      {open && <VoucherDrawer id={open} onClose={hide} />}
    </>
  )
}
