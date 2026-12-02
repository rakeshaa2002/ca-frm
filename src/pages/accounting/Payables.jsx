// What suppliers are owed and by when (with MSME limits), online payment batches, and progress milestones.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Check, Download, Wallet, Send, Trash2, BadgeCheck } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Button, Chip, Drawer, Field, IconButton, Modal } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as F from '../../domain/finance.js'
import { userName } from '../../state/selectors.js'
import { toCsv, download } from '../../lib/csv.js'
import { inrP, inrShort, maskAcc } from '../../lib/format.js'
import { addDays, diffDays, fmtDate, fmtShort, isoOfMs } from '../../lib/dates.js'
import { AskReason, DataTable, DateInput, EntryButtons, Head, LedgerPicker, Money, Note, Num, PartyPicker, RATE_OPTIONS, Select, Stage, Stat, enteredText, useCan, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { useBooks } from './useBooks.js'

export function PaymentDues() {
  const { eid, books, today, asOf } = useBooks(); const api = useApi(); const nav = useNavigate(); const { enter, dialog } = useEnter(); const create = useCan('accounting.create')
  const [pick, setPick] = useState({}); const [batch, setBatch] = useState(null); const [voucher, setVoucher] = useState(null)
  const rows = useMemo(() => F.paymentDues(books, eid, asOf).map((d) => ({ ...d, id: `${d.j.id}|${d.party.id}` })), [books, eid, asOf])
  const sum = (list) => list.reduce((t, r) => t + r.open, 0)
  const late = rows.filter((r) => r.payBy < today), week = rows.filter((r) => r.payBy >= today && r.payBy <= addDays(today, 7)), msme = rows.filter((r) => r.msme)
  const chosen = rows.filter((r) => pick[r.id] && r.payable > 0)
  const noBank = [...new Set(chosen.filter((r) => !r.party.bank?.acc).map((r) => r.party.name))]
  const setAll = (on) => setPick(on ? Object.fromEntries(rows.filter((r) => r.payable > 0 && r.payBy <= addDays(today, 7)).map((r) => [r.id, true])) : {})
  return (
    <>
      <Head title="Payment dues" help="Open supplier bills, earliest first. Choose some to make an online payment batch." />
      <div className="bk-stats">
        <Stat label="Overdue" value={inrShort(sum(late) / 100)} tone={late.length ? 'bad' : undefined} hint={`${late.length} bill(s)`} /><Stat label="Due in 7 days" value={inrShort(sum(week) / 100)} tone={week.length ? 'warn' : undefined} hint={`${week.length} bill(s)`} />
        <Stat label="Owed to MSMEs" value={inrShort(sum(msme) / 100)} hint={`${msme.filter((r) => r.msme.due < today).length} past the legal limit`} /><Stat label="Total" value={inrShort(sum(rows) / 100)} />
      </div>
      <DataTable rows={rows} rowKey={(r) => r.id} onRow={(r) => setVoucher(r.j.id)} file="payment-dues" placeholder="Supplier or bill" search={(r) => `${r.party.name} ${r.invoiceNo} ${r.number}`} empty="Nothing is due to suppliers"
        tabs={[['all', 'All'], ['late', 'Overdue', (r) => r.payBy < today], ['week', 'Next 7 days', (r) => r.payBy >= today && r.payBy <= addDays(today, 7)], ['msme', 'MSME', (r) => !!r.msme]]}
        tools={create && <Button size="sm" onClick={() => setAll(!chosen.length)}>{chosen.length ? 'Clear' : 'Choose all due'}</Button>}
        cols={[
          ...(create ? [{ h: '', w: 34, c: (r) => <input type="checkbox" aria-label={`Choose ${r.invoiceNo || r.number}`} disabled={r.payable <= 0} checked={!!pick[r.id]} onClick={(e) => e.stopPropagation()} onChange={(e) => setPick({ ...pick, [r.id]: e.target.checked })} /> }] : []),
          { h: 'Pay by', c: (r) => <span style={r.payBy < today ? { color: 'var(--bad)', fontWeight: 600 } : r.payBy <= addDays(today, 7) ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{fmtDate(r.payBy)}{r.late > 0 && <div className="tiny">{r.late} days late</div>}</span>, csv: (r) => r.payBy },
          { h: 'Supplier', c: (r) => <><b>{r.party.name}</b>{r.msme && <> <Chip tone={r.msme.due < today ? 'bad' : 'violet'} title={`Pay by ${fmtDate(r.msme.due)}`}>MSME, {r.msme.days} days</Chip></>}{!r.party.bank?.acc && <div className="tiny faint">No bank details</div>}</>, csv: (r) => r.party.name },
          { h: 'Bill', c: (r) => <>{r.j.type === 'opening' ? 'Opening balance' : r.invoiceNo || r.number}<div className="tiny faint">{fmtDate(r.date)}</div></>, csv: (r) => r.invoiceNo || r.number },
          { h: 'Bill total', amt: true, c: (r) => inrP(r.total), csv: (r) => (r.total / 100).toFixed(2) },
          { h: 'To pay', amt: true, c: (r) => <><b>{inrP(r.open)}</b>{r.inBatch > 0 && <div className="tiny faint">{inrP(r.inBatch)} in a batch</div>}</>, csv: (r) => (r.open / 100).toFixed(2) },
          { h: '', c: (r) => create && r.payable > 0 && <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/bill-payments?new=1&party=${encodeURIComponent(r.party.id)}&bill=${r.j.id}`) }}>Pay</Button> },
        ]} />
      <div className="mt-s"><Note>The date is the earlier of the credit terms and the MSME limit: 45 days with a written agreement, otherwise 15. The limit applies to micro and small manufacturers and service providers, not traders. Late MSME payments can be claimed as an expense only when paid, and may carry interest. The limit is counted from the bill date here; by law it starts when the goods or service are accepted.</Note></div>
      {chosen.length > 0 && <div className="bk-bar"><span className="grow small"><b>{chosen.length} bill(s), {inrP(chosen.reduce((t, r) => t + r.payable, 0))}</b>{noBank.length > 0 && <span style={{ color: 'var(--bad)' }}> · Add bank details for {noBank.join(', ')}</span>}</span><Button variant="primary" icon={Send} disabled={noBank.length > 0} onClick={() => setBatch({ bankId: L.accountsOf(books, eid).find((a) => a.group === 'bank_accounts')?.id || '', date: today, amounts: Object.fromEntries(chosen.map((r) => [r.id, r.payable])) })}>Make online payment batch</Button></div>}
      {batch && <Modal title="New online payment batch" size="wide" onClose={() => setBatch(null)} footer={<><span className="grow"><b>{inrP(Object.values(batch.amounts).reduce((t, v) => t + v, 0))}</b></span><Button onClick={() => setBatch(null)}>Cancel</Button><Button variant="primary" icon={Send} onClick={() => enter(() => api.finance.createPaymentRun(eid, { bankId: batch.bankId, date: batch.date, lines: chosen.map((r) => ({ billId: r.j.id, partyId: r.party.id, amount: batch.amounts[r.id] || 0 })) }), (r) => `${r.number} sent for approval`, (r) => { setBatch(null); setPick({}); nav(`/accounting/${eid}/online-payments?open=${r.id}`) })}>Send for approval</Button></>}>
        <div className="bk-fields"><Field label="Pay from"><LedgerPicker groups={['bank_accounts']} value={batch.bankId} label="Pay from" onChange={(v) => setBatch({ ...batch, bankId: v })} /></Field><Field label="Payment date"><DateInput value={batch.date} min={today} onChange={(v) => setBatch({ ...batch, date: v })} /></Field></div>
        <div className="table-wrap mt"><table className="table dense"><thead><tr><th>Supplier</th><th>Bill</th><th>Account</th><th className="amt" style={{ width: 150 }}>Amount</th></tr></thead><tbody>{chosen.map((r) => <tr key={r.id}><td className="small"><b>{r.party.name}</b></td><td className="small">{r.invoiceNo || r.number}</td><td className="small mono">{r.party.bank?.acc ? maskAcc(r.party.bank.acc) : '—'}</td><td><Money aria-label={`Amount for ${r.invoiceNo || r.number}`} value={batch.amounts[r.id]} onChange={(v) => setBatch((x) => ({ ...x, amounts: { ...x.amounts, [r.id]: v } }))} /></td></tr>)}</tbody></table></div>
        <div className="mt"><Note>Someone else must approve the batch, even if you are a partner. TDS is not deducted here, so use Bill Payment when TDS is due on payment.</Note></div>
      </Modal>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </>
  )
}

// ───────────── online payments ─────────────
function RunDrawer({ id, onClose }) {
  const { eid, books, db, today } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const r = (books.paymentRuns || []).find((x) => x.id === id && x.entityId === eid)
  const [date, setDate] = useState(today); const [refs, setRefs] = useState({}); const [voucher, setVoucher] = useState(null)
  if (!r) return null
  const people = F.payees(books, r), own = r.createdBy === user.id, approver = can(user, 'accounting.approve')
  const recent = (p) => p.party.bank?.changedAt && !p.party.bank.isNew && diffDays(today, isoOfMs(p.party.bank.changedAt)) < 30
  const decide = (ok, note) => run(() => api.finance.decidePaymentRun(eid, id, ok, note), ok ? 'Approved' : 'Rejected')
  const file = () => { const rows = run(() => api.finance.paymentFile(eid, id), 'Bank file downloaded (recorded)'); if (rows) download(`${r.number.replace(/\//g, '-')}.csv`, toCsv([['Beneficiary', 'Account number', 'IFSC', 'Amount', 'Reference'], ...rows])) }
  return (
    <Drawer wide title={`Payment batch ${r.number}`} subtitle={`${inrP(r.total)} on ${fmtDate(r.date)}`} onClose={onClose} footer={<>
      {['submitted', 'approved'].includes(r.status) && (own || approver) && <AskReason label={own ? 'Withdraw' : 'Reject'} title={`${own ? 'Withdraw' : 'Reject'} ${r.number}?`} tone="danger" onDone={(v) => decide(false, v)} />}
      {r.status === 'submitted' && approver && !own && <Button variant="primary" icon={Check} onClick={() => decide(true)}>Approve</Button>}
      {r.status === 'approved' && approver && <Button icon={Download} onClick={file}>Bank file</Button>}
    </>}>
      <div className="row wrap gap-s mb"><Stage stage={F.RUN_STATUS[r.status]} />{r.note && <span className="small muted">{r.note}</span>}</div>
      {r.status === 'submitted' && own && <div className="bk-msg info mb">Someone else must approve this batch.</div>}
      {people.map((p) => (
        <div key={p.party.id} className="mb" style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>
          <div className="row sb"><b className="small">{p.party.name}</b><b>{inrP(p.amount)}</b></div>
          <div className="small muted">{p.party.bank ? <>{p.party.bank.name} <span className="mono">{maskAcc(p.party.bank.acc)}</span> · {p.party.bank.ifsc}</> : 'No bank details'}</div>
          {recent(p) && <div className="bk-msg warn mt-s">{userName(db, p.party.bank.changedBy)} changed these bank details on {fmtShort(isoOfMs(p.party.bank.changedAt))}. Confirm them by phone before paying.</div>}
          <div className="small mt-s">{p.bills.map((b) => <div key={b.billId} className="row sb"><button type="button" className="bk-link" onClick={() => setVoucher(b.billId)}>{b.invoiceNo}</button><span>{inrP(b.amount)}</span></div>)}</div>
          {r.status === 'approved' && can(user, 'accounting.post') && <Field label="Bank reference (UTR)" className="mt-s"><input className="input mono" aria-label={`UTR for ${p.party.name}`} value={refs[p.party.id] || ''} onChange={(e) => setRefs({ ...refs, [p.party.id]: e.target.value.toUpperCase() })} /></Field>}
        </div>
      ))}
      {r.status === 'approved' && can(user, 'accounting.post') && <div className="row wrap"><Field label="Date paid"><DateInput value={date} max={today} onChange={setDate} /></Field><span className="grow" /><Button variant="primary" icon={Wallet} onClick={() => run(() => api.finance.payRun(eid, id, { date, refs }), (n) => `${n} payment(s) posted`)}>Record as paid</Button></div>}
      {r.vouchers?.length > 0 && <div className="small mt"><b>Payment vouchers</b>{r.vouchers.map((v) => <div key={v}><button type="button" className="bk-link" onClick={() => setVoucher(v)}>{books.journals.find((j) => j.id === v)?.number}</button></div>)}</div>}
      <p className="tiny faint mt">Made by {userName(db, r.createdBy)}{r.decidedBy ? `. ${r.status === 'rejected' ? 'Rejected' : 'Approved'} by ${userName(db, r.decidedBy)}` : ''}{r.paidBy ? `. Recorded as paid by ${userName(db, r.paidBy)} on ${fmtDate(r.paidOn)}` : ''}</p>
      <Note>This app does not send money. Download the file, upload it in net banking, then record the references. The columns are a sample: match your bank’s format. The file has full account numbers, so each download is recorded.</Note>
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
    </Drawer>
  )
}
export function OnlinePayments() {
  const { eid, books, db } = useBooks(); const nav = useNavigate(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const rows = (books.paymentRuns || []).filter((r) => r.entityId === eid)
  return (
    <>
      <Head title="Online payments" help="Pay several suppliers together: prepare, approve, upload the file to your bank, then record the references.">{create && <Button variant="primary" icon={Plus} onClick={() => nav(`/accounting/${eid}/payment-dues`)}>Choose bills to pay</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file="online-payments" empty="No payment batches yet" placeholder="Number or supplier" search={(r) => `${r.number} ${F.payees(books, r).map((p) => p.party.name).join(' ')}`} tabs={[['all', 'All'], ['open', 'In progress', (r) => ['submitted', 'approved'].includes(r.status)], ['paid', 'Paid', (r) => r.status === 'paid']]}
        cols={[{ h: 'Batch', c: (r) => <b className="mono">{r.number}</b>, csv: (r) => r.number }, { h: 'Date', c: (r) => fmtShort(r.date), csv: (r) => r.date }, { h: 'Suppliers', c: (r) => F.payees(books, r).map((p) => p.party.name).join(', '), csv: (r) => F.payees(books, r).map((p) => p.party.name).join('; ') }, { h: 'Bills', amt: true, c: (r) => r.lines.length, csv: (r) => r.lines.length }, { h: 'Total', amt: true, c: (r) => <b>{inrP(r.total)}</b>, csv: (r) => (r.total / 100).toFixed(2) }, { h: 'Made by', c: (r) => userName(db, r.createdBy), csv: (r) => userName(db, r.createdBy) }, { h: 'Status', c: (r) => <Stage stage={F.RUN_STATUS[r.status]} />, csv: (r) => F.RUN_STATUS[r.status].label }]} />
      {sp.get('open') && <RunDrawer key={sp.get('open')} id={sp.get('open')} onClose={() => setSp({})} />}
    </>
  )
}

// ───────────── progress milestones ─────────────
function PlanForm({ plan, onClose }) {
  const { eid } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => plan || { title: '', partyId: '', ledgerId: '', value: 0, taxRate: 18, steps: [{ name: '', pct: '', dueOn: '' }, { name: '', pct: '', dueOn: '' }] })
  const set = (patch) => setF((x) => ({ ...x, ...patch })), setStep = (i, patch) => setF((x) => ({ ...x, steps: x.steps.map((s, n) => (n === i ? { ...s, ...patch } : s)) }))
  const total = f.steps.reduce((t, s) => t + (Number(s.pct) || 0), 0)
  return (
    <Modal title={plan ? plan.title : 'New milestone plan'} size="wide" onClose={onClose} footer={<><span className="grow small" style={Math.abs(total - 100) > 1e-6 ? { color: 'var(--bad)' } : undefined}>{Math.round(total * 100) / 100}% of 100%</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.finance.saveMilestone(eid, f), 'Saved')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Contract for" className="full"><input className="input" autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="Supplier or contractor"><PartyPicker supplier value={f.partyId} label="Supplier or contractor" onChange={(v) => set({ partyId: v })} /></Field>
        <Field label="Asset or expense ledger"><LedgerPicker groups={['fixed_assets', 'purchases', 'direct_expenses', 'indirect_expenses']} filter={(a) => !a.tags?.includes('stock_issue')} value={f.ledgerId} label="Asset or expense ledger" onChange={(v) => set({ ledgerId: v })} /></Field>
        <Field label="Contract value before GST"><Money value={f.value} onChange={(v) => set({ value: v })} /></Field><Field label="GST"><Select value={f.taxRate} onChange={(v) => set({ taxRate: Number(v) })} options={RATE_OPTIONS} /></Field>
      </div>
      <div className="table-wrap mt"><table className="table dense" style={{ minWidth: 520 }}><thead><tr><th>Milestone</th><th className="amt">Percent</th><th className="amt">Amount</th><th>Expected by</th><th /></tr></thead><tbody>{f.steps.map((s, i) => <tr key={i}><td><input className="input" aria-label={`Milestone ${i + 1}`} value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} /></td><td style={{ width: 100 }}><Num aria-label={`Percent ${i + 1}`} value={s.pct} onChange={(v) => setStep(i, { pct: v })} /></td><td className="amt">{inrP(Math.round((f.value * (Number(s.pct) || 0)) / 100))}</td><td style={{ width: 160 }}><DateInput aria-label={`Expected by ${i + 1}`} value={s.dueOn} onChange={(v) => setStep(i, { dueOn: v })} /></td><td style={{ width: 36 }}>{f.steps.length > 1 && <IconButton icon={Trash2} className="sm" size={14} label={`Remove milestone ${i + 1}`} onClick={() => set({ steps: f.steps.filter((_, n) => n !== i) })} />}</td></tr>)}</tbody></table></div>
      <Button size="sm" className="mt-s" icon={Plus} onClick={() => set({ steps: [...f.steps, { name: '', pct: '', dueOn: '' }] })}>Add milestone</Button>
    </Modal>
  )
}
function PlanDrawer({ id, onClose, onEdit }) {
  const { eid, books, db, today, fy } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun(); const { enter, dialog } = useEnter(); const edit = useCan('accounting.create')
  const m = (books.milestones || []).find((x) => x.id === id && x.entityId === eid)
  const [act, setAct] = useState(null); const [voucher, setVoucher] = useState(null)
  if (!m) return null
  const day = today > fy.end ? fy.end : today
  const billed = m.steps.filter((s) => F.milestoneStage(books, s).key === 'billed').reduce((t, s) => t + s.amount, 0)
  return (
    <Drawer wide title={m.title} subtitle={`${m.number} · ${books.accounts.find((a) => a.id === m.partyId)?.name}`} onClose={onClose} footer={edit && !m.steps.some((s) => s.doneOn || s.journalId) && <Button onClick={onEdit}>Edit plan</Button>}>
      <div className="bk-stats"><Stat label="Contract" value={inrP(m.value)} hint={`before ${m.taxRate}% GST`} /><Stat label="Billed" value={inrP(billed)} /><Stat label="To be billed" value={inrP(m.value - billed)} /></div>
      {m.steps.map((s) => {
        const stage = F.milestoneStage(books, s), maker = s.doneBy === user.id, j = books.journals.find((x) => x.id === s.journalId)
        const certify = stage.key === 'done' && can(user, 'accounting.approve') && (!maker || can(user, 'accounting.post_direct'))
        return (
          <div key={s.id} className="mb" style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>
            <div className="row wrap sb"><b className="small">{s.name}</b><Stage stage={stage} /></div>
            <div className="small muted">{s.pct}% · {inrP(s.amount)}{s.dueOn ? ` · expected by ${fmtDate(s.dueOn)}` : ''}</div>
            {s.doneOn && <div className="small mt-s">{s.note} <span className="muted">({fmtShort(s.doneOn)}, {userName(db, s.doneBy)}){s.certifiedBy ? ` · certified by ${userName(db, s.certifiedBy)}${s.selfApproved ? ', who also marked it as done' : ''}` : ''}</span></div>}
            {j && <div className="small mt-s">Bill <button type="button" className="bk-link" onClick={() => setVoucher(j.id)}>{j.meta.gst.invoiceNo}</button> <span className="muted">{L.JSTATUS[j.status].label}</span></div>}
            <div className="row wrap gap-s mt-s">
              {edit && stage.key === 'open' && <Button size="sm" onClick={() => setAct({ s, type: 'done', on: today, note: '' })}>Mark as done</Button>}
              {stage.key === 'done' && !certify && <span className="small muted">{maker ? 'Someone else must certify this.' : 'Waiting to be certified.'}</span>}
              {certify && <><AskReason size="sm" label="Not finished" title="What is not finished?" onDone={(v) => run(() => api.finance.certifyMilestone(eid, m.id, s.id, false, v), 'Sent back')} /><Button size="sm" variant="primary" icon={BadgeCheck} onClick={() => run(() => api.finance.certifyMilestone(eid, m.id, s.id, true), 'Certified')}>Certify</Button></>}
              {edit && stage.key === 'certified' && <Button size="sm" variant="primary" onClick={() => setAct({ s, type: 'bill', invoiceNo: '', date: day, refDate: day })}>Enter bill</Button>}
            </div>
          </div>
        )
      })}
      <Note>Certifying records that the work was checked. The bill then goes through the normal approval. Check whether TDS on contracts (section 194C) applies when you pay.</Note>
      {act?.type === 'done' && <Modal title={`${act.s.name}: done`} onClose={() => setAct(null)} footer={<><Button onClick={() => setAct(null)}>Cancel</Button><Button variant="primary" disabled={!act.note.trim()} onClick={() => { if (run(() => api.finance.milestoneDone(eid, m.id, act.s.id, act), 'Sent to be certified')) setAct(null) }}>Save</Button></>}>
        <div className="bk-fields"><Field label="Finished on"><DateInput value={act.on} max={today} onChange={(v) => setAct({ ...act, on: v })} /></Field><Field label="What was completed" className="full"><input className="input" autoFocus value={act.note} onChange={(e) => setAct({ ...act, note: e.target.value })} /></Field></div></Modal>}
      {act?.type === 'bill' && <Modal title={`Bill for ${act.s.name}`} onClose={() => setAct(null)} footer={<><Button onClick={() => setAct(null)}>Cancel</Button><EntryButtons size="sm" onSave={(action) => enter(() => api.finance.billMilestone(eid, m.id, act.s.id, act, { action }), enteredText('Bill'), () => setAct(null))} /></>}>
        <div className="bk-fields"><Field label="Supplier’s bill no." className="full"><input className="input" autoFocus value={act.invoiceNo} onChange={(e) => setAct({ ...act, invoiceNo: e.target.value })} /></Field><Field label="Date on the bill"><DateInput value={act.refDate} max={act.date} onChange={(v) => setAct({ ...act, refDate: v })} /></Field><Field label="Entry date"><DateInput value={act.date} min={fy.start} max={fy.end} onChange={(v) => setAct({ ...act, date: v })} /></Field></div>
        <p className="small mt">{inrP(act.s.amount)} plus {m.taxRate}% GST, charged to {books.accounts.find((a) => a.id === m.ledgerId)?.name}.</p></Modal>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </Drawer>
  )
}
export function Milestones() {
  const { eid, books } = useBooks(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const [form, setForm] = useState(null)
  const due = sp.get('v') === 'due', open = sp.get('open')
  const show = (id) => setSp({ ...(due ? { v: 'due' } : {}), ...(id ? { open: id } : {}) })
  const plans = (books.milestones || []).filter((m) => m.entityId === eid)
  const name = (id) => books.accounts.find((a) => a.id === id)?.name || ''
  const steps = plans.flatMap((m) => m.steps.map((s) => ({ id: `${m.id}|${s.id}`, m, s, stage: F.milestoneStage(books, s) })))
  return (
    <>
      <Head title={due ? 'Milestones to certify or bill' : 'Progress milestones'} help={due ? 'Work that is done and needs checking, and checked work that needs a bill.' : 'Contracts billed in stages as the work is finished.'}>{create && !due && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New milestone plan</Button>}</Head>
      {due ? <DataTable rows={steps.filter((x) => ['done', 'certified'].includes(x.stage.key))} onRow={(x) => show(x.m.id)} empty="Nothing is waiting" cols={[{ h: 'Contract', c: (x) => <><b>{x.m.title}</b><div className="tiny faint">{name(x.m.partyId)}</div></> }, { h: 'Milestone', c: (x) => x.s.name }, { h: 'Done on', c: (x) => fmtShort(x.s.doneOn) }, { h: 'Amount before GST', amt: true, c: (x) => inrP(x.s.amount) }, { h: 'Status', c: (x) => <Stage stage={x.stage} /> }]} />
        : <DataTable rows={plans} onRow={(m) => show(m.id)} file="milestones" empty="No milestone plans yet" placeholder="Contract or supplier" search={(m) => `${m.title} ${m.number} ${name(m.partyId)}`}
          cols={[{ h: 'Plan', c: (m) => <span className="mono tiny">{m.number}</span>, csv: (m) => m.number }, { h: 'Contract', c: (m) => <b>{m.title}</b>, csv: (m) => m.title }, { h: 'Supplier', c: (m) => name(m.partyId), csv: (m) => name(m.partyId) }, { h: 'Value before GST', amt: true, c: (m) => inrP(m.value), csv: (m) => (m.value / 100).toFixed(2) }, { h: 'Done', c: (m) => `${m.steps.filter((s) => s.doneOn).length} of ${m.steps.length}`, csv: (m) => m.steps.filter((s) => s.doneOn).length }, { h: 'Billed', amt: true, c: (m) => inrP(m.steps.filter((s) => F.milestoneStage(books, s).key === 'billed').reduce((t, s) => t + s.amount, 0)) }, { h: 'Next', c: (m) => { const s = m.steps.find((x) => F.milestoneStage(books, x).key !== 'billed'); return s ? <>{s.name} <Chip tone={F.milestoneStage(books, s).tone}>{F.milestoneStage(books, s).label}</Chip></> : <Chip tone="ok">Completed</Chip> } }]} />}
      {open && <PlanDrawer key={open} id={open} onClose={() => show('')} onEdit={() => { setForm({ plan: plans.find((m) => m.id === open) }); show('') }} />}
      {form && <PlanForm plan={form.plan} onClose={() => setForm(null)} />}
    </>
  )
}
