// One form for every stock document. The checks are the ones the save uses (stockDocProblems). Stock on hand and the
// expected cost are shown while typing; the exact cost is worked out when the document is posted.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, ClipboardList, RotateCcw, Save, Trash2 } from 'lucide-react'
import { useApi, useSession, useToast } from '../../store/hooks.js'
import { Button, Chip, Empty, Field, IconButton, Tile } from '../../components/ui.jsx'
import * as S from '../../domain/stockdocs.js'
import { taken } from '../../domain/erp.js'
import { locationsOf, mainPlace, qtyText, runStock, PLACE } from '../../domain/stock.js'
import { inrP } from '../../lib/format.js'
import { addDays, fmtDate } from '../../lib/dates.js'
import { DateInput, EntryButtons, LedgerPicker, Money, Note, Num, PartyPicker, Picker, Problems, Select, useDraft, useEnter, useItemOptions } from './kit.jsx'
import { useBooks } from './useBooks.js'

const FIELDS = {
  adjust: ['date', 'place', 'adjustReason'], issue: ['date', 'place', 'purpose', 'chargeTo'], receipt: ['date', 'place', 'receiptReason'],
  rdc: ['party', 'date', 'place', 'rdcPurpose', 'dueOn', 'vehicle'], transfer: ['date', 'place', 'toPlace', 'vehicle'],
  jw_out: ['worker', 'date', 'place', 'process', 'goodsType', 'vehicle', 'expect'], jw_in: ['worker', 'date', 'refNo', 'place'],
  jwi_in: ['customer', 'date', 'refNo', 'process', 'goodsType'], jwi_out: ['customer', 'date', 'vehicle'],
  floor_request: ['team', 'date', 'neededBy'], floor_issue: ['team', 'date', 'place'], floor_return: ['team', 'date', 'toPlace'],
  assemble: ['item', 'qty', 'date', 'team', 'place', 'toPlace'], disassemble: ['item', 'qty', 'date', 'place', 'toPlace'],
}
const HELP = {
  adjust: 'Enter what you counted. Only differences from the books are saved.', issue: 'Takes material out of stock at its average cost and charges it to the ledger you choose.',
  receipt: 'For goods that come in without a purchase. Leave the rate blank to use the current average cost; enter 0 for free goods.', rdc: 'Goods that should come back. They stay in your stock until they are returned or invoiced.',
  transfer: 'Goods stay in transit until the other location receives them.', jw_out: 'Material sent to a job worker stays in your stock.', jw_in: 'Enter what the job worker used or sent back, and the goods made. Enter the job worker’s own bill separately as a purchase bill or expense.',
  jwi_in: 'A customer’s material, received for work. It is never counted as your stock.', jwi_out: 'Goods going back to the customer. Invoice your job charges separately.',
  floor_request: 'What the production team needs. Nothing moves until it is issued.', floor_issue: 'Moves material to the team’s floor. It stays in your stock.', floor_return: 'Unused material, or goods made, coming back to a store.',
  assemble: 'Uses material and makes finished goods at that cost plus conversion cost.', disassemble: 'Takes an item apart. Its cost is shared among the parts by their usual cost.',
}
const line = () => ({ itemId: '', qty: '' })
const has = (l) => l.itemId || (l.desc || '').trim() || Number(l.qty) || (l.counted != null && l.counted !== '')

