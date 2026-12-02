// Payment receipts and bill payments (money matched to bills), and adjustments of advances and small differences.
import { useCallback, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ListChecks, Plus, Unlink, Link2 } from 'lucide-react'
import { useApi, useSession, useToast } from '../../store/hooks.js'
import { Button, Chip, Empty, Field, IconButton, Seg, Tile, Toggle } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { dueDateOf } from '../../domain/trade.js'
import { TDS_SECTIONS, buildVoucher } from '../../domain/gst.js'
import { inrP } from '../../lib/format.js'
import { fmtDate, fmtShort } from '../../lib/dates.js'
import { DataTable, DateInput, EntryButtons, EntryPreview, Head, LedgerPicker, Money, Note, PartyPicker, Problems, Select, Stage, enteredText, useCan, useDraft, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { useBooks } from './useBooks.js'

const MODES = [['bank', 'Bank transfer'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash']]
const billNo = (j) => (j.type === 'opening' ? 'Opening balance' : j.meta?.gst?.invoiceNo || j.ref || j.number)

function MoneyForm({ type, party: startParty, bill: startBill }) {
  const { eid, books, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const nav = useNavigate(); const toast = useToast()
  const { enter, dialog } = useEnter()
  const receipt = type === 'receipt', route = receipt ? 'payment-receipts' : 'bill-payments'
  const day = today > fy.end ? fy.end : today < fy.start ? fy.start : today
  const account = (cash) => L.accountsOf(books, eid).find((a) => a.group === (cash ? 'cash_in_hand' : 'bank_accounts'))?.id || ''
  const openOf = (partyId, date) => (partyId ? L.openItems(books, eid, { asOf: date || day, kind: receipt ? 'receivable' : 'payable', partyId })[0] : null)
  const start = () => {
    const b = startBill && openOf(startParty)?.bills.find((x) => x.j.id === startBill)
    return { partyId: startParty || '', date: day, mode: 'bank', accountId: account(false), ref: '', amount: b?.open || 0, tds: 0, tdsSection: '', alloc: b?.open ? { [b.j.id]: b.open } : {}, onAccount: false, narration: '' }
  }
  const { f, set, setF, clear, reset } = useDraft(`caos.money.${eid}.${type}.${startParty || ''}.${startBill || ''}.${user.id}`, start)
  const [tried, setTried] = useState(false)
  const row = useMemo(() => openOf(f.partyId, f.date), [books, f.partyId, f.date]) // eslint-disable-line
  const party = row?.party
  const bills = (row?.bills || []).filter((b) => b.open)
  // receipts: what reached the bank plus the TDS they kept. Payments: the amount settled, with TDS taken out of it.
  const gross = receipt ? f.amount + f.tds : f.amount
  const linked = bills.reduce((t, b) => t + (f.alloc[b.j.id] || 0), 0)
  const section = TDS_SECTIONS.find((s) => s.code === f.tdsSection)
  const tds = receipt ? f.tds : section ? Math.round((f.amount * section.rate) / 100) : 0
  const form = useMemo(() => ({
    date: f.date, ref: f.ref, narration: f.narration, mode: f.mode, bankId: f.accountId, amount: gross, onAccount: f.onAccount && linked < gross, alloc: bills.filter((b) => f.alloc[b.j.id]).map((b) => ({ id: b.j.id, amt: f.alloc[b.j.id] })),
    ...(receipt ? { payerId: f.partyId, tdsDeducted: f.tds } : { payeeId: f.partyId, tdsSection: f.tdsSection }),
  }), [f, gross, linked, bills, receipt]) // eslint-disable-line
  const errors = [], warnings = []
  if (!party) errors.push(`Choose the ${receipt ? 'customer' : 'supplier'}`)
  if (!f.accountId) errors.push('Choose the cash or bank account')
  if (!(f.amount > 0)) errors.push('Enter the amount')
  if (linked > gross) errors.push(`The bills chosen add up to ${inrP(linked)}, more than ${inrP(gross)}`)
  const over = bills.find((b) => (f.alloc[b.j.id] || 0) > b.open)
  if (over) errors.push(`Only ${inrP(over.open)} of ${billNo(over.j)} is open`)
  if (f.mode === 'cash' && receipt && gross >= 20000000) warnings.push('Cash of ₹2,00,000 or more from one person is not allowed (section 269ST)')
  if (f.mode === 'cash' && !receipt && f.amount > 1000000) warnings.push('A cash payment above ₹10,000 in a day may not be allowed as an expense (section 40A(3))')
  if (f.mode === 'cheque' && !f.ref.trim()) warnings.push('Enter the cheque number, so it can be matched to the bank and found if it bounces')
  if (!receipt && section) warnings.push('TDS here is worked out on the whole amount, including any GST. If GST is shown separately on the bill, use Expense Journal, which deducts it on the value before GST')
  const build = useCallback(() => buildVoucher(books, type, { ...form, entityId: eid }), [books, type, form, eid])
  const fill = () => { let left = gross || bills.reduce((t, b) => t + b.open, 0); const alloc = {}; const total = left; for (const b of bills) { const a = Math.min(left, b.open); if (a) alloc[b.j.id] = a; left -= a } setF((x) => ({ ...x, alloc, amount: gross ? x.amount : total - (receipt ? x.tds : 0) })) }
  const setAlloc = (b, amt) => setF((x) => {
    const alloc = { ...x.alloc }; if (amt) alloc[b.j.id] = amt; else delete alloc[b.j.id]
    const before = Object.values(x.alloc).reduce((t, v) => t + v, 0), now = Object.values(alloc).reduce((t, v) => t + v, 0), whole = receipt ? x.amount + x.tds : x.amount
    // the amount follows the bills until the user types a different one
    return { ...x, alloc, amount: whole === before || now > whole ? Math.max(0, now - (receipt ? x.tds : 0)) : x.amount }
  })
  const back = () => nav(`/accounting/${eid}/${route}`)
  const save = (action) => {
    setTried(true)
    if (errors.length) return toast(errors[0], 'bad')
    return enter((confirmDuplicate) => api.accounting.createVoucher(eid, type, form, { action, confirmDuplicate }), enteredText(receipt ? 'Receipt' : 'Payment'), (r) => { clear(); nav(`/accounting/${eid}/${route}?open=${r.id}`) })
  }
  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><div className="grow"><h2>{receipt ? 'New payment receipt' : 'New bill payment'}</h2></div></div>
      <Tile><div className="bk-fields">
        <Field label={receipt ? 'Received from' : 'Paid to'} className="wide"><PartyPicker supplier={!receipt} autoFocus={!startParty} value={f.partyId} label={receipt ? 'Received from' : 'Paid to'} onChange={(v) => set({ partyId: v, alloc: {} })} />{row && <span className="tiny muted">{row.net > 0 ? `${inrP(row.net)} ${receipt ? 'to receive' : 'to pay'}` : row.net < 0 ? `${inrP(-row.net)} in advance` : 'Nothing is due'}</span>}</Field>
        <Field label="Date"><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => set({ date: v, alloc: {} })} /></Field>
        <Field label="How"><Select value={f.mode} onChange={(v) => set({ mode: v, accountId: (v === 'cash') === (books.accounts.find((a) => a.id === f.accountId)?.group === 'cash_in_hand') ? f.accountId : account(v === 'cash') })} options={MODES} /></Field>
        <Field label={receipt ? 'Into' : 'From'}><LedgerPicker value={f.accountId} label={receipt ? 'Into' : 'From'} groups={f.mode === 'cash' ? ['cash_in_hand'] : ['bank_accounts', 'bank_od']} onChange={(v) => set({ accountId: v })} /></Field>
        <Field label={receipt ? 'Amount received' : 'Amount to settle'}><Money value={f.amount} onChange={(v) => set({ amount: v })} /></Field>
        {receipt ? <Field label="TDS they deducted"><Money value={f.tds} onChange={(v) => set({ tds: v })} /></Field> : <Field label="TDS to deduct"><Select value={f.tdsSection} blank="None" onChange={(v) => set({ tdsSection: v })} options={TDS_SECTIONS.map((s) => [s.code, `${s.label}: ${s.rate}%`])} /></Field>}
        <Field label={f.mode === 'cheque' ? 'Cheque number' : 'Reference (UTR)'}><input className="input" value={f.ref} onChange={(e) => set({ ref: e.target.value })} /></Field>
        <Field label="Note" className="wide"><input className="input" value={f.narration} onChange={(e) => set({ narration: e.target.value })} placeholder="Optional" /></Field>
      </div></Tile>
      <div className="bk-two mt">
        <Tile pad={false}>
          <div className="bk-tools"><b className="small grow">{receipt ? 'Open invoices' : 'Open bills'}</b>{bills.length > 0 && <><Button size="sm" icon={ListChecks} onClick={fill}>Oldest first</Button>{linked > 0 && <Button size="sm" onClick={() => set({ alloc: {} })}>Clear</Button>}</>}</div>
          {!party ? <Empty title={`Choose the ${receipt ? 'customer' : 'supplier'} to see what is open`} /> : !bills.length ? <Empty title="Nothing is open">The whole amount will be an advance.</Empty> : (
            <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 540 }}><thead><tr><th style={{ width: 34 }} /><th>{receipt ? 'Invoice' : 'Bill'}</th><th>Due</th><th className="amt">Open</th><th className="amt" style={{ width: 150 }}>{receipt ? 'Receive now' : 'Pay now'}</th></tr></thead>
              <tbody>{bills.map((b) => { const due = dueDateOf(b.j, party); return (
                <tr key={b.j.id}><td className="txt"><input type="checkbox" aria-label={`Choose ${billNo(b.j)}`} checked={!!f.alloc[b.j.id]} onChange={(e) => setAlloc(b, e.target.checked ? b.open : 0)} /></td>
                  <td className="txt"><b>{billNo(b.j)}</b><div className="tiny faint">{fmtDate(b.j.date)}</div></td><td className="txt" style={due < today ? { color: 'var(--bad)' } : undefined}>{fmtShort(due)}</td><td className="amt">{inrP(b.open)}</td>
                  <td><Money aria-label={`Amount for ${billNo(b.j)}`} value={f.alloc[b.j.id] || 0} onChange={(v) => setAlloc(b, v)} /></td></tr>) })}</tbody></table></div>
          )}
        </Tile>
        <Tile>
          <div className="bk-sum">
            {receipt ? <><span>Received</span><b>{inrP(f.amount)}</b>{f.tds > 0 && <><span>TDS they deducted</span><b>{inrP(f.tds)}</b></>}</> : tds > 0 && <><span>Paid from the account</span><b>{inrP(f.amount - tds)}</b><span>TDS to deposit</span><b>{inrP(tds)}</b></>}
            <span className="big">Total settled</span><b className="big">{inrP(gross)}</b><span>Matched to bills</span><b>{inrP(linked)}</b><span>Left over</span><b>{inrP(Math.max(0, gross - linked))}</b>
          </div>
          {gross > linked && party && <div className="bk-check mt-s"><Toggle on={f.onAccount || !bills.length} disabled={!bills.length} onChange={(v) => set({ onAccount: v })} label="Keep the rest as an advance" />Keep the rest as an advance</div>}
          {gross > linked && bills.length > 0 && !f.onAccount && <p className="tiny faint">Otherwise the rest goes to the oldest open bills.</p>}
          <div className="mt-s"><Problems errors={errors} warnings={warnings} show={tried} /></div>
          {party && f.amount > 0 && <div className="mt"><EntryPreview build={build} /></div>}
        </Tile>
      </div>
      <div className="bk-bar"><span className="grow" /><Button onClick={() => { reset(); back() }}>Discard</Button><EntryButtons onSave={save} /></div>
      {dialog}
    </>
  )
}

