// One form for every sales and purchase document: orders, challans, invoices, bills and notes. What it shows comes from
// DOC_KINDS and BILL_KINDS; the checks and the entry come from the same functions the save uses.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Trash2, ListPlus, Upload, Save, Check, ChevronDown, ChevronRight, RotateCcw, Plus } from 'lucide-react'
import { useApi, useSession, useToast } from '../../store/hooks.js'
import { Button, Field, IconButton, Modal, Tile, Empty, Toggle, Chip } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import * as E from '../../domain/erp.js'
import { docTotals, calcLine } from '../../domain/trade.js'
import { buildVoucher, splitTax } from '../../domain/gst.js'
import { locationsOf, mainPlace, qtyText } from '../../domain/stock.js'
import { STATES, stateName } from '../../lib/validate.js'
import { parseCsv } from '../../lib/csv.js'
import { parseAmount, toPaise } from '../../lib/amount.js'
import { inrP, maskGstin } from '../../lib/format.js'
import { addDays, fmtDate } from '../../lib/dates.js'
import { DateInput, EntryButtons, EntryPreview, LedgerPicker, Money, Note, Num, PartyPicker, Picker, Problems, RATE_OPTIONS, Select, enteredText, useDraft, useEnter, useItemOptions } from './kit.jsx'
import { PartyForm } from './Parties.jsx'
import { useBooks } from './useBooks.js'

// Header fields: the main ones are always shown, the rest are under "More details".
const FIELDS = {
  estimate: [['party', 'date', 'number', 'validTill'], ['prices', 'refNo', 'agent']],
  so: [['party', 'date', 'number', 'neededBy'], ['refNo', 'prices', 'agent', 'place', 'shipTo']],
  dispatch: [['party', 'date', 'number', 'vehicle'], ['place', 'refNo', 'agent', 'shipTo']],
  sales_rc: [['party', 'date', 'number', 'reason'], ['place', 'vehicle', 'refNo']],
  preq: [['requestedBy', 'date', 'number', 'neededBy'], ['refNo']],
  po: [['party', 'date', 'number', 'neededBy'], ['prices', 'refNo', 'agent', 'place', 'shipTo']],
  grn: [['party', 'date', 'number', 'refNo'], ['vehicle', 'place', 'prices']],
  purchase_rc: [['party', 'date', 'number', 'reason'], ['place', 'vehicle', 'refNo']],
  invoice: [['party', 'date', 'invoiceNo', 'gstType'], ['prices', 'pos', 'refNo', 'dueDate', 'agent', 'place', 'costCentre', 'shipTo']],
  bill: [['party', 'invoiceNo', 'refDate', 'date', 'gstType'], ['prices', 'dueDate', 'refNo', 'agent', 'place', 'costCentre']],
  sales_return: [['party', 'against', 'date', 'invoiceNo', 'reason'], ['place', 'refNo', 'costCentre']],
  purchase_return: [['party', 'against', 'date', 'invoiceNo', 'reason'], ['refNo', 'place', 'costCentre']],
}
const NOTE_FIELDS = [['party', 'against', 'date', 'invoiceNo', 'reason'], ['refNo', 'costCentre']]
const LABELS = { dispatch: 'Confirm dispatch', grn: 'Confirm receipt', sales_rc: 'Confirm return', purchase_rc: 'Confirm return', preq: 'Send for approval' }
const OUTWARD = ['dispatch', 'invoice', 'purchase_rc']
const blankLine = (inventory) => ({ itemId: '', accountId: '', desc: '', qty: '', rate: 0, discPct: '', chargePct: '', taxRate: 18, ledger: !inventory })
const used = (l) => l.itemId || l.accountId || (l.desc || '').trim() || l.rate > 0

