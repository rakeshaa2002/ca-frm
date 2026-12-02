// Sales and Purchases workspaces (blueprint §8): invoices/bills with settlement status, estimates & purchase orders,
// recurring invoices, and the customer/vendor master with credit terms and advances.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Search, Send, Check, X, ArrowRightLeft, Repeat, Pause, Play, Trash2, ReceiptIndianRupee, Wallet } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Tabs, Seg, Modal, Field, Empty, Updated, FilterChips } from '../../components/ui.jsx'
import { StackBar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import * as T from '../../domain/trade.js'
import { GST_RATES } from '../../domain/gst.js'
import { STATES, isGstin } from '../../lib/validate.js'
import { inrP, inrShort, maskGstin } from '../../lib/format.js'
import { fmtDate, fmtShort, addDays } from '../../lib/dates.js'
import { useBooks } from './useBooks.js'
import { VoucherDrawer } from './DayBook.jsx'

const COPY = {
  sales: { title: 'Sales', inv: 'Invoices', doc: 'estimate', docs: 'Estimates', party: 'Customer', parties: 'Customers', partyKind: 'customer', settle: 'Record receipt', settleType: 'receipt', settleField: 'party', newDoc: 'New estimate', notes: 'credit_note', notesLabel: 'Credit notes', voucher: 'sales' },
  purchase: { title: 'Purchases', inv: 'Bills', doc: 'po', docs: 'Purchase orders', party: 'Vendor', parties: 'Vendors', partyKind: 'vendor', settle: 'Record payment', settleType: 'payment', settleField: 'party', newDoc: 'New purchase order', notes: 'debit_note', notesLabel: 'Vendor credits (debit notes)', voucher: 'purchase' },
}

function DocModal({ kind, doc, onClose }) {
  const { eid, books, today, st } = useBooks(); const api = useApi(); const run = useRun()
  const isSale = T.DOC_KINDS[kind].posts === 'sales'
  const parties = books.accounts.filter((a) => a.entityId === eid && a.group === (isSale ? 'sundry_debtors' : 'sundry_creditors')).sort((a, b) => a.name.localeCompare(b.name))
  const items = (books.items || []).filter((i) => i.entityId === eid)
  const [f, setF] = useState(() => doc ? { ...doc, lines: doc.lines.map((l) => ({ ...l, rate: l.rate / 100 })) } : { kind, partyId: parties[0]?.id || '', date: today, validTill: kind === 'estimate' ? addDays(today, 15) : '', notes: '', frequency: 'monthly', nextDate: today, endDate: '', lines: [{ itemId: '', desc: '', qty: 1, rate: 0, taxRate: 18 }] })
  const setLine = (i, p) => setF((x) => ({ ...x, lines: x.lines.map((l, k) => (k === i ? { ...l, ...p } : l)) }))
  const lines = f.lines.map((l) => ({ ...l, rate: Math.round(Number(l.rate) * 100) }))
  const tot = T.docTotals(lines)
  const save = () => { if (run(() => api.accounting.saveDoc(eid, { ...f, kind, lines }), doc ? 'Saved' : `${T.DOC_KINDS[kind].label} created`)) onClose() }
  return (
    <Modal title={doc ? `Edit ${doc.number}` : `New ${T.DOC_KINDS[kind].label.toLowerCase()}`} size="wide" onClose={onClose} footer={<><span className="grow small">Taxable {inrP(tot.taxable)} · GST {inrP(tot.tax)} · <b>Total {inrP(tot.total)}</b></span><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label={isSale ? 'Customer' : 'Vendor'}><select className="select" value={f.partyId} onChange={(e) => setF({ ...f, partyId: e.target.value })}>{parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label={kind === 'recurring' ? 'Start date' : 'Date'}><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value, nextDate: kind === 'recurring' && !doc ? e.target.value : f.nextDate })} /></Field>
        {kind === 'estimate' && <Field label="Valid till"><input type="date" className="input" value={f.validTill} onChange={(e) => setF({ ...f, validTill: e.target.value })} /></Field>}
        {kind === 'recurring' && <><Field label="Frequency"><select className="select" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{Object.keys(T.FREQ).map((k) => <option key={k}>{k}</option>)}</select></Field>
          <Field label="Next invoice on"><input type="date" className="input" value={f.nextDate} onChange={(e) => setF({ ...f, nextDate: e.target.value })} /></Field>
          <Field label="End date (optional)"><input type="date" className="input" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field></>}
        <Field label="Notes" className={kind === 'recurring' ? '' : 'span2'}><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="table-wrap mt"><table className="table dense"><thead><tr><th>{st.inventory ? 'Item / description' : 'Description'}</th><th className="amt">Qty</th><th className="amt">Rate ₹</th><th>GST</th><th className="amt">Amount</th><th /></tr></thead>
        <tbody>{f.lines.map((l, i) => (
          <tr key={i}>
            <td>{st.inventory && <select className="select mb-s" value={l.itemId} onChange={(e) => { const it = items.find((x) => x.id === e.target.value); setLine(i, { itemId: e.target.value, rate: it ? (isSale ? it.price : it.cost) / 100 : l.rate, taxRate: it ? it.rate : l.taxRate, desc: it ? '' : l.desc }) }}><option value="">— service / free text —</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select>}
              {!l.itemId && <input className="input" value={l.desc} placeholder="Description" onChange={(e) => setLine(i, { desc: e.target.value })} />}</td>
            <td><input className="input num" style={{ width: 80 }} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></td>
            <td><input className="input num" style={{ width: 110 }} value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></td>
            <td><select className="select" style={{ width: 80 }} value={l.taxRate} disabled={!!l.itemId} onChange={(e) => setLine(i, { taxRate: Number(e.target.value) })}>{[...new Set([...GST_RATES, 12, 28])].sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r}%</option>)}</select></td>
            <td className="amt">{inrP(T.lineTaxable(lines[i]))}</td>
            <td>{f.lines.length > 1 && <button className="icon-btn sm" title="Remove line" onClick={() => setF({ ...f, lines: f.lines.filter((_, k) => k !== i) })}><Trash2 size={13} /></button>}</td>
          </tr>))}</tbody></table></div>
      <Button size="sm" className="mt-s" icon={Plus} onClick={() => setF({ ...f, lines: [...f.lines, { itemId: '', desc: '', qty: 1, rate: 0, taxRate: 18 }] })}>Add line</Button>
      <p className="tiny faint mt">{kind === 'recurring' ? 'Each run creates a draft sales invoice that still goes through review and posting — nothing posts automatically.' : 'Nothing is posted to the ledger until you convert this into a voucher; GST is split by place of supply when converted.'}</p>
    </Modal>
  )
}

