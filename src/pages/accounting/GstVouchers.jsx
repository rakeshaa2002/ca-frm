// GST adjustment vouchers (set-off and payment, interest and late fee, moves between GST ledgers), and input credit
// reversal and reclaim. The working shown is the one the save uses.
import { useCallback, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Plus, Undo2, RotateCw } from 'lucide-react'
import { useApi } from '../../store/hooks.js'
import { Button, Chip, Empty, Field, IconButton, Modal, Seg, Tile } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import * as F from '../../domain/finance.js'
import { inrP, inrShort } from '../../lib/format.js'
import { addMonths, fmtDate, fmtMonth, fmtShort, fyMonths, monthKey, monthStart } from '../../lib/dates.js'
import { DataTable, DateInput, EntryButtons, EntryPreview, Head, LedgerPicker, Money, Note, Select, Stage, Stat, enteredText, useCan, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { useBooks } from './useBooks.js'

const HEADS = [['igst', 'IGST'], ['cgst', 'CGST'], ['sgst', 'SGST']]
const GST_TAG = /^(input_|output_)|^(rcm_payable|gst_tcs|itc_hold)$/

function AdjustForm({ params }) {
  const { eid, books, fy, today } = useBooks(); const api = useApi(); const nav = useNavigate(); const { enter, dialog } = useEnter()
  const day = today > fy.end ? fy.end : today
  const months = fyMonths(fy).filter((m) => m < monthKey(today)).reverse() // only months that are over
  const last = monthKey(addMonths(monthStart(today), -1))
  const [f, setF] = useState(() => ({ kind: 'setoff', month: months.includes(params.get('month')) ? params.get('month') : months.includes(last) ? last : months[0] || '', date: day, bankId: L.accountsOf(books, eid).find((a) => a.group === 'bank_accounts')?.id || '', interest: 0, lateFee: 0, ref: '', narration: '', fromId: '', toId: '', amount: 0 }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const p = useMemo(() => (f.month ? F.gstPosition(books, eid, f.month) : null), [books, eid, f.month])
  const build = useCallback(() => F.buildGstAdjustment(books, { ...f, entityId: eid }), [books, f, eid])
  const back = () => nav(`/accounting/${eid}/gst-adjustments`)
  const used = (from, head) => p.setOff.uses.filter((u) => u.from === from && u.head === head).reduce((t, u) => t + u.amt, 0)
  const bank = <Field label="Paid from"><LedgerPicker groups={['bank_accounts']} value={f.bankId} label="Paid from" onChange={(v) => set({ bankId: v })} /></Field>
  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><h2 className="grow">New GST adjustment</h2></div>
      <div className="mb"><Seg value={f.kind} onChange={(v) => set({ kind: v })} options={[['setoff', 'Set off and pay a month'], ['late', 'Interest or late fee'], ['transfer', 'Move between ledgers']]} /></div>
      <div className="bk-two">
        <Tile>
          <div className="bk-fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            {f.kind === 'setoff' && <Field label="Month"><Select value={f.month} onChange={(v) => set({ month: v })} options={months.map((m) => [m, fmtMonth(m)])} /></Field>}
            <Field label="Date"><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => set({ date: v })} /></Field>
            {f.kind !== 'transfer' && <>{bank}<Field label="Interest"><Money value={f.interest} onChange={(v) => set({ interest: v })} /></Field><Field label="Late fee or penalty"><Money value={f.lateFee} onChange={(v) => set({ lateFee: v })} /></Field></>}
            {f.kind === 'transfer' && <><Field label="Move from (credit)"><LedgerPicker value={f.fromId} label="Move from" onChange={(v) => set({ fromId: v })} filter={(a) => a.tags?.some((t) => GST_TAG.test(t)) || ['indirect_expenses', 'indirect_incomes'].includes(a.group)} /></Field><Field label="Move to (debit)"><LedgerPicker value={f.toId} label="Move to" onChange={(v) => set({ toId: v })} filter={(a) => a.tags?.some((t) => GST_TAG.test(t)) || ['indirect_expenses', 'indirect_incomes'].includes(a.group)} /></Field><Field label="Amount"><Money value={f.amount} onChange={(v) => set({ amount: v })} /></Field></>}
            <Field label="Challan or reference no."><input className="input" value={f.ref} placeholder={f.kind === 'setoff' ? `GST-${f.month}` : ''} onChange={(e) => set({ ref: e.target.value })} disabled={f.kind === 'setoff'} /></Field>
            <Field label={f.kind === 'transfer' ? 'Why' : 'Note (optional)'} className="full"><input className="input" value={f.narration} onChange={(e) => set({ narration: e.target.value })} /></Field>
          </div>
          {f.kind === 'setoff' && (!p ? <Empty title="No month of this year is over yet" /> : <>
            {p.done && <div className="bk-msg info mt">GST for {fmtMonth(f.month)} is already entered ({p.done.number || 'waiting for approval'}).</div>}
            {p.missing && <div className="bk-msg bad mt">Enter {fmtMonth(p.missing)} first. The ledgers still include its balance.</div>}
            {p.unposted > 0 && !p.done && <div className="bk-msg warn mt">{p.unposted} entries dated up to {fmtShort(p.end)} are not posted, so they are not in this working.</div>}
            <div className="table-wrap mt"><table className="table dense" style={{ minWidth: 560 }}><thead><tr><th>Tax to pay</th><th className="amt">Amount</th><th className="amt">From IGST credit</th><th className="amt">From CGST credit</th><th className="amt">From SGST credit</th><th className="amt">In cash</th></tr></thead>
              <tbody>{HEADS.map(([h, l]) => <tr key={h}><td className="small"><b>{l}</b></td><td className="amt">{inrP(p.output[h])}</td>{HEADS.map(([from]) => <td key={from} className="amt">{used(from, h) ? inrP(used(from, h)) : '—'}</td>)}<td className="amt"><b>{inrP(p.setOff.payable[h])}</b></td></tr>)}
                <tr><td className="small"><b>Reverse charge</b></td><td className="amt">{inrP(p.rcm)}</td><td colSpan={3} className="small muted">Cannot be paid with credit</td><td className="amt"><b>{inrP(p.rcm)}</b></td></tr>
                <tr className="total"><td>Total in cash</td><td colSpan={4} /><td className="amt">{inrP(p.cash)}</td></tr>
                <tr><td className="small">Credit available</td><td />{HEADS.map(([h]) => <td key={h} className="amt">{inrP(p.credit[h])}</td>)}<td /></tr>
                <tr><td className="small">Credit carried forward</td><td />{HEADS.map(([h]) => <td key={h} className="amt">{inrP(p.setOff.left[h])}</td>)}<td /></tr></tbody></table></div>
            <p className="tiny faint mt-s">From the GST ledgers on {fmtDate(p.end)}, including credit brought forward. Credit is used in the order set by sections 49, 49A and 49B and rule 88A. Compare it with the GST portal before you pay.</p>
          </>)}
        </Tile>
        <Tile title="Accounting entry"><EntryPreview build={build} /></Tile>
      </div>
      <div className="bk-bar"><span className="grow small muted">This records the entry only. Pay and file on the GST portal.</span><Button onClick={back}>Cancel</Button><EntryButtons onSave={(action) => enter(() => api.finance.gstAdjust(eid, f, { action }), enteredText('GST adjustment'), (r) => nav(`/accounting/${eid}/gst-adjustments?open=${r.id}`))} /></div>
      {dialog}
    </>
  )
}
export function GstAdjustments() {
  const { eid, books, fy, today } = useBooks(); const nav = useNavigate(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const rows = useMemo(() => books.journals.filter((j) => j.entityId === eid && !j.reversalOf && (j.type === 'gst_adjustment' || /^GST-\d{4}-\d{2}$/.test(j.ref || '')) && j.date >= fy.start && j.date <= fy.end).map((j) => ({ id: j.id, j, kind: j.meta?.gstAdj?.kind || 'setoff', month: j.meta?.gstAdj?.month || (j.ref || '').slice(4), stage: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : L.JSTATUS[j.status] })).sort((a, b) => b.j.date.localeCompare(a.j.date)), [books, eid, fy])
  const last = monthKey(addMonths(monthStart(today), -1))
  const p = useMemo(() => (`${last}-01` >= fy.start && `${last}-01` <= fy.end ? F.gstPosition(books, eid, last) : null), [books, eid, last, fy])
  if (sp.get('new') && create && fy.status !== 'closed') return <AdjustForm params={sp} />
  const cash = (r) => r.j.lines.filter((l) => L.isCashBank(books.accounts.find((a) => a.id === l.accountId))).reduce((t, l) => t + (l.cr || 0) - (l.dr || 0), 0)
  const name = { setoff: 'Set-off and payment', late: 'Interest or late fee', transfer: 'Move between ledgers' }
  return (
    <>
      <Head title="GST adjustment vouchers" help="Use input credit, pay GST, and record interest or late fees.">{create && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => nav(`/accounting/${eid}/gst-adjustments?new=1`)}>New GST adjustment</Button>}</Head>
      {p && <div className="bk-stats">
        <Stat label={`GST for ${fmtMonth(last)}`} value={p.done ? 'Entered' : 'To enter'} tone={p.done ? 'ok' : 'warn'} hint={p.done ? p.done.number || 'waiting for approval' : 'set-off and payment'} onClick={create && !p.done ? () => nav(`/accounting/${eid}/gst-adjustments?new=1&month=${last}`) : undefined} />
        <Stat label={p.done ? 'Paid in cash' : 'To pay in cash'} value={inrShort((p.done ? p.done.lines.filter((l) => L.isCashBank(books.accounts.find((a) => a.id === l.accountId))).reduce((t, l) => t + (l.cr || 0), 0) : p.cash) / 100)} />
        <Stat label="Credit carried forward" value={inrShort((p.setOff.left.igst + p.setOff.left.cgst + p.setOff.left.sgst) / 100)} />
      </div>}
      <DataTable rows={rows} onRow={(r) => setSp({ open: r.id })} file={`gst-adjustments-${fy.short}`} placeholder="Number or note" search={(r) => `${r.j.number || ''} ${r.j.narration} ${r.j.ref || ''}`} empty="No GST adjustments yet"
        cols={[{ h: 'Date', c: (r) => fmtShort(r.j.date), csv: (r) => r.j.date }, { h: 'Voucher', c: (r) => <span className="mono tiny">{r.j.number || '—'}</span>, csv: (r) => r.j.number || '' }, { h: 'Type', c: (r) => <b>{name[r.kind]}</b>, csv: (r) => name[r.kind] }, { h: 'Month', c: (r) => (r.kind === 'setoff' ? fmtMonth(r.month) : '—'), csv: (r) => (r.kind === 'setoff' ? r.month : '') }, { h: 'Paid in cash', amt: true, c: (r) => (cash(r) ? inrP(cash(r)) : '—'), csv: (r) => (cash(r) / 100).toFixed(2) }, { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label }]} />
      {sp.get('open') && <VoucherDrawer id={sp.get('open')} onClose={() => setSp({})} />}
    </>
  )
}

// ───────────── input credit reversal ─────────────
function ReversalForm({ start, onClose }) {
  const { eid, books, fy, today } = useBooks(); const api = useApi(); const { enter, dialog } = useEnter()
  const rule37 = !!start.billIds?.length
  const [f, setF] = useState(() => ({ rule: 's17_5', reclaim: false, date: today > fy.end ? fy.end : today, igst: 0, cgst: 0, sgst: 0, narration: '', ...start }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const build = useCallback(() => F.buildItcReversal(books, { ...f, entityId: eid }), [books, f, eid])
  const rule = F.ITC_RULES[f.rule], table = f.reclaim ? '4D1' : rule.table
  return (
    <Modal title={f.reclaim ? 'Reclaim GST credit' : 'Reverse GST credit'} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><EntryButtons onSave={(action) => enter(() => api.finance.reverseItc(eid, f, { action }), enteredText(f.reclaim ? 'Reclaim' : 'Reversal'), onClose)} /></>}>
      <div className="bk-fields">
        <Field label="Reason" className="full"><Select value={f.rule} disabled={rule37} onChange={(v) => set({ rule: v, ...(F.ITC_RULES[v].table !== '4B2' ? { reclaim: false } : {}) })} options={Object.entries(F.ITC_RULES).filter(([k]) => rule37 || k !== 'rule37').map(([k, r]) => [k, r.label])} /></Field>
        {!rule37 && rule.table === '4B2' && <Field label="Entry"><Select value={f.reclaim ? 'back' : 'out'} onChange={(v) => set({ reclaim: v === 'back' })} options={[['out', 'Reverse credit'], ['back', 'Reclaim credit reversed earlier']]} /></Field>}
        <Field label="Date"><DateInput value={f.date} disabled={rule37} min={fy.start} max={fy.end} onChange={(v) => set({ date: v })} /></Field>
        {HEADS.map(([h, l]) => <Field key={h} label={l}><Money value={f[h]} disabled={rule37} onChange={(v) => set({ [h]: v })} /></Field>)}
        <Field label={rule37 ? 'Note (optional)' : 'How the amount was worked out'} className="full"><input className="input" value={f.narration} onChange={(e) => set({ narration: e.target.value })} /></Field>
      </div>
      <div className="mt"><EntryPreview build={build} /></div>
      <div className="mt"><Note>GSTR-3B table {F.ITC_TABLES[table]}.{f.reclaim ? ' Reclaimed credit is also included in 4(A)(5).' : ''} {f.rule === 'rule37' ? 'Interest may also be payable.' : ''} Check the current rules before filing.</Note></div>
      {dialog}
    </Modal>
  )
}
export function ItcReversals() {
  const { eid, books, fy, asOf } = useBooks(); const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const [form, setForm] = useState(() => (sp.get('new') ? { rule: F.ITC_RULES[sp.get('rule')] ? sp.get('rule') : 's17_5', cgst: Number(sp.get('cgst')) || 0, sgst: Number(sp.get('sgst')) || 0, narration: sp.get('note') || '' } : null))
  const [pick, setPick] = useState([])
  const due = useMemo(() => F.rule37Rows(books, eid, asOf), [books, eid, asOf])
  const s = useMemo(() => L.gstSummary(books, eid, { from: fy.start, to: asOf }), [books, eid, fy, asOf])
  const sum = (x) => x.igst + x.cgst + x.sgst
  const rows = useMemo(() => books.journals.filter((j) => j.entityId === eid && j.meta?.itcRev && !j.reversalOf && j.date >= fy.start && j.date <= fy.end).map((j) => ({ id: j.id, j, x: j.meta.itcRev, stage: j.reversedById ? { label: 'Reversed', tone: 'neutral' } : L.JSTATUS[j.status] })).sort((a, b) => b.j.date.localeCompare(a.j.date)), [books, eid, fy])
  const chosen = due.filter((r) => pick.includes(r.j.id))
  const start = (reclaim) => { const list = chosen.filter((r) => r.reclaim === reclaim); const t = (h) => list.reduce((n, r) => n + Math.abs(r.change[h]), 0); setForm({ rule: 'rule37', reclaim, date: asOf, billIds: list.map((r) => r.j.id), igst: t('igst'), cgst: t('cgst'), sgst: t('sgst') }) }
  const closeForm = () => { setForm(null); setPick([]); if (sp.get('new')) setSp({}) }
  return (
    <>
      <Head title="GST ITC reversal" help="Input credit that has to be given back, and credit that can be claimed again.">{create && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => setForm({})}>Other reversal or reclaim</Button>}</Head>
      <div className="bk-stats">
        <Stat label="Cannot be reclaimed: 4(B)(1)" value={inrP(sum(s.permanent))} /><Stat label="Can be reclaimed: 4(B)(2)" value={inrP(sum(s.temporary))} /><Stat label="Reclaimed: 4(D)(1)" value={inrP(sum(s.reclaimed))} />
      </div>
      <Tile title="Bills unpaid for more than 180 days (rule 37)" pad={false} className="mb">
        {!due.length ? <Empty title="Nothing to reverse or reclaim" /> : <>
          <div className="table-wrap"><table className="table dense"><thead><tr><th style={{ width: 34 }} /><th>Supplier</th><th>Bill</th><th className="amt">Age</th><th className="amt">Unpaid</th><th className="amt">GST credit</th><th>Action</th></tr></thead>
            <tbody>{due.map((r) => <tr key={r.j.id}><td>{create && <input type="checkbox" aria-label={`Choose bill ${r.invoiceNo}`} checked={pick.includes(r.j.id)} onChange={(e) => setPick(e.target.checked ? [...pick, r.j.id] : pick.filter((x) => x !== r.j.id))} />}</td><td className="small"><b>{r.party?.name}</b></td><td className="small">{r.invoiceNo}</td><td className="amt">{r.age} days</td><td className="amt">{inrP(r.open)}</td><td className="amt">{inrP(Math.abs(r.total))}</td><td><Chip tone={r.reclaim ? 'ok' : 'warn'}>{r.reclaim ? 'Reclaim' : 'Reverse'}</Chip></td></tr>)}</tbody></table></div>
          {create && <div className="bk-tools"><span className="grow small muted">{chosen.length} chosen</span><Button size="sm" icon={RotateCw} disabled={!chosen.some((r) => r.reclaim)} onClick={() => start(true)}>Reclaim credit</Button><Button size="sm" variant="primary" icon={Undo2} disabled={!chosen.some((r) => !r.reclaim)} onClick={() => start(false)}>Reverse credit</Button></div>}
        </>}
      </Tile>
      <DataTable title="Entries" rows={rows} onRow={(r) => setSp({ open: r.id })} file={`itc-reversals-${fy.short}`} empty="No reversals yet"
        cols={[{ h: 'Date', c: (r) => fmtShort(r.j.date), csv: (r) => r.j.date }, { h: 'Voucher', c: (r) => <span className="mono tiny">{r.j.number || '—'}</span>, csv: (r) => r.j.number || '' }, { h: 'Reason', c: (r) => <>{F.ITC_RULES[r.x.rule].label}<div className="tiny faint">{F.ITC_TABLES[r.x.table]}</div></>, csv: (r) => F.ITC_RULES[r.x.rule].label }, ...HEADS.map(([h, l]) => ({ h: l, amt: true, c: (r) => (r.x[h] ? inrP(r.x[h]) : '—'), csv: (r) => (r.x[h] / 100).toFixed(2) })), { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label }]} />
      <div className="mt-s"><Note>Tables follow CBIC circular 170/02/2022. Reverse-charge bills are left out of the 180-day check.</Note></div>
      {form && <ReversalForm start={form} onClose={closeForm} />}
      {sp.get('open') && <VoucherDrawer id={sp.get('open')} onClose={() => setSp({})} />}
    </>
  )
}
