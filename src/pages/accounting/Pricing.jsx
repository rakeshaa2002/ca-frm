// Price lists, party discounts and brand charges (one screen for sales and purchase), and agents with their commission.
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Pencil, Percent } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.js'
import { Button, Chip, Drawer, Empty, Field, IconButton, Modal, Tile, Toggle } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { brandsOf, commissionRows, tradeItems } from '../../domain/erp.js'
import { inrP } from '../../lib/format.js'
import { fmtDate, fmtShort } from '../../lib/dates.js'
import { DataTable, DateInput, EntryButtons, Head, Money, Note, Num, PartyPicker, Select, enteredText, useCan, useEnter } from './kit.jsx'
import { VoucherDrawer } from './DayBook.jsx'
import { useBooks } from './useBooks.js'

// A percentage that saves when you leave the box. Clearing it removes the rule.
function Rate({ value, onSave, label }) {
  const [v, setV] = useState(value ?? '')
  useEffect(() => { setV(value ?? '') }, [value])
  return <Num style={{ width: 90 }} aria-label={label} placeholder="0" value={v} onChange={setV} onBlur={() => { if (String(v) !== String(value ?? '')) { if (!onSave(v)) setV(value ?? '') } }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function ListForm({ side, list, onClose, onSaved }) {
  const { eid, fy } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => list || { side, name: '', from: fy.start, to: '', isDefault: false, active: true, rates: {} })
  return <Modal title={list ? list.name : 'New price list'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { const id = run(() => api.erp.savePriceList(eid, f), 'Saved'); if (id) onSaved(id) }}>Save</Button></>}>
    <div className="bk-fields">
      <Field label="Name" className="full"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="From"><DateInput value={f.from} onChange={(v) => setF({ ...f, from: v })} /></Field><Field label="Until (optional)"><DateInput value={f.to} min={f.from} onChange={(v) => setF({ ...f, to: v })} /></Field>
      <div className="bk-check"><Toggle on={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} label="Use for everyone without a price list" />Use for everyone without a price list</div>
      {list && <div className="bk-check"><Toggle on={f.active !== false} onChange={(v) => setF({ ...f, active: v })} label="In use" />In use</div>}
    </div></Modal>
}

