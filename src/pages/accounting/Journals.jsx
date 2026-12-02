// Chart of accounts, journals that reverse themselves, expenses (GST, reverse charge, TDS) and recurring invoices.
import { useCallback, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Undo2, ArrowLeft, Trash2, Repeat, Pause, Play, Pencil, Search } from 'lucide-react'
import { useApi, useRun, useSession, useToast } from '../../store/hooks.js'
import { Button, Chip, Field, IconButton, Modal, Tile, Toggle } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import * as F from '../../domain/finance.js'
import * as T from '../../domain/trade.js'
import { tradeItems } from '../../domain/erp.js'
import { TDS_SECTIONS, buildExpense, buildJournal } from '../../domain/gst.js'
import { isGstin } from '../../lib/validate.js'
import { drcr, inrP, maskGstin } from '../../lib/format.js'
import { addMonths, fmtDate, fmtShort, monthEnd, monthStart } from '../../lib/dates.js'
import { DataTable, DateInput, EntryButtons, EntryPreview, Head, LedgerPicker, Money, Note, Num, PartyPicker, Picker, Problems, RATE_OPTIONS, Select, Stage, enteredText, useCan, useDraft, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { PartyForm } from './Parties.jsx'
import { useBooks } from './useBooks.js'

// ───────────── chart of accounts ─────────────
function NewLedger({ onClose }) {
  const { eid } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: '', group: 'indirect_expenses', gstin: '', blocked: false })
  const party = ['sundry_debtors', 'sundry_creditors'].includes(f.group)
  return (
    <Modal title="New ledger" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { if (run(() => api.accounting.createAccount(eid, { name: f.name, group: f.group, gstin: party ? f.gstin : '', tags: f.blocked ? ['blocked_itc'] : [] }), 'Ledger added')) onClose() }}>Save</Button></>}>
      <div className="col">
        <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Group"><Select value={f.group} onChange={(v) => setF({ ...f, group: v })} options={Object.entries(L.GROUPS).map(([k, g]) => [k, `${g.label} (${g.nature})`])} /></Field>
        {party && <Field label="GSTIN (optional)" error={f.gstin && !isGstin(f.gstin) ? 'Not a valid GSTIN' : ''}><input className="input mono" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>}
        {f.group.includes('expenses') && <label className="row small"><input type="checkbox" checked={f.blocked} onChange={(e) => setF({ ...f, blocked: e.target.checked })} />GST credit is blocked on this expense (claims are flagged for review)</label>}
      </div>
    </Modal>
  )
}
const ORDER = [['asset', 'Assets'], ['liability', 'Liabilities'], ['equity', 'Capital and reserves'], ['income', 'Income'], ['expense', 'Expenses'], ['suspense', 'Suspense']]
export function ChartOfAccounts() {
  const { eid, books, asOf } = useBooks(); const nav = useNavigate(); const create = useCan('accounting.create')
  const [q, setQ] = useState(''); const [add, setAdd] = useState(false)
  const bal = useMemo(() => L.balances(books, eid, { to: asOf }), [books, eid, asOf])
  const accounts = L.accountsOf(books, eid), t = q.trim().toLowerCase()
  const groups = Object.entries(L.GROUPS).map(([key, g]) => ({ key, ...g, list: accounts.filter((a) => a.group === key && (!t || `${a.name} ${g.label}`.toLowerCase().includes(t))).sort((a, b) => a.name.localeCompare(b.name)) })).filter((g) => g.list.length)
  return (
    <>
      <Head title="Chart of accounts" help={`${accounts.length} ledgers in ${new Set(accounts.map((a) => a.group)).size} groups. Open one to see its entries.`}>
        <label className="search-pill" style={{ flex: '0 1 240px', padding: '6px 10px' }}><Search size={14} /><input style={{ border: 0, outline: 0, background: 'transparent', minWidth: 0, flex: 1, color: 'var(--text)' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ledger or group" aria-label="Ledger or group" /></label>
        {create && <Button variant="primary" icon={Plus} onClick={() => setAdd(true)}>New ledger</Button>}
      </Head>
      <div className="grid g2">{ORDER.map(([nature, title]) => {
        const list = groups.filter((g) => g.nature === nature)
        return list.length > 0 && <Tile key={nature} title={title} pad={false}><table className="table dense"><tbody>{list.map((g) => [
          <tr key={g.key} className="grp"><td>{g.label}</td><td className="amt">{drcr(g.list.reduce((s, a) => s + (bal.get(a.id)?.closing || 0), 0))}</td></tr>,
          ...g.list.map((a) => <tr key={a.id} className="click" tabIndex={0} onClick={() => nav(`/accounting/${eid}/ledgers?acc=${encodeURIComponent(a.id)}`)} onKeyDown={(e) => { if (e.key === 'Enter') nav(`/accounting/${eid}/ledgers?acc=${encodeURIComponent(a.id)}`) }}><td className="small" style={{ paddingLeft: 24 }}>{a.name}{a.gstin && <span className="tiny faint"> · {maskGstin(a.gstin)}</span>}{a.tags?.includes('blocked_itc') && <> <Chip tone="warn">GST credit blocked</Chip></>}</td><td className="amt">{drcr(bal.get(a.id)?.closing || 0)}</td></tr>),
        ])}</tbody></table></Tile>
      })}</div>
      {!groups.length && <Tile><div className="empty">No ledger found</div></Tile>}
      <p className="tiny faint mt">Balances are as of {fmtDate(asOf)}, from posted entries. In books that keep stock, closing stock and goods not yet billed are worked out from the stock records in the statements. Add customers and suppliers on their own screens.</p>
      {add && <NewLedger onClose={() => setAdd(false)} />}
    </>
  )
}

// ───────────── reversal journals ─────────────
function ReversingForm() {
  const { eid, books, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const nav = useNavigate(); const toast = useToast(); const { enter, dialog } = useEnter()
  const end = monthEnd(addMonths(monthStart(today), -1))
  const start = () => { const date = end >= fy.start && end <= fy.end ? end : today > fy.end ? fy.end : today; return { date, reverseOn: monthStart(addMonths(date, 1)), narration: '', lines: [{ accountId: '', dr: 0, cr: 0 }, { accountId: '', dr: 0, cr: 0 }] } }
  const { f, set, setF, clear, reset } = useDraft(`caos.reversing.${eid}.${user.id}`, start)
  const setLine = (i, patch) => setF((x) => ({ ...x, lines: x.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))
  const build = useCallback(() => buildJournal(books, { ...f, entityId: eid, lines: f.lines }), [books, f, eid])
  const t = L.sumLines(f.lines)
  const back = () => nav(`/accounting/${eid}/reversal-journals`)
  const save = (action) => {
    if (t.dr !== t.cr || !t.dr) return toast('Debits must equal credits', 'bad')
    return enter(() => api.finance.saveReversing(eid, f, { action }), enteredText('Journal'), () => { clear(); back() })
  }
  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><h2 className="grow">New reversal journal</h2></div>
      <div className="bk-two">
        <Tile>
          <div className="bk-fields" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <Field label="Journal date"><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => set({ date: v })} /></Field><Field label="Reverse on"><DateInput value={f.reverseOn} min={f.date} onChange={(v) => set({ reverseOn: v })} /></Field>
            <Field label="What it is for" className="full"><input className="input" autoFocus value={f.narration} placeholder="e.g. Rent for November, bill not received" onChange={(e) => set({ narration: e.target.value })} /></Field>
          </div>
          <div className="table-wrap mt"><table className="bk-grid" style={{ minWidth: 480 }}><thead><tr><th>Ledger</th><th className="amt" style={{ width: 140 }}>Debit</th><th className="amt" style={{ width: 140 }}>Credit</th><th style={{ width: 36 }} /></tr></thead>
            <tbody>{f.lines.map((l, i) => <tr key={i}><td><LedgerPicker value={l.accountId} label={`Ledger ${i + 1}`} onChange={(v) => setLine(i, { accountId: v })} /></td><td><Money aria-label={`Debit ${i + 1}`} value={l.dr} onChange={(v) => setLine(i, { dr: v, ...(v ? { cr: 0 } : {}) })} /></td><td><Money aria-label={`Credit ${i + 1}`} value={l.cr} onChange={(v) => setLine(i, { cr: v, ...(v ? { dr: 0 } : {}) })} /></td><td>{f.lines.length > 2 && <IconButton icon={Trash2} className="sm" size={14} label={`Remove line ${i + 1}`} onClick={() => set({ lines: f.lines.filter((_, n) => n !== i) })} />}</td></tr>)}</tbody></table></div>
          <Button size="sm" className="mt-s" icon={Plus} onClick={() => set({ lines: [...f.lines, { accountId: '', dr: 0, cr: 0 }] })}>Add line</Button>
        </Tile>
        <Tile title="Accounting entry"><EntryPreview build={build} /><div className="mt"><Note>On {fmtDate(f.reverseOn)} the opposite entry can be posted in one click. It needs no second approval, because it is approved with this journal.</Note></div></Tile>
      </div>
      <div className="bk-bar"><span className="grow" /><Button onClick={() => { reset(); back() }}>Discard</Button><EntryButtons onSave={save} /></div>
      {dialog}
    </>
  )
}
export function ReversalJournals() {
  const { eid, books, fy, today } = useBooks(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const create = useCan('accounting.create'), post = useCan('accounting.post')
  const [sp, setSp] = useSearchParams()
  const rows = useMemo(() => F.autoReversals(books, eid, today).filter((r) => (r.j.date >= fy.start && r.j.date <= fy.end) || (!r.done && r.j.date < fy.start)).map((r) => ({ ...r, id: r.j.id })), [books, eid, today, fy])
  if (sp.get('new') && create && fy.status !== 'closed') return <ReversingForm />
  const due = rows.filter((r) => r.due).length
  const stage = (r) => (r.done ? { label: `Reversed by ${r.done.number}`, tone: 'ok' } : r.j.status !== 'posted' ? L.JSTATUS[r.j.status] : r.due ? { label: 'Reverse now', tone: 'warn' } : { label: `Reverses on ${fmtShort(r.on)}`, tone: 'info' })
  return (
    <>
      <Head title="Reversal journals" help="Month-end provisions and accruals that are reversed on a date you choose.">
        {post && due > 0 && <Button icon={Undo2} onClick={() => run(() => api.finance.postReversals(eid), (n) => `${n} journal(s) reversed`)}>Reverse {due} due now</Button>}
        {create && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => nav(`/accounting/${eid}/reversal-journals?new=1`)}>New reversal journal</Button>}
      </Head>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={`reversal-journals-${fy.short}`} placeholder="Number or description" search={(r) => `${r.j.number || ''} ${r.j.narration}`} empty="No reversal journals yet" emptyHelp="To reverse an ordinary posted voucher, open it and choose Reverse."
        cols={[{ h: 'Date', c: (r) => fmtShort(r.j.date), csv: (r) => r.j.date }, { h: 'Voucher', c: (r) => <span className="mono tiny">{r.j.number || '—'}</span>, csv: (r) => r.j.number || '' }, { h: 'What it is for', c: (r) => r.j.narration, csv: (r) => r.j.narration }, { h: 'Amount', amt: true, c: (r) => inrP(L.journalTotal(r.j)), csv: (r) => (L.journalTotal(r.j) / 100).toFixed(2) }, { h: 'Reverse on', c: (r) => fmtDate(r.on), csv: (r) => r.on }, { h: 'Status', c: (r) => <Stage stage={stage(r)} />, csv: (r) => stage(r).label }]} />
      {sp.get('open') && <VoucherDrawer id={sp.get('open')} onClose={() => setSp({})} />}
    </>
  )
}

// ───────────── expense journal ─────────────
function ExpenseForm() {
  const { eid, books, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const nav = useNavigate(); const toast = useToast(); const { enter, dialog } = useEnter()
  const day = today > fy.end ? fy.end : today < fy.start ? fy.start : today
  const blank = () => ({ accountId: '', taxable: 0, rate: 0 })
  const start = () => ({ date: day, pay: 'later', partyId: '', paidFromId: '', invoiceNo: '', narration: '', itc: true, rcm: false, tdsSection: '', costCentre: '', lines: [blank()] })
  const { f, set, setF, clear, reset } = useDraft(`caos.expense.${eid}.${user.id}`, start)
  const [newParty, setNewParty] = useState(null); const [tried, setTried] = useState(false)
  const party = books.accounts.find((a) => a.id === f.partyId)
  const form = useMemo(() => ({ ...f, paidFromId: f.pay === 'now' ? f.paidFromId : '', lines: f.lines.filter((l) => l.accountId && l.taxable) }), [f])
  const build = useCallback(() => buildExpense(books, { ...form, entityId: eid }), [books, form, eid])
  const problem = useMemo(() => { try { build(); return '' } catch (e) { return e.message } }, [build])
  const total = form.lines.reduce((t, l) => t + l.taxable, 0), hasTax = form.lines.some((l) => l.rate > 0)
  const paidCash = f.pay === 'now' && books.accounts.find((a) => a.id === f.paidFromId)?.group === 'cash_in_hand'
  const blocked = f.itc && hasTax && form.lines.some((l) => books.accounts.find((a) => a.id === l.accountId)?.tags?.includes('blocked_itc'))
  const warnings = [...(paidCash && total > 1000000 ? ['A cash payment above ₹10,000 in a day may not be allowed as an expense (section 40A(3))'] : []), ...(blocked ? ['GST credit is usually blocked on one of these ledgers (section 17(5)). Turn off “Claim GST credit” unless an exception applies'] : []), ...(f.tdsSection && !party ? ['Choose the supplier, so the TDS return has their details'] : []), ...(f.pay === 'later' && party && !f.invoiceNo.trim() && hasTax ? ['Enter the bill number, so it can be matched to GSTR-2B'] : [])]
  const setLine = (i, patch) => setF((x) => ({ ...x, lines: x.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))
  const centres = (books.costCentres || []).filter((c) => c.entityId === eid)
  const back = () => nav(`/accounting/${eid}/expenses`)
  const save = (action) => { setTried(true); if (problem) return toast(problem, 'bad'); return enter((confirmDuplicate) => api.accounting.createVoucher(eid, 'expense', form, { action, confirmDuplicate }), enteredText('Expense'), (r) => { clear(); nav(`/accounting/${eid}/expenses?open=${r.id}`) }) }
  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><h2 className="grow">New expense</h2></div>
      <div className="bk-two">
        <Tile>
          <div className="bk-fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <Field label="Payment"><Select value={f.pay} onChange={(v) => set({ pay: v })} options={[['later', 'Pay later'], ['now', 'Paid now']]} /></Field>
            {f.pay === 'now' && <Field label="Paid from"><LedgerPicker groups={['cash_in_hand', 'bank_accounts', 'bank_od']} value={f.paidFromId} label="Paid from" onChange={(v) => set({ paidFromId: v })} /></Field>}
            <Field label={f.pay === 'now' ? 'Supplier (optional)' : 'Supplier'}><PartyPicker supplier value={f.partyId} label="Supplier" onChange={(v) => set({ partyId: v })} onNew={(name) => setNewParty({ name })} newLabel="New supplier" />{party && <span className="tiny muted">{party.gstin ? `GSTIN ${maskGstin(party.gstin)}` : 'No GSTIN'}</span>}</Field>
            <Field label="Date"><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => set({ date: v })} /></Field>
            <Field label="Bill no."><input className="input" value={f.invoiceNo} onChange={(e) => set({ invoiceNo: e.target.value })} /></Field>
            <Field label="TDS"><Select value={f.tdsSection} blank="None" onChange={(v) => set({ tdsSection: v })} options={TDS_SECTIONS.map((s) => [s.code, `${s.label}: ${s.rate}%`])} /></Field>
            {centres.length > 0 && <Field label="Cost centre"><Select value={f.costCentre} blank="None" onChange={(v) => set({ costCentre: v })} options={centres.map((c) => [c.id, c.name])} /></Field>}
          </div>
          <div className="table-wrap mt"><table className="bk-grid" style={{ minWidth: 500 }}><thead><tr><th>Expense ledger</th><th className="amt" style={{ width: 150 }}>Amount before GST</th><th style={{ width: 90 }}>GST</th><th style={{ width: 36 }} /></tr></thead>
            <tbody>{f.lines.map((l, i) => <tr key={i}><td><LedgerPicker groups={['direct_expenses', 'indirect_expenses', 'fixed_assets', 'loans_advances', 'deposits']} filter={(a) => !a.tags?.some((x) => /^(input_|itc_|gst_|tds_|upi)/.test(x))} value={l.accountId} label={`Expense ${i + 1}`} onChange={(v) => setLine(i, { accountId: v })} /></td><td><Money aria-label={`Amount ${i + 1}`} value={l.taxable} onChange={(v) => setLine(i, { taxable: v })} /></td><td><Select aria-label={`GST ${i + 1}`} value={l.rate} onChange={(v) => setLine(i, { rate: Number(v) })} options={RATE_OPTIONS} /></td><td>{f.lines.length > 1 && <IconButton icon={Trash2} className="sm" size={14} label={`Remove line ${i + 1}`} onClick={() => set({ lines: f.lines.filter((_, n) => n !== i) })} />}</td></tr>)}</tbody></table></div>
          <Button size="sm" className="mt-s" icon={Plus} onClick={() => set({ lines: [...f.lines, blank()] })}>Add line</Button>
          <Field label="Note" className="mt"><input className="input" value={f.narration} onChange={(e) => set({ narration: e.target.value })} /></Field>
          {hasTax && <div className="row wrap mt-s" style={{ gap: 20 }}><span className="bk-check"><Toggle on={f.itc} onChange={(v) => set({ itc: v })} label="Claim GST credit" />Claim GST credit</span><span className="bk-check"><Toggle on={f.rcm} onChange={(v) => set({ rcm: v })} label="Reverse charge" />Reverse charge (we pay the GST)</span></div>}
          <div className="mt-s"><Problems errors={problem ? [problem] : []} warnings={warnings} show={tried} /></div>
        </Tile>
        <Tile title="Accounting entry"><EntryPreview build={build} /><div className="mt"><Note>TDS is worked out on the value before GST. Check the yearly limit and current rates. Section numbers are from the 1961 Act; the 2025 Act uses new numbers from 1 April 2026. For stock items, use a purchase bill.</Note></div></Tile>
      </div>
      <div className="bk-bar"><span className="grow" /><Button onClick={() => { reset(); back() }}>Discard</Button><EntryButtons onSave={save} /></div>
      {newParty && <PartyForm supplier initial={newParty} onClose={() => setNewParty(null)} onSaved={(v) => { setNewParty(null); set({ partyId: v }) }} />}
      {dialog}
    </>
  )
}
export function Expenses() {
  const { eid, books, fy } = useBooks(); const nav = useNavigate(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const rows = useMemo(() => {
    const accs = L.accountMap(books)
    return books.journals.filter((j) => j.entityId === eid && j.type === 'expense' && j.date >= fy.start && j.date <= fy.end).map((j) => ({ id: j.id, j, party: accs.get(j.partyId)?.name || '', ledgers: j.lines.filter((l) => l.dr && !accs.get(l.accountId)?.tags?.some((t) => t.startsWith('input_'))).map((l) => accs.get(l.accountId)?.name).join(', '), stage: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : L.JSTATUS[j.status] })).sort((a, b) => b.j.date.localeCompare(a.j.date) || b.j.createdAt - a.j.createdAt)
  }, [books, eid, fy])
  if (sp.get('new') && create && fy.status !== 'closed') return <ExpenseForm />
  return (
    <>
      <Head title="Expense journal" help="Rent, fees, repairs and other expenses, with GST, reverse charge and TDS in one entry.">{create && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => nav(`/accounting/${eid}/expenses?new=1`)}>New expense</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={`expenses-${fy.short}`} placeholder="Supplier, ledger or bill number" search={(r) => `${r.party} ${r.ledgers} ${r.j.ref || ''} ${r.j.number || ''} ${r.j.narration}`} empty="No expenses entered here yet" tabs={[['all', 'All'], ['wait', 'Not posted', (r) => r.j.status !== 'posted'], ['tds', 'With TDS', (r) => !!r.j.meta?.tds], ['rcm', 'Reverse charge', (r) => !!r.j.meta?.gst?.rcm]]}
        cols={[{ h: 'Date', c: (r) => fmtShort(r.j.date), csv: (r) => r.j.date }, { h: 'Voucher', c: (r) => <span className="mono tiny">{r.j.number || '—'}</span>, csv: (r) => r.j.number || '' }, { h: 'Expense', c: (r) => <><b>{r.ledgers}</b><div className="tiny faint">{r.party || 'No supplier'}</div></>, csv: (r) => r.ledgers }, { h: 'Bill no.', c: (r) => r.j.ref || '—', csv: (r) => r.j.ref || '' },
          { h: 'GST', amt: true, c: (r) => { const g = r.j.meta?.gst; return g ? <>{inrP(g.cgst + g.sgst + g.igst)}{g.rcm && <div className="tiny faint">reverse charge</div>}</> : '—' } }, { h: 'TDS', amt: true, c: (r) => (r.j.meta?.tds ? inrP(r.j.meta.tds.amount) : '—'), csv: (r) => ((r.j.meta?.tds?.amount || 0) / 100).toFixed(2) }, { h: 'Entry total', amt: true, c: (r) => inrP(L.journalTotal(r.j)), csv: (r) => (L.journalTotal(r.j) / 100).toFixed(2) }, { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label }]} />
      {sp.get('open') && <VoucherDrawer id={sp.get('open')} onClose={() => setSp({})} />}
    </>
  )
}

// ───────────── recurring invoices ─────────────
function TemplateForm({ doc, onClose }) {
  const { eid, books, st, today } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => doc || { kind: 'recurring', partyId: '', date: today, notes: '', frequency: 'monthly', nextDate: today, endDate: '', lines: [{ itemId: '', desc: '', qty: 1, rate: 0, taxRate: 18 }] })
  const items = st.inventory ? tradeItems(books, eid).map((i) => ({ id: i.id, name: i.name, sub: `GST ${i.rate}%` })) : []
  const setLine = (i, patch) => setF((x) => ({ ...x, lines: x.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))
  const t = T.docTotals(f.lines)
  return (
    <Modal title={doc ? `Edit ${doc.number}` : 'New recurring invoice'} size="wide" onClose={onClose} footer={<><span className="grow small">Before GST {inrP(t.taxable)} · <b>Total {inrP(t.total)}</b></span><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.accounting.saveDoc(eid, { ...f, kind: 'recurring' }), 'Saved')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Customer" className="full"><PartyPicker value={f.partyId} label="Customer" onChange={(v) => setF({ ...f, partyId: v })} /></Field>
        <Field label="How often"><Select value={f.frequency} onChange={(v) => setF({ ...f, frequency: v })} options={[['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year']]} /></Field><Field label="Next invoice"><DateInput value={f.nextDate} onChange={(v) => setF({ ...f, nextDate: v })} /></Field>
        <Field label="Stop after (optional)"><DateInput value={f.endDate} min={f.nextDate} onChange={(v) => setF({ ...f, endDate: v })} /></Field><Field label="Note"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="table-wrap mt"><table className="table dense" style={{ minWidth: 560 }}><thead><tr><th>Item or service</th><th className="amt">Quantity</th><th className="amt">Rate</th><th>GST</th><th /></tr></thead><tbody>{f.lines.map((l, i) => <tr key={i}>
        <td>{items.length > 0 && <Picker options={items} value={l.itemId} label={`Item ${i + 1}`} placeholder="Choose an item, or type a service below" onChange={(v) => { const it = books.items.find((x) => x.id === v); setLine(i, { itemId: v, ...(it ? { rate: it.price, taxRate: it.rate, desc: '' } : {}) }) }} />}{!l.itemId && <input className="input mt-s" aria-label={`Service ${i + 1}`} placeholder="Service" value={l.desc} onChange={(e) => setLine(i, { desc: e.target.value })} />}</td>
        <td style={{ width: 90 }}><Num aria-label={`Quantity ${i + 1}`} value={l.qty} onChange={(v) => setLine(i, { qty: v })} /></td><td style={{ width: 130 }}><Money aria-label={`Rate ${i + 1}`} value={l.rate} onChange={(v) => setLine(i, { rate: v })} /></td><td style={{ width: 90 }}><Select aria-label={`GST ${i + 1}`} value={l.taxRate} disabled={!!l.itemId} onChange={(v) => setLine(i, { taxRate: Number(v) })} options={RATE_OPTIONS} /></td>
        <td style={{ width: 36 }}>{f.lines.length > 1 && <IconButton icon={Trash2} className="sm" size={14} label={`Remove line ${i + 1}`} onClick={() => setF({ ...f, lines: f.lines.filter((_, n) => n !== i) })} />}</td></tr>)}</tbody></table></div>
      <Button size="sm" className="mt-s" icon={Plus} onClick={() => setF({ ...f, lines: [...f.lines, { itemId: '', desc: '', qty: 1, rate: 0, taxRate: 18 }] })}>Add line</Button>
      <div className="mt"><Note>Each run makes a draft invoice that is still checked and approved. Nothing is posted by itself.</Note></div>
    </Modal>
  )
}
export function RecurringInvoices() {
  const { eid, books, asOf } = useBooks(); const api = useApi(); const run = useRun(); const create = useCan('accounting.create')
  const [form, setForm] = useState(null); const [voucher, setVoucher] = useState(null)
  const rows = (books.docs || []).filter((d) => d.entityId === eid && d.kind === 'recurring')
  const due = rows.reduce((n, t) => n + T.dueRuns(t, asOf).filter((d) => !t.runs.some((r) => r.date === d)).length, 0)
  const name = (id) => books.accounts.find((a) => a.id === id)?.name || '—'
  return (
    <>
      <Head title="Recurring invoices" help="Retainers, rent and subscriptions. Draft invoices are made on the dates you set.">{create && <><Button icon={Repeat} disabled={!due} onClick={() => run(() => api.accounting.runRecurring(eid), (n) => `${n} draft(s) made`)}>Make drafts due now ({due})</Button><Button variant="primary" icon={Plus} onClick={() => setForm({})}>New recurring invoice</Button></>}</Head>
      <DataTable rows={rows} onRow={create ? (t) => t.status !== 'closed' && setForm({ doc: t }) : undefined} empty="No recurring invoices yet"
        cols={[{ h: 'Number', c: (t) => <b className="mono">{t.number}</b> }, { h: 'Customer', c: (t) => <>{name(t.partyId)}<div className="tiny faint">{t.lines[0]?.desc || books.items.find((i) => i.id === t.lines[0]?.itemId)?.name}</div></> }, { h: 'Each time', amt: true, c: (t) => inrP(t.total) }, { h: 'How often', c: (t) => ({ monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year' })[t.frequency] },
          { h: 'Next', c: (t) => (t.status === 'closed' ? '—' : <span style={t.status === 'active' && t.nextDate <= asOf ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{fmtDate(t.nextDate)}</span>) }, { h: 'Made', c: (t) => (t.runs.length ? <button type="button" className="bk-link" onClick={(e) => { e.stopPropagation(); setVoucher(t.runs.at(-1).journalId) }}>{t.runs.length}, see last</button> : '0') },
          { h: 'Status', c: (t) => <Chip tone={T.DOC_STATUS[t.status].tone} dot>{T.DOC_STATUS[t.status].label}</Chip> },
          { h: '', c: (t) => create && t.status !== 'closed' && <span className="row gap-s" onClick={(e) => e.stopPropagation()}>{t.status === 'active' ? <Button size="xs" icon={Pause} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'paused'), 'Paused')}>Pause</Button> : <Button size="xs" icon={Play} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'active'), 'Restarted')}>Restart</Button>}<IconButton icon={Pencil} className="sm" size={14} label={`Edit ${t.number}`} onClick={() => setForm({ doc: t })} /></span> }]} />
      {form && <TemplateForm doc={form.doc} onClose={() => setForm(null)} />}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
    </>
  )
}