// Rows of items and quantities with one blank row at the end. extra: more columns [{ h, w, cell(line, set, index) }].
function ItemRows({ lines, onChange, options, label, showStock, extra = [], min = 560 }) {
  const rows = [...lines, ...(lines.length && !has(lines.at(-1)) ? [] : [line()])]
  const set = (i, patch) => { const next = [...lines]; while (next.length <= i) next.push(line()); next[i] = { ...next[i], ...patch }; onChange(next) }
  return (
    <div className="table-wrap"><table className="bk-grid" style={{ minWidth: min }}>
      <thead><tr><th style={{ width: 34 }}>#</th><th>{label}</th><th className="amt" style={{ width: 120 }}>Quantity</th>{extra.map((x) => <th key={x.h} className={x.amt === false ? '' : 'amt'} style={{ width: x.w }}>{x.h}</th>)}<th style={{ width: 36 }} /></tr></thead>
      <tbody>{rows.map((l, i) => {
        const o = options.find((x) => x.id === l.itemId), low = showStock && o && Number(l.qty) > o.here + 1e-6
        return (
          <tr key={i}><td className="txt faint">{i + 1}</td>
            <td><Picker options={options} value={l.itemId} label={`${label} ${i + 1}`} placeholder="Item, code or barcode…" onChange={(v) => set(i, { itemId: v })} />{showStock && o && <div className={`under ${low ? 'low' : ''}`}>{qtyText(o.here)} {o.item.unit} here{l.src ? ` · from ${l.src.number || 'request'}` : ''}</div>}</td>
            <td><Num aria-label={`${label} quantity ${i + 1}`} value={l.qty} onChange={(v) => set(i, { qty: v })} />{o && <div className="under right">{o.item.unit}</div>}</td>
            {extra.map((x) => <td key={x.h} className={x.text ? 'amt' : ''}>{x.cell(l, (patch) => set(i, patch), i)}</td>)}
            <td>{i < lines.length && <IconButton icon={Trash2} className="sm" size={14} label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(lines.filter((_, n) => n !== i))} />}</td></tr>
        )
      })}</tbody></table></div>
  )
}