function PriceLists({ side }) {
  const { eid, books } = useBooks(); const api = useApi(); const run = useRun(); const edit = useCan('accounting.create')
  const lists = (books.priceLists || []).filter((l) => l.entityId === eid && l.side === side)
  const [id, setId] = useState(lists[0]?.id || ''); const [form, setForm] = useState(null); const [pct, setPct] = useState('')
  const list = lists.find((l) => l.id === id) || lists[0]
  const saved = JSON.stringify(list?.rates || {})
  const [rates, setRates] = useState(list?.rates || {})
  useEffect(() => { setRates(JSON.parse(saved)) }, [list?.id, saved])
  const items = useMemo(() => tradeItems(books, eid).sort((a, b) => a.name.localeCompare(b.name)), [books, eid])
  const base = (i) => (side === 'sales' ? i.price : i.cost) || 0
  const changed = JSON.stringify(Object.fromEntries(Object.entries(rates).filter(([, v]) => v).sort())) !== JSON.stringify(Object.fromEntries(Object.entries(list?.rates || {}).filter(([, v]) => v).sort()))
  const parties = list ? books.accounts.filter((a) => a.entityId === eid && a.priceListId === list.id) : []
  return (
    <>
      {!lists.length ? <Tile><Empty icon={Percent} title="No price lists yet">Until you add one, each item’s own {side === 'sales' ? 'selling price' : 'usual cost'} is used.{edit && <div className="mt-s"><Button size="sm" variant="primary" icon={Plus} onClick={() => setForm({})}>New price list</Button></div>}</Empty></Tile> : (
        <DataTable rows={items} placeholder="Item, code or brand" empty="No items yet" size={60} search={(i) => `${i.name} ${i.code || ''} ${i.brand || ''}`}
          tools={<>
            <Select aria-label="Price list" value={list.id} onChange={setId} options={lists.map((l) => [l.id, `${l.name}${l.isDefault ? ' (default)' : ''}${l.active === false ? ' (not in use)' : ''}`])} />
            {edit && <><Button size="sm" icon={Pencil} onClick={() => setForm({ list })}>Details</Button><Button size="sm" icon={Plus} onClick={() => setForm({})}>New list</Button></>}
          </>}
          cols={[
            { h: 'Item', c: (i) => <><b>{i.name}</b><div className="tiny faint">{[i.code, i.brand].filter(Boolean).join(' · ')}</div></> },
            { h: side === 'sales' ? 'Selling price' : 'Usual cost', amt: true, c: (i) => (base(i) ? inrP(base(i)) : '—') },
            { h: 'Price on this list', amt: true, w: 170, c: (i) => (edit ? <Money aria-label={`Price of ${i.name}`} value={rates[i.id] || 0} placeholder="Not on the list" onChange={(v) => setRates((r) => { const n = { ...r }; if (v) n[i.id] = v; else delete n[i.id]; return n })} /> : rates[i.id] ? inrP(rates[i.id]) : '—') },
            { h: 'Difference', amt: true, c: (i) => (rates[i.id] && base(i) ? <span className={rates[i.id] < base(i) ? '' : 'muted'}>{rates[i.id] === base(i) ? 'Same' : `${((rates[i.id] / base(i) - 1) * 100).toFixed(1)}%`}</span> : '—') },
            { h: 'Minimum', amt: true, c: (i) => (side === 'sales' && i.minRate ? <span style={rates[i.id] && rates[i.id] < i.minRate ? { color: 'var(--bad)' } : undefined}>{inrP(i.minRate)}</span> : '—') },
          ]} />
      )}
      {list && <p className="tiny faint mt">{list.from ? `From ${fmtDate(list.from)}` : ''}{list.to ? ` until ${fmtDate(list.to)}` : ''}. {parties.length ? `Used for ${parties.map((p) => p.name).join(', ')}.` : 'Not given to anyone.'} Choose a {side === 'sales' ? 'customer' : 'supplier'}’s price list on their own screen. Prices are before GST.</p>}
      {list && edit && <div className="bk-bar"><span className="row gap-s small muted">Set every price to the {side === 'sales' ? 'selling price' : 'usual cost'} <Num style={{ width: 70 }} aria-label="Percent change" placeholder="0" value={pct} onChange={setPct} />% <Button size="sm" onClick={() => setRates(Object.fromEntries(items.filter(base).map((i) => [i.id, Math.round(base(i) * (1 + (Number(pct) || 0) / 100))])))}>Fill</Button></span><span className="grow" />{changed && <Button onClick={() => setRates(list.rates)}>Undo</Button>}<Button variant="primary" disabled={!changed} onClick={() => run(() => api.erp.savePriceList(eid, { ...list, rates }), 'Prices saved')}>Save prices</Button></div>}
      {form && <ListForm side={side} list={form.list} onClose={() => setForm(null)} onSaved={(v) => { setForm(null); setId(v) }} />}
    </>
  )
}

