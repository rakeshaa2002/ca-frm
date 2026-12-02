// Post-dated cheques (kept out of the accounts until banked or released) and cheques returned unpaid.
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Ban, Landmark, Pencil } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.js'
import { Button, Drawer, Field, Modal, Chip } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import * as F from '../../domain/finance.js'
import { userName } from '../../state/selectors.js'
import { inrP, inrShort } from '../../lib/format.js'
import { addMonths, fmtDate, fmtShort } from '../../lib/dates.js'
import { AskReason, DataTable, DateInput, EntryButtons, EntryPreview, Head, LedgerPicker, Money, Note, PartyPicker, Picker, Select, Stage, Stat, enteredText, useCan, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { useBooks } from './useBooks.js'

const billNo = (j) => (j.type === 'opening' ? 'Opening balance' : j.meta?.gst?.invoiceNo || j.ref || j.number)

function PdcForm({ dir, pdc, onClose }) {
  const { eid, books, today } = useBooks(); const api = useApi(); const run = useRun()
  const received = dir === 'in'
  const [f, setF] = useState(() => pdc || { dir, partyId: '', chequeNo: '', amount: 0, on: today, chequeDate: '', bank: '', bankId: L.accountsOf(books, eid).find((a) => a.group === 'bank_accounts')?.id || '', notes: '', alloc: [] })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const bills = f.partyId ? L.openItems(books, eid, { asOf: today, kind: received ? 'receivable' : 'payable', partyId: f.partyId })[0]?.bills.filter((b) => b.open) || [] : []
  const amt = (id) => f.alloc.find((a) => a.id === id)?.amt || 0
  const total = bills.reduce((t, b) => t + amt(b.j.id), 0)
  return (
    <Modal title={pdc ? `Cheque ${pdc.chequeNo}` : `New post-dated cheque ${received ? 'received' : 'issued'}`} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.partyId || !f.chequeNo || !f.amount || total > f.amount} onClick={() => { if (run(() => api.finance.savePdc(eid, { ...f, alloc: bills.map((b) => ({ id: b.j.id, amt: amt(b.j.id) })) }), 'Saved')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label={received ? 'Received from' : 'Given to'} className="full"><PartyPicker supplier={!received} autoFocus={!pdc} value={f.partyId} label={received ? 'Received from' : 'Given to'} onChange={(v) => set({ partyId: v, alloc: [] })} /></Field>
        <Field label="Cheque number"><input className="input mono" inputMode="numeric" maxLength={6} value={f.chequeNo} onChange={(e) => set({ chequeNo: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Amount"><Money value={f.amount} onChange={(v) => set({ amount: v })} /></Field>
        <Field label={received ? 'Date received' : 'Date given'}><DateInput value={f.on} max={today} onChange={(v) => set({ on: v })} /></Field>
        <Field label="Date on the cheque"><DateInput value={f.chequeDate} min={f.on} onChange={(v) => set({ chequeDate: v })} /></Field>
        {received ? <Field label="Customer’s bank"><input className="input" value={f.bank} onChange={(e) => set({ bank: e.target.value })} /></Field> : <Field label="From our account"><LedgerPicker groups={['bank_accounts']} value={f.bankId} label="From our account" onChange={(v) => set({ bankId: v })} /></Field>}
        <Field label="Note"><input className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </div>
      {bills.length > 0 && <div className="mt"><b className="small">Bills it pays (optional)</b><div className="table-wrap"><table className="table dense"><tbody>{bills.map((b) => <tr key={b.j.id}><td className="small">{billNo(b.j)} <span className="muted">{fmtShort(b.j.date)}</span></td><td className="amt">{inrP(b.open)}</td><td style={{ width: 150 }}><Money aria-label={`Amount for ${billNo(b.j)}`} value={amt(b.j.id)} onChange={(v) => set({ alloc: [...f.alloc.filter((a) => a.id !== b.j.id), ...(v ? [{ id: b.j.id, amt: v }] : [])] })} /></td></tr>)}</tbody></table></div>{total > f.amount && <p className="small" style={{ color: 'var(--bad)' }}>The bills add up to more than the cheque.</p>}</div>}
      <div className="mt"><Note>Nothing is posted yet. The {received ? 'customer’s' : 'supplier’s'} balance changes when the cheque is {received ? 'banked' : 'released'}.</Note></div>
    </Modal>
  )
}

function PdcDrawer({ id, onClose, onEdit }) {
  const { eid, books, db, today } = useBooks(); const api = useApi(); const run = useRun(); const { enter, dialog } = useEnter(); const edit = useCan('accounting.create')
  const p = (books.pdcs || []).find((x) => x.id === id && x.entityId === eid)
  const [date, setDate] = useState(!p || p.chequeDate > today ? today : p.chequeDate > addMonths(today, -3) ? today : p.chequeDate)
  const [bankId, setBank] = useState(L.accountsOf(books, eid).find((a) => a.group === 'bank_accounts')?.id || '')
  const [voucher, setVoucher] = useState(null)
  if (!p) return null
  const received = p.dir === 'in', stage = F.pdcStage(books, p, today)
  const j = books.journals.find((x) => x.id === p.journalId)
  const waiting = ['held', 'due', 'stale'].includes(stage.key)
  return (
    <Drawer title={`Cheque ${p.chequeNo}`} subtitle={books.accounts.find((a) => a.id === p.partyId)?.name} onClose={onClose} footer={edit && waiting && <><AskReason label="Cancel" icon={Ban} title="Cancel this cheque?" body="Use this when the cheque was handed back or replaced." tone="danger" confirmLabel="Cancel cheque" onDone={(r) => run(() => api.finance.cancelPdc(eid, id, r), 'Cancelled')} /><Button icon={Pencil} onClick={onEdit}>Edit</Button></>}>
      <div className="mb"><Stage stage={stage} /></div>
      <div className="bk-kv">{[['Amount', inrP(p.amount)], ['Date on the cheque', fmtDate(p.chequeDate)], [received ? 'Received on' : 'Given on', fmtDate(p.on)], ['Valid until', fmtDate(addMonths(p.chequeDate, 3))], [received ? 'Customer’s bank' : 'From our account', received ? p.bank : books.accounts.find((a) => a.id === p.bankId)?.name], ['Note', p.notes], ['Cancelled', p.cancelled?.reason]].filter(([, v]) => v).map(([l, v]) => <div key={l}><span>{l}</span>{v}</div>)}</div>
      {p.alloc?.length > 0 && <div className="small mt"><b>Bills it pays</b>{p.alloc.map((a) => <div key={a.id}>{billNo(books.journals.find((x) => x.id === a.id) || {})}: {inrP(a.amt)}</div>)}</div>}
      {j && <div className="small mt"><b>Accounting entry</b><div><button type="button" className="bk-link" onClick={() => setVoucher(j.id)}>{j.number || 'Not posted yet'}</button> <span className="muted">{fmtDate(j.date)}</span></div></div>}
      {stage.key === 'stale' && <div className="bk-msg bad mt">Banks refuse a cheque more than 3 months after its date. {received ? 'Ask for a new one' : 'Issue a new one'}, then cancel this one.</div>}
      {edit && stage.key === 'held' && <div className="bk-msg info mt">This can be {received ? 'banked' : 'released'} from {fmtDate(p.chequeDate)}.</div>}
      {edit && stage.key === 'due' && <div className="mt" style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>
        <b className="small">{received ? 'Bank this cheque' : 'Release this cheque'}</b>
        <div className="bk-fields mt-s" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}><Field label="Date"><DateInput value={date} min={p.chequeDate} max={today} onChange={setDate} /></Field>{received && <Field label="Into"><LedgerPicker groups={['bank_accounts']} value={bankId} label="Into" onChange={setBank} /></Field>}</div>
        <div className="row wrap mt-s"><EntryButtons size="sm" draft={false} onSave={(action) => enter(() => api.finance.depositPdc(eid, id, { date, bankId }, { action }), enteredText(received ? 'Receipt' : 'Payment'))} /></div>
      </div>}
      <p className="tiny faint mt">Added by {userName(db, p.createdBy)}</p>
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </Drawer>
  )
}

export function PostDated({ dir }) {
  const { eid, books, today } = useBooks()
  const [sp, setSp] = useSearchParams()
  const create = useCan('accounting.create')
  const [form, setForm] = useState(null)
  const received = dir === 'in'
  const rows = useMemo(() => (books.pdcs || []).filter((p) => p.entityId === eid && p.dir === dir).map((p) => ({ id: p.id, p, stage: F.pdcStage(books, p, today), party: books.accounts.find((a) => a.id === p.partyId)?.name || '' })).sort((a, b) => a.p.chequeDate.localeCompare(b.p.chequeDate)), [books, eid, dir, today])
  const sum = (keys) => rows.filter((r) => keys.includes(r.stage.key)).reduce((t, r) => t + r.p.amount, 0)
  const open = sp.get('open')
  const pending = (r) => ['held', 'due', 'stale', 'entry'].includes(r.stage.key)
  return (
    <>
      <Head title={received ? 'Post-dated cheques received' : 'Post-dated cheques issued'} help={`Cheques dated for later. They reach the accounts only when they are ${received ? 'banked' : 'released'}.`}>{create && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New cheque</Button>}</Head>
      <div className="bk-stats">
        <Stat label={received ? 'To bank now' : 'To release now'} value={inrShort(sum(['due']) / 100)} tone={sum(['due']) ? 'warn' : undefined} hint={`${rows.filter((r) => r.stage.key === 'due').length} cheque(s)`} />
        <Stat label="Held for later" value={inrShort(sum(['held']) / 100)} hint={`${rows.filter((r) => r.stage.key === 'held').length} cheque(s)`} />
        <Stat label="Out of date" value={rows.filter((r) => r.stage.key === 'stale').length} tone={rows.some((r) => r.stage.key === 'stale') ? 'bad' : undefined} hint="older than 3 months" />
      </div>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={received ? 'pdc-received' : 'pdc-issued'} placeholder="Name or cheque number" empty="No cheques yet" search={(r) => `${r.party} ${r.p.chequeNo} ${r.p.bank}`}
        tabs={[['open', 'Pending', pending], ['all', 'All']]}
        cols={[
          { h: 'Date on cheque', c: (r) => <b>{fmtDate(r.p.chequeDate)}</b>, csv: (r) => r.p.chequeDate }, { h: 'Cheque', c: (r) => <span className="mono">{r.p.chequeNo}</span>, csv: (r) => r.p.chequeNo },
          { h: received ? 'Customer' : 'Supplier', c: (r) => r.party, csv: (r) => r.party }, { h: 'Bank', c: (r) => (received ? r.p.bank : books.accounts.find((a) => a.id === r.p.bankId)?.name), csv: (r) => (received ? r.p.bank : books.accounts.find((a) => a.id === r.p.bankId)?.name) },
          { h: 'Amount', amt: true, c: (r) => <b>{inrP(r.p.amount)}</b>, csv: (r) => (r.p.amount / 100).toFixed(2) }, { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label },
        ]} />
      {open && <PdcDrawer key={open} id={open} onClose={() => setSp({})} onEdit={() => { setForm({ pdc: books.pdcs.find((p) => p.id === open) }); setSp({}) }} />}
      {form && <PdcForm dir={dir} pdc={form.pdc} onClose={() => setForm(null)} />}
    </>
  )
}

// ───────────── returned cheques ─────────────
function ReturnForm({ onClose }) {
  const { eid, books, today, fy } = useBooks(); const api = useApi(); const { enter, dialog } = useEnter()
  const entries = useMemo(() => F.chequeEntries(books, eid), [books, eid])
  const [f, setF] = useState({ entryId: '', date: today, reason: 'Funds insufficient', charges: 0, recover: 0 })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const e = entries.find((x) => x.j.id === f.entryId)
  const build = useCallback(() => F.buildChequeReturn(books, { ...f, entityId: eid }), [books, f, eid])
  return (
    <Modal title="Record a returned cheque" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><EntryButtons draft={false} onSave={(action) => enter(() => api.finance.returnCheque(eid, f, { action }), enteredText('Cheque return'), onClose)} /></>}>
      <div className="bk-fields">
        <Field label="Which receipt or payment" className="full"><Picker autoFocus options={entries.map((x) => ({ id: x.j.id, name: `${x.name}: ${inrP(x.amount)}`, sub: `${x.j.type === 'receipt' ? 'Received' : 'Paid'} ${fmtDate(x.j.date)} · ${x.j.number}${x.j.ref ? ` · ${x.j.ref}` : ''}` }))} value={f.entryId} label="Which receipt or payment" placeholder="Name, amount or cheque number…" onChange={(v) => set({ entryId: v })} /></Field>
        <Field label="Date on the bank’s return memo"><DateInput value={f.date} min={e?.j.date || fy.start} max={fy.end} onChange={(v) => set({ date: v })} /></Field>
        <Field label="Reason"><Select value={f.reason} onChange={(v) => set({ reason: v })} options={F.CHEQUE_REASONS} /></Field>
        <Field label="Bank’s charges to us"><Money value={f.charges} onChange={(v) => set({ charges: v })} /></Field>
        {(!e || e.j.type === 'receipt') && <Field label="Charges to recover from the customer"><Money value={f.recover} onChange={(v) => set({ recover: v })} /></Field>}
      </div>
      {e && <div className="mt"><EntryPreview build={build} /></div>}
      <div className="mt"><Note>The bills it paid become open again. Charges recovered from a customer have no GST (CBIC circular 178/10/2022). Any TDS on the original entry stays.</Note></div>
      {dialog}
    </Modal>
  )
}
export function ChequeReturns() {
  const { eid, books, fy, today } = useBooks(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const [form, setForm] = useState(false)
  const rows = useMemo(() => books.journals.filter((j) => j.entityId === eid && j.type === 'cheque_return' && j.date >= fy.start && j.date <= fy.end).map((j) => { const from = books.journals.find((x) => x.id === j.meta.returnOf); return { id: j.id, j, from, party: books.accounts.find((a) => a.id === j.partyId)?.name || '', received: from?.type === 'receipt', stage: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : L.JSTATUS[j.status] } }).sort((a, b) => b.j.date.localeCompare(a.j.date)), [books, eid, fy])
  return (
    <>
      <Head title="Cheque returns" help="Cheques and transfers the bank returned unpaid. Recording one puts the amount back on the account.">{create && <Button variant="primary" icon={Landmark} disabled={fy.status === 'closed'} onClick={() => setForm(true)}>Record a return</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={`cheque-returns-${fy.short}`} placeholder="Name or reference" search={(r) => `${r.party} ${r.j.ref} ${r.j.narration}`} empty="No returned cheques"
        cols={[
          { h: 'Returned on', c: (r) => fmtDate(r.j.date), csv: (r) => r.j.date }, { h: 'Name', c: (r) => <><b>{r.party || '—'}</b><div className="tiny faint">{r.received ? 'Received from' : 'Paid to'}</div></>, csv: (r) => r.party }, { h: 'Reference', c: (r) => r.j.ref || '—', csv: (r) => r.j.ref || '' },
          { h: 'Reason', c: (r) => r.j.meta.reason, csv: (r) => r.j.meta.reason }, { h: 'Amount', amt: true, c: (r) => inrP(L.journalTotal(r.j)), csv: (r) => (L.journalTotal(r.j) / 100).toFixed(2) },
          { h: 'Send legal notice by', c: (r) => { if (!r.received || r.j.reversedById) return '—'; const d = F.dishonourDates(r.j.meta.memoOn); return <>{fmtDate(d.notice)}{d.notice < today && <> <Chip>Date passed</Chip></>}<div className="tiny faint">15 days to pay, then one month to complain</div></> }, csv: (r) => (r.received ? F.dishonourDates(r.j.meta.memoOn).notice : '') },
          { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label },
        ]} />
      <div className="mt-s"><Note>Notice dates are a guide under section 138 of the Negotiable Instruments Act, counted from the bank’s memo. Confirm them with the client’s lawyer.</Note></div>
      {sp.get('open') && <VoucherDrawer id={sp.get('open')} onClose={() => setSp({})} />}
      {form && <ReturnForm onClose={() => setForm(false)} />}
    </>
  )
}