function PartyModal({ kind, onClose }) {
  const { eid, st } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: '', gstin: '', stateCode: st.stateCode, creditDays: 30, email: '', phone: '' })
  const g = f.gstin.trim().toUpperCase(); const bad = g && !isGstin(g)
  return <Modal title={`New ${kind}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || bad} onClick={() => { if (run(() => api.accounting.createParty(eid, { ...f, gstin: g, kind }), `${kind === 'customer' ? 'Customer' : 'Vendor'} created`)) onClose() }}>Create</Button></>}>
    <div className="form-grid">
      <Field label="Name" className="span2"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="GSTIN (optional)" error={bad ? 'Format or checksum is invalid' : ''}><input className="input mono" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} /></Field>
      <Field label="State (place of supply)"><select className="select" value={g && !bad ? g.slice(0, 2) : f.stateCode} disabled={!!g && !bad} onChange={(e) => setF({ ...f, stateCode: e.target.value })}>{Object.entries(STATES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
      <Field label="Credit terms (days)"><input className="input num" value={f.creditDays} onChange={(e) => setF({ ...f, creditDays: e.target.value })} /></Field>
      <Field label="Email"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
    </div>
    <p className="tiny faint mt">Creates a party ledger under {kind === 'customer' ? 'Sundry debtors' : 'Sundry creditors'}. A GSTIN fixes the place of supply (intra-state CGST+SGST vs IGST).</p>
  </Modal>
}

function ConvertModal({ doc, onClose, onDone }) {
  const { eid, today } = useBooks(); const api = useApi(); const run = useRun()
  const [date, setDate] = useState(today); const [inv, setInv] = useState('')
  const isPo = doc.kind === 'po'
  return <Modal title={`Convert ${doc.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={isPo && !inv.trim()} onClick={() => { const r = run(() => api.accounting.convertDoc(doc.id, { date, invoiceNo: inv.trim() || undefined }), 'Draft voucher created — review and post it'); if (r) { onClose(); onDone(r.journalId) } }}>Create draft {isPo ? 'bill' : 'invoice'}</Button></>}>
    <div className="form-grid"><Field label={isPo ? 'Bill date' : 'Invoice date'}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label={isPo ? 'Vendor bill number' : 'Invoice number (blank = auto)'}><input className="input" value={inv} onChange={(e) => setInv(e.target.value)} /></Field></div>
    <p className="tiny faint mt">The draft follows the normal maker-checker route (submit → approve → post). {isPo ? 'Check quantities against goods received before posting.' : ''}</p>
  </Modal>
}

