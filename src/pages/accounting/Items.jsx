// Item master, sub items (sizes, packs, grades) and stock locations.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Boxes, Pencil, ScrollText, ShoppingBag } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.js'
import { Button, Chip, Drawer, Empty, Field, Modal, Tile, Toggle } from '../../components/ui.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import * as L from '../../domain/ledger.js'
import { itemLedger, locationsOf, mainPlace, ownQty, placeKind, placeName, qtyText, stockByPlace, LOCATION_TYPES } from '../../domain/stock.js'
import { isParent, subItems } from '../../domain/erp.js'
import { STOCK_KINDS } from '../../domain/stockdocs.js'
import { DOC_KINDS } from '../../domain/trade.js'
import { inrP, inrShort, maskGstin } from '../../lib/format.js'
import { fmtShort } from '../../lib/dates.js'
import { DataTable, Head, Money, Note, Num, Picker, RATE_OPTIONS, Select, Stat, useCan } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { linkTo } from './DocView.jsx'
import { useBooks } from './useBooks.js'

const TYPES = ['Trading goods', 'Raw material', 'Packing material', 'Finished goods', 'Semi-finished goods', 'By-product', 'Stores and spares']
const UNITS = ['Nos', 'kg', 'gram', 'quintal', 'tonne', 'litre', 'metre', 'bag', 'box', 'carton', 'pack', 'tin', 'set', 'pair', 'roll']
const MOVES = { opening: 'Opening', purchase: 'Purchase bill', sales: 'Sale', credit_note: 'Sales return', debit_note: 'Purchase return', purchase_credit_note: 'Price change', pos: 'Counter sale', transfer_in: 'Transfer received', rdc_in: 'Returned on challan' }
const moveName = (r) => {
  const name = r.dir === 'adj' ? 'Price difference' : MOVES[r.kind] || DOC_KINDS[r.kind]?.label || STOCK_KINDS[r.kind]?.label || r.kind
  return r.reversal ? `Reversed: ${name.toLowerCase()}` : name
}