export default function StockForm({ kind, id, from, params }) {
  const { eid, st, books, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const nav = useNavigate(); const toast = useToast()
  const { enter, dialog } = useEnter()
  const k = S.STOCK_KINDS[kind], main = mainPlace(eid)
  const day = today > fy.end ? fy.end : today < fy.start ? fy.start : today
  const doc = id ? (books.stockDocs || []).find((d) => d.id === id && d.entityId === eid && d.kind === kind) : null
  const teams = (books.teams || []).filter((t) => t.entityId === eid && (t.active !== false || t.id === doc?.teamId))
  const source = from && (books.stockDocs || []).find((d) => d.id === from && d.entityId === eid)

  const openRequest = (req) => { const map = taken(books, eid, id || null); return req.lines.map((l) => ({ itemId: l.itemId, qty: String(Math.round((l.qty - (map.get(`${req.id}|${l.id}`)?.qty || 0)) * 1000) / 1000), src: { kind: 'floor_request', id: req.id, line: l.id, number: req.number } })).filter((l) => Number(l.qty) > 0) }
  const start = () => {
    const base = { date: day, placeId: main, toPlaceId: '', partyId: '', teamId: teams.length === 1 ? teams[0].id : '', refNo: '', reason: '', chargeTo: '', dueOn: kind === 'rdc' ? addDays(day, 30) : '', neededBy: kind === 'floor_request' ? addDays(day, 1) : '', vehicle: '', process: '', goodsType: 'inputs', expectId: '', remarks: '', itemId: '', qty: '', bomId: '', charges: 0, lines: [], uses: [], returned: [], byProducts: [] }
    if (doc) return { ...base, ...Object.fromEntries(Object.keys(base).filter((key) => doc[key] != null).map((key) => [key, doc[key]])), lines: doc.lines || [], uses: doc.uses || [], returned: doc.returned || [], byProducts: doc.byProducts || [] }
    if (kind === 'floor_issue' && source?.kind === 'floor_request') return { ...base, teamId: source.teamId, lines: openRequest(source) }
    if (kind === 'adjust' && source?.kind === 'transfer') return { ...base, placeId: PLACE.transit(source.id), reason: 'Lost or stolen', remarks: `Not received from ${source.number}`, lines: S.outstandingLines(books, source).filter((l) => l.open > 0).map((l) => ({ itemId: l.itemId, qty: String(-l.open), src: { kind: 'transfer', id: source.id, line: l.id, number: source.number } })) }
    return { ...base, partyId: source?.partyId || params?.get('party') || '', itemId: params?.get('item') || '' }
  }
  const { f, set, setF, kept, clear, reset } = useDraft(`caos.stock.${eid}.${kind}.${id || from || params?.get('party') || params?.get('item') || 'new'}.${user.id}`, start)
  const [tried, setTried] = useState(false)
  const transit = kind === 'adjust' && String(f.placeId).startsWith('transit:')
  const team = teams.find((t) => t.id === f.teamId)
  const usePlace = kind === 'floor_return' ? team?.placeId : f.placeId
  const options = useItemOptions(f.date, usePlace), all = useItemOptions(f.date)
  const unitOf = useMemo(() => { const state = runStock(books, eid, f.date || day); return (itemId) => { const s = state.get(itemId); return s ? (s.qty > 0 ? s.value / s.qty : s.last) : 0 } }, [books, eid, f.date, day])
  const item = (itemId) => books.items.find((i) => i.id === itemId)
  const stores = locationsOf(books, eid).filter((l) => l.active !== false || l.id === f.placeId || l.id === f.toPlaceId)
  const placeOptions = (floors) => stores.filter((l) => floors || l.type !== 'floor').map((l) => [l.id, l.name])

  // what is checked and saved
  const form = useMemo(() => {
    const keep = (list) => (list || []).filter(has).map((l) => ({ ...l, qty: Number(l.qty) || 0 }))
    const out = { ...f, lines: keep(f.lines), uses: keep(f.uses), returned: keep(f.returned), byProducts: keep(f.byProducts) }
    if (kind === 'adjust' && !transit) { const o = new Map(options.map((x) => [x.id, x.here])); out.lines = f.lines.filter((l) => l.itemId && l.counted != null && l.counted !== '').map((l) => ({ ...l, qty: Math.round((Number(l.counted) - (o.get(l.itemId) || 0)) * 1000) / 1000 })).filter((l) => l.qty) }
    if (kind === 'receipt') out.lines = out.lines.map((l) => (l.rate == null || l.rate === '' ? { ...l, rate: undefined } : l))
    if (kind === 'floor_issue') out.toPlaceId = team?.placeId || ''
    if (kind === 'floor_return') { out.placeId = team?.placeId || ''; out.toPlaceId = f.toPlaceId || main }
    if (['assemble', 'disassemble'].includes(kind)) out.toPlaceId = f.toPlaceId || f.placeId
    return out
  }, [f, kind, options, team, main, transit])
  const errors = useMemo(() => S.stockDocProblems(books, eid, kind, form, { except: id || null }), [books, eid, kind, form, id])
  const warnings = []
  if (['assemble', 'issue', 'transfer', 'rdc', 'jw_out', 'floor_issue', 'floor_return'].includes(kind)) for (const l of kind === 'assemble' ? form.uses : form.lines) { const o = options.find((x) => x.id === l.itemId); if (o && l.qty > o.here + 1e-6) warnings.push(`${o.name}: only ${qtyText(o.here)} ${o.item.unit} at this location`) }

  const bom = S.activeBom(books, eid, f.itemId)
  const loadBom = (itemId, qty) => {
    const b = S.activeBom(books, eid, itemId)
    if (kind === 'assemble') return b && Number(qty) > 0 ? { bomId: b.id, ...S.bomNeeds(b, qty) } : { bomId: '', uses: [], byProducts: [], charges: 0 }
    return b && Number(qty) > 0 ? { bomId: b.id, lines: b.lines.map((l) => ({ itemId: l.itemId, qty: Math.round((l.qty / b.qty) * Number(qty) * 1000) / 1000 })) } : { bomId: '', lines: [] }
  }
  const choose = (patch) => setF((x) => { const n = { ...x, ...patch }; return 'itemId' in patch || (n.bomId && 'qty' in patch) || (!n.uses.length && !n.lines.length) ? { ...n, ...loadBom(n.itemId, n.qty) } : n })
  const cost = kind === 'assemble' ? S.productionCost(books, eid, f.date || day, { uses: form.uses, byProducts: form.byProducts, charges: f.charges, qty: f.qty }) : null

  const back = () => nav(`/accounting/${eid}/${k.route}`)
  const save = (action) => {
    setTried(true)
    if (errors.length) return toast(errors[0], 'bad')
    const word = action === 'draft' ? `${k.label} saved as a draft` : action === 'submit' ? `${k.label} sent for approval` : `${k.label} saved`
    return enter(() => api.stock.saveStockDoc(eid, kind, form, { action, id: id || null }), word, (r) => { clear(); nav(`/accounting/${eid}/${k.route}?open=${r.id}`) })
  }
  if (!st.inventory) return <Empty title="This client does not keep stock in these books" />
  if (id && doc?.status !== 'draft') return <Empty title={doc ? 'Only drafts can be edited' : 'This document was not found'}><Button size="sm" className="mt-s" onClick={back}>Back to the list</Button></Empty>

  const date = (label, key, p = {}) => <Field key={key} label={label}><DateInput value={f[key]} onChange={(v) => set({ [key]: v })} {...p} /></Field>
  const text = (label, key, p = {}) => <Field key={key} label={label}><input className="input" value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...p} /></Field>
  const pick = (label, key, list, p = {}) => <Field key={key} label={label}><Select value={f[key]} onChange={(v) => set({ [key]: v })} options={list} {...p} /></Field>
  const party = (label, p) => <Field key="party" label={label} className="wide"><PartyPicker value={f.partyId} label={label} onChange={(v) => set({ partyId: v, ...(['jw_in', 'jwi_out'].includes(kind) ? { lines: [], uses: [], returned: [] } : {}) })} {...p} /></Field>
  const making = kind === 'assemble'
  const field = {
    date: () => date('Date', 'date', { min: fy.start, max: today < fy.end ? today : fy.end }), dueOn: () => date('Should come back by', 'dueOn', { min: f.date }), neededBy: () => date('Needed by', 'neededBy', { min: f.date }),
    place: () => (transit ? <Field key="place" label="Location"><input className="input" disabled value="In transit" /></Field> : pick(making || kind === 'disassemble' ? 'Material from' : ['jw_in', 'receipt'].includes(kind) ? 'Goods come into' : 'Location', 'placeId', placeOptions(['assemble', 'disassemble', 'adjust', 'issue'].includes(kind)))),
    toPlace: () => pick(kind === 'transfer' ? 'Send to' : 'Goods go into', 'toPlaceId', placeOptions(['assemble', 'disassemble'].includes(kind)), kind === 'transfer' ? { blank: 'Choose…' } : { blank: making || kind === 'disassemble' ? 'Same location' : undefined, ...(kind === 'floor_return' ? { value: f.toPlaceId || main } : {}) }),
    adjustReason: () => pick('Reason', 'reason', S.ADJUST_REASONS, { blank: 'Choose…' }), purpose: () => pick('What for', 'reason', S.ISSUE_PURPOSES, { blank: 'Choose…' }), receiptReason: () => pick('Reason', 'reason', S.RECEIPT_REASONS, { blank: 'Choose…' }), rdcPurpose: () => pick('Why it is sent', 'reason', S.RDC_PURPOSES, { blank: 'Choose…' }),
    chargeTo: () => <Field key="chargeTo" label="Charge to" className="wide"><LedgerPicker value={f.chargeTo} label="Charge to" onChange={(v) => set({ chargeTo: v })} groups={['direct_expenses', 'indirect_expenses', 'fixed_assets', 'capital', 'loans_advances']} filter={(a) => !a.tags?.some((t) => /^(input_|itc_)/.test(t))} placeholder="Expense, asset or drawings…" /></Field>,
    party: () => party('Who has the goods', { both: true }), worker: () => party('Job worker', { supplier: true }), customer: () => party('Customer'),
    process: () => text('Work to be done', 'process'), vehicle: () => text('Vehicle no.', 'vehicle'), refNo: () => text(kind === 'jw_in' ? 'Job worker’s challan no.' : 'Customer’s challan no.', 'refNo'),
    goodsType: () => pick('Type of goods', 'goodsType', [['inputs', 'Inputs (back within 1 year)'], ['capital', 'Capital goods (back within 3 years)']]),
    expect: () => <Field key="expect" label="Goods expected (optional)" className="wide"><Picker options={all} value={f.expectId} label="Goods expected" onChange={(v) => set({ expectId: v })} /></Field>,
    team: () => (teams.length || making ? pick('Production team', 'teamId', teams.map((t) => [t.id, t.name]), { blank: making ? 'None' : 'Choose…' }) : <Field key="team" label="Production team"><Button size="sm" onClick={() => nav(`/accounting/${eid}/teams?new=1`)}>Add a team first</Button></Field>),
    item: () => <Field key="item" label={making ? 'What is being made' : 'What is being taken apart'} className="wide"><Picker autoFocus={!doc} options={making ? all : options} value={f.itemId} label={making ? 'What is being made' : 'What is being taken apart'} onChange={(v) => choose({ itemId: v, qty: f.qty || '1' })} />{f.itemId && <span className="tiny muted">{bom ? `Bill of material version ${bom.version}: ${qtyText(bom.qty)} ${item(f.itemId)?.unit} in a batch` : 'No bill of material. Add the materials below'}</span>}</Field>,
    qty: () => <Field key="qty" label={making ? 'Quantity made' : 'Quantity'}><Num value={f.qty} onChange={(v) => choose({ qty: v })} /></Field>,
  }
  const money = (l) => (l.itemId && Number(l.qty) ? inrP(Math.round(unitOf(l.itemId) * Number(l.qty))) : '')
  const requests = kind === 'floor_issue' ? (books.stockDocs || []).filter((d) => d.entityId === eid && d.kind === 'floor_request' && d.status === 'posted' && (!f.teamId || d.teamId === f.teamId) && openRequest(d).length) : []
  const floorBoms = kind === 'floor_request' ? (books.boms || []).filter((b) => b.entityId === eid && b.active !== false) : []
  const pending = kind === 'jw_in' && f.partyId ? S.jobWorkLines(books, eid, { partyId: f.partyId, except: id || null }).filter((x) => x.open > 0) : []
  const held = kind === 'jwi_out' && f.partyId ? S.heldForCustomers(books, eid, { partyId: f.partyId, except: id || null }).filter((x) => x.open > 0) : []
  const jwQty = (list, x) => f[list].find((l) => l.challanId === x.doc.id && l.lineId === x.line.id)?.qty ?? ''
  const setJw = (list, x, qty) => set({ [list]: [...f[list].filter((l) => !(l.challanId === x.doc.id && l.lineId === x.line.id)), ...(qty === '' ? [] : [{ challanId: x.doc.id, lineId: x.line.id, itemId: x.line.itemId, qty }])] })

  const body = () => {
    if (kind === 'assemble') return <>
      <ItemRows lines={f.uses} onChange={(uses) => set({ uses })} options={options} label="Material" showStock extra={[{ h: 'Cost (about)', w: 130, text: true, cell: money }]} />
      <div className="bk-tools"><b className="small">By-products (optional)</b></div>
      <ItemRows lines={f.byProducts} onChange={(byProducts) => set({ byProducts })} options={all} label="By-product" extra={[{ h: 'Value for each', w: 130, cell: (l, setRow, i) => <Money aria-label={`By-product value ${i + 1}`} value={l.rate} onChange={(v) => setRow({ rate: v })} /> }]} />
    </>
    if (kind === 'disassemble') return <ItemRows lines={f.lines} onChange={(lines) => set({ lines })} options={all} label="Part" extra={[{ h: 'Usual cost', w: 130, text: true, cell: money }]} />
    if (kind === 'jw_in') return <>
      {!f.partyId ? <Empty title="Choose the job worker" /> : !pending.length ? <Empty title="Nothing is with this job worker" /> : (
        <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 620 }}><thead><tr><th>Challan</th><th>Material</th><th className="amt">With them</th><th className="amt" style={{ width: 120 }}>Used</th><th className="amt" style={{ width: 130 }}>Returned unused</th></tr></thead>
          <tbody>{pending.map((x) => <tr key={`${x.doc.id}|${x.line.id}`}><td className="txt">{x.doc.number}<div className="tiny faint">{fmtDate(x.doc.date)}</div></td><td className="txt">{item(x.line.itemId)?.name}</td><td className="amt">{qtyText(x.open)} {item(x.line.itemId)?.unit}</td>
            <td><Num aria-label={`Used from ${x.doc.number}: ${item(x.line.itemId)?.name}`} value={jwQty('uses', x)} onChange={(v) => setJw('uses', x, v)} /></td><td><Num aria-label={`Returned from ${x.doc.number}: ${item(x.line.itemId)?.name}`} value={jwQty('returned', x)} onChange={(v) => setJw('returned', x, v)} /></td></tr>)}</tbody></table></div>
      )}
      <div className="bk-tools"><b className="small">Goods made, including by-products</b></div>
      <ItemRows lines={f.lines} onChange={(lines) => set({ lines })} options={all} label="Goods made" />
    </>
    if (kind === 'jwi_out') return !f.partyId ? <Empty title="Choose the customer" /> : !held.length ? <Empty title="No goods of this customer are with you" /> : (
      <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 560 }}><thead><tr><th>Received on</th><th>Goods</th><th className="amt">With us</th><th className="amt" style={{ width: 130 }}>Returning now</th></tr></thead>
        <tbody>{held.map((x) => { const at = f.lines.find((l) => l.src?.id === x.doc.id && l.src.line === x.line.id); return <tr key={`${x.doc.id}|${x.line.id}`}><td className="txt">{x.doc.number}<div className="tiny faint">{fmtDate(x.doc.date)}</div></td><td className="txt">{x.line.desc}</td><td className="amt">{qtyText(x.open)} {x.line.unit}</td><td><Num aria-label={`Returning ${x.line.desc} from ${x.doc.number}`} value={at?.qty ?? ''} onChange={(v) => set({ lines: [...f.lines.filter((l) => l !== at), ...(v === '' ? [] : [{ desc: x.line.desc, unit: x.line.unit, qty: v, src: { kind: 'jwi_in', id: x.doc.id, line: x.line.id } }])] })} /></td></tr> })}</tbody></table></div>
    )
    if (kind === 'jwi_in') {
      const rows = [...f.lines, ...(f.lines.length && !has(f.lines.at(-1)) ? [] : [{ desc: '', unit: 'kg', qty: '' }])]
      const setRow = (i, patch) => { const n = [...f.lines]; while (n.length <= i) n.push({ desc: '', unit: 'kg', qty: '' }); n[i] = { ...n[i], ...patch }; set({ lines: n }) }
      return <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 480 }}><thead><tr><th style={{ width: 34 }}>#</th><th>Goods</th><th className="amt" style={{ width: 120 }}>Quantity</th><th style={{ width: 110 }}>Unit</th><th style={{ width: 36 }} /></tr></thead>
        <tbody>{rows.map((l, i) => <tr key={i}><td className="txt faint">{i + 1}</td><td><input className="input" aria-label={`Goods ${i + 1}`} value={l.desc} onChange={(e) => setRow(i, { desc: e.target.value })} /></td><td><Num aria-label={`Quantity ${i + 1}`} value={l.qty} onChange={(v) => setRow(i, { qty: v })} /></td><td><input className="input" aria-label={`Unit ${i + 1}`} value={l.unit} onChange={(e) => setRow(i, { unit: e.target.value })} /></td><td>{i < f.lines.length && <IconButton icon={Trash2} className="sm" size={14} label={`Remove line ${i + 1}`} onClick={() => set({ lines: f.lines.filter((_, n) => n !== i) })} />}</td></tr>)}</tbody></table></div>
    }
    if (transit) return <div className="table-wrap"><table className="table dense"><thead><tr><th>Item</th><th className="amt">Not received</th><th className="amt">Cost (about)</th></tr></thead><tbody>{f.lines.map((l, i) => <tr key={i}><td className="small">{item(l.itemId)?.name}</td><td className="amt">{qtyText(-Number(l.qty))} {item(l.itemId)?.unit}</td><td className="amt">{inrP(Math.round(unitOf(l.itemId) * -Number(l.qty)))}</td></tr>)}</tbody></table></div>
    if (kind === 'adjust') {
      const here = (l) => options.find((o) => o.id === l.itemId)?.here || 0
      const diff = (l) => (l.itemId && l.counted != null && l.counted !== '' ? Math.round((Number(l.counted) - here(l)) * 1000) / 1000 : null)
      const rows = [...f.lines, ...(f.lines.length && !f.lines.at(-1).itemId ? [] : [{ itemId: '', counted: '' }])]
      const setRow = (i, patch) => { const n = [...f.lines]; while (n.length <= i) n.push({ itemId: '', counted: '' }); n[i] = { ...n[i], ...patch }; set({ lines: n }) }
      return <>
        <div className="bk-tools"><span className="grow small muted">Book quantities are as of the date above, at this location.</span><Button size="sm" icon={ClipboardList} onClick={() => set({ lines: options.filter((o) => o.here || f.lines.some((l) => l.itemId === o.id)).map((o) => f.lines.find((l) => l.itemId === o.id) || { itemId: o.id, counted: '' }) })}>List everything here</Button></div>
        <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 640 }}><thead><tr><th style={{ width: 34 }}>#</th><th>Item</th><th className="amt" style={{ width: 120 }}>In the books</th><th className="amt" style={{ width: 120 }}>Counted</th><th className="amt" style={{ width: 120 }}>Difference</th><th className="amt" style={{ width: 130 }}>Value (about)</th><th style={{ width: 36 }} /></tr></thead>
          <tbody>{rows.map((l, i) => { const d = diff(l); return <tr key={i}><td className="txt faint">{i + 1}</td><td><Picker options={options.filter((o) => o.id === l.itemId || !f.lines.some((x) => x.itemId === o.id))} value={l.itemId} label={`Item ${i + 1}`} placeholder="Item, code or barcode…" onChange={(v) => setRow(i, { itemId: v })} /></td>
            <td className="amt">{l.itemId ? `${qtyText(here(l))} ${item(l.itemId)?.unit}` : ''}</td><td><Num aria-label={`Counted ${i + 1}`} value={l.counted ?? (l.qty ? here(l) + l.qty : '')} disabled={!l.itemId} onChange={(v) => setRow(i, { counted: v })} /></td>
            <td className="amt" style={d ? { color: d < 0 ? 'var(--bad)' : 'var(--ok)' } : undefined}>{d == null ? '' : d > 0 ? `+${qtyText(d)}` : qtyText(d)}</td><td className="amt">{d ? inrP(Math.round(unitOf(l.itemId) * d)) : ''}</td>
            <td>{i < f.lines.length && <IconButton icon={Trash2} className="sm" size={14} label={`Remove line ${i + 1}`} onClick={() => set({ lines: f.lines.filter((_, n) => n !== i) })} />}</td></tr> })}</tbody></table></div>
      </>
    }
    return <>
      {requests.length > 0 && <div className="bk-tools"><span className="small muted">Requests waiting:</span>{requests.map((r) => <Button key={r.id} size="sm" onClick={() => setF({ ...f, teamId: r.teamId, lines: [...f.lines.filter((l) => has(l) && l.src?.id !== r.id), ...openRequest(r)] })}>{r.number}</Button>)}</div>}
      {floorBoms.length > 0 && <FillFromBom boms={floorBoms} item={item} onFill={(b, qty) => set({ lines: [...f.lines.filter(has), ...S.bomNeeds(b, qty).uses], remarks: f.remarks || `For ${qtyText(qty)} ${item(b.itemId)?.unit} of ${item(b.itemId)?.name}` })} />}
      <ItemRows lines={f.lines} onChange={(lines) => set({ lines })} options={options} label="Item" showStock={!['receipt', 'floor_request'].includes(kind)}
        extra={kind === 'receipt' ? [{ h: 'Rate (optional)', w: 140, cell: (l, setRow, i) => <input className="input num right" inputMode="decimal" aria-label={`Rate ${i + 1}`} placeholder="Average cost" value={l.rate == null || l.rate === '' ? '' : l.rateText ?? l.rate / 100} onChange={(e) => { const v = e.target.value; if (/^\d*\.?\d*$/.test(v)) setRow(v === '' ? { rate: '', rateText: undefined } : { rate: Math.round(Number(v) * 100) || 0, rateText: v }) }} /> }] : ['issue', 'transfer', 'rdc', 'jw_out'].includes(kind) ? [{ h: 'Cost (about)', w: 130, text: true, cell: money }] : []} />
    </>
  }

  return (
    <>
      <div className="bk-headline"><IconButton icon={ArrowLeft} label="Back to the list" onClick={back} /><div className="grow"><h2>{doc ? `Edit ${doc.number}` : kind === 'assemble' ? 'New production' : `New ${k.label.toLowerCase()}`}</h2><p className="small muted">{HELP[kind]}</p></div>
        {kept && !doc && <><Chip tone="info"><RotateCcw size={12} />Unfinished entry restored</Chip><Button size="sm" onClick={() => { reset(start()); setTried(false) }}>Start again</Button></>}
      </div>
      {doc?.note && <div className="bk-msg warn mb">Sent back: {doc.note}</div>}
      <Tile><div className="bk-fields">{FIELDS[kind].map((name) => field[name]())}</div></Tile>
      <div className="mt"><Tile pad={false}>{body()}</Tile></div>
      <div className="bk-two mt">
        <Tile>
          <Field label="Remarks"><textarea className="textarea" rows={2} maxLength={250} value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} /></Field>
          <div className="mt-s"><Problems errors={errors} warnings={[...new Set(warnings)]} show={tried} /></div>
          {S.BLOCKS_ITC.includes(f.reason) && <div className="mt-s"><Note>GST credit on these goods usually has to be reversed (section 17(5)). Once this is approved, open it to make the reversal.</Note></div>}
        </Tile>
        {['assemble', 'jw_in'].includes(kind) && <Tile>
          <Field label={making ? 'Conversion cost (labour, power)' : 'Job charges (before GST)'}><Money value={f.charges} onChange={(v) => set({ charges: v })} /></Field>
          {cost && <div className="bk-sum mt"><span>Material</span><b>{inrP(cost.materials)}</b><span>Conversion</span><b>{inrP(cost.charges)}</b>{cost.recovered > 0 && <><span>Less by-products</span><b>−{inrP(cost.recovered)}</b></>}<span>Total cost (about)</span><b>{inrP(cost.total)}</b><span className="big">Cost of each</span><b className="big">{inrP(cost.perUnit)}</b></div>}
          <div className="mt-s"><Note>This is added to the stock value only. {making ? 'Enter the wages, power and other costs as vouchers too.' : 'Enter the job worker’s bill as a purchase bill or expense too.'}</Note></div>
        </Tile>}
      </div>
      <div className="bk-bar">
        <span className="grow small muted">{k.check ? 'This can change profit, so a second person approves it.' : k.noMove ? 'Nothing moves yet.' : k.theirs ? 'This does not affect your own stock.' : 'This only moves goods. Their value stays the same.'}</span>
        <Button onClick={() => { reset(); back() }}>Discard</Button>
        {k.check ? <EntryButtons onSave={save} /> : <><Button icon={Save} onClick={() => save('draft')}>Save draft</Button><Button variant="primary" icon={Check} onClick={() => save('post')}>{kind === 'floor_request' ? 'Send request' : 'Save'}</Button></>}
      </div>
      {dialog}
    </>
  )
}
function FillFromBom({ boms, item, onFill }) {
  const [bomId, setBom] = useState(boms[0].id), [qty, setQty] = useState('')
  const b = boms.find((x) => x.id === bomId)
  return <div className="bk-tools"><span className="small muted">Fill for making</span><Num style={{ width: 80 }} aria-label="Quantity to make" value={qty} onChange={setQty} /><Select aria-label="Item to make" value={bomId} onChange={setBom} options={boms.map((x) => [x.id, item(x.itemId)?.name])} /><Button size="sm" disabled={!(Number(qty) > 0)} onClick={() => { onFill(b, Number(qty)); setQty('') }}>Fill</Button></div>
}