const VIEWS = {
  list: ['Price lists', 'Prices for a group of customers or suppliers. They fill in by themselves on orders and invoices.'],
  party: ['Party discount rates', 'A discount that comes off every item for that party.'],
  brand: ['Brandwise charges', 'A charge added to every item of a brand, such as packing or handling. It is part of the taxable value.'],
  party_brand: ['Party-brandwise charges', 'A charge for one party and one brand. It replaces the brand’s own charge.'],
}
export function Prices({ side }) {
  const { eid, books } = useBooks(); const api = useApi(); const run = useRun(); const edit = useCan('accounting.create')
  const [sp] = useSearchParams()
  const view = VIEWS[sp.get('v')] ? sp.get('v') : 'list'
  const [f, setF] = useState({ partyId: '', brand: '', pct: '' })
  const rules = (books.priceRules || []).filter((r) => r.entityId === eid && r.side === side && r.type === view)
  const brands = brandsOf(books, eid)
  const parties = L.accountsOf(books, eid).filter((a) => a.group === (side === 'sales' ? 'sundry_debtors' : 'sundry_creditors')).sort((a, b) => a.name.localeCompare(b.name))
  const save = (patch) => run(() => api.erp.savePriceRule(eid, { side, type: view, ...patch }), patch.pct === '' ? 'Removed' : 'Saved')
  const name = (id) => books.accounts.find((a) => a.id === id)?.name
  const [title, help] = VIEWS[view]
  return (
    <>
      <Head title={`${side === 'sales' ? 'Sales' : 'Purchase'}: ${title.toLowerCase()}`} help={help} />
      {view === 'list' && <PriceLists key={side} side={side} />}
      {view === 'party' && <DataTable rows={parties} placeholder="Name" search={(p) => p.name} tabs={[['all', 'All'], ['set', 'With a discount', (p) => rules.some((r) => r.partyId === p.id)]]} empty={`No ${side === 'sales' ? 'customers' : 'suppliers'} yet`}
        cols={[{ h: side === 'sales' ? 'Customer' : 'Supplier', c: (p) => <b>{p.name}</b> }, { h: 'Discount %', amt: true, w: 140, c: (p) => { const r = rules.find((x) => x.partyId === p.id); return edit ? <Rate label={`Discount for ${p.name}`} value={r?.pct} onSave={(v) => save({ partyId: p.id, pct: v })} /> : r ? `${r.pct}%` : '—' } }]} />}
      {view === 'brand' && <DataTable rows={brands.map((b) => ({ id: b }))} empty="No brands yet" emptyHelp="Add a brand to your items first."
        cols={[{ h: 'Brand', c: (b) => <b>{b.id}</b> }, { h: 'Items', amt: true, c: (b) => books.items.filter((i) => i.entityId === eid && i.brand === b.id).length }, { h: 'Charge %', amt: true, w: 140, c: (b) => { const r = rules.find((x) => x.brand === b.id); return edit ? <Rate label={`Charge for ${b.id}`} value={r?.pct} onSave={(v) => save({ brand: b.id, pct: v })} /> : r ? `${r.pct}%` : '—' } }]} />}
      {view === 'party_brand' && <>
        {edit && <Tile className="mb"><div className="bk-fields">
          <Field label={side === 'sales' ? 'Customer' : 'Supplier'} className="wide"><PartyPicker supplier={side === 'purchase'} value={f.partyId} label="Party" onChange={(v) => setF({ ...f, partyId: v })} /></Field>
          <Field label="Brand"><Select value={f.brand} blank="Choose…" onChange={(v) => setF({ ...f, brand: v })} options={brands} /></Field>
          <Field label="Charge %"><Num value={f.pct} onChange={(v) => setF({ ...f, pct: v })} /></Field>
          <Field label=" "><Button variant="primary" icon={Plus} disabled={!f.partyId || !f.brand || f.pct === ''} onClick={(e) => { e.preventDefault(); if (save(f)) setF({ partyId: '', brand: '', pct: '' }) }}>Add</Button></Field>
        </div></Tile>}
        <DataTable rows={rules} empty="No charges yet" cols={[{ h: side === 'sales' ? 'Customer' : 'Supplier', c: (r) => <b>{name(r.partyId)}</b> }, { h: 'Brand', c: (r) => r.brand }, { h: 'Charge %', amt: true, w: 140, c: (r) => (edit ? <Rate label={`Charge for ${name(r.partyId)}, ${r.brand}`} value={r.pct} onSave={(v) => save({ partyId: r.partyId, brand: r.brand, pct: v })} /> : `${r.pct}%`) }, { h: '', c: (r) => edit && <IconButton icon={Trash2} className="sm" size={14} label={`Remove the charge for ${name(r.partyId)}, ${r.brand}`} onClick={() => save({ partyId: r.partyId, brand: r.brand, pct: '' })} /> }]} />
      </>}
    </>
  )
}

