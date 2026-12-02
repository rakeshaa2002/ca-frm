// Customers, suppliers (with MSME and bank details) and collection follow-ups.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Pencil, BookOpen, FileText, Wallet, Phone, Mail, Eye } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.js'
import { Button, Chip, Drawer, Field, IconButton, Modal, Toggle, Empty } from '../../components/ui.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import * as L from '../../domain/ledger.js'
import { msmeDue } from '../../domain/erp.js'
import { settlement, dueDateOf } from '../../domain/trade.js'
import { userName } from '../../state/selectors.js'
import { STATES, isGstin, isIfsc, stateName } from '../../lib/validate.js'
import { inrP, inrShort, maskAcc, maskGstin, maskPan } from '../../lib/format.js'
import { diffDays, fmtDate, fmtShort, addDays } from '../../lib/dates.js'
import { DataTable, DateInput, Head, Money, Note, Num, Select, Stat, useCan } from './kit.jsx'
import { useBooks } from './useBooks.js'

const STATE_OPTIONS = [...Object.entries(STATES).map(([c, s]) => [c, s.name]).sort((a, b) => a[1].localeCompare(b[1])), ['96', 'Outside India']]
const SIZES = [['micro', 'Micro'], ['small', 'Small'], ['medium', 'Medium']]
const WORK = [['manufacturer', 'Manufacturer'], ['service', 'Service provider'], ['trader', 'Trader']]

// A saved number stays masked until someone chooses to change it.
function Secret({ label, value, masked, onChange, ...p }) {
  const [editing, setEditing] = useState(!value)
  if (!editing) return <Field label={label}><div className="row gap-s"><span className="mono grow">{masked}</span><Button size="xs" onClick={(e) => { e.preventDefault(); setEditing(true); onChange('') }}>Change</Button></div></Field>
  return <Field label={label} error={p.error}><input className="input mono" value={value} maxLength={p.maxLength} placeholder={p.placeholder} onChange={(e) => onChange(e.target.value.toUpperCase())} /></Field>
}

