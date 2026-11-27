import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Send, Wallet, Ban, BellRing, CheckCircle2, XCircle, FilePlus2, Trash2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Confirm, Updated, Empty, FilterChips } from '../../components/ui.jsx'
import { StackBar } from '../../components/viz.jsx'
import { invoiceBalance, invoiceState, INV_STATE, EXTRA_STATUS, extraAmount, invoiceTotals } from '../../domain/billing.js'
import { can } from '../../domain/rbac.js'
import { receivables, leakage, entityName, userName } from '../../state/selectors.js'
import { inr, inrShort } from '../../lib/format.js'
import { fmtShort, addDays, diffDays } from '../../lib/dates.js'

function NewInvoice({ onClose, preset }) {
  const { db } = useDb(); const api = useApi(); const run = useRun(); const today = useToday()
  const [entityId, setEntityId] = useState(preset?.entityId || db.entities[0].id)
  const [lines, setLines] = useState(preset?.lines || [{ desc: '', amount: '' }])
  const e = db.entities.find((x) => x.id === entityId)
  const t = invoiceTotals(lines.map((l) => ({ amount: Number(l.amount) || 0 })), db.firm.stateCode, e.stateCode)
  return (
    <Modal title="New invoice (draft)" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.billing.createInvoice({ entityId, lines, date: today, dueDate: addDays(today, 15) }), 'Draft created — approve to send')) onClose() }}>Save draft</Button></>}>
      <Field label="Client"><select className="select" value={entityId} onChange={(ev) => setEntityId(ev.target.value)}>{db.entities.map((x) => <option key={x.id} value={x.id}>{x.tradeName}</option>)}</select></Field>
      <table className="table vgrid mt"><thead><tr><th>Description</th><th className="amt" style={{ width: 160 }}>Amount (₹)</th><th /></tr></thead><tbody>{lines.map((l, i) => <tr key={i}><td><input className="input" value={l.desc} onChange={(ev) => setLines(lines.map((x, k) => (k === i ? { ...x, desc: ev.target.value } : x)))} /></td><td><input className="input num right" value={l.amount} onChange={(ev) => setLines(lines.map((x, k) => (k === i ? { ...x, amount: ev.target.value } : x)))} /></td><td><button className="icon-btn sm" onClick={() => setLines(lines.filter((_, k) => k !== i))} disabled={lines.length < 2}><Trash2 size={13} /></button></td></tr>)}</tbody></table>
      <Button size="sm" icon={Plus} className="mt-s" onClick={() => setLines([...lines, { desc: '', amount: '' }])}>Line</Button>
      <div className="col gap-s mt small" style={{ alignItems: 'flex-end' }}><span>Taxable {inr(t.taxable, { dec: 2 })}</span><span>{t.intra ? `CGST ${inr(t.cgst, { dec: 2 })} + SGST ${inr(t.sgst, { dec: 2 })}` : `IGST ${inr(t.igst, { dec: 2 })}`} (SAC 9982 @ 18%)</span><b>Total {inr(t.total, { dec: 2 })}</b></div>
    </Modal>
  )
}
function PaymentModal({ inv, onClose }) {
  const { db } = useDb(); const api = useApi(); const run = useRun(); const today = useToday()
  const e = db.entities.find((x) => x.id === inv.entityId)
  const bal = invoiceBalance(inv)
  const defTds = e.tan ? Math.round(inv.taxable * 0.1 * 100) / 100 : 0
  const [f, setF] = useState({ date: today, amount: Math.round((bal - defTds) * 100) / 100, tds: defTds, mode: 'NEFT', ref: '' })
  return (
    <Modal title={`Record payment — ${inv.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.billing.recordPayment(inv.id, f), 'Payment recorded; receipt posted to firm books') !== undefined) onClose() }}>Record</Button></>}>
      <div className="small muted mb">Balance due {inr(bal, { dec: 2 })} · {e.tan ? 'client deducts TDS u/s 194J' : 'no TDS expected'}</div>
      <div className="form-grid"><Field label="Date"><input type="date" className="input" value={f.date} onChange={(ev) => setF({ ...f, date: ev.target.value })} /></Field><Field label="Mode"><select className="select" value={f.mode} onChange={(ev) => setF({ ...f, mode: ev.target.value })}>{['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Amount received"><input className="input num" value={f.amount} onChange={(ev) => setF({ ...f, amount: ev.target.value })} /></Field><Field label="TDS deducted"><input className="input num" value={f.tds} onChange={(ev) => setF({ ...f, tds: ev.target.value })} /></Field>
        <Field label="Reference (UTR / cheque)"><input className="input" value={f.ref} onChange={(ev) => setF({ ...f, ref: ev.target.value })} /></Field></div>
    </Modal>
  )
}
function ClientApproval({ x, onClose }) {
  const api = useApi(); const run = useRun(); const [ev, setEv] = useState('')
  return <Modal title="Record client approval" center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ev.trim()} onClick={() => { if (run(() => api.billing.recordClientApprovalExtra(x.id, { approved: true, evidence: ev }), 'Client approval recorded — now billable')) onClose() }}>Record approval</Button></>}><p className="small mb">{x.description} — {inr(extraAmount(x))}</p><Field label="Evidence"><input className="input" autoFocus value={ev} onChange={(e) => setEv(e.target.value)} placeholder="e.g. email from client dated…" /></Field><p className="tiny faint mt-s">Clients can also approve directly in their portal.</p></Modal>
}

export default function Billing() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') || 'invoices'; const status = sp.get('status') || ''
  const [creating, setCreating] = useState(null); const [paying, setPaying] = useState(null); const [voiding, setVoiding] = useState(null); const [clientOk, setClientOk] = useState(null); const [log, setLog] = useState(false)
  const rec = useMemo(() => receivables(db, today), [db, today]); const leak = useMemo(() => leakage(db, today), [db, today])
  const manage = can(user, 'billing.manage')
  const inv = db.invoices.filter((v) => !status || invoiceState(v, today) === status).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.status === 'draft' ? -1 : 1))
  const setTab = (t) => setSp({ tab: t })
  return (
    <>
      <PageHeader title="Billing" subtitle="The firm’s own invoices and collections — posted to the firm’s books, never a client’s." actions={<>{can(user, 'extrawork.log') && <Button icon={FilePlus2} onClick={() => setLog(true)}>Log extra work</Button>}{manage && <Button variant="primary" icon={Plus} onClick={() => setCreating({})}>New invoice</Button>}</>} />
      <div className="grid g4 mb">
        {[['Outstanding', inrShort(rec.total), 'receivables'], ['Overdue', inrShort(rec.overdue), 'receivables'], ['Unbilled (approved extra work)', inr(db.extraWork.filter((x) => x.status === 'billable').reduce((s, x) => s + extraAmount(x), 0)), 'extra'], ['Revenue leakage', inrShort(leak.total), 'leakage']].map(([l, v, t]) => <button key={l} className="kpi" onClick={() => setTab(t)}><span className="v">{v}</span><span className="l">{l}</span></button>)}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['invoices', 'Invoices', db.invoices.length], ['receivables', 'Receivables'], ['extra', 'Extra work', db.extraWork.filter((x) => !['invoiced', 'rejected', 'in_scope'].includes(x.status)).length], ['leakage', 'Revenue leakage'], ['scope', 'Engagements & scope']]} />
      {tab === 'invoices' && (
        <Tile pad={false}>
          <div className="row wrap" style={{ padding: 12 }}>{['', 'draft', 'sent', 'partially_paid', 'overdue', 'paid', 'void'].map((s) => <button key={s} className={`chip ${status === s ? 't-accent' : 't-neutral'}`} style={{ border: 0 }} onClick={() => setSp(s ? { tab, status: s } : { tab })}>{s ? INV_STATE[s][0] : 'All'}</button>)}<span className="grow" /><Updated /></div>
          <div className="table-wrap" style={{ maxHeight: '62vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Invoice</th><th>Client</th><th>For</th><th className="amt">Total</th><th className="amt">Balance</th><th>Status</th><th>Due</th><th /></tr></thead>
            <tbody>{inv.map((v) => { const s = invoiceState(v, today); const bal = invoiceBalance(v); return (
              <tr key={v.id}><td className="mono">{v.number || 'DRAFT'}<div className="tiny faint">{fmtShort(v.date)}</div></td><td className="small">{entityName(db, v.entityId)}</td><td className="small ellipsis" style={{ maxWidth: 280 }}>{v.lines[0]?.desc}{v.lines.length > 1 ? ` +${v.lines.length - 1}` : ''}{v.extraWorkIds?.length ? <Chip tone="violet">extra work</Chip> : null}</td>
                <td className="amt">{inr(v.total, { dec: 2 })}</td><td className="amt">{s === 'void' ? '—' : inr(bal, { dec: 2 })}</td><td><Chip tone={INV_STATE[s][1]} dot>{INV_STATE[s][0]}</Chip></td><td className="small" style={{ color: s === 'overdue' ? 'var(--bad)' : undefined }}>{fmtShort(v.dueDate)}</td>
                <td className="nowrap">{manage && (v.status === 'draft' ? <><Button size="xs" variant="primary" icon={Send} onClick={() => run(() => api.billing.approveInvoice(v.id), (n) => `Invoice ${n} sent and posted to firm books`)}>Approve & send</Button><Button size="xs" icon={Ban} onClick={() => setVoiding(v)} /></> : v.status === 'sent' && bal > 0.5 ? <><Button size="xs" icon={Wallet} onClick={() => setPaying(v)}>Payment</Button><Button size="xs" icon={BellRing} onClick={() => run(() => api.billing.sendReminder(v.id), 'Reminder sent')} /></> : null)}</td></tr>) })}</tbody></table></div>
        </Tile>
      )}
      {tab === 'receivables' && (
        <div className="col gap-l">
          <Tile title={`Outstanding ${inr(rec.total)} · overdue ${inr(rec.overdue)}`}><StackBar parts={[{ label: 'Not due', value: rec.buckets[0], tone: 'ok' }, { label: '1–30 d overdue', value: rec.buckets[1], tone: 'warn' }, { label: '31–60 d', value: rec.buckets[2], tone: 'risk' }, { label: '60+ d', value: rec.buckets[3], tone: 'bad' }]} /><div className="row sb tiny faint mt-s"><span>Not due {inrShort(rec.buckets[0])}</span><span>1–30 d {inrShort(rec.buckets[1])}</span><span>31–60 d {inrShort(rec.buckets[2])}</span><span>60+ d {inrShort(rec.buckets[3])}</span></div></Tile>
          <Tile pad={false}><table className="table"><thead><tr><th>Client</th><th>Invoice</th><th className="amt">Balance</th><th>Overdue</th><th /></tr></thead><tbody>{rec.rows.sort((a, b) => b.overdueDays - a.overdueDays).map((r) => <tr key={r.inv.id}><td className="small">{entityName(db, r.inv.entityId)}</td><td className="mono">{r.inv.number}</td><td className="amt">{inr(r.bal, { dec: 2 })}</td><td>{r.overdueDays > 0 ? <Chip tone={r.overdueDays > 30 ? 'bad' : 'warn'} dot>{r.overdueDays} d</Chip> : <Chip tone="ok">Not due</Chip>}</td><td className="nowrap">{manage && <><Button size="xs" icon={BellRing} onClick={() => run(() => api.billing.sendReminder(r.inv.id), 'Reminder sent')}>Remind</Button><Button size="xs" icon={Wallet} onClick={() => setPaying(r.inv)}>Payment</Button></>}</td></tr>)}</tbody></table></Tile>
        </div>
      )}
      {tab === 'extra' && (
        <Tile pad={false}>
          <p className="small muted" style={{ padding: '12px 14px 0' }}>Flow: staff log → manager review → scope check → client approval (portal/evidence) → billable → draft invoice. Unapproved work can never be invoiced.</p>
          <table className="table"><thead><tr><th>Work</th><th>Client</th><th>Logged by</th><th className="amt">Value</th><th>Status</th><th /></tr></thead>
            <tbody>{db.extraWork.map((x) => <tr key={x.id}><td className="small"><b>{x.description}</b><div className="tiny faint">{x.hours} h × {inr(x.rate)} · {fmtShort(x.date)}{x.reviewNote ? ` · ${x.reviewNote}` : ''}</div></td><td className="small">{entityName(db, x.entityId)}</td><td className="small">{userName(db, x.loggedBy)}</td><td className="amt">{inr(extraAmount(x))}</td><td><Chip tone={EXTRA_STATUS[x.status].tone} dot>{EXTRA_STATUS[x.status].label}</Chip></td>
              <td className="nowrap">
                {x.status === 'logged' && can(user, 'extrawork.approve') && x.loggedBy !== user.id && <><Button size="xs" variant="primary" icon={CheckCircle2} onClick={() => run(() => api.billing.reviewExtra(x.id, { approve: true, outOfScope: true }), 'Approved — client approval requested via portal')}>Out of scope</Button><Button size="xs" onClick={() => run(() => api.billing.reviewExtra(x.id, { approve: true, outOfScope: false, note: 'Within engagement scope' }), 'Marked in scope')}>In scope</Button><Button size="xs" icon={XCircle} onClick={() => run(() => api.billing.reviewExtra(x.id, { approve: false, note: 'Not chargeable' }), 'Rejected')} /></>}
                {x.status === 'client_approval' && can(user, 'extrawork.approve') && <Button size="xs" onClick={() => setClientOk(x)}>Record client approval</Button>}
                {x.status === 'billable' && manage && <Button size="xs" variant="primary" icon={FilePlus2} onClick={() => run(() => api.billing.extraToInvoice([x.id]), 'Added to draft invoice')}>Add to draft invoice</Button>}
                {x.status === 'invoiced' && <span className="tiny faint">{db.invoices.find((v) => v.id === x.invoiceId)?.number || 'draft invoice'}</span>}
              </td></tr>)}</tbody></table>
        </Tile>
      )}
      {tab === 'leakage' && (
        <div className="grid g2">
          <Tile title={`Revenue leakage — ${inr(leak.total)}`}>{Object.entries(leak.byKind).map(([k, v]) => <div key={k} className="row sb small" style={{ padding: '5px 0' }}><span>{k}</span><b className="num">{inr(v)}</b></div>)}<p className="tiny faint mt-s">Value at standard rates. Out-of-scope hours come from timesheets flagged by staff but never logged as extra work.</p></Tile>
          <Tile title="Items">{leak.items.sort((a, b) => b.value - a.value).map((x, i) => <div key={i} className="list-item"><span className="grow small"><b>{x.item ? x.item.description : x.ts.notes || 'Out-of-scope time'}</b><span className="tiny muted" style={{ display: 'block' }}>{entityName(db, x.item?.entityId || x.ts?.entityId)} · {x.kind} · {x.days} d old{x.ts ? ` · ${userName(db, x.ts.userId)} ${x.ts.hours} h` : ''}</span></span><b className="num small">{inr(x.value)}</b></div>)}</Tile>
        </div>
      )}
      {tab === 'scope' && (
        <Tile pad={false}><table className="table dense"><thead><tr><th>Client</th><th>Engagement</th><th>Frequency</th><th className="amt">Fee</th><th>Billing terms</th><th>SLA</th><th>Team</th></tr></thead>
          <tbody>{db.engagements.map((g) => <tr key={g.id} className="click" onClick={() => nav(`/clients/${g.entityId}`)}><td className="small">{entityName(db, g.entityId)}</td><td className="small"><b>{g.name}</b><div className="tiny faint">{g.scope?.join(' · ')}</div></td><td className="small">{g.frequency}</td><td className="amt">{inr(g.fee)}</td><td className="small">{g.billingTerms}</td><td className="tiny muted">{g.sla}</td><td className="tiny">{userName(db, g.team?.preparer)}</td></tr>)}</tbody></table></Tile>
      )}
      {creating && <NewInvoice preset={creating} onClose={() => setCreating(null)} />}
      {paying && <PaymentModal inv={paying} onClose={() => setPaying(null)} />}
      {clientOk && <ClientApproval x={clientOk} onClose={() => setClientOk(null)} />}
      {voiding && <Confirm title={`Void ${voiding.number || 'draft'}?`} body={<span className="small">{voiding.journalId ? 'The posting in the firm’s books will be reversed (never deleted).' : 'The draft will be discarded.'}</span>} input={{ label: 'Reason', required: true }} tone="danger" confirmLabel="Void" onClose={() => setVoiding(null)} onConfirm={(r) => { run(() => api.billing.voidInvoice(voiding.id, r), 'Voided'); setVoiding(null) }} />}
      {log && <LogExtra onClose={() => setLog(false)} />}
    </>
  )
}
export function LogExtra({ onClose, entityId }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const today = useToday()
  const ents = db.entities.filter((e) => !entityId || e.id === entityId)
  const [f, setF] = useState({ entityId: entityId || ents[0]?.id, description: '', hours: 2, rate: 1500, date: today })
  return (
    <Modal title="Log extra (out-of-scope) work" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.billing.logExtra(f), 'Logged — your manager will review it')) onClose() }}>Log</Button></>}>
      <div className="col">
        <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{ents.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="What did you do?"><textarea className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. Reconciled FY 24-25 GSTR-2A mismatches for a department query" /></Field>
        <div className="form-grid"><Field label="Hours"><input className="input num" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field><Field label="Rate (₹/h)"><input className="input num" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field></div>
        <p className="tiny faint">Logged by {user.name}. Nothing is billed until a manager approves it and the client accepts the fee.</p>
      </div>
    </Modal>
  )
}
export { diffDays }