export function MoneyScreen({ type }) {
  const { eid, books, fy } = useBooks(); const nav = useNavigate()
  const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const receipt = type === 'receipt', route = receipt ? 'payment-receipts' : 'bill-payments'
  const rows = useMemo(() => {
    const group = receipt ? 'sundry_debtors' : 'sundry_creditors'
    const accs = L.accountMap(books)
    const bounced = new Set(books.journals.filter((j) => j.meta?.returnOf && j.status === 'posted' && !j.reversedById).map((j) => j.meta.returnOf))
    return books.journals.filter((j) => j.entityId === eid && j.type === type && accs.get(j.partyId)?.group === group && j.date >= fy.start && j.date <= fy.end).map((j) => {
      const own = j.lines.find((l) => L.isCashBank(accs.get(l.accountId)))
      return { id: j.id, j, party: accs.get(j.partyId).name, account: accs.get(own?.accountId)?.name || '', amount: (own?.dr || 0) + (own?.cr || 0), chosen: j.meta?.alloc?.length || 0, stage: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : bounced.has(j.id) ? { label: 'Returned unpaid', tone: 'bad' } : L.JSTATUS[j.status] }
    }).sort((a, b) => b.j.date.localeCompare(a.j.date) || (b.j.createdAt || 0) - (a.j.createdAt || 0))
  }, [books, eid, type, fy, receipt])
  if (sp.get('new') && create && fy.status !== 'closed') return <MoneyForm key={sp.toString()} type={type} party={sp.get('party')} bill={sp.get('bill')} />
  const open = sp.get('open')
  return (
    <>
      <Head title={receipt ? 'Payment receipts' : 'Bill payments'} help={receipt ? 'Money received from customers, matched to their invoices.' : 'Money paid to suppliers, matched to their bills.'}>{create && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => nav(`/accounting/${eid}/${route}?new=1`)}>New {receipt ? 'receipt' : 'payment'}</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={`${route}-${fy.short}`} placeholder="Name, voucher or reference" empty={receipt ? 'No receipts yet' : 'No payments yet'} search={(r) => `${r.party} ${r.j.number || ''} ${r.j.ref || ''} ${r.j.narration}`}
        tabs={[['all', 'All'], ['posted', 'Posted', (r) => r.j.status === 'posted'], ['wait', 'Not posted', (r) => r.j.status !== 'posted']]}
        cols={[
          { h: 'Date', c: (r) => fmtShort(r.j.date), csv: (r) => r.j.date }, { h: 'Voucher', c: (r) => <span className="mono tiny">{r.j.number || '—'}</span>, csv: (r) => r.j.number || '' },
          { h: receipt ? 'Customer' : 'Supplier', c: (r) => <b>{r.party}</b>, csv: (r) => r.party }, { h: receipt ? 'Into' : 'From', c: (r) => r.account, csv: (r) => r.account }, { h: 'Reference', c: (r) => r.j.ref || '—', csv: (r) => r.j.ref || '' },
          { h: 'Bills', c: (r) => (r.chosen ? `${r.chosen} chosen` : r.j.meta?.onAccount ? 'Kept as advance' : <span className="muted">Oldest first</span>), csv: (r) => r.chosen },
          { h: 'Amount', amt: true, c: (r) => <b>{inrP(r.amount)}</b>, csv: (r) => (r.amount / 100).toFixed(2) }, { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label },
        ]} />
      {open && <VoucherDrawer id={open} onClose={() => setSp({})} />}
    </>
  )
}