// ───────────── agents ─────────────
function AgentForm({ side, agent, onClose }) {
  const { eid } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => agent || { name: '', type: side === 'sales' ? 'salesman' : 'agent', phone: '', sides: [side], active: true })
  const toggle = (s) => setF({ ...f, sides: f.sides.includes(s) ? f.sides.filter((x) => x !== s) : [...f.sides, s] })
  return <Modal title={agent ? agent.name : 'New salesman or agent'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { if (run(() => api.erp.saveAgent(eid, f), 'Saved')) onClose() }}>Save</Button></>}>
    <div className="bk-fields">
      <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Mobile"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Type"><Select value={f.type} disabled={!!agent} onChange={(v) => setF({ ...f, type: v })} options={[['salesman', 'Salesman (employee)'], ['agent', 'Outside agent']]} /></Field>
      {agent && <div className="bk-check"><Toggle on={f.active !== false} onChange={(v) => setF({ ...f, active: v })} label="Active" />Active</div>}
      <div className="bk-check"><Toggle on={f.sides.includes('sales')} onChange={() => toggle('sales')} label="Sales" />Sales</div>
      <div className="bk-check"><Toggle on={f.sides.includes('purchase')} onChange={() => toggle('purchase')} label="Purchases" />Purchases</div>
    </div>
    <div className="mt"><Note>{f.type === 'agent' ? 'TDS on commission (section 194H) is deducted when you book it. Check the yearly limit first.' : 'Commission to an employee is part of their salary, so deduct tax with the salary and not under section 194H.'}</Note></div>
  </Modal>
}
function AgentDrawer({ side, row, from, to, onClose, onEdit }) {
  const { eid, books, today } = useBooks(); const api = useApi(); const run = useRun(); const { enter, dialog } = useEnter(); const edit = useCan('accounting.create')
  const [voucher, setVoucher] = useState(null); const [date, setDate] = useState(today)
  const { agent } = row
  const rate = (brand) => (books.commissionRates || []).find((r) => r.entityId === eid && r.side === side && r.agentId === agent.id && (r.brand || '') === brand)?.pct
  const save = (brand, v) => run(() => api.erp.saveCommissionRate(eid, { side, agentId: agent.id, brand, pct: v }), v === '' ? 'Removed' : 'Saved')
  const runs = (books.commissionRuns || []).filter((r) => r.entityId === eid && r.agentId === agent.id && r.side === side && books.journals.some((j) => j.id === r.journalId))
  return (
    <Drawer wide title={agent.name} subtitle={`${agent.type === 'agent' ? 'Outside agent' : 'Salesman'}${agent.phone ? ` · ${agent.phone}` : ''}`} onClose={onClose} footer={edit && <Button icon={Pencil} onClick={onEdit}>Edit</Button>}>
      <b className="small">Commission rates on {side}</b>
      <div className="table-wrap mt-s"><table className="table dense"><tbody>
        {['', ...brandsOf(books, eid)].map((brand) => <tr key={brand || 'all'}><td className="small">{brand || <b>All brands</b>}</td><td className="amt">{edit ? <span className="row" style={{ justifyContent: 'flex-end' }}><Rate label={`Commission on ${brand || 'all brands'}`} value={rate(brand)} onSave={(v) => save(brand, v)} />%</span> : rate(brand) != null ? `${rate(brand)}%` : '—'}</td></tr>)}
      </tbody></table></div>
      <p className="tiny faint mt-s">A brand’s rate is used instead of the general rate. Commission is on the value before GST, less returns and credit notes.</p>
      <h4 className="mt mb-s" style={{ fontSize: 13 }}>{fmtShort(from)} to {fmtShort(to)}</h4>
      {!row.rows.length ? <div className="small muted">Nothing in this period. Choose this person on an invoice for it to count.</div> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Date</th><th>Document</th><th className="amt">Value</th><th className="amt">Commission</th><th>Status</th></tr></thead>
        <tbody>{row.rows.map((r) => <tr key={r.j.id} className="click" onClick={() => setVoucher(r.j.id)}><td className="small">{fmtShort(r.j.date)}</td><td className="small">{r.j.meta.gst.invoiceNo || r.j.number}</td><td className="amt">{inrP(r.base)}</td><td className="amt">{inrP(r.commission)}</td><td><Chip tone={r.settled ? 'ok' : 'warn'}>{r.settled ? 'Booked' : 'To book'}</Chip></td></tr>)}
          <tr className="total"><td colSpan={2}>To book</td><td className="amt">{inrP(row.base)}</td><td className="amt">{inrP(row.commission)}</td><td /></tr></tbody></table></div>}
      {edit && row.commission > 0 && <div className="mt"><Field label="Date of the entry"><DateInput value={date} min={to} max={today} onChange={setDate} /></Field><div className="row wrap mt-s"><EntryButtons size="sm" onSave={(action) => enter(() => api.erp.bookCommission(eid, { side, agentId: agent.id, from, to, date }, { action }), enteredText('Commission'))} /></div></div>}
      {runs.length > 0 && <div className="small mt"><b>Commission entries</b>{runs.map((r) => <div key={r.id} className="row gap-s"><button type="button" className="bk-link" onClick={() => setVoucher(r.journalId)}>{books.journals.find((j) => j.id === r.journalId).number || 'Not posted yet'}</button><span className="muted">{fmtShort(r.from)} to {fmtShort(r.to)} · {inrP(r.amount)}</span></div>)}</div>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </Drawer>
  )
}
export function Agents({ side }) {
  const { eid, books, fy, asOf } = useBooks(); const edit = useCan('accounting.create')
  const [from, setFrom] = useState(fy.start); const [to, setTo] = useState(asOf)
  const [form, setForm] = useState(null); const [open, setOpen] = useState(null)
  const rows = useMemo(() => commissionRows(books, eid, { side, from, to }).map((r) => ({ ...r, id: r.agent.id })), [books, eid, side, from, to])
  const rates = (id) => (books.commissionRates || []).filter((r) => r.entityId === eid && r.side === side && r.agentId === id).sort((a, b) => (a.brand || '').localeCompare(b.brand || ''))
  const row = rows.find((r) => r.id === open)
  return (
    <>
      <Head title={side === 'sales' ? 'Salesman and agent commission: sales' : 'Agent commission: purchases'} help="Commission rates, and what has been earned but not booked yet. Open a name to change its rates or book its commission.">{edit && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New salesman or agent</Button>}</Head>
      <DataTable rows={rows} onRow={(r) => setOpen(r.id)} file={`${side}-commission`} placeholder="Name" search={(r) => r.agent.name} empty="Nobody added yet"
        tools={<><DateInput aria-label="From" value={from} min={fy.start} max={to} onChange={setFrom} /><DateInput aria-label="To" value={to} min={from} max={asOf} onChange={setTo} /></>}
        cols={[
          { h: 'Name', c: (r) => <><b>{r.agent.name}</b>{r.agent.active === false && <> <Chip>Not active</Chip></>}<div className="tiny faint">{r.agent.type === 'agent' ? 'Outside agent' : 'Salesman'}</div></>, csv: (r) => r.agent.name },
          { h: 'Rates', c: (r) => (rates(r.id).length ? rates(r.id).map((x) => `${x.brand || 'All brands'} ${x.pct}%`).join(', ') : <span className="muted">None set</span>), csv: (r) => rates(r.id).map((x) => `${x.brand || 'All'} ${x.pct}%`).join('; ') },
          { h: 'Value not booked', amt: true, c: (r) => inrP(r.base), csv: (r) => (r.base / 100).toFixed(2) },
          { h: 'Commission due', amt: true, c: (r) => <b>{inrP(r.commission)}</b>, csv: (r) => (r.commission / 100).toFixed(2) },
        ]} />
      {row && <AgentDrawer side={side} row={row} from={from} to={to} onClose={() => setOpen(null)} onEdit={() => { setForm({ agent: row.agent }); setOpen(null) }} />}
      {form && <AgentForm side={side} agent={form.agent} onClose={() => setForm(null)} />}
    </>
  )
}