export default function Trade({ kind = 'sales' }) {
  const { eid, books, asOf, fy } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const c = COPY[kind]
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') || 'invoices'; const status = sp.get('status') || 'all'; const party = sp.get('party') || ''
  const set = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n) }
  const [q, setQ] = useState(''); const [modal, setModal] = useState(null); const [open, setOpen] = useState(null)
  const s = useMemo(() => T.settlement(books, eid, { asOf, kind }), [books, eid, asOf, kind])
  const docs = (books.docs || []).filter((d) => d.entityId === eid && T.DOC_KINDS[d.kind].posts === c.voucher && d.kind !== 'recurring')
  const recurring = (books.docs || []).filter((d) => d.entityId === eid && d.kind === 'recurring')
  const canEdit = can(user, 'accounting.create')
  const shown = s.docs.filter((d) => (status === 'all' || (status === 'open' ? d.open > 0 : d.status === status)) && (!party || d.party.id === party) && (!q || `${d.number} ${d.invoiceNo} ${d.party.name}`.toLowerCase().includes(q.toLowerCase())))
  const notes = books.journals.filter((j) => j.entityId === eid && j.type === c.notes && j.status === 'posted' && j.date >= fy.start)
  const due = recurring.reduce((n, t) => n + T.dueRuns(t, asOf).filter((d) => !t.runs.some((r) => r.date === d)).length, 0)
  const pname = (id) => books.accounts.find((a) => a.id === id)?.name || '—'
  const settle = (d) => nav(`/accounting/${eid}/voucher?type=${c.settleType}&party=${encodeURIComponent(d.party.id)}&amount=${d.open}&ref=${encodeURIComponent(d.invoiceNo || d.number || '')}`)
  const tabs = [['invoices', c.inv, s.docs.filter((d) => d.open > 0).length], ['docs', c.docs, docs.filter((d) => ['draft', 'sent', 'accepted'].includes(d.status)).length], ...(kind === 'sales' ? [['recurring', 'Recurring', recurring.filter((t) => t.status === 'active').length]] : []), ['parties', c.parties], ['notes', c.notesLabel]]
  return (
    <>
      <div className="grid g4 mb">
        <Tile onClick={() => { set('tab', 'invoices'); set('status', 'open') }}><div className="small muted">Outstanding</div><div className="big-num">{inrShort(s.totals.outstanding / 100)}</div><div className="tiny faint">{s.docs.filter((d) => d.open > 0).length} open {c.inv.toLowerCase()}</div></Tile>
        <Tile onClick={() => set('status', 'overdue')}><div className="small muted">Overdue (past credit terms)</div><div className="big-num" style={{ color: s.totals.overdue ? 'var(--bad)' : undefined }}>{inrShort(s.totals.overdue / 100)}</div><div className="tiny faint">{s.docs.filter((d) => d.status === 'overdue').length} {c.inv.toLowerCase()}</div></Tile>
        <Tile onClick={() => set('tab', 'parties')}><div className="small muted">{kind === 'sales' ? 'Customer advances' : 'Advances to vendors'}</div><div className="big-num">{inrShort(s.totals.advance / 100)}</div><div className="tiny faint">unapplied {kind === 'sales' ? 'receipts' : 'payments'}</div></Tile>
        <Tile><div className="small muted">Settled vs open</div><div className="mt-s"><StackBar parts={[{ label: 'Settled', value: s.docs.reduce((t, d) => t + d.settled, 0), tone: 'ok' }, { label: 'Open', value: s.totals.outstanding - s.totals.overdue, tone: 'info' }, { label: 'Overdue', value: s.totals.overdue, tone: 'bad' }]} /></div><div className="tiny faint mt-s">{fy.label} · FIFO allocation</div></Tile>
      </div>
      <Tabs value={tab} onChange={(v) => { const n = new URLSearchParams(); n.set('tab', v); setSp(n) }} tabs={tabs} />

      {tab === 'invoices' && <>
        <div className="row wrap mb"><Seg value={status} onChange={(v) => set('status', v === 'all' ? '' : v)} options={[['all', 'All'], ['open', 'Open'], ['overdue', 'Overdue'], ['partial', 'Part-paid'], ['paid', 'Paid']]} />
          <div className="search-pill" style={{ maxWidth: 280 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Number or ${c.party.toLowerCase()}`} /></div>
          <span className="grow" /><FilterChips filters={{ [c.party.toLowerCase()]: party && pname(party), status: status !== 'all' ? status : null }} onClear={(k) => set(k === 'status' ? 'status' : 'party', '')} /><Updated extra={`as of ${fmtDate(asOf)}`} />
          {canEdit && <Button variant="primary" icon={Plus} onClick={() => nav(`/accounting/${eid}/voucher?type=${c.voucher}`)}>New {kind === 'sales' ? 'invoice' : 'bill'}</Button>}</div>
        <Tile pad={false}>{!shown.length ? <Empty title={`No ${c.inv.toLowerCase()} in this view`} /> : <div className="table-wrap" style={{ maxHeight: '60vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Date</th><th>Voucher</th><th>{kind === 'sales' ? 'Invoice no.' : 'Bill no.'}</th><th>{c.party}</th><th className="amt">Total</th><th className="amt">Settled</th><th className="amt">Open</th><th>Due</th><th>Status</th><th /></tr></thead>
          <tbody>{shown.map((d) => <tr key={d.j.id} className="click" onClick={() => setOpen(d.j.id)}>
            <td className="small nowrap">{fmtShort(d.date)}</td><td className="mono tiny">{d.isOpening ? 'Opening' : d.number}</td><td className="small">{d.invoiceNo || '—'}</td><td className="small">{d.party.name}</td>
            <td className="amt">{inrP(d.total)}</td><td className="amt">{inrP(d.settled)}</td><td className="amt"><b>{d.open ? inrP(d.open) : '—'}</b></td>
            <td className="small nowrap" style={{ color: d.status === 'overdue' ? 'var(--bad)' : undefined }}>{fmtShort(d.dueDate)}{d.status === 'overdue' && <span className="tiny"> · {d.days}d</span>}</td>
            <td><Chip tone={T.INV_STATUS[d.status].tone} dot>{T.INV_STATUS[d.status].label}</Chip></td>
            <td>{d.open > 0 && canEdit && <Button size="xs" icon={kind === 'sales' ? ReceiptIndianRupee : Wallet} onClick={(e) => { e.stopPropagation(); settle(d) }}>{c.settle}</Button>}</td>
          </tr>)}</tbody></table></div>}</Tile>
        <p className="tiny faint mt">Settlement applies each {c.party.toLowerCase()}'s {kind === 'sales' ? 'receipts and credit notes' : 'payments and debit notes'} to the oldest open {kind === 'sales' ? 'invoice' : 'bill'} first (FIFO). Due date = voucher date + the party's credit terms.</p>
      </>}

      {tab === 'docs' && <>
        <div className="row mb"><span className="small muted grow">{kind === 'sales' ? 'Quotations sent to customers. Accepted estimates convert into a draft sales invoice.' : 'Orders placed on vendors. Convert to a draft purchase bill when the vendor’s invoice arrives.'}</span>{canEdit && <Button variant="primary" icon={Plus} onClick={() => setModal({ type: 'doc', kind: c.doc })}>{c.newDoc}</Button>}</div>
        <Tile pad={false}>{!docs.length ? <Empty title={`No ${c.docs.toLowerCase()} yet`} /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Number</th><th>Date</th><th>{c.party}</th><th className="amt">Total</th><th>{kind === 'sales' ? 'Valid till' : 'Lines'}</th><th>Status</th><th /></tr></thead>
          <tbody>{docs.map((d) => { const expired = d.kind === 'estimate' && d.validTill && d.validTill < asOf && ['draft', 'sent'].includes(d.status); return <tr key={d.id}>
            <td className="mono tiny">{d.number}</td><td className="small nowrap">{fmtShort(d.date)}</td><td className="small">{pname(d.partyId)}{d.notes && <div className="tiny faint">{d.notes}</div>}</td><td className="amt">{inrP(d.total)}</td>
            <td className="small">{kind === 'sales' ? (d.validTill ? <span style={{ color: expired ? 'var(--warn)' : undefined }}>{fmtShort(d.validTill)}{expired ? ' · lapsed' : ''}</span> : '—') : `${d.lines.length} line(s)`}</td>
            <td><Chip tone={T.DOC_STATUS[d.status].tone} dot>{T.DOC_STATUS[d.status].label}</Chip></td>
            <td className="nowrap">{canEdit && <div className="row gap-s">
              {d.status === 'draft' && <><Button size="xs" onClick={() => setModal({ type: 'doc', kind: d.kind, doc: d })}>Edit</Button><Button size="xs" icon={Send} onClick={() => run(() => api.accounting.setDocStatus(d.id, 'sent'), 'Marked as sent')}>Send</Button></>}
              {d.status === 'sent' && d.kind === 'estimate' && <><Button size="xs" icon={Check} onClick={() => run(() => api.accounting.setDocStatus(d.id, 'accepted'), 'Accepted')}>Accepted</Button><Button size="xs" icon={X} onClick={() => run(() => api.accounting.setDocStatus(d.id, 'declined'), 'Declined')}>Declined</Button></>}
              {['sent', 'accepted'].includes(d.status) && <Button size="xs" variant="primary" icon={ArrowRightLeft} onClick={() => setModal({ type: 'convert', doc: d })}>Convert</Button>}
              {d.status === 'converted' && d.convertedJournalId && <Button size="xs" onClick={() => setOpen(d.convertedJournalId)}>Open voucher</Button>}
            </div>}</td>
          </tr> })}</tbody></table></div>}</Tile>
      </>}

      {tab === 'recurring' && <>
        <div className="row mb"><span className="small muted grow">{due ? `${due} invoice run(s) are due — generating creates drafts for review.` : 'No runs due today.'}</span>{canEdit && <><Button icon={Repeat} disabled={!due} onClick={() => run(() => api.accounting.runRecurring(eid), (n) => `${n} draft invoice(s) created`)}>Generate due invoices</Button><Button variant="primary" icon={Plus} onClick={() => setModal({ type: 'doc', kind: 'recurring' })}>New template</Button></>}</div>
        <Tile pad={false}>{!recurring.length ? <Empty icon={Repeat} title="No recurring invoices">Set up retainers and subscriptions once; drafts appear on schedule.</Empty> : <table className="table dense"><thead><tr><th>Template</th><th>Customer</th><th className="amt">Per run</th><th>Frequency</th><th>Next</th><th>Runs</th><th>Status</th><th /></tr></thead>
          <tbody>{recurring.map((t) => <tr key={t.id}><td className="small"><span className="mono tiny">{t.number}</span><div className="tiny faint">{t.lines[0]?.desc}</div></td><td className="small">{pname(t.partyId)}</td><td className="amt">{inrP(t.total)}</td><td className="small">{t.frequency}</td>
            <td className="small" style={{ color: t.status === 'active' && t.nextDate <= asOf ? 'var(--warn)' : undefined }}>{t.status === 'closed' ? '—' : fmtShort(t.nextDate)}</td>
            <td className="small">{t.runs.length}{t.runs.length > 0 && <a className="link tiny" onClick={() => setOpen(t.runs.at(-1).journalId)}> · last</a>}</td>
            <td><Chip tone={T.DOC_STATUS[t.status].tone} dot>{T.DOC_STATUS[t.status].label}</Chip></td>
            <td className="nowrap">{canEdit && t.status !== 'closed' && <div className="row gap-s">{t.status === 'active' ? <Button size="xs" icon={Pause} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'paused'), 'Paused')}>Pause</Button> : <Button size="xs" icon={Play} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'active'), 'Resumed')}>Resume</Button>}<Button size="xs" onClick={() => setModal({ type: 'doc', kind: 'recurring', doc: t })}>Edit</Button></div>}</td></tr>)}</tbody></table>}</Tile>
      </>}

      {tab === 'parties' && <>
        <div className="row mb"><span className="small muted grow">{s.parties.length} {c.parties.toLowerCase()} · terms drive due dates and overdue flags.</span>{canEdit && <Button variant="primary" icon={Plus} onClick={() => setModal({ type: 'party' })}>New {c.party.toLowerCase()}</Button>}</div>
        <Tile pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>{c.party}</th><th>GSTIN</th><th>Terms</th><th className="amt">Outstanding</th><th className="amt">Overdue</th><th className="amt">Advance</th><th>Last activity</th><th /></tr></thead>
          <tbody>{[...s.parties].sort((a, b) => b.outstanding - a.outstanding || a.party.name.localeCompare(b.party.name)).map((p) => <tr key={p.party.id}>
            <td className="small"><a className="link" onClick={() => nav(`/accounting/${eid}/ledgers?acc=${encodeURIComponent(p.party.id)}`)}><b>{p.party.name}</b></a><div className="tiny faint">{STATES[p.party.stateCode]?.name || ''}</div></td>
            <td className="mono tiny">{p.party.gstin ? maskGstin(p.party.gstin) : <span className="faint">unregistered</span>}</td>
            <td>{canEdit ? <select className="select" style={{ width: 'auto' }} value={p.terms} onChange={(e) => run(() => api.accounting.setCreditDays(p.party.id, e.target.value), 'Terms updated')}>{[...new Set([0, 7, 15, 21, 30, 45, 60, 90, p.terms])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n ? `${n} days` : 'Immediate'}</option>)}</select> : `${p.terms} days`}</td>
            <td className="amt">{p.outstanding ? inrP(p.outstanding) : '—'}</td><td className="amt" style={{ color: p.overdue ? 'var(--bad)' : undefined }}>{p.overdue ? inrP(p.overdue) : '—'}</td><td className="amt">{p.advance ? inrP(p.advance) : '—'}</td>
            <td className="small">{p.lastActivity ? fmtShort(p.lastActivity) : '—'}</td>
            <td>{p.outstanding > 0 && <Button size="xs" onClick={() => { const n = new URLSearchParams(); n.set('tab', 'invoices'); n.set('party', p.party.id); n.set('status', 'open'); setSp(n) }}>Open items</Button>}</td>
          </tr>)}</tbody></table></div></Tile>
      </>}

      {tab === 'notes' && <Tile pad={false}>{!notes.length ? <Empty title={`No ${c.notesLabel.toLowerCase()} in ${fy.label}`}>{canEdit && <Button size="sm" className="mt-s" onClick={() => nav(`/accounting/${eid}/voucher?type=${c.notes}`)}>New {kind === 'sales' ? 'credit note' : 'debit note'}</Button>}</Empty> : <table className="table dense"><thead><tr><th>Date</th><th>Number</th><th>{c.party}</th><th>Against</th><th className="amt">Amount</th></tr></thead>
        <tbody>{notes.map((j) => <tr key={j.id} className="click" onClick={() => setOpen(j.id)}><td className="small">{fmtShort(j.date)}</td><td className="mono tiny">{j.number}</td><td className="small">{pname(j.partyId)}</td><td className="small">{j.meta?.gst?.invoiceNo || j.ref || '—'}</td><td className="amt">{inrP(j.meta?.gst?.total || 0)}</td></tr>)}</tbody></table>}</Tile>}

      {modal?.type === 'doc' && <DocModal kind={modal.kind} doc={modal.doc} onClose={() => setModal(null)} />}
      {modal?.type === 'party' && <PartyModal kind={c.partyKind} onClose={() => setModal(null)} />}
      {modal?.type === 'convert' && <ConvertModal doc={modal.doc} onClose={() => setModal(null)} onDone={(id) => setOpen(id)} />}
      {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  )
}
export const Sales = () => <Trade kind="sales" />
export const Purchases = () => <Trade kind="purchase" />