export default function DocForm({ kind, id, from, against, party: partyId }) {
  const { eid, st, books, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const nav = useNavigate(); const toast = useToast()
  const { enter, dialog } = useEnter()
  const k = E.kindConfig(kind), isBill = !!E.BILL_KINDS[kind], sales = k.side === 'sales', inventory = !!st.inventory
  const day = today > fy.end ? fy.end : today < fy.start ? fy.start : today
  const record = id ? (isBill ? books.journals : books.docs || []).find((x) => x.id === id && x.entityId === eid) : null

  // rate, discount and charges for an item, unless the user typed their own
  const priced = useCallback((l, f) => {
    if (!l.itemId || l.typed || (l.src && l.rate)) return l
    const p = E.priceFor(books, eid, { side: k.side, itemId: l.itemId, partyId: f.partyId, date: f.date })
    const tax = books.items.find((i) => i.id === l.itemId)?.rate || 0
    return { ...l, rate: f.inclusive ? Math.round((p.rate * (100 + tax)) / 100) : p.rate, discPct: p.discPct || '', chargePct: p.chargePct || '', taxRate: tax, priceFrom: p.from }
  }, [books, eid, k.side])

  const start = () => {
    const base = { partyId: '', date: day, refDate: day, invoiceNo: isBill ? E.nextBillNo(books, eid, kind, day) : '', refNo: '', gstType: 'regular', itc: true, inclusive: false, roundOff: isBill && !k.value, placeOfSupply: '', agentId: '', placeId: mainPlace(eid), neededBy: ['so', 'po', 'preq'].includes(kind) ? addDays(day, 7) : '', validTill: kind === 'estimate' ? addDays(day, 15) : '', dueDate: '', shipTo: '', vehicle: '', requestedBy: '', remarks: '', against: '', reason: k.against || k.mustPull ? E.NOTE_REASONS[k.value ? 1 : 0] : '', costCentre: '', lines: [] }
    if (record) {
      if (isBill) return { ...base, ...E.billForm(record) }
      return { ...base, ...Object.fromEntries(Object.keys(base).map((key) => [key, record[key] ?? base[key]])), partyId: record.partyId || '', placeId: record.placeId || mainPlace(eid), remarks: record.notes || '', lines: record.lines }
    }
    if (from) {
      const s = E.sourcesFor(books, eid, kind).find((x) => x.id === from)
      if (s) {
        const f = { ...base, partyId: k.noParty ? '' : s.partyId || '', inclusive: s.inclusive, agentId: s.doc?.agentId || s.journal?.meta?.agentId || '', refNo: kind === 'invoice' ? s.doc?.refNo || '' : '', shipTo: s.doc?.shipTo || '', placeId: s.doc?.placeId || s.journal?.meta?.placeId || base.placeId }
        const lines = s.lines.filter((l) => l.open > 0).map((l) => priced(E.pulledLine(s, l), f))
        return { ...f, lines, against: k.against ? E.originOf(books, lines[0]?.src) || '' : '' }
      }
    }
    if (against) { const j = books.journals.find((x) => x.id === against && x.entityId === eid); if (j) return { ...base, against, partyId: j.partyId } }
    if (partyId && books.accounts.some((a) => a.id === partyId && a.entityId === eid && a.group === (sales ? 'sundry_debtors' : 'sundry_creditors'))) return { ...base, partyId }
    return base
  }
  const { f, set, setF, kept, clear, reset } = useDraft(`caos.doc.${eid}.${kind}.${id || from || against || partyId || 'new'}.${user.id}`, start)
  const [more, setMore] = useState(false); const [pulling, setPulling] = useState(false); const [tried, setTried] = useState(false); const [entry, setEntry] = useState(false); const [newParty, setNewParty] = useState(null)
  const file = useRef(null)
  const party = books.accounts.find((a) => a.id === f.partyId)
  const options = useItemOptions(f.date, OUTWARD.includes(kind) ? f.placeId : undefined)
  const noTax = ['exempt', 'zero'].includes(f.gstType)
  const filled = f.lines.filter(used)
  const calc = { inclusive: !!f.inclusive }
  const taxed = (l) => ({ ...l, taxRate: noTax ? 0 : l.taxRate })
  const totals = docTotals(filled.map(taxed), calc)
  const original = k.against ? books.journals.find((j) => j.id === f.against) : null
  const pos = original?.meta.gst.pos || f.placeOfSupply || party?.stateCode || st.stateCode
  const intra = pos === st.stateCode
  const split = filled.reduce((t, l) => { const x = splitTax(calcLine(taxed(l), calc).taxable, noTax ? 0 : Number(l.taxRate) || 0, intra); return { cgst: t.cgst + x.cgst, sgst: t.sgst + x.sgst, igst: t.igst + x.igst } }, { cgst: 0, sgst: 0, igst: 0 })
  const exact = totals.taxable + (f.gstType === 'rcm' ? 0 : split.cgst + split.sgst + split.igst)
  const total = isBill && f.roundOff ? Math.round(exact / 100) * 100 : exact
  const charges = filled.some((l) => Number(l.chargePct)) || (books.priceRules || []).some((r) => r.entityId === eid && r.side === k.side && r.type !== 'party')
  const form = useMemo(() => ({ ...f, lines: f.lines.filter(used), ...(original ? { placeOfSupply: original.meta.gst.pos } : {}) }), [f, original])
  const checks = useMemo(() => (isBill ? E.billProblems(books, eid, kind, form, { except: id }) : { errors: E.docProblems(books, eid, kind, form, { except: id }), warnings: [] }), [books, eid, kind, form, id, isBill])
  const build = useCallback(() => { const { type, form: v } = E.billInput(books, eid, kind, form, { except: id }); return buildVoucher(books, type, { ...v, entityId: eid }) }, [books, eid, kind, form, id])
  const rows = k.mustPull ? f.lines : [...f.lines, ...(f.lines.length && !used(f.lines.at(-1)) ? [] : [blankLine(inventory)])]

  const setLine = (i, patch) => setF((x) => {
    const lines = [...x.lines]
    while (lines.length <= i) lines.push(blankLine(inventory))
    lines[i] = { ...lines[i], ...patch }
    if ('itemId' in patch) { lines[i] = priced({ ...lines[i], typed: false, accountId: '', rate: 0 }, x); if (patch.itemId && !lines[i].qty) lines[i].qty = '1' }
    return { ...x, lines }
  })
  const setHead = (patch) => setF((x) => { const next = { ...x, ...patch }; return 'partyId' in patch || 'date' in patch || 'inclusive' in patch ? { ...next, lines: next.lines.map((l) => priced(l, next)) } : next })
  const chooseParty = (v) => {
    const p = books.accounts.find((a) => a.id === v)
    setHead({ partyId: v, against: '', placeOfSupply: '', ...(p?.agentId ? { agentId: p.agentId } : {}), ...(p?.shipTo ? { shipTo: p.shipTo } : {}), lines: f.lines.filter((l) => !l.src || E.findSource(books, l.src.id)?.partyId === v || !E.findSource(books, l.src.id)?.partyId) })
  }
  const pull = (picked) => {
    const first = picked[0].source
    if (filled.length && first.inclusive !== !!f.inclusive) return toast('These prices are entered differently (with or without GST). Use a separate document', 'bad')
    const next = { ...f, inclusive: first.inclusive, partyId: f.partyId || (k.noParty ? '' : first.partyId || ''), agentId: f.agentId || first.doc?.agentId || first.journal?.meta?.agentId || '' }
    const lines = picked.map(({ source, line, qty }) => priced(E.pulledLine(source, line, qty), next))
    setF({ ...next, lines: [...filled, ...lines], ...(k.against && !f.against ? { against: E.originOf(books, lines[0].src) || '' } : {}) })
    setPulling(false)
  }
  const importCsv = async (chosen) => {
    if (!chosen) return
    const [head = [], ...body] = parseCsv(await chosen.text())
    const at = (...names) => head.findIndex((h) => names.some((n) => h.trim().toLowerCase().startsWith(n)))
    const col = { item: at('item', 'code', 'barcode'), qty: at('qty', 'quantity'), rate: at('rate', 'price'), disc: at('disc') }
    if (col.item < 0 || col.qty < 0) return toast('The file needs Item and Qty columns. Rate and Discount are optional', 'bad')
    const missed = [], lines = []
    for (const r of body) {
      const key = (r[col.item] || '').trim().toLowerCase(), hit = options.find((o) => [o.name, o.item.code, o.item.barcode].some((x) => (x || '').toLowerCase() === key)), qty = parseAmount(r[col.qty])
      if (!hit || !(qty > 0)) { missed.push(r[col.item] || 'blank row'); continue }
      const rate = col.rate >= 0 ? parseAmount(r[col.rate]) : null, disc = col.disc >= 0 ? parseAmount(r[col.disc]) : null
      const line = priced({ ...blankLine(inventory), itemId: hit.id, qty: String(qty) }, f)
      lines.push({ ...line, ...(rate != null ? { rate: toPaise(rate), typed: true } : {}), ...(disc != null ? { discPct: String(disc), typed: true } : {}) })
    }
    set({ lines: [...filled, ...lines] })
    toast(`${lines.length} line(s) added${missed.length ? `. Not added: ${missed.slice(0, 4).join(', ')}${missed.length > 4 ? '…' : ''}` : ''}`, missed.length ? 'warn' : 'ok')
  }

  const back = () => nav(`/accounting/${eid}/${k.route}`)
  const finish = (newId) => { clear(); nav(`/accounting/${eid}/${k.route}?open=${newId}`) }
  const save = (action) => {
    setTried(true)
    if (checks.errors.length) return toast(checks.errors[0], 'bad')
    if (isBill) return enter((confirmDuplicate) => api.erp.saveBill(eid, kind, form, { action, id: id || null, confirmDuplicate }), enteredText(k.label), (r) => finish(r.id))
    return enter(() => api.accounting.saveDoc(eid, { ...form, notes: form.remarks, kind, id: id || undefined }, { confirm: action !== 'draft' }), action === 'draft' ? `${k.label} saved as a draft` : `${k.label} saved`, finish)
  }
  const saveNow = useRef(save); saveNow.current = save
  useEffect(() => {
    const h = (e) => { if (e.ctrlKey && e.key.toLowerCase() === 's' && !document.querySelector('.overlay')) { e.preventDefault(); saveNow.current('draft') } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])

  if (id && !record) return <Empty title="This document was not found"><Button size="sm" className="mt-s" onClick={back}>Back to the list</Button></Empty>
  if (record && (isBill ? record.status !== 'draft' || !record.meta?.lines : !['draft', k.save].includes(record.status))) return <Empty title="This document can no longer be edited"><Button size="sm" className="mt-s" onClick={() => nav(`/accounting/${eid}/${k.route}?open=${id}`)}>Open it</Button></Empty>

  const owed = party ? L.openItems(books, eid, { asOf: f.date || day, kind: sales ? 'receivable' : 'payable', partyId: party.id })[0] : null
  const invoices = k.against && party ? books.journals.filter((j) => j.entityId === eid && j.status === 'posted' && !j.reversedById && j.partyId === party.id && E.billKindOf(j) === k.against && j.date <= (f.date || day)).sort((a, b) => b.date.localeCompare(a.date)) : []
  const agents = (books.agents || []).filter((a) => a.entityId === eid && a.sides.includes(k.side) && (a.active !== false || a.id === f.agentId))
  const centres = (books.costCentres || []).filter((c) => c.entityId === eid)
  const places = locationsOf(books, eid).filter((l) => l.active !== false && l.type !== 'floor')
  const field = {
    party: () => <Field key="party" label={sales ? 'Customer' : 'Supplier'} className="wide"><div className="row gap-s"><PartyPicker supplier={!sales} value={f.partyId} onChange={chooseParty} autoFocus={!record && !from && !against} label={sales ? 'Customer' : 'Supplier'} onNew={(name) => setNewParty({ name })} newLabel={sales ? 'New customer' : 'New supplier'} /></div>
      {party && <span className="tiny muted">{[party.gstin ? `GSTIN ${maskGstin(party.gstin)}` : 'No GSTIN', party.stateCode === '96' ? 'Outside India' : stateName(party.stateCode), owed?.net ? `${sales ? 'owes' : 'we owe'} ${inrP(owed.net)}` : 'nothing due', party.creditLimit ? `limit ${inrP(party.creditLimit)}` : ''].filter(Boolean).join(' · ')}</span>}</Field>,
    date: () => <Field key="date" label={kind === 'bill' ? 'Entry date' : 'Date'}><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => setHead({ date: v })} /></Field>,
    refDate: () => <Field key="refDate" label="Date on the bill"><DateInput value={f.refDate} max={f.date} onChange={(v) => set({ refDate: v })} /></Field>,
    number: () => <Field key="number" label="Number"><input className="input" disabled value={record?.number || 'Given when saved'} /></Field>,
    invoiceNo: () => <Field key="invoiceNo" label={k.numberLabel}><input className="input" value={f.invoiceNo} maxLength={kind === 'bill' ? 40 : 16} onChange={(e) => set({ invoiceNo: e.target.value })} /></Field>,
    refNo: () => <Field key="refNo" label={kind === 'grn' ? 'Supplier’s challan no.' : ['so', 'invoice'].includes(kind) ? 'Customer’s order no.' : kind.startsWith('purchase_') && isBill ? 'Supplier’s note no.' : 'Reference no.'}><input className="input" value={f.refNo} onChange={(e) => set({ refNo: e.target.value })} /></Field>,
    validTill: () => <Field key="validTill" label="Valid until"><DateInput value={f.validTill} min={f.date} onChange={(v) => set({ validTill: v })} /></Field>,
    neededBy: () => <Field key="neededBy" label={kind === 'preq' ? 'Needed by' : 'Delivery date'}><DateInput value={f.neededBy} min={f.date} onChange={(v) => set({ neededBy: v })} /></Field>,
    dueDate: () => <Field key="dueDate" label="Due date" hint={party && !f.dueDate ? `${party.creditDays ?? 30} days` : ''}><DateInput value={f.dueDate} min={f.date} onChange={(v) => set({ dueDate: v })} /></Field>,
    requestedBy: () => <Field key="requestedBy" label="Requested by" className="wide"><input className="input" autoFocus value={f.requestedBy} placeholder="Department or person" onChange={(e) => set({ requestedBy: e.target.value })} /></Field>,
    vehicle: () => <Field key="vehicle" label="Vehicle no."><input className="input" value={f.vehicle} onChange={(e) => set({ vehicle: e.target.value.toUpperCase() })} /></Field>,
    reason: () => <Field key="reason" label="Reason"><Select value={f.reason} onChange={(v) => set({ reason: v })} options={E.NOTE_REASONS} /></Field>,
    gstType: () => <Field key="gstType" label="GST type"><Select value={f.gstType} onChange={(v) => set({ gstType: v })} options={Object.entries(E.GST_TYPES[k.side])} /></Field>,
    prices: () => <Field key="prices" label="Prices"><Select value={f.inclusive ? 'in' : 'out'} disabled={f.lines.some((l) => l.src)} onChange={(v) => setHead({ inclusive: v === 'in' })} options={[['out', 'GST is extra'], ['in', 'GST is included']]} /></Field>,
    pos: () => <Field key="pos" label="Place of supply"><Select value={f.placeOfSupply || party?.stateCode || st.stateCode} onChange={(v) => set({ placeOfSupply: v })} options={[...Object.entries(STATES).map(([c, s]) => [c, s.name]).sort((a, b) => a[1].localeCompare(b[1])), ['96', 'Outside India']]} /></Field>,
    agent: () => agents.length > 0 && <Field key="agent" label={sales ? 'Salesman or agent' : 'Agent'}><Select value={f.agentId} blank="None" onChange={(v) => set({ agentId: v })} options={agents.map((a) => [a.id, a.name])} /></Field>,
    place: () => inventory && places.length > 1 && <Field key="place" label={OUTWARD.includes(kind) ? 'Goods go from' : 'Goods come into'}><Select value={f.placeId} onChange={(v) => set({ placeId: v })} options={places.map((p) => [p.id, p.name])} /></Field>,
    costCentre: () => centres.length > 0 && <Field key="costCentre" label="Cost centre"><Select value={f.costCentre} blank="None" onChange={(v) => set({ costCentre: v })} options={centres.map((c) => [c.id, c.name])} /></Field>,
    shipTo: () => <Field key="shipTo" label="Deliver to (if different)" className="wide"><input className="input" value={f.shipTo} placeholder={party?.address || ''} onChange={(e) => set({ shipTo: e.target.value })} /></Field>,
    against: () => <Field key="against" label={k.against === 'invoice' ? 'Original invoice' : 'Original bill'} className="wide"><Select value={f.against} blank={party ? (invoices.length ? 'Choose…' : 'None found for this party') : `Choose the ${sales ? 'customer' : 'supplier'} first`} disabled={!party || f.lines.some((l) => l.src)} onChange={(v) => set({ against: v })} options={invoices.slice(0, 200).map((j) => [j.id, `${j.meta.gst.invoiceNo || j.number} · ${fmtDate(j.date)} · ${inrP(j.meta.gst.total)}`])} /></Field>,
  }
  const [main, extra] = FIELDS[kind] || NOTE_FIELDS
  const extras = extra.map((name) => field[name]()).filter(Boolean)
  const sourceWord = (k.pull || []).slice(0, 2).map((p) => (p === 'rdc' ? 'returnable challan' : E.kindConfig(p).label.toLowerCase())).join(' or ')
  const locked = !!k.mustPull // a return keeps the price it was sold or bought at
  const showDisc = kind !== 'preq'

  const noteRows = () => {
    const lines = original ? E.voucherLines(books, original) : []
    const name = (l) => books.items.find((i) => i.id === l.itemId)?.name || books.accounts.find((a) => a.id === l.accountId)?.name || l.desc || 'Line'
    const choices = lines.map((l) => ({ id: l.id, name: name(l), sub: `${inrP(l.taxable ?? calcLine(l, { inclusive: !!original.meta.inclusive }).taxable)} before GST · ${l.taxRate || 0}%` }))
    return (
      <table className="bk-grid" style={{ minWidth: 620 }}><thead><tr><th style={{ width: 34 }}>#</th><th>Line of the {k.against}</th><th>What changed</th><th className="amt" style={{ width: 150 }}>Amount before GST</th><th style={{ width: 84 }}>GST</th><th className="amt" style={{ width: 120 }}>Total</th><th style={{ width: 36 }} /></tr></thead>
        <tbody>{rows.map((l, i) => (
          <tr key={i}><td className="txt faint">{i + 1}</td>
            <td><Picker options={choices} value={l.of || lines.find((x) => (x.itemId || '') === l.itemId && (x.accountId || '') === l.accountId)?.id} disabled={!original} placeholder={original ? 'Choose a line…' : `Choose the ${k.against} first`} label={`Line ${i + 1}`} onChange={(v) => { const x = lines.find((y) => y.id === v); setF((s) => { const all = [...s.lines]; while (all.length <= i) all.push(blankLine(inventory)); all[i] = { ...all[i], of: v, itemId: x?.itemId || '', accountId: x?.itemId ? '' : x?.accountId || '', taxRate: x?.taxRate || 0, basis: x?.itemId ? x.qty : 0, qty: 1, typed: true }; return { ...s, lines: all } }) }} /></td>
            <td><input className="input" aria-label={`Description ${i + 1}`} value={l.desc} onChange={(e) => setLine(i, { desc: e.target.value, qty: 1 })} /></td>
            <td><Money aria-label={`Amount ${i + 1}`} value={l.rate} onChange={(v) => setLine(i, { rate: v, qty: 1, typed: true })} /></td>
            <td><Select aria-label={`GST ${i + 1}`} value={l.taxRate} onChange={(v) => setLine(i, { taxRate: Number(v) })} options={RATE_OPTIONS} /></td>
            <td className="amt">{l.rate ? inrP(calcLine({ ...l, qty: 1 }).total) : ''}</td>
            <td>{i < f.lines.length && <IconButton icon={Trash2} label={`Remove line ${i + 1}`} className="sm" size={14} onClick={() => set({ lines: f.lines.filter((_, x) => x !== i) })} />}</td></tr>
        ))}</tbody></table>
    )
  }
  const itemRows = () => (
    <table className="bk-grid" style={{ minWidth: 900 }}>
      <thead><tr><th style={{ width: 34 }}>#</th><th style={{ minWidth: 230 }}>{inventory ? 'Item' : isBill ? 'Ledger' : 'Description'}</th>{(inventory || isBill) && <th style={{ minWidth: 120 }}>Description</th>}<th className="amt" style={{ width: 96 }}>Quantity</th>{kind === 'grn' && <th className="amt" style={{ width: 84 }}>Rejected</th>}<th className="amt" style={{ width: 122 }}>Rate</th>{showDisc && <th className="amt" style={{ width: 74 }}>Disc %</th>}{showDisc && charges && <th className="amt" style={{ width: 84 }}>Charges %</th>}<th style={{ width: 80 }}>GST</th><th className="amt" style={{ width: 118 }}>Taxable</th><th style={{ width: 36 }} /></tr></thead>
      <tbody>{rows.map((l, i) => {
        const o = options.find((x) => x.id === l.itemId), item = o?.item || books.items.find((x) => x.id === l.itemId)
        const moved = l.src && ['dispatch', 'rdc'].includes(l.src.kind)
        const low = o && OUTWARD.includes(kind) && !moved && Number(l.qty) > o.here + 1e-6
        const source = l.src && E.findSource(books, l.src.id)
        return (
          <tr key={i}>
            <td className="txt faint">{i + 1}</td>
            <td>
              {inventory && !l.ledger && !(l.accountId && !l.itemId) ? <Picker options={options} value={l.itemId} disabled={!!l.src && !!l.itemId} label={`Item ${i + 1}`} placeholder="Item, code or barcode…" onChange={(v) => setLine(i, { itemId: v })} onNew={k.goods ? undefined : () => setLine(i, { ledger: true })} newLabel={isBill ? 'Use a ledger instead (service, freight, asset)' : 'Type a service or other charge'} />
                : isBill ? <LedgerPicker value={l.accountId} label={`Ledger ${i + 1}`} groups={sales ? ['sales', 'direct_incomes', 'indirect_incomes'] : ['purchases', 'direct_expenses', 'indirect_expenses', 'fixed_assets']} filter={(a) => !a.tags?.includes('stock_issue')} placeholder={sales ? 'Sales ledger (automatic)' : 'Choose ledger…'} onChange={(v) => setLine(i, { accountId: v, ledger: true, qty: l.qty || '1' })} />
                  : <input className="input" aria-label={`Description ${i + 1}`} value={l.desc} placeholder="Service or charge" onChange={(e) => setLine(i, { desc: e.target.value, ledger: true, qty: l.qty || '1' })} />}
              <div className={`under ${low ? 'low' : ''}`}>{[source && `from ${source.number}`, item && !moved && OUTWARD.includes(kind) && o && `${qtyText(o.here)} ${item.unit} in stock`, l.priceFrom && !l.typed && !l.src && l.rate > 0 && l.priceFrom].filter(Boolean).join(' · ')}</div>
            </td>
            {(inventory || isBill) && <td>{inventory && !isBill && l.ledger ? null : <input className="input" aria-label={`Details ${i + 1}`} value={l.desc} onChange={(e) => setLine(i, { desc: e.target.value })} />}</td>}
            <td><Num aria-label={`Quantity ${i + 1}`} value={l.qty} onChange={(v) => setLine(i, { qty: v })} />{item && <div className="under right">{item.unit}</div>}</td>
            {kind === 'grn' && <td><Num aria-label={`Rejected ${i + 1}`} value={l.rejQty} onChange={(v) => setLine(i, { rejQty: v })} /></td>}
            <td><Money aria-label={`Rate ${i + 1}`} value={l.rate} disabled={locked} onChange={(v) => setLine(i, { rate: v, typed: true })} /></td>
            {showDisc && <td><Num aria-label={`Discount ${i + 1}`} value={l.discPct} disabled={locked} onChange={(v) => setLine(i, { discPct: v, typed: true })} /></td>}
            {showDisc && charges && <td><Num aria-label={`Charges ${i + 1}`} value={l.chargePct} disabled={locked} onChange={(v) => setLine(i, { chargePct: v, typed: true })} /></td>}
            <td><Select aria-label={`GST ${i + 1}`} value={noTax ? 0 : l.taxRate || 0} disabled={noTax || !!l.itemId || locked} onChange={(v) => setLine(i, { taxRate: Number(v) })} options={RATE_OPTIONS} /></td>
            <td className="amt">{used(l) ? inrP(calcLine(taxed(l), calc).taxable) : ''}</td>
            <td>{i < f.lines.length && <IconButton icon={Trash2} label={`Remove line ${i + 1}`} className="sm" size={14} onClick={() => set({ lines: f.lines.filter((_, x) => x !== i) })} />}</td>
          </tr>
        )
      })}
      {filled.length > 1 && <tr className="total"><td colSpan={inventory || isBill ? 3 : 2} className="txt">{filled.length} lines</td><td className="amt">{qtyText(filled.reduce((t, l) => t + (Number(l.qty) || 0), 0))}</td><td colSpan={(kind === 'grn' ? 1 : 0) + 1 + (showDisc ? 1 : 0) + (showDisc && charges ? 1 : 0) + 1} /><td className="amt">{inrP(totals.taxable)}</td><td /></tr>}
      </tbody>
    </table>
  )

  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><div className="grow"><h2>{record ? `Edit ${record.number || f.invoiceNo}` : `New ${k.label.toLowerCase()}`}</h2>{k.effect && <p className="small muted">{k.effect}</p>}</div>
        {kept && !record && <><Chip tone="info"><RotateCcw size={12} />Unfinished entry restored</Chip><Button size="sm" onClick={() => { reset(start()); setTried(false) }}>Start again</Button></>}
      </div>
      <Tile>
        <div className="bk-fields">{main.map((name) => field[name]())}</div>
        {extras.length > 0 && <>
          <button type="button" className="bk-link small mt-s row gap-s" aria-expanded={more} onClick={() => setMore(!more)}>{more ? <ChevronDown size={14} /> : <ChevronRight size={14} />}More details</button>
          {more && <div className="bk-fields mt-s">{extras}</div>}
        </>}
      </Tile>
      <div className="mt"><Tile pad={false}>
        <div className="bk-tools">
          {!k.value && k.pull?.length > 0 && <Button size="sm" variant={k.mustPull && !f.lines.length ? 'primary' : ''} icon={ListPlus} onClick={() => setPulling(true)}>Pull from {sourceWord}</Button>}
          <span className="grow" />
          {inventory && !k.value && !k.mustPull && <><input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { importCsv(e.target.files?.[0]); e.target.value = '' }} /><Button size="sm" icon={Upload} title="CSV with Item, Qty, and optional Rate and Discount columns" onClick={() => file.current.click()}>Import lines</Button></>}
        </div>
        {k.mustPull && !f.lines.length ? <Empty title={`Pull the goods from their ${sourceWord}`}>This keeps the quantity and price the same as when they were {sales ? 'sold' : 'bought'}.</Empty> : <div className="table-wrap">{k.value ? noteRows() : itemRows()}</div>}
      </Tile></div>
      <div className="bk-two mt">
        <Tile>
          <Field label="Remarks"><textarea className="textarea" rows={2} maxLength={250} value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} /></Field>
          <div className="tiny faint right">{f.remarks.length}/250</div>
          {isBill && !sales && !noTax && <div className="bk-check"><Toggle on={f.itc} onChange={(v) => set({ itc: v })} label="Claim GST credit" />Claim GST credit</div>}
          {isBill && <div className="bk-check"><Toggle on={f.roundOff} onChange={(v) => set({ roundOff: v })} label="Round off to the nearest rupee" />Round off to the nearest rupee</div>}
          <div className="mt-s"><Problems errors={checks.errors} warnings={filled.length && party ? checks.warnings : []} show={tried} /></div>
          {kind === 'grn' && <div className="mt-s"><Note>Goods enter stock when you confirm. Their value is accrued until the bill arrives, so profit does not change.</Note></div>}
          {kind === 'dispatch' && <div className="mt-s"><Note>Goods leave the godown when you confirm. The sale is recorded when the invoice is posted.</Note></div>}
          {isBill && <>
            <button type="button" className="bk-link small mt row gap-s" aria-expanded={entry} onClick={() => setEntry(!entry)}>{entry ? <ChevronDown size={14} /> : <ChevronRight size={14} />}Accounting entry</button>
            {entry && <div className="mt-s"><EntryPreview build={build} /></div>}
          </>}
        </Tile>
        <Tile>
          <div className="bk-sum">
            {!k.value && <><span>Item value</span><b>{inrP(totals.gross)}</b>{totals.disc > 0 && <><span>Discount</span><b>−{inrP(totals.disc)}</b></>}{totals.charge > 0 && <><span>Charges</span><b>{inrP(totals.charge)}</b></>}</>}
            <span>Taxable value</span><b>{inrP(totals.taxable)}</b>
            {intra ? <><span>CGST</span><b>{inrP(split.cgst)}</b><span>SGST</span><b>{inrP(split.sgst)}</b></> : <><span>IGST</span><b>{inrP(split.igst)}</b></>}
            {f.gstType === 'rcm' && <><span className="muted">GST is paid by us, not to the supplier</span><b /></>}
            {total !== exact && <><span>Round off</span><b>{inrP(total - exact)}</b></>}
            <span className="big">Total</span><b className="big">{inrP(total)}</b>
          </div>
          {party && <p className="tiny faint mt-s">{intra ? 'Within the state: CGST and SGST' : `${pos === '96' ? 'Outside India' : stateName(pos)}: IGST`}</p>}
        </Tile>
      </div>
      <div className="bk-bar">
        <span className="grow small muted">{isBill ? 'Posted entries cannot be edited. They are corrected by reversing them.' : k.goods ? 'Stock is checked when you confirm.' : 'Nothing is posted to the accounts.'}</span>
        <Button onClick={() => { reset(); back() }}>Discard</Button>
        {isBill ? <EntryButtons onSave={save} /> : <>
          {(!record || record.status === 'draft') && <Button icon={Save} onClick={() => save('draft')}>Save draft</Button>}
          <Button variant="primary" icon={Check} onClick={() => save('save')}>{record && record.status !== 'draft' ? 'Save changes' : LABELS[kind] || 'Save'}</Button>
        </>}
      </div>
      {pulling && <PullModal kind={kind} partyId={f.partyId} except={id || null} have={new Set(f.lines.filter((l) => l.src).map((l) => `${l.src.id}|${l.src.line}`))} against={k.against ? f.against : ''} onPull={pull} onClose={() => setPulling(false)} />}
      {newParty && <PartyForm supplier={!sales} initial={newParty} onClose={() => setNewParty(null)} onSaved={(v) => { setNewParty(null); setHead({ partyId: v }) }} />}
      {dialog}
    </>
  )
}

