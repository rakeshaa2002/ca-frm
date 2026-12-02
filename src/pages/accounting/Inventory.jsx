// Inventory (blueprint §8): item master, stock summary, item movement ledger and physical-count adjustments.
// Valuation: weighted average; closing stock flows into P&L and balance sheet (periodic method).
import { useMemo, useState } from 'react'
import { Package, Plus, Scale, Search, AlertTriangle } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Drawer, Field, Empty, Updated } from '../../components/ui.jsx'
import { Bar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { itemLedger } from '../../domain/trade.js'
import { GST_RATES } from '../../domain/gst.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fmtDate, fmtShort } from '../../lib/dates.js'
import { userName } from '../../state/selectors.js'
import { useBooks } from './useBooks.js'
import { VoucherDrawer } from './DayBook.jsx'

const KIND = { opening: 'Opening', purchase: 'Purchase', sales: 'Sale', credit_note: 'Sales return', debit_note: 'Purchase return', adjust_in: 'Adjustment +', adjust_out: 'Adjustment −' }

function ItemDrawer({ itemId, onClose }) {
  const { eid, books, asOf } = useBooks(); const [open, setOpen] = useState(null)
  const led = useMemo(() => itemLedger(books, eid, itemId, { to: asOf }), [books, eid, itemId, asOf])
  return (
    <Drawer title={led.item.name} subtitle={`HSN ${led.item.hsn || '—'} · GST ${led.item.rate}% · unit ${led.item.unit}`} wide onClose={onClose}>
      <div className="grid g3 mb"><div><div className="tiny muted">On hand</div><b>{led.qty} {led.item.unit}</b></div><div><div className="tiny muted">Weighted avg cost</div><b>{inrP(led.avgCost)}</b></div><div><div className="tiny muted">Value</div><b>{inrP(led.value)}</b></div></div>
      <div className="table-wrap"><table className="table dense"><thead><tr><th>Date</th><th>Type</th><th>Ref</th><th className="amt">In</th><th className="amt">Out</th><th className="amt">Balance</th><th className="amt">Value</th></tr></thead>
        <tbody>{[...led.rows].reverse().slice(0, 150).map((r, i) => <tr key={i} className={r.journalId ? 'click' : ''} onClick={() => r.journalId && setOpen(r.journalId)}>
          <td className="small nowrap">{r.date ? fmtShort(r.date) : '—'}</td><td className="small">{r.reversal ? `Reversal of ${KIND[r.kind]?.toLowerCase()}` : KIND[r.kind] || r.kind}{r.reason && <div className="tiny faint">{r.reason}</div>}</td><td className="mono tiny">{r.ref}</td>
          <td className="amt">{r.inQty || ''}</td><td className="amt">{r.outQty || ''}</td><td className="amt">{r.balQty}</td><td className="amt">{inrP(r.balValue)}</td></tr>)}</tbody></table></div>
      {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
    </Drawer>
  )
}

function ItemModal({ onClose }) {
  const { eid } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: '', unit: 'Nos', hsn: '', rate: 18, price: '', cost: '' })
  return <Modal title="New item" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { if (run(() => api.accounting.createItem(eid, { ...f, price: Math.round(Number(f.price || 0) * 100), cost: Math.round(Number(f.cost || 0) * 100) }), 'Item created')) onClose() }}>Create</Button></>}>
    <div className="form-grid">
      <Field label="Item name" className="span2"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Unit"><select className="select" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{['Nos', 'bag', 'kg', 'carton', 'tin', 'box', 'litre', 'metre', 'pcs'].map((u) => <option key={u}>{u}</option>)}</select></Field>
      <Field label="HSN code" hint="4–8 digits"><input className="input mono" value={f.hsn} onChange={(e) => setF({ ...f, hsn: e.target.value.replace(/\D/g, '') })} /></Field>
      <Field label="GST rate"><select className="select" value={f.rate} onChange={(e) => setF({ ...f, rate: Number(e.target.value) })}>{[...new Set([...GST_RATES, 12, 28])].sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r}%</option>)}</select></Field>
      <Field label="Selling price ₹"><input className="input num" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
      <Field label="Standard cost ₹"><input className="input num" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
    </div>
    <p className="tiny faint mt">Stock comes in through purchase vouchers; the item starts at zero quantity. GST rates are master data — confirm them against current notifications.</p>
  </Modal>
}

function AdjustModal({ items, onClose }) {
  const { eid, asOf } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ itemId: items[0]?.item.id || '', date: asOf, qty: '', reason: '' })
  const row = items.find((r) => r.item.id === f.itemId)
  return <Modal title="Stock adjustment (physical count)" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.qty || !f.reason.trim()} onClick={() => { if (run(() => api.accounting.stockAdjust(eid, f), 'Adjustment recorded — closing stock revalued')) onClose() }}>Record adjustment</Button></>}>
    <div className="form-grid">
      <Field label="Item"><select className="select" value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })}>{items.map((r) => <option key={r.item.id} value={r.item.id}>{r.item.name}</option>)}</select></Field>
      <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Quantity difference" hint="− shortage / + excess"><input className="input num" value={f.qty} placeholder="-4" onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
      <Field label="Book quantity now"><div className="small">{row ? `${row.qty} ${row.item.unit} @ ${inrP(row.avgCost)}` : '—'}</div></Field>
      <Field label="Reason" className="span2"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Month-end count: 4 bags damaged" /></Field>
    </div>
    {row && Number(f.qty) ? <p className="small mt">Value effect ≈ <b>{inrP(Math.round(Number(f.qty) * row.avgCost))}</b> on closing stock (and gross profit).</p> : null}
    <p className="tiny faint mt">Quantity-only adjustment valued at weighted average cost; it is audited and blocked in locked periods. Record any insurance claim or write-off approval separately.</p>
  </Modal>
}

