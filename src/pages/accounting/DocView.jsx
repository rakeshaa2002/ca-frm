// Details of one sales or purchase document: its lines, what it came from, what was made from it, and the next step.
// VoucherExtra shows the same for invoices, bills and notes inside the voucher panel.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pencil, Printer, ArrowRight, Check, Ban, Archive } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Button, Drawer } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as E from '../../domain/erp.js'
import { DOC_KINDS, calcLine } from '../../domain/trade.js'
import { STOCK_KINDS } from '../../domain/stockdocs.js'
import { placeName, qtyText, mainPlace } from '../../domain/stock.js'
import { userName } from '../../state/selectors.js'
import { inrP } from '../../lib/format.js'
import { fmtDate, fmtDateTime } from '../../lib/dates.js'
import { AskReason, Stage } from './kit.jsx'
import PrintDoc from './Print.jsx'
import { useBooks } from './useBooks.js'

const label = (kind) => (E.kindConfig(kind) || STOCK_KINDS[kind])?.label || 'Document'
// What can be made next. goods: only when the client keeps stock; service: only when it does not.
const NEXT = {
  estimate: [['so'], ['invoice']], so: [['dispatch', 'goods'], ['invoice', 'service']], dispatch: [['invoice'], ['sales_rc']], sales_rc: [['sales_return']],
  preq: [['po']], po: [['grn', 'goods'], ['bill', 'service']], grn: [['bill'], ['purchase_rc']], purchase_rc: [['purchase_return']],
}
const AFTER = { invoice: [['sales_rc', 'goods'], ['sales_cn'], ['sales_dn']], bill: [['purchase_rc', 'goods'], ['purchase_dn'], ['purchase_cn']] }
export const nextSteps = (kind, inventory) => (NEXT[kind] || []).filter(([, when]) => !when || (when === 'goods') === inventory).map(([target]) => ({ target, label: `Make ${label(target).toLowerCase()}`, route: E.kindConfig(target).route }))

// The screen that shows a record.
export function linkTo(kind, id) {
  const route = (E.kindConfig(kind) || STOCK_KINDS[kind])?.route
  return route ? `${route}?open=${id}` : `daybook?open=${id}`
}
export function Links({ title, rows }) {
  const { eid } = useBooks(); const nav = useNavigate()
  if (!rows.length) return null
  return <div className="small mt"><b>{title}</b>{rows.map((r) => <div key={r.id} className="row gap-s"><button type="button" className="bk-link" onClick={() => nav(`/accounting/${eid}/${linkTo(r.kind, r.id)}`)}>{label(r.kind)} {r.number}</button><span className="muted">{fmtDate(r.date)}</span></div>)}</div>
}
export function sourcesOf(books, lines) {
  const out = new Map()
  for (const l of lines) { const s = l.src && E.findSource(books, l.src.id); if (s) out.set(s.id, s) }
  return [...out.values()]
}

export function LineTable({ lines, inclusive, use, goods }) {
  const { books } = useBooks()
  const item = (id) => books.items.find((i) => i.id === id), acc = (id) => books.accounts.find((a) => a.id === id)
  return (
    <div className="table-wrap mt"><table className="table dense"><thead><tr><th>Item</th><th className="amt">Qty</th>{use && <th className="amt">Still open</th>}<th className="amt">Rate</th><th className="amt">GST</th><th className="amt">Amount</th></tr></thead>
      <tbody>{lines.map((l) => {
        const it = item(l.itemId), c = calcLine(l, { inclusive })
        return <tr key={l.id}><td className="small"><b>{it?.name || acc(l.accountId)?.name || l.desc}</b>{(it || l.accountId) && l.desc && <div className="tiny faint">{l.desc}</div>}{(l.discPct || l.chargePct || l.rejQty) ? <div className="tiny faint">{[l.discPct && `${l.discPct}% discount`, l.chargePct && `${l.chargePct}% charges`, l.rejQty && `${qtyText(l.rejQty)} rejected`].filter(Boolean).join(' · ')}</div> : null}</td>
          <td className="amt">{qtyText(l.qty)} {it?.unit || ''}</td>{use && <td className="amt">{l.open == null ? '—' : qtyText(l.open)}</td>}<td className="amt">{inrP(l.rate || 0)}{inclusive && <div className="tiny faint">incl. GST</div>}</td><td className="amt">{l.taxRate || 0}%</td><td className="amt">{inrP(goods ? c.taxable : c.total)}</td></tr>
      })}</tbody></table></div>
  )
}