export function PartyForm({ supplier, initial = {}, onClose, onSaved }) {
  const { eid, books, st } = useBooks(); const api = useApi(); const run = useRun(); const reveal = useCan('clients.reveal')
  const p = initial.id ? initial : null
  const [f, setF] = useState(() => ({ id: p?.id, name: initial.name || '', gstin: p?.gstin || '', pan: p?.gstin ? '' : p?.pan || '', stateCode: p?.stateCode || st.stateCode, creditDays: String(p?.creditDays ?? 30), creditLimit: p?.creditLimit || 0, email: p?.email || '', phone: p?.phone || '', address: p?.address || '', shipTo: p?.shipTo || '', priceListId: p?.priceListId || '', agentId: p?.agentId || '', msme: p?.msme || { size: '', activity: '', udyam: '', agreement: false } }))
  const [bank, setBank] = useState(null); const [full, setFull] = useState('')
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const kind = supplier ? 'supplier' : 'customer'
  const lists = (books.priceLists || []).filter((l) => l.entityId === eid && l.side === (supplier ? 'purchase' : 'sales') && (l.active !== false || l.id === f.priceListId))
  const agents = (books.agents || []).filter((a) => a.entityId === eid && a.sides.includes(supplier ? 'purchase' : 'sales') && (a.active !== false || a.id === f.agentId))
  const bad = f.gstin && !isGstin(f.gstin)
  const msme = supplier && msmeDue({ msme: f.msme, creditDays: Number(f.creditDays) }, '2026-01-01')
  const save = () => { const id = run(() => api.erp.saveParty(eid, { ...f, kind, creditDays: f.creditDays === '' ? 0 : f.creditDays, ...(bank ? { bank } : {}) }), p ? 'Saved' : `${supplier ? 'Supplier' : 'Customer'} added`); if (id) onSaved ? onSaved(id) : onClose() }
  return (
    <Modal title={p ? p.name : `New ${kind}`} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || bad} onClick={save}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Secret label="GSTIN" value={f.gstin} masked={maskGstin(p?.gstin)} maxLength={15} placeholder="Leave blank if unregistered" error={bad ? 'Not a valid GSTIN' : ''} onChange={(v) => set({ gstin: v.trim() })} />
        {!f.gstin && <Secret label="PAN" value={f.pan} masked={maskPan(p?.pan)} maxLength={10} onChange={(v) => set({ pan: v.trim() })} />}
        <Field label="State"><Select value={f.gstin && !bad ? f.gstin.slice(0, 2) : f.stateCode} disabled={!!f.gstin && !bad} onChange={(v) => set({ stateCode: v })} options={STATE_OPTIONS} /></Field>
        <Field label="Credit days"><Num value={f.creditDays} onChange={(v) => set({ creditDays: v })} /></Field>
        {!supplier && <Field label="Credit limit" hint="blank for no limit"><Money value={f.creditLimit} onChange={(v) => set({ creditLimit: v })} /></Field>}
        <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Mobile"><input className="input" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Field label="Address" className="full"><input className="input" value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
        {!supplier && <Field label="Delivery address (if different)" className="full"><input className="input" value={f.shipTo} onChange={(e) => set({ shipTo: e.target.value })} /></Field>}
        {lists.length > 0 && <Field label="Price list"><Select value={f.priceListId} blank="Default" onChange={(v) => set({ priceListId: v })} options={lists.map((l) => [l.id, l.name])} /></Field>}
        {agents.length > 0 && <Field label={supplier ? 'Agent' : 'Salesman or agent'}><Select value={f.agentId} blank="None" onChange={(v) => set({ agentId: v })} options={agents.map((a) => [a.id, a.name])} /></Field>}
      </div>
      {supplier && <>
        <h4 className="mt mb-s" style={{ fontSize: 13 }}>MSME registration</h4>
        <div className="bk-fields">
          <Field label="Size"><Select value={f.msme.size} blank="Not an MSME" onChange={(v) => set({ msme: { ...f.msme, size: v, activity: v ? f.msme.activity || 'manufacturer' : '' } })} options={SIZES} /></Field>
          {f.msme.size && <><Field label="Work"><Select value={f.msme.activity} onChange={(v) => set({ msme: { ...f.msme, activity: v } })} options={WORK} /></Field>
            <Field label="Udyam number"><input className="input mono" value={f.msme.udyam} onChange={(e) => set({ msme: { ...f.msme, udyam: e.target.value.toUpperCase() } })} /></Field>
            <div className="bk-check"><Toggle on={f.msme.agreement} onChange={(v) => set({ msme: { ...f.msme, agreement: v } })} label="Payment terms agreed in writing" />Payment terms agreed in writing</div></>}
        </div>
        {f.msme.size && <div className="mt-s"><Note>{msme ? `Bills must be paid within ${msme.days} days of accepting the goods. Late amounts cannot be claimed as an expense until they are paid (section 43B(h) of the 1961 Act; section 37(2)(g) of the 2025 Act). Check the current law.` : 'The MSME payment limit does not apply to medium enterprises or traders.'}</Note></div>}
        <h4 className="mt mb-s" style={{ fontSize: 13 }}>Bank account for online payments</h4>
        {bank ? <div className="bk-fields">
          <Field label="Bank"><input className="input" value={bank.name} onChange={(e) => setBank({ ...bank, name: e.target.value })} /></Field>
          <Field label="Account number"><input className="input mono" inputMode="numeric" autoComplete="off" value={bank.acc} onChange={(e) => setBank({ ...bank, acc: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="IFSC" error={bank.ifsc && !isIfsc(bank.ifsc) ? 'Not a valid IFSC' : ''}><input className="input mono" maxLength={11} value={bank.ifsc} onChange={(e) => setBank({ ...bank, ifsc: e.target.value.toUpperCase() })} /></Field>
          {p?.bank && <p className="full tiny" style={{ color: 'var(--warn)' }}>Confirm new details by phone, using a number you already have. Whoever changes them cannot approve payments to this supplier for 30 days.</p>}
        </div> : <div className="row wrap">{p?.bank ? <><span className="small">{p.bank.name}</span><span className="mono small">{full || `${maskAcc(p.bank.acc)} · ${p.bank.ifsc}`}</span>{reveal && !full && <IconButton icon={Eye} className="sm" size={13} label="Show full account number (recorded)" onClick={() => { const v = run(() => api.erp.revealPartyBank(eid, p.id)); if (v) { setFull(v); setTimeout(() => setFull(''), 20000) } }} />}</> : <span className="small muted">Not added</span>}<Button size="xs" onClick={() => setBank({ name: '', acc: '', ifsc: '' })}>{p?.bank ? 'Change' : 'Add'}</Button></div>}
      </>}
    </Modal>
  )
}

function PartyList({ supplier }) {
  const { eid, books, asOf } = useBooks(); const nav = useNavigate()
  const create = useCan('accounting.create')
  const [form, setForm] = useState(null)
  const s = useMemo(() => settlement(books, eid, { asOf, kind: supplier ? 'purchase' : 'sales' }), [books, eid, asOf, supplier])
  const rows = s.parties.map((x) => ({ ...x, id: x.party.id })).sort((a, b) => b.net - a.net || a.party.name.localeCompare(b.party.name))
  const go = (to) => nav(`/accounting/${eid}/${to}`)
  const q = (id) => encodeURIComponent(id)
  return (
    <>
      <Head title={supplier ? 'Suppliers' : 'Customers'} help={supplier ? 'Who you buy from, with payment terms, MSME status and bank details.' : 'Who you sell to, with credit terms, price list and salesman.'}>{create && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New {supplier ? 'supplier' : 'customer'}</Button>}</Head>
      <div className="bk-stats">
        <Stat label={supplier ? 'To pay' : 'To receive'} value={inrShort(s.totals.outstanding / 100)} onClick={() => go(`${supplier ? 'purchases' : 'sales'}?tab=open`)} />
        <Stat label="Overdue" value={inrShort(s.totals.overdue / 100)} tone={s.totals.overdue ? 'bad' : undefined} onClick={() => go(supplier ? 'payment-dues' : 'collections')} />
        <Stat label="Advances" value={inrShort(s.totals.advance / 100)} onClick={() => go(`bill-adjustments${supplier ? '?v=payable' : ''}`)} />
      </div>
      <DataTable rows={rows} file={supplier ? 'suppliers' : 'customers'} placeholder="Name, mobile or state" empty={`No ${supplier ? 'suppliers' : 'customers'} yet`} onRow={create ? (r) => setForm(r.party) : undefined}
        search={(r) => `${r.party.name} ${r.party.phone || ''} ${r.party.email || ''} ${stateName(r.party.stateCode)}`}
        tabs={[['all', 'All'], ['due', supplier ? 'To pay' : 'To receive', (r) => r.net > 0], ['late', 'Overdue', (r) => r.overdue > 0], ...(supplier ? [['msme', 'MSME', (r) => !!r.party.msme?.size]] : [])]}
        cols={[
          { h: 'Name', c: (r) => <><b>{r.party.name}</b>{r.party.msme?.size && <> <Chip tone="violet">MSME {r.party.msme.size}</Chip></>}<div className="tiny faint">{[r.party.stateCode === '96' ? 'Outside India' : stateName(r.party.stateCode), r.party.phone].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.party.name },
          { h: 'GSTIN', c: (r) => <span className="mono tiny">{r.party.gstin ? maskGstin(r.party.gstin) : 'None'}</span> },
          { h: 'Credit', c: (r) => <>{r.terms ? `${r.terms} days` : 'Same day'}{r.party.creditLimit ? <div className="tiny" style={{ color: r.net > r.party.creditLimit ? 'var(--bad)' : 'var(--text-3)' }}>limit {inrShort(r.party.creditLimit / 100)}</div> : null}</>, csv: (r) => r.terms },
          { h: supplier ? 'To pay' : 'To receive', amt: true, c: (r) => (r.outstanding ? <b>{inrP(r.outstanding)}</b> : '—'), csv: (r) => (r.outstanding / 100).toFixed(2) },
          { h: 'Overdue', amt: true, c: (r) => (r.overdue ? <span style={{ color: 'var(--bad)' }}>{inrP(r.overdue)}</span> : '—'), csv: (r) => (r.overdue / 100).toFixed(2) },
          { h: 'Advance', amt: true, c: (r) => (r.advance ? inrP(r.advance) : '—'), csv: (r) => (r.advance / 100).toFixed(2) },
          { h: 'Last entry', c: (r) => (r.lastActivity ? fmtShort(r.lastActivity) : '—') },
          { h: '', c: (r) => <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><RowMenu label={`Actions for ${r.party.name}`} items={[
            ...(create ? [{ label: 'Edit', icon: Pencil, onClick: () => setForm(r.party) }, { label: supplier ? 'Pay' : 'Receive payment', icon: Wallet, onClick: () => go(`${supplier ? 'bill-payments' : 'payment-receipts'}?new=1&party=${q(r.id)}`) }] : []),
            { label: supplier ? 'Bills' : 'Invoices', icon: FileText, onClick: () => go(`${supplier ? 'purchases' : 'sales'}?party=${q(r.id)}`) },
            { label: 'Ledger', icon: BookOpen, onClick: () => go(`ledgers?acc=${q(r.id)}`) },
          ]} /></span> },
        ]} />
      {form && <PartyForm supplier={supplier} initial={form} onClose={() => setForm(null)} />}
    </>
  )
}
export const Customers = () => <PartyList />
export const Suppliers = () => <PartyList supplier />

// ───────────── collections ─────────────
// Was the promised amount received between the call and the promised date?
function promiseState(row, f, today) {
  if (!f.promiseAmt) return null
  const got = row.credits.filter((c) => c.j.date >= f.on && c.j.date <= f.promiseDate && !c.j.reversedById).reduce((t, c) => t + c.amt, 0)
  if (got >= f.promiseAmt) return { label: 'Kept', tone: 'ok' }
  return f.promiseDate < today ? { label: 'Not kept', tone: 'bad' } : { label: `By ${fmtShort(f.promiseDate)}`, tone: 'info' }
}

function FollowUp({ row, onClose }) {
  const { eid, books, db, today, asOf } = useBooks(); const api = useApi(); const run = useRun(); const nav = useNavigate(); const create = useCan('accounting.create')
  const blank = { mode: 'Call', note: '', promiseAmt: 0, promiseDate: '', nextOn: addDays(today, 3) }
  const [f, setF] = useState(blank)
  const set = (patch) => setF({ ...f, ...patch })
  const p = row.party
  const open = L.openItems(books, eid, { asOf, kind: 'receivable', partyId: p.id })[0].bills.filter((b) => b.open)
  const past = (books.followUps || []).filter((x) => x.entityId === eid && x.partyId === p.id)
  const mail = () => {
    if (!run(() => api.erp.logShare(eid, { number: `Statement for ${p.name}`, how: 'email' }))) return
    const text = [`Dear ${p.name},`, '', 'These invoices are open in our books:', '', ...open.map((b) => `- ${b.j.meta?.gst?.invoiceNo || b.j.ref || b.j.number} dated ${fmtDate(b.j.date)}: Rs. ${(b.open / 100).toLocaleString('en-IN')}, due ${fmtDate(dueDateOf(b.j, p))}`), '', `Total: Rs. ${(row.net / 100).toLocaleString('en-IN')}${row.advance ? ' (after advances)' : ''}`, '', 'Please let us know when we can expect payment.', '', 'Regards,', db.books.settings[eid].name].join('\n')
    window.location.href = `mailto:${encodeURIComponent(p.email || '')}?subject=${encodeURIComponent('Statement of open invoices')}&body=${encodeURIComponent(text)}`
  }
  return (
    <Drawer title={p.name} subtitle={[p.phone, p.email].filter(Boolean).join(' · ') || 'No contact details saved'} onClose={onClose} footer={<><Button icon={Mail} onClick={mail}>Email statement</Button>{create && <Button variant="primary" icon={Wallet} onClick={() => nav(`/accounting/${eid}/payment-receipts?new=1&party=${encodeURIComponent(p.id)}`)}>Receive payment</Button>}</>}>
      <table className="table dense"><thead><tr><th>Invoice</th><th>Due</th><th className="amt">Open</th></tr></thead><tbody>
        {open.map((b) => { const due = dueDateOf(b.j, p); return <tr key={`${b.j.id}`}><td className="small">{b.j.meta?.gst?.invoiceNo || b.j.ref || b.j.number}</td><td className="small" style={due < today ? { color: 'var(--bad)' } : undefined}>{fmtShort(due)}{due < today ? ` (${diffDays(today, due)} days late)` : ''}</td><td className="amt">{inrP(b.open)}</td></tr> })}
        {row.advance > 0 && <tr><td className="small" colSpan={2}>Less: advance</td><td className="amt">−{inrP(row.advance)}</td></tr>}
        <tr className="total"><td colSpan={2}>Total</td><td className="amt">{inrP(row.net)}</td></tr></tbody></table>
      {create && <div className="mt">
        <b className="small">Add a follow-up</b>
        <div className="bk-fields mt-s" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <Field label="How"><Select value={f.mode} onChange={(v) => set({ mode: v })} options={['Call', 'Email', 'Visit', 'Message']} /></Field>
          <Field label="Next follow-up"><DateInput value={f.nextOn} min={today} onChange={(v) => set({ nextOn: v })} /></Field>
          <Field label="What was said" className="full"><input className="input" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
          <Field label="Amount promised"><Money value={f.promiseAmt} onChange={(v) => set({ promiseAmt: v })} /></Field>
          <Field label="Promised by"><DateInput value={f.promiseDate} min={today} onChange={(v) => set({ promiseDate: v })} /></Field>
        </div>
        <Button className="mt-s" size="sm" variant="primary" disabled={!f.note.trim()} onClick={() => { if (run(() => api.erp.addFollowUp(eid, { ...f, partyId: p.id }), 'Follow-up saved')) setF(blank) }}>Save follow-up</Button>
      </div>}
      <h4 className="mt mb-s" style={{ fontSize: 13 }}>Earlier follow-ups</h4>
      {!past.length && <div className="small muted">None yet</div>}
      <div className="timeline">{past.map((x) => { const s = promiseState(row, x, today); return <div key={x.id} className="tl-item"><div className="small"><b>{x.mode}</b> · {x.note}</div>{x.promiseAmt > 0 && <div className="small">Promised {inrP(x.promiseAmt)} <Chip tone={s.tone}>{s.label}</Chip></div>}<div className="tiny faint">{fmtDate(x.on)} · {userName(db, x.by)}</div></div> })}</div>
    </Drawer>
  )
}

export function Collections() {
  const { eid, books, db, asOf, today } = useBooks()
  const [sp] = useSearchParams()
  const [open, setOpen] = useState(null)
  const s = useMemo(() => settlement(books, eid, { asOf, kind: 'sales' }), [books, eid, asOf])
  const log = (books.followUps || []).filter((x) => x.entityId === eid)
  const rows = s.parties.filter((r) => r.net > 0).map((r) => {
    const last = log.find((x) => x.partyId === r.party.id)
    const late = s.docs.filter((d) => d.party.id === r.party.id && d.status === 'overdue')
    return { ...r, id: r.party.id, last, promise: last && promiseState(r, last, today), days: Math.max(0, ...late.map((d) => d.days)), callNow: last?.nextOn ? last.nextOn <= today : r.overdue > 0 }
  }).sort((a, b) => b.overdue - a.overdue || b.net - a.net)
  const row = rows.find((r) => r.id === open) || (open && s.parties.map((r) => ({ ...r, id: r.party.id })).find((r) => r.id === open))
  if (sp.get('v') === 'log') {
    return (
      <>
        <Head title="Follow-up history" help="Every call, email, visit and promise, newest first." />
        <DataTable rows={log} onRow={(r) => setOpen(r.partyId)} file="follow-ups" placeholder="Customer or note" empty="No follow-ups yet" search={(r) => `${books.accounts.find((a) => a.id === r.partyId)?.name} ${r.note}`}
          cols={[
            { h: 'Date', c: (r) => fmtShort(r.on), csv: (r) => r.on }, { h: 'Customer', c: (r) => <b>{books.accounts.find((a) => a.id === r.partyId)?.name}</b>, csv: (r) => books.accounts.find((a) => a.id === r.partyId)?.name },
            { h: 'How', c: (r) => r.mode, csv: (r) => r.mode }, { h: 'What was said', c: (r) => r.note, csv: (r) => r.note },
            { h: 'Promised', amt: true, c: (r) => (r.promiseAmt ? inrP(r.promiseAmt) : '—'), csv: (r) => (r.promiseAmt / 100).toFixed(2) },
            { h: 'Promise', c: (r) => { const p = s.parties.find((x) => x.party.id === r.partyId), x = p && promiseState(p, r, today); return x ? <Chip tone={x.tone} dot>{x.label}</Chip> : '—' } }, { h: 'By', c: (r) => userName(db, r.by), csv: (r) => userName(db, r.by) },
          ]} />
        {row && <FollowUp row={row} onClose={() => setOpen(null)} />}
      </>
    )
  }
  return (
    <>
      <Head title="Collection due list" help="Customers who owe money, the most overdue first. Open one to see its invoices and record a call." />
      {!rows.length ? <Empty icon={Phone} title="No customer owes anything" /> : (
        <DataTable rows={rows} onRow={(r) => setOpen(r.id)} file="collections" placeholder="Customer" search={(r) => r.party.name} tabs={[['all', 'All'], ['call', 'Follow up now', (r) => r.callNow], ['late', 'Overdue', (r) => r.overdue > 0], ['broken', 'Promise not kept', (r) => r.promise?.tone === 'bad']]}
          cols={[
            { h: 'Customer', c: (r) => <><b>{r.party.name}</b><div className="tiny faint">{r.party.phone || ''}</div></>, csv: (r) => r.party.name },
            { h: 'To receive', amt: true, c: (r) => <b>{inrP(r.net)}</b>, csv: (r) => (r.net / 100).toFixed(2) },
            { h: 'Overdue', amt: true, c: (r) => (r.overdue ? <span style={{ color: 'var(--bad)' }}>{inrP(r.overdue)}</span> : '—'), csv: (r) => (r.overdue / 100).toFixed(2) },
            { h: 'Oldest', c: (r) => (r.days ? `${r.days} days late` : 'Not due yet'), csv: (r) => r.days },
            { h: 'Last follow-up', c: (r) => (r.last ? <>{fmtShort(r.last.on)} · {r.last.mode}<div className="tiny faint ellipsis" style={{ maxWidth: 240 }}>{r.last.note}</div></> : <span className="muted">None</span>), csv: (r) => r.last?.note || '' },
            { h: 'Promise', c: (r) => (r.promise ? <>{inrP(r.last.promiseAmt)} <Chip tone={r.promise.tone}>{r.promise.label}</Chip></> : '—') },
            { h: 'Next', c: (r) => (r.last?.nextOn ? <span style={r.last.nextOn <= today ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{r.last.nextOn === today ? 'Today' : fmtShort(r.last.nextOn)}</span> : r.overdue ? <span style={{ color: 'var(--warn)', fontWeight: 600 }}>Now</span> : '—'), csv: (r) => r.last?.nextOn || '' },
          ]} />
      )}
      {row && <FollowUp row={row} onClose={() => setOpen(null)} />}
    </>
  )
}