// Choose lines from earlier documents. Quantities start at what is still open and can be reduced.
function PullModal({ kind, partyId, except, have, against, onPull, onClose }) {
  const { eid, books } = useBooks(); const toast = useToast()
  const [q, setQ] = useState(''); const [pick, setPick] = useState({})
  const sources = useMemo(() => E.sourcesFor(books, eid, kind, { partyId, except }).map((s) => ({ ...s, lines: s.lines.filter((l) => l.open > 0 && !have.has(`${s.id}|${l.id}`) && (!against || E.originOf(books, { kind: s.kind, id: s.id, line: l.id }) === against)) })).filter((s) => s.lines.length), [books, eid, kind, partyId, except]) // eslint-disable-line
  const item = (l) => books.items.find((i) => i.id === l.itemId), who = (s) => books.accounts.find((a) => a.id === s.partyId)?.name || s.doc?.requestedBy || ''
  const shown = sources.filter((s) => `${s.number} ${who(s)} ${s.lines.map((l) => item(l)?.name || l.desc).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
  const key = (s, l) => `${s.id}|${l.id}`
  const all = (s) => s.lines.every((l) => pick[key(s, l)] != null)
  const toggle = (s) => setPick((p) => { const n = { ...p }; const on = !all(s); for (const l of s.lines) if (on) n[key(s, l)] ??= String(l.open); else delete n[key(s, l)]; return n })
  const chosen = sources.flatMap((source) => source.lines.filter((l) => Number(pick[key(source, l)]) > 0).map((line) => ({ source, line, qty: Number(pick[key(source, line)]) })))
  const add = () => {
    if (new Set(chosen.map((c) => c.source.partyId).filter(Boolean)).size > 1) return toast('Choose documents of one party at a time', 'bad')
    if (new Set(chosen.map((c) => !!c.source.inclusive)).size > 1) return toast('Some prices include GST and some do not. Pull them into separate documents', 'bad')
    const over = chosen.find((c) => c.qty > c.line.open + 1e-6)
    if (over) return toast(`Only ${qtyText(over.line.open)} left on ${over.source.number}`, 'bad')
    return onPull(chosen)
  }
  return (
    <Modal title="Choose what to pull" size="wide" onClose={onClose} footer={<><span className="grow small muted">{chosen.length} line(s) chosen</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Plus} disabled={!chosen.length} onClick={add}>Add to this document</Button></>}>
      <input className="input mb" placeholder="Search number, name or item" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      {!shown.length ? <Empty title={sources.length ? 'Nothing matches' : 'Nothing is open'}>{!sources.length && 'Everything available has already been used, or it is not confirmed yet.'}</Empty> : shown.slice(0, 40).map((s) => (
        <div key={s.id} className="mb">
          <label className="row small"><input type="checkbox" checked={all(s)} onChange={() => toggle(s)} /><b>{s.label} {s.number}</b><span className="muted">{[who(s), fmtDate(s.date)].filter(Boolean).join(' · ')}</span></label>
          <div className="table-wrap"><table className="table dense"><tbody>{s.lines.map((l) => (
            <tr key={l.id}><td style={{ width: 30 }}><input type="checkbox" aria-label={`Choose ${item(l)?.name || l.desc}`} checked={pick[key(s, l)] != null} onChange={(e) => setPick((p) => { const n = { ...p }; if (e.target.checked) n[key(s, l)] = String(l.open); else delete n[key(s, l)]; return n })} /></td>
              <td className="small">{item(l)?.name || l.desc}</td><td className="amt muted">{qtyText(l.open)} of {qtyText(l.qty)} {item(l)?.unit || ''} open</td>
              <td style={{ width: 100 }}>{pick[key(s, l)] != null && <Num aria-label={`Quantity of ${item(l)?.name || l.desc}`} value={pick[key(s, l)]} onChange={(v) => setPick({ ...pick, [key(s, l)]: v })} />}</td></tr>
          ))}</tbody></table></div>
        </div>
      ))}
      {shown.length > 40 && <p className="small muted">Showing the latest 40. Search to find older ones.</p>}
    </Modal>
  )
}