// ───────────── adhoc adjustment with bill ─────────────
const notAuto = (x, list) => x.amt - list.filter((m) => m.how !== 'auto').reduce((t, m) => t + m.amt, 0)
const REASONS = { receivable: [['discount', 'Discount allowed'], ['bad_debts', 'Bad debt'], ['round_off', 'Rounding (below ₹1)']], payable: [['discount', 'Discount received'], ['round_off', 'Rounding (below ₹1)']] }

export function BillAdjustments() {
  const { eid, books, asOf } = useBooks()
  const [sp, setSp] = useSearchParams()
  const kind = sp.get('v') === 'payable' ? 'payable' : 'receivable', customers = kind === 'receivable'
  const partyId = sp.get('party') || ''
  const go = (patch) => { const n = { v: kind, party: partyId, ...patch }; setSp(Object.fromEntries(Object.entries(n).filter(([k, v]) => v && !(k === 'v' && v === 'receivable')))) }
  const all = useMemo(() => L.openItems(books, eid, { asOf, kind }), [books, eid, asOf, kind])
  const rows = all.map((r) => ({ id: r.party.id, r, free: r.credits.reduce((t, c) => t + notAuto(c, c.to), 0), need: r.bills.reduce((t, b) => t + b.open, 0) })).filter((x) => x.free > 0 || x.need > 0).sort((a, b) => b.r.advance - a.r.advance || b.free - a.free)
  const row = all.find((r) => r.party.id === partyId)
  return (
    <>
      <Head title="Adhoc adjustment with bill" help="Match an advance, receipt, payment or note to the right bills, or write off a small difference."><Seg value={kind} onChange={(v) => go({ v, party: '' })} options={[['receivable', 'Customers'], ['payable', 'Suppliers']]} /></Head>
      {!row ? <DataTable rows={rows} onRow={(x) => go({ party: x.id })} placeholder="Name" search={(x) => x.r.party.name} empty="Nothing to adjust" tabs={[['all', 'All'], ['adv', 'With an advance', (x) => x.r.advance > 0]]}
        cols={[{ h: customers ? 'Customer' : 'Supplier', c: (x) => <b>{x.r.party.name}</b> }, { h: 'Advance', amt: true, c: (x) => (x.r.advance ? inrP(x.r.advance) : '—') }, { h: 'Matched automatically', amt: true, c: (x) => (x.free - x.r.advance > 0 ? inrP(x.free - x.r.advance) : '—') }, { h: 'Open bills', amt: true, c: (x) => (x.need ? inrP(x.need) : '—') }]} />
        : <Adjust key={partyId} row={row} kind={kind} onBack={() => go({ party: '' })} />}
    </>
  )
}
function Adjust({ row: r, kind, onBack }) {
  const { eid, books, asOf, fy } = useBooks(); const api = useApi(); const { enter, dialog } = useEnter(); const create = useCan('accounting.create')
  const customers = kind === 'receivable'
  const credits = r.credits.map((c) => ({ ...c, free: notAuto(c, c.to) })).filter((c) => c.free > 0)
  const bills = r.bills.map((b) => ({ ...b, need: notAuto(b, b.by) })).filter((b) => b.need > 0)
  const [credit, setCredit] = useState(credits[0]?.j.id || ''); const [amts, setAmts] = useState({}); const [date, setDate] = useState(asOf)
  const [w, setW] = useState({ billId: '', amount: 0, reason: 'discount', narration: '' })
  const chosen = credits.find((c) => c.j.id === credit)
  const total = bills.reduce((t, b) => t + (amts[b.j.id] || 0), 0)
  const links = (books.allocs || []).filter((a) => a.entityId === eid && a.partyId === r.party.id)
  const find = (id) => books.journals.find((j) => j.id === id)
  const open = r.bills.filter((b) => b.open)
  const wBill = open.find((b) => b.j.id === w.billId)
  return (
    <>
      <div className="row wrap mb"><Button size="sm" icon={ArrowLeft} onClick={onBack}>All {customers ? 'customers' : 'suppliers'}</Button><b>{r.party.name}</b><span className="small muted">{inrP(r.outstanding)} open{r.advance ? `, ${inrP(r.advance)} in advance` : ''}</span></div>
      <div className="grid g2">
        <Tile title="1. Choose the money or note" pad={false}>{!credits.length ? <Empty title="Everything is already matched" /> : <div className="table-wrap"><table className="table dense"><tbody>{credits.map((c) => (
          <tr key={c.j.id} className="click" onClick={() => { setCredit(c.j.id); setAmts({}) }}><td style={{ width: 30 }}><input type="radio" name="credit" aria-label={`Use ${c.j.number}`} checked={credit === c.j.id} onChange={() => { setCredit(c.j.id); setAmts({}) }} /></td>
            <td className="small"><b>{c.j.type === 'opening' ? 'Opening balance' : c.j.number}</b> <span className="muted">{L.VTYPES[c.j.type]?.label}</span><div className="tiny faint">{fmtDate(c.j.date)}{c.j.ref ? ` · ${c.j.ref}` : ''}</div></td>
            <td className="amt"><b>{inrP(c.free)}</b><div className="tiny faint">{c.open ? `${inrP(c.open)} in advance` : 'matched automatically'}</div></td></tr>))}</tbody></table></div>}</Tile>
        <Tile title="2. Enter the amount for each bill" pad={false}>{!bills.length ? <Empty title="No bills to match" /> : <div className="table-wrap"><table className="bk-grid"><tbody>{bills.map((b) => (
          <tr key={b.j.id}><td className="txt"><b>{billNo(b.j)}</b><div className="tiny faint">{fmtDate(b.j.date)}</div></td><td className="amt">{inrP(b.need)}</td><td style={{ width: 150 }}><Money aria-label={`Amount for ${billNo(b.j)}`} disabled={!create || !chosen} value={amts[b.j.id] || 0} onChange={(v) => setAmts((x) => ({ ...x, [b.j.id]: v }))} /></td></tr>))}</tbody></table></div>}
          {create && chosen && bills.length > 0 && <div className="bk-tools"><span className="grow small" style={total > chosen.free ? { color: 'var(--bad)' } : undefined}>{inrP(total)} of {inrP(chosen.free)}</span><DateInput aria-label="Date" value={date} min={fy.start} max={asOf} onChange={setDate} /><Button size="sm" variant="primary" icon={Link2} disabled={!total || total > chosen.free} onClick={() => enter(() => api.finance.linkCredit(eid, { kind, partyId: r.party.id, creditId: credit, date, items: Object.entries(amts).filter(([, v]) => v).map(([billId, amt]) => ({ billId, amt })) }), 'Matched', () => setAmts({}))}>Match</Button></div>}
        </Tile>
      </div>
      <div className="mt-s"><Note>Matching makes no accounting entry, because both sides are in the same ledger. It changes which bills show as paid. Money matched automatically can be moved to other bills here.</Note></div>
      {links.length > 0 && <Tile title="Matches made here" className="mt" pad={false}><div className="table-wrap"><table className="table dense"><tbody>{links.map((a) => <tr key={a.id}><td className="small">{fmtShort(a.date)}</td><td className="small">{find(a.creditId)?.number || 'Opening balance'} → {find(a.billId) ? billNo(find(a.billId)) : ''}</td><td className="amt">{inrP(a.amt)}</td><td style={{ width: 40 }}>{create && <IconButton icon={Unlink} className="sm" size={14} label="Remove this match" onClick={() => enter(() => api.finance.unlinkCredit(eid, a.id), 'Match removed')} />}</td></tr>)}</tbody></table></div></Tile>}
      {create && open.length > 0 && <Tile title="Write off a difference" className="mt">
        <div className="bk-fields">
          <Field label="Bill" className="wide"><Select value={w.billId} blank="Choose…" onChange={(v) => setW({ ...w, billId: v })} options={open.map((b) => [b.j.id, `${billNo(b.j)}: ${inrP(b.open)} open`])} /></Field>
          <Field label="Amount"><Money value={w.amount} onChange={(v) => setW({ ...w, amount: v })} /></Field>
          <Field label="Reason"><Select value={w.reason} onChange={(v) => setW({ ...w, reason: v })} options={REASONS[kind]} /></Field>
          <Field label="Date"><DateInput value={date} min={fy.start} max={fy.end} onChange={setDate} /></Field>
          <Field label="Why" className="full"><input className="input" value={w.narration} onChange={(e) => setW({ ...w, narration: e.target.value })} /></Field>
        </div>
        {wBill && w.amount > wBill.open && <div className="mt-s"><Chip tone="bad">More than is open on this bill</Chip></div>}
        <div className="mt-s"><Note>A write-off does not change GST. To reduce GST as well, make a {customers ? 'sales credit note' : 'purchase debit note'}.</Note></div>
        <div className="row wrap mt-s"><EntryButtons size="sm" onSave={(action) => enter(() => api.finance.writeOff(eid, { ...w, kind, partyId: r.party.id, date }, { action }), enteredText('Write-off'), () => setW({ billId: '', amount: 0, reason: 'discount', narration: '' }))} /></div>
      </Tile>}
      {dialog}
    </>
  )
}