export function ItemDrawer({ itemId, onClose }) {
  const { eid, books, asOf } = useBooks(); const nav = useNavigate()
  const [voucher, setVoucher] = useState(null)
  const led = useMemo(() => itemLedger(books, eid, itemId, { to: asOf }), [books, eid, itemId, asOf])
  if (!led) return null
  const { item } = led
  const open = (r) => { if (r.journalId) setVoucher(r.journalId); else if (r.docId) { const d = [...(books.docs || []), ...(books.stockDocs || [])].find((x) => x.id === r.docId); if (d) nav(`/accounting/${eid}/${linkTo(d.kind, d.id)}`) } }
  return (
    <Drawer wide title={item.name} subtitle={[item.code, item.brand, `HSN ${item.hsn || '—'}`, `GST ${item.rate}%`].filter(Boolean).join(' · ')} onClose={onClose}>
      <div className="bk-stats">
        <Stat label="In stock" value={`${qtyText(led.qty)} ${item.unit}`} hint={`${qtyText(ownQty(led.places))} in our locations`} />
        <Stat label="Average cost" value={inrP(led.avgCost)} /><Stat label="Value" value={inrP(led.value)} />
      </div>
      {[...led.places].filter(([, q]) => Math.abs(q) > 1e-6).length > 1 && <div className="row wrap gap-s mb">{[...led.places].filter(([, q]) => Math.abs(q) > 1e-6).map(([p, q]) => <Chip key={p} tone={placeKind(p) === 'own' ? 'info' : 'neutral'}>{placeName(books, eid, p)}: {qtyText(q)}</Chip>)}</div>}
      <div className="table-wrap"><table className="table dense"><thead><tr><th>Date</th><th>What</th><th className="amt">In</th><th className="amt">Out</th><th className="amt">Balance</th><th className="amt">Value</th></tr></thead>
        <tbody>{[...led.rows].reverse().slice(0, 200).map((r, i) => <tr key={i} className={r.journalId || r.docId ? 'click' : ''} onClick={() => open(r)}>
          <td className="small nowrap">{r.date ? fmtShort(r.date) : '—'}</td><td className="small">{moveName(r)} <span className="mono tiny muted">{r.kind === 'opening' ? '' : r.ref}</span>{r.moved ? <div className="tiny faint">{qtyText(r.moved)} {item.unit}: {placeName(books, eid, r.from)} → {placeName(books, eid, r.to)}</div> : null}</td>
          <td className="amt">{r.inQty ? qtyText(r.inQty) : ''}</td><td className="amt">{r.outQty ? qtyText(r.outQty) : ''}</td><td className="amt">{qtyText(r.balQty)}</td><td className="amt">{inrP(r.balValue)}</td></tr>)}</tbody></table></div>
      {led.rows.length > 200 && <p className="tiny faint mt-s">Showing the latest 200 movements.</p>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
    </Drawer>
  )
}

function ItemForm({ item, parent, onClose }) {
  const { eid, books } = useBooks(); const api = useApi(); const run = useRun()
  const sub = !!(parent || item?.parentId)
  const main = parent || (item?.parentId && books.items.find((i) => i.id === item.parentId))
  const [f, setF] = useState(() => ({ id: item?.id, parentId: parent?.id || item?.parentId || '', variant: item?.variant || '', name: item?.name || '', code: item?.code || '', barcode: item?.barcode || '', type: item?.type || 'Trading goods', category: item?.category || '', brand: item?.brand || '', unit: item?.unit || 'Nos', hsn: item?.hsn || '', rate: item?.rate ?? 18, price: item?.price || 0, cost: item?.cost || 0, minRate: item?.minRate || 0, reorder: item?.reorder ? String(item.reorder) : '', active: item?.active !== false }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const text = (label, key, p = {}) => <Field label={label} hint={p.hint}><input className="input" list={p.list} value={f[key]} autoFocus={p.autoFocus} inputMode={p.inputMode} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  const mine = books.items.filter((i) => i.entityId === eid)
  const known = (key) => [...new Set(mine.map((i) => i[key]).filter(Boolean))].sort()
  return (
    <Modal title={item ? item.name : sub ? `New sub item of ${main.name}` : 'New item'} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={sub ? !f.variant.trim() : !f.name.trim()} onClick={() => { if (run(() => api.erp.saveItem(eid, f), item ? 'Saved' : 'Item added')) onClose() }}>Save</Button></>}>
      <datalist id="bk-brands">{known('brand').map((b) => <option key={b} value={b} />)}</datalist><datalist id="bk-cats">{known('category').map((b) => <option key={b} value={b} />)}</datalist>
      <div className="bk-fields">
        {sub ? text('Size, colour, pack or grade', 'variant', { autoFocus: true }) : text('Item name', 'name', { autoFocus: true })}
        {text('Item code', 'code')}
        {text('Barcode', 'barcode')}
        {!sub && <>
          <Field label="Type"><Select value={f.type} onChange={(v) => set({ type: v })} options={[...new Set([...TYPES, f.type])]} /></Field>
          {text('Brand', 'brand', { list: 'bk-brands' })}{text('Category', 'category', { list: 'bk-cats' })}
          <Field label="Unit"><Select value={f.unit} onChange={(v) => set({ unit: v })} options={[...new Set([...UNITS, f.unit])]} /></Field>
          {text('HSN', 'hsn', { inputMode: 'numeric', hint: '4 to 8 digits' })}
          <Field label="GST"><Select value={f.rate} onChange={(v) => set({ rate: Number(v) })} options={RATE_OPTIONS} /></Field>
        </>}
        <Field label="Selling price" hint="before GST"><Money value={f.price} onChange={(v) => set({ price: v })} /></Field>
        <Field label="Minimum selling price" hint="before GST"><Money value={f.minRate} onChange={(v) => set({ minRate: v })} /></Field>
        <Field label="Usual cost" hint="before GST"><Money value={f.cost} onChange={(v) => set({ cost: v })} /></Field>
        <Field label="Reorder when below"><Num value={f.reorder} onChange={(v) => set({ reorder: v })} /></Field>
        {item && <div className="bk-check"><Toggle on={f.active} onChange={(v) => set({ active: v })} label="In use" />In use</div>}
      </div>
      <div className="mt"><Note>{sub ? `Unit, HSN, GST and brand come from ${main.name}. Each sub item has its own stock and price.` : 'Stock comes in through goods receipts and purchase bills. GST rates are demo values: check the current rate for each HSN.'}</Note></div>
    </Modal>
  )
}

function useStock() {
  const { eid, books, asOf, fy, st } = useBooks()
  return useMemo(() => (st.inventory ? L.stockSummary(books, eid, { from: fy.start, to: asOf }) : { rows: [], total: 0 }), [books, eid, asOf, fy, st.inventory])
}
const isLow = (r) => r.item.reorder > 0 && r.qty < r.item.reorder && r.item.active !== false

export function ItemMaster() {
  const { eid, books, st } = useBooks(); const nav = useNavigate()
  const create = useCan('accounting.create')
  const [sp, setSp] = useSearchParams()
  const [form, setForm] = useState(null)
  const sum = useStock()
  if (!st.inventory) return <Empty icon={Boxes} title="This client does not keep stock in these books" />
  const rows = sum.rows.map((r) => ({ ...r, id: r.item.id, head: isParent(books, r.item.id) })).sort((a, b) => a.item.name.localeCompare(b.item.name))
  const open = sp.get('open')
  const show = (id) => { const n = new URLSearchParams(sp); if (id) n.set('open', id); else n.delete('open'); setSp(n) }
  const low = rows.filter(isLow)
  return (
    <>
      <Head title="Item master" help="Everything bought, made or sold, with its stock and value. Open an item to see its movements.">{create && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New item</Button>}</Head>
      <div className="bk-stats">
        <Stat label="Stock value" value={inrShort(sum.total / 100)} hint="weighted average cost" onClick={() => nav(`/accounting/${eid}/stock-report`)} />
        <Stat label="Items" value={rows.filter((r) => !r.head && r.item.active !== false).length} />
        <Stat label="To reorder" value={low.length} tone={low.length ? 'warn' : undefined} hint="below the reorder level" />
      </div>
      <DataTable rows={rows} onRow={(r) => (r.head ? nav(`/accounting/${eid}/sub-items`) : show(r.id))} file="items" placeholder="Name, code, barcode, brand or HSN" empty="No items yet" size={60}
        search={(r) => `${r.item.name} ${r.item.code || ''} ${r.item.barcode || ''} ${r.item.brand || ''} ${r.item.category || ''} ${r.item.hsn || ''} ${r.item.type || ''}`}
        tabs={[['all', 'All', (r) => r.item.active !== false], ['low', 'To reorder', isLow], ['made', 'Made here', (r) => ['Finished goods', 'Semi-finished goods'].includes(r.item.type)], ['material', 'Materials', (r) => ['Raw material', 'Packing material', 'Stores and spares'].includes(r.item.type)], ['off', 'Not in use', (r) => r.item.active === false]]}
        cols={[
          { h: 'Item', c: (r) => <><b>{r.item.name}</b>{r.head && <> <Chip>{subItems(books, r.id).length} sub items</Chip></>}{isLow(r) && <> <Chip tone="warn">Reorder</Chip></>}<div className="tiny faint">{[r.item.code, r.item.brand, r.item.type].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.item.name },
          { h: 'HSN', c: (r) => <span className="mono tiny">{r.item.hsn || '—'}</span>, csv: (r) => r.item.hsn }, { h: 'GST', c: (r) => `${r.item.rate}%`, csv: (r) => r.item.rate },
          { h: 'Price', amt: true, c: (r) => (r.item.price ? inrP(r.item.price) : '—'), csv: (r) => ((r.item.price || 0) / 100).toFixed(2) },
          { h: 'In stock', amt: true, c: (r) => (r.head ? '—' : <><b>{qtyText(r.qty)}</b> <span className="tiny faint">{r.item.unit}</span></>), csv: (r) => r.qty },
          { h: 'Average cost', amt: true, c: (r) => (r.head || !r.qty ? '—' : inrP(r.avgCost)), csv: (r) => (r.avgCost / 100).toFixed(2) },
          { h: 'Value', amt: true, c: (r) => (r.head ? '—' : inrP(r.value)), csv: (r) => (r.value / 100).toFixed(2) },
          { h: '', c: (r) => <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><RowMenu label={`Actions for ${r.item.name}`} items={[
            ...(r.head ? [] : [{ label: 'Movements', icon: ScrollText, onClick: () => show(r.id) }]),
            ...(create ? [{ label: 'Edit', icon: Pencil, onClick: () => setForm({ item: r.item }) }] : []),
            ...(create && isLow(r) ? [{ label: 'Make requisition', icon: ShoppingBag, onClick: () => nav(`/accounting/${eid}/requisitions?new=1`) }] : []),
          ]} /></span> },
        ]}
        foot={(list) => <tr className="total"><td className="small">Total of {list.length} shown</td><td colSpan={5} /><td className="amt">{inrP(list.reduce((t, r) => t + r.value, 0))}</td><td /></tr>} />
      {open && <ItemDrawer itemId={open} onClose={() => show('')} />}
      {form && <ItemForm {...form} onClose={() => setForm(null)} />}
    </>
  )
}

export function SubItems() {
  const { eid, books, st } = useBooks()
  const create = useCan('accounting.create')
  const [form, setForm] = useState(null); const [open, setOpen] = useState(null); const [choosing, setChoosing] = useState(false); const [main, setMain] = useState('')
  const sum = useStock()
  if (!st.inventory) return <Empty icon={Boxes} title="This client does not keep stock in these books" />
  const mine = books.items.filter((i) => i.entityId === eid)
  const parents = mine.filter((i) => isParent(books, i.id))
  const rows = mine.filter((i) => i.parentId).map((i) => ({ ...sum.rows.find((r) => r.item.id === i.id), item: i, id: i.id, main: mine.find((x) => x.id === i.parentId) })).sort((a, b) => a.item.name.localeCompare(b.item.name))
  // main items that already have sub items, or have never been used
  const moved = new Set(sum.rows.filter((r) => r.qty || r.inQty || r.outQty || r.openQty).map((r) => r.item.id))
  const choices = mine.filter((i) => !i.parentId && i.active !== false && (parents.includes(i) || !moved.has(i.id))).map((i) => ({ id: i.id, name: i.name, sub: parents.includes(i) ? `${subItems(books, i.id).length} sub items` : 'Not used yet' }))
  return (
    <>
      <Head title="Sub items" help="Sizes, colours, packs or grades of one item. Each has its own stock, price and barcode.">{create && <Button variant="primary" icon={Plus} onClick={() => { setMain(parents[0]?.id || ''); setChoosing(true) }}>New sub item</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setOpen(r.id)} file="sub-items" placeholder="Name, code or barcode" empty="No sub items yet" emptyHelp="Add a new item first, then add its sub items before using it." search={(r) => `${r.item.name} ${r.item.code || ''} ${r.item.barcode || ''}`}
        cols={[
          { h: 'Main item', c: (r) => r.main?.name, csv: (r) => r.main?.name }, { h: 'Sub item', c: (r) => <><b>{r.item.variant}</b>{r.item.active === false && <> <Chip>Not in use</Chip></>}</>, csv: (r) => r.item.variant },
          { h: 'Code', c: (r) => <span className="mono tiny">{r.item.code || '—'}</span>, csv: (r) => r.item.code }, { h: 'Price', amt: true, c: (r) => (r.item.price ? inrP(r.item.price) : '—'), csv: (r) => ((r.item.price || 0) / 100).toFixed(2) },
          { h: 'In stock', amt: true, c: (r) => `${qtyText(r.qty)} ${r.item.unit}`, csv: (r) => r.qty }, { h: 'Value', amt: true, c: (r) => inrP(r.value), csv: (r) => ((r.value || 0) / 100).toFixed(2) },
          { h: '', c: (r) => create && <Button size="xs" onClick={(e) => { e.stopPropagation(); setForm({ item: r.item }) }}>Edit</Button> },
        ]} />
      {choosing && <Modal title="New sub item" onClose={() => setChoosing(false)} footer={<><Button onClick={() => setChoosing(false)}>Cancel</Button><Button variant="primary" disabled={!main} onClick={() => { setChoosing(false); setForm({ parent: mine.find((i) => i.id === main) }) }}>Next</Button></>}>
        <Field label="Main item"><Picker options={choices} value={main} onChange={setMain} label="Main item" /></Field><div className="mt"><Note>An item that already has stock or documents cannot be given sub items, because its stock could not be split between them.</Note></div></Modal>}
      {open && <ItemDrawer itemId={open} onClose={() => setOpen(null)} />}
      {form && <ItemForm {...form} onClose={() => setForm(null)} />}
    </>
  )
}

export function Locations() {
  const { eid, books, asOf, st } = useBooks(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const create = useCan('accounting.create')
  const [f, setF] = useState(null)
  const stock = useMemo(() => (st.inventory ? stockByPlace(books, eid, asOf) : []), [books, eid, asOf, st.inventory])
  if (!st.inventory) return <Empty icon={Boxes} title="This client does not keep stock in these books" />
  const at = (id) => stock.filter((r) => (r.places.get(id) || 0) > 1e-6)
  const value = (id) => at(id).reduce((t, r) => t + Math.round((r.value / r.qty) * r.places.get(id)), 0)
  const list = locationsOf(books, eid)
  return (
    <>
      <Head title="Branches and locations" help="Where stock is kept. Use stock transfers to move goods between them.">{create && <><Button onClick={() => nav(`/accounting/${eid}/transfers?new=1`)}>New transfer</Button><Button variant="primary" icon={Plus} onClick={() => setF({ name: '', type: 'store', address: '', gstin: '', active: true })}>New location</Button></>}</Head>
      <DataTable rows={list} onRow={create ? (r) => setF({ ...r }) : undefined} empty="No locations"
        cols={[
          { h: 'Location', c: (r) => <><b>{r.name}</b>{r.active === false && <> <Chip>Not in use</Chip></>}<div className="tiny faint">{r.address}</div></> }, { h: 'Type', c: (r) => (r.id === mainPlace(eid) ? 'Main store' : LOCATION_TYPES[r.type]) },
          { h: 'GSTIN', c: (r) => (r.gstin ? <span className="mono tiny">{maskGstin(r.gstin)}</span> : 'Same as the business') }, { h: 'Items', amt: true, c: (r) => at(r.id).length }, { h: 'Stock value', amt: true, c: (r) => inrP(value(r.id)) },
          { h: '', c: (r) => <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/stock-report?v=place&at=${encodeURIComponent(r.id)}`) }}>See stock</Button> },
        ]} />
      <Tile className="mt"><Note>Goods can be transferred only between locations with the same GSTIN. Under a different GSTIN it is a taxable supply, so raise a tax invoice instead. Each GSTIN also needs its own GST records, which this version does not keep.</Note></Tile>
      {f && <Modal title={f.id ? f.name : 'New location'} onClose={() => setF(null)} footer={<><Button onClick={() => setF(null)}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { if (run(() => api.stock.saveLocation(eid, f), 'Saved')) setF(null) }}>Save</Button></>}>
        <div className="bk-fields">
          <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Type"><Select value={f.type} disabled={!!f.id} onChange={(v) => setF({ ...f, type: v })} options={Object.entries(LOCATION_TYPES).filter(([t]) => t !== 'floor' || f.type === 'floor')} /></Field>
          <Field label="Address" className="full"><input className="input" value={f.address || ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="GSTIN, if different" className="full"><input className="input mono" maxLength={15} value={f.gstin || ''} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
          {f.id && f.id !== mainPlace(eid) && <div className="bk-check"><Toggle on={f.active !== false} onChange={(v) => setF({ ...f, active: v })} label="In use" />In use</div>}
        </div></Modal>}
    </>
  )
}