export default function Inventory() {
  const { eid, books, asOf, fy, st, db } = useBooks(); const { user } = useSession()
  const [q, setQ] = useState(''); const [open, setOpen] = useState(null); const [modal, setModal] = useState(null)
  const sum = useMemo(() => L.stockSummary(books, eid, { from: fy.start, to: asOf }), [books, eid, fy, asOf])
  if (!st.inventory) return <Empty icon={Package} title="Inventory is not enabled for these books">Service businesses keep books without stock registers.</Empty>
  const rows = sum.rows.filter((r) => !q || `${r.item.name} ${r.item.hsn}`.toLowerCase().includes(q.toLowerCase()))
  const low = sum.rows.filter((r) => r.item.target && r.qty < r.item.target * 0.25)
  const adj = (books.stockAdj || []).filter((a) => a.entityId === eid).sort((a, b) => b.date.localeCompare(a.date))
  const max = Math.max(1, ...sum.rows.map((r) => r.value))
  const canEdit = can(user, 'accounting.create')
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Tile><div className="small muted">Closing stock value</div><div className="big-num">{inrShort(sum.total / 100)}</div><div className="tiny faint">weighted average · as of {fmtDate(asOf)}</div></Tile>
        <Tile><div className="small muted">Items</div><div className="big-num">{sum.rows.length}</div><div className="tiny faint">{sum.rows.filter((r) => r.qty === 0).length} out of stock</div></Tile>
        <Tile><div className="small muted">Running low</div><div className="big-num" style={{ color: low.length ? 'var(--warn)' : undefined }}>{low.length}</div><div className="tiny faint">below 25% of usual level</div></Tile>
        <Tile><div className="small muted">Adjustments ({fy.label})</div><div className="big-num">{adj.filter((a) => a.date >= fy.start).length}</div><div className="tiny faint">{adj.filter((a) => a.date >= fy.start).reduce((s, a) => s + Math.abs(a.qty), 0)} units</div></Tile>
      </div>
      <div className="row wrap"><div className="search-pill" style={{ maxWidth: 300 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item or HSN" /></div>
        <span className="grow" /><Updated extra={`${fy.label} movements`} />{canEdit && <><Button icon={Scale} onClick={() => setModal('adjust')}>Stock adjustment</Button><Button variant="primary" icon={Plus} onClick={() => setModal('item')}>New item</Button></>}</div>
      <Tile pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Item</th><th>HSN</th><th>GST</th><th className="amt">Opening</th><th className="amt">In</th><th className="amt">Out</th><th className="amt">Closing qty</th><th className="amt">Avg cost</th><th>Value</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.item.id} className="click" onClick={() => setOpen(r.item.id)}>
          <td className="small"><b>{r.item.name}</b>{low.includes(r) && <> <Chip tone="warn"><AlertTriangle size={11} />low</Chip></>}</td><td className="mono tiny">{r.item.hsn}</td><td className="small">{r.item.rate}%</td>
          <td className="amt">{r.openQty}</td><td className="amt">{r.inQty}</td><td className="amt">{r.outQty}</td><td className="amt"><b>{r.qty}</b> <span className="tiny faint">{r.item.unit}</span></td><td className="amt">{inrP(r.avgCost)}</td>
          <td style={{ minWidth: 150 }}><div className="row"><div className="grow"><Bar value={r.value} max={max} /></div><span className="small num">{inrShort(r.value / 100)}</span></div></td></tr>)}</tbody></table></div></Tile>
      <Tile title="Stock adjustments" pad={false}>{!adj.length ? <Empty title="No adjustments recorded" /> : <table className="table dense"><thead><tr><th>Date</th><th>No.</th><th>Item</th><th className="amt">Qty</th><th>Reason</th><th>By</th></tr></thead>
        <tbody>{adj.map((a) => { const it = books.items.find((i) => i.id === a.itemId); return <tr key={a.id}><td className="small">{fmtShort(a.date)}</td><td className="mono tiny">{a.number}</td><td className="small">{it?.name}</td><td className="amt" style={{ color: a.qty < 0 ? 'var(--bad)' : 'var(--ok)' }}>{a.qty > 0 ? '+' : ''}{a.qty}</td><td className="small">{a.reason}</td><td className="small">{userName(db, a.by)}</td></tr> })}</tbody></table>}</Tile>
      {open && <ItemDrawer itemId={open} onClose={() => setOpen(null)} />}
      {modal === 'item' && <ItemModal onClose={() => setModal(null)} />}
      {modal === 'adjust' && <AdjustModal items={sum.rows} onClose={() => setModal(null)} />}
    </div>
  )
}