export function DocDrawer({ id, onClose }) {
  const { eid, books, st, db, today } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [print, setPrint] = useState(false)
  const doc = (books.docs || []).find((d) => d.id === id && d.entityId === eid)
  if (!doc || !DOC_KINDS[doc.kind].route) return null
  const k = DOC_KINDS[doc.kind], map = E.taken(books, eid), made = E.madeFrom(id, map)
  const open = new Map(E.openLines(doc, map).map((l) => [l.id, l.open]))
  const party = books.accounts.find((a) => a.id === doc.partyId)
  const edit = can(user, 'accounting.create')
  const ready = k.ready.includes(doc.status) && [...open.values()].some((q) => q > 0)
  const steps = k.steps[doc.status] || []
  const set = (status, reason) => run(() => api.accounting.setDocStatus(id, status, reason), 'Saved')
  const own = [doc.createdBy, doc.submittedBy, doc.updatedBy].includes(user.id)
  const decide = doc.status === 'submitted' && can(user, 'accounting.approve') && (!own || can(user, 'accounting.post_direct'))
  const go = (to) => nav(`/accounting/${eid}/${to}`)
  return (
    <Drawer wide title={`${k.label} ${doc.number}`} subtitle={[party?.name || doc.requestedBy, fmtDate(doc.date)].filter(Boolean).join(' · ')} onClose={onClose} footer={<>
      <Button icon={Printer} onClick={() => setPrint(true)}>Print</Button>
      <span className="grow" />
      {edit && <>
        {steps.includes('cancelled') && !made.length && (doc.status === 'draft' ? <Button icon={Ban} onClick={() => set('cancelled')}>Cancel</Button> : <AskReason label="Cancel" title={`Cancel ${doc.number}?`} icon={Ban} body={k.goods ? 'The goods go back to where they were. The document stays in the list as cancelled.' : 'It stays in the list as cancelled.'} confirmLabel="Cancel document" tone="danger" onDone={(r) => set('cancelled', r)} />)}
        {steps.includes('declined') && <Button onClick={() => set('declined')}>Declined</Button>}
        {steps.includes('closed') && ready && <AskReason label="Close" title={`Close ${doc.number}?`} icon={Archive} optional body="Use this when the rest will not be supplied. Nothing more can be made from it." confirmLabel="Close" onDone={(r) => set('closed', r)} />}
        {['draft', k.save].includes(doc.status) && !made.length && <Button icon={Pencil} onClick={() => go(`${k.route}?edit=${id}`)}>Edit</Button>}
        {steps.includes('accepted') && <Button icon={Check} onClick={() => set('accepted')}>Accepted</Button>}
        {decide && <><AskReason label="Reject" onDone={(r) => set('rejected', r)} /><Button variant="primary" icon={Check} onClick={() => set('approved')}>Approve</Button></>}
        {doc.status === 'draft' && <Button variant="primary" icon={Check} onClick={() => set(k.save)}>{k.save === 'submitted' ? 'Send for approval' : k.save === 'sent' ? 'Mark as sent' : 'Confirm'}</Button>}
        {ready && doc.status !== 'draft' && nextSteps(doc.kind, !!st.inventory).map((s, i) => <Button key={s.target} variant={i ? '' : 'primary'} icon={i ? undefined : ArrowRight} onClick={() => go(`${s.route}?new=1&from=${id}`)}>{s.label}</Button>)}
      </>}
    </>}>
      <div className="row wrap gap-s mb"><Stage stage={E.stageOf(doc, map, today)} />{doc.selfApproved && <span className="tiny muted">Approved by the person who made it</span>}{doc.statusReason && <span className="small muted">{doc.statusReason}</span>}</div>
      {doc.status === 'submitted' && !decide && <div className="bk-msg info mb">{own ? 'Someone else must approve this requisition.' : 'This is waiting for someone who can approve.'}</div>}
      <div className="bk-kv">
        {[['Reference', doc.refNo], ['Needed by', doc.neededBy && fmtDate(doc.neededBy)], ['Valid until', doc.validTill && fmtDate(doc.validTill)], ['Location', k.goods && placeName(books, eid, doc.placeId || mainPlace(eid))], ['Vehicle', doc.vehicle], ['Agent', (books.agents || []).find((a) => a.id === doc.agentId)?.name], ['Reason', doc.reason], ['Deliver to', doc.shipTo]].filter(([, v]) => v).map(([l, v]) => <div key={l}><span>{l}</span>{v}</div>)}
      </div>
      <LineTable lines={doc.lines.map((l) => ({ ...l, open: open.get(l.id) }))} inclusive={doc.inclusive} use={k.ready.includes(doc.status) || made.length > 0} />
      <div className="bk-sum mt" style={{ maxWidth: 300, marginLeft: 'auto' }}><span>Before GST</span><b>{inrP(doc.taxable)}</b><span>GST</span><b>{inrP(doc.tax)}</b><span className="big">Total</span><b className="big">{inrP(doc.total)}</b></div>
      {doc.notes && <p className="small mt">{doc.notes}</p>}
      <Links title="Made from" rows={sourcesOf(books, doc.lines)} />
      <Links title="Used in" rows={made} />
      <p className="tiny faint mt">Made by {userName(db, doc.createdBy)} on {fmtDateTime(doc.createdAt)}{doc.decidedBy ? `. ${doc.status === 'rejected' ? 'Rejected' : 'Approved'} by ${userName(db, doc.decidedBy)}` : ''}</p>
      {print && <PrintDoc record={doc} onClose={() => setPrint(false)} />}
    </Drawer>
  )
}

// Inside the voucher panel: the document's lines, links, payments and next steps.
export function VoucherExtra({ j }) {
  const { eid, books, st, asOf } = useBooks(); const { user } = useSession(); const nav = useNavigate()
  const [print, setPrint] = useState(false)
  const kind = E.billKindOf(j), k = E.BILL_KINDS[kind]
  if (!k || !j.meta?.gst) return null
  const lines = E.voucherLines(books, j)
  const live = j.status === 'posted' && !j.reversedById
  const made = E.madeFrom(j.id, E.taken(books, eid))
  const notes = books.journals.filter((x) => x.meta?.against === j.id && !x.reversedById).map((x) => ({ id: x.id, kind: E.billKindOf(x), number: x.meta.gst.invoiceNo || x.number || 'Draft', date: x.date }))
  const sales = k.side === 'sales'
  const bill = live && ['invoice', 'bill'].includes(kind) ? L.openItems(books, eid, { asOf: j.date > asOf ? j.date : asOf, kind: sales ? 'receivable' : 'payable', partyId: j.partyId })[0]?.bills.find((b) => b.j.id === j.id) : null
  const go = (to) => nav(`/accounting/${eid}/${to}`)
  const create = can(user, 'accounting.create')
  return (
    <>
      <LineTable lines={lines} inclusive={!!j.meta.inclusive} />
      {kind === 'bill' && j.meta.lines?.some((l) => l.src) && (
        <div className="mt"><b className="small">Order, receipt and bill</b>
          <div className="table-wrap"><table className="table dense"><thead><tr><th>Item</th><th className="amt">Ordered</th><th className="amt">Received</th><th className="amt">Billed</th><th>Check</th></tr></thead><tbody>{E.matchBill(books, { lines: j.meta.lines, inclusive: j.meta.inclusive }).map((m, i) => <tr key={i}><td className="small">{m.name}</td><td className="amt">{m.ordered ? `${qtyText(m.ordered.qty)} @ ${inrP(m.ordered.rate)}` : '—'}</td><td className="amt">{m.received == null ? '—' : qtyText(m.received)}</td><td className="amt">{qtyText(m.billed.qty)} @ {inrP(m.billed.rate)}</td><td className="small" style={{ color: m.ok ? 'var(--ok)' : 'var(--warn)' }}>{m.ok ? 'Matches' : m.note}</td></tr>)}</tbody></table></div></div>
      )}
      {bill && <div className="small mt"><b>{bill.open ? `${inrP(bill.open)} still to be ${sales ? 'received' : 'paid'}` : 'Fully settled'}</b>{bill.by.filter((b) => b.how !== 'cancel').map((b, i) => <div key={i} className="row gap-s"><button type="button" className="bk-link" onClick={() => go(`daybook?open=${b.j.id}`)}>{b.j.number}</button><span className="muted">{fmtDate(b.j.date)} · {inrP(b.amt)}{b.how === 'auto' ? ' (matched to the oldest bill automatically)' : ''}</span></div>)}</div>}
      <Links title="Made from" rows={sourcesOf(books, lines)} />
      {j.meta.against && <Links title="Against" rows={[E.findSource(books, j.meta.against)].filter(Boolean)} />}
      <Links title="Used in" rows={made} />
      <Links title="Notes on this document" rows={notes.filter((n) => !made.some((m) => m.id === n.id))} />
      <div className="row wrap gap-s mt">
        <Button size="sm" icon={Printer} onClick={() => setPrint(true)}>Print</Button>
        {j.status === 'draft' && j.meta.lines && !j.meta.ecom && create && <Button size="sm" icon={Pencil} onClick={() => go(`${k.route}?edit=${j.id}`)}>Edit</Button>}
        {create && bill?.open > 0 && <Button size="sm" variant="primary" onClick={() => go(`${sales ? 'payment-receipts' : 'bill-payments'}?new=1&party=${encodeURIComponent(j.partyId)}&bill=${j.id}`)}>{sales ? 'Receive payment' : 'Pay'}</Button>}
        {create && live && (AFTER[kind] || []).filter(([, when]) => !when || st.inventory).filter(([t]) => t === 'sales_cn' || t === 'sales_dn' || t === 'purchase_cn' || t === 'purchase_dn' || E.openLines({ id: j.id, kind, lines }, E.taken(books, eid)).some((l) => l.itemId && l.open > 0)).map(([t]) => <Button key={t} size="sm" onClick={() => go(E.BILL_KINDS[t] ? `${E.BILL_KINDS[t].route}?new=1&against=${j.id}` : `${DOC_KINDS[t].route}?new=1&from=${j.id}`)}>{t.endsWith('_rc') ? 'Return goods' : label(t).replace(/^(Sales|Purchase) /, '').replace(/^./, (c) => c.toUpperCase())}</Button>)}
      </div>
      {print && <PrintDoc record={j} onClose={() => setPrint(false)} />}
    </>
  )
}
