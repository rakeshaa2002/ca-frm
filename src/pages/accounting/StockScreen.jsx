// List, form and details for one kind of stock document. ?new=1 (with from=), ?edit=<id> and ?open=<id> work as they do
// on the sales and purchase documents.
import { useMemo, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Ban, Check, PackageCheck, Pencil, Plus, Printer, Trash2, Undo2 } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Button, Drawer, Empty, Field } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import { taken, madeFrom, findSource } from '../../domain/erp.js'
import * as S from '../../domain/stockdocs.js'
import { placeName, qtyText, runStock } from '../../domain/stock.js'
import { userName } from '../../state/selectors.js'
import { inrP } from '../../lib/format.js'
import { fmtDate, fmtDateTime, fmtShort } from '../../lib/dates.js'
import { AskReason, DataTable, DateInput, Head, Num, Stage, useCan } from './kit.jsx'
import { Links } from './DocView.jsx'
import PrintDoc from './Print.jsx'
import StockForm from './StockForm.jsx'
import { useBooks } from './useBooks.js'

const HELP = {
  adjust: 'Differences found when goods are counted, damaged or lost.', issue: 'Material used in the business, given as samples or taken by the owner.', receipt: 'Goods that came in without a purchase.',
  rdc: 'Goods sent out that should come back.', transfer: 'Goods moving between your own locations.', jw_out: 'Material sent to job workers. It stays in your stock.', jw_in: 'Goods made by job workers, and material they sent back.',
  jwi_in: 'Customers’ material received for work. It is not your stock.', jwi_out: 'Customers’ goods sent back after the work.',
  floor_request: 'Material the production team has asked for.', floor_issue: 'Material moved to the production floor.', floor_return: 'Unused material and goods made, moved back to a store.',
  assemble: 'Finished goods made from materials, with their cost.', disassemble: 'Items taken apart into their parts.',
}
const CHALLANS = ['rdc', 'transfer', 'jw_out', 'jwi_out']

export default function StockScreen({ kind }) {
  const { eid, st, fy } = useBooks()
  const [sp] = useSearchParams()
  const create = useCan('accounting.create')
  const k = S.STOCK_KINDS[kind]
  if (!st.inventory) return <Empty title="This client does not keep stock in these books">Stock screens are for businesses that buy, make or sell goods.</Empty>
  if (sp.get('new') || sp.get('edit')) return create && fy.status !== 'closed' ? <StockForm key={sp.toString()} kind={kind} id={sp.get('edit')} from={sp.get('from')} params={sp} /> : <Navigate to={`/accounting/${eid}/${k.route}`} replace />
  return <StockList kind={kind} />
}

function StockList({ kind }) {
  const { eid, books, fy, today } = useBooks(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const create = useCan('accounting.create')
  const k = S.STOCK_KINDS[kind], receiving = kind === 'transfer' && sp.get('v') === 'in'
  const change = (patch) => { const n = new URLSearchParams(sp); for (const [key, v] of Object.entries(patch)) if (v) n.set(key, v); else n.delete(key); setSp(n) }
  const item = (id) => books.items.find((i) => i.id === id)
  const rows = useMemo(() => {
    const map = taken(books, eid)
    return (books.stockDocs || []).filter((d) => d.entityId === eid && d.kind === kind).map((d) => ({ id: d.id, d, stage: S.stockStage(books, d, today, map) }))
      .filter((r) => (r.d.date >= fy.start && r.d.date <= fy.end) || (r.d.date < fy.start && !['done', 'posted', 'cancelled'].includes(r.stage.key)))
      .sort((a, b) => b.d.date.localeCompare(a.d.date) || b.d.createdAt - a.d.createdAt)
  }, [books, eid, kind, fy, today])
  const acc = (id) => books.accounts.find((a) => a.id === id)?.name || ''
  const names = (d) => (d.lines || []).map((l) => item(l.itemId)?.name || l.desc).filter(Boolean)
  const list = (d) => { const n = names(d); return n.slice(0, 2).join(', ') + (n.length > 2 ? ` +${n.length - 2}` : '') }
  const who = {
    adjust: ['Location', (d) => placeName(books, eid, d.placeId)], issue: ['Charged to', (d) => acc(d.chargeTo)], receipt: ['Location', (d) => placeName(books, eid, d.placeId)],
    rdc: ['Who has them', (d) => acc(d.partyId)], transfer: ['From and to', (d) => `${placeName(books, eid, d.placeId)} → ${placeName(books, eid, d.toPlaceId)}`],
    jw_out: ['Job worker', (d) => acc(d.partyId)], jw_in: ['Job worker', (d) => acc(d.partyId)], jwi_in: ['Customer', (d) => acc(d.partyId)], jwi_out: ['Customer', (d) => acc(d.partyId)],
  }[kind] || ['Team', (d) => (books.teams || []).find((t) => t.id === d.teamId)?.name || '—']
  const extra = {
    adjust: [{ h: 'Reason', c: (r) => r.d.reason, csv: (r) => r.d.reason }, { h: 'Value change', amt: true, c: (r) => (r.d.value ? inrP(r.d.value.in - r.d.value.out) : '—'), csv: (r) => (((r.d.value?.in || 0) - (r.d.value?.out || 0)) / 100).toFixed(2) }],
    issue: [{ h: 'What for', c: (r) => r.d.reason, csv: (r) => r.d.reason }, { h: 'Cost', amt: true, c: (r) => (r.d.value ? inrP(r.d.value.out) : '—'), csv: (r) => ((r.d.value?.out || 0) / 100).toFixed(2) }],
    receipt: [{ h: 'Reason', c: (r) => r.d.reason, csv: (r) => r.d.reason }, { h: 'Value', amt: true, c: (r) => (r.d.value ? inrP(r.d.value.in) : '—'), csv: (r) => ((r.d.value?.in || 0) / 100).toFixed(2) }],
    rdc: [{ h: 'Back by', c: (r) => fmtShort(r.d.dueOn), csv: (r) => r.d.dueOn }],
    jw_out: [{ h: 'Work', c: (r) => r.d.process || '—', csv: (r) => r.d.process || '' }, { h: 'Back by', c: (r) => fmtDate(S.jobWorkDue(r.d)), csv: (r) => S.jobWorkDue(r.d) }],
    jw_in: [{ h: 'Value', amt: true, c: (r) => (r.d.value ? inrP(r.d.value.in) : '—'), csv: (r) => ((r.d.value?.in || 0) / 100).toFixed(2) }],
    floor_request: [{ h: 'Needed by', c: (r) => (r.d.neededBy ? fmtShort(r.d.neededBy) : '—'), csv: (r) => r.d.neededBy || '' }],
    assemble: [{ h: 'Made', amt: true, c: (r) => `${qtyText(r.d.qty)} ${item(r.d.itemId)?.unit || ''}`, csv: (r) => r.d.qty }, { h: 'Cost of each', amt: true, c: (r) => (r.d.value ? inrP(Math.round((r.d.value.in - (r.d.byProducts || []).reduce((t, l) => t + Math.round(l.rate * l.qty), 0)) / r.d.qty)) : '—') }],
    disassemble: [{ h: 'Quantity', amt: true, c: (r) => `${qtyText(r.d.qty)} ${item(r.d.itemId)?.unit || ''}`, csv: (r) => r.d.qty }, { h: 'Cost', amt: true, c: (r) => (r.d.value ? inrP(r.d.value.out) : '—') }],
  }[kind] || []
  const isOut = (r) => ['transit', 'part', 'out', 'late', 'open'].includes(r.stage.key)
  const tabs = [['all', 'All'], ...(k.check ? [['submitted', 'To approve', (r) => r.d.status === 'submitted']] : []), ...(k.returns || ['jw_out', 'jwi_in', 'floor_request'].includes(kind) ? [['out', kind === 'transfer' ? 'In transit' : 'Open', isOut]] : []), ['draft', 'Drafts', (r) => r.d.status === 'draft']]
  const tab = receiving ? 'out' : tabs.some((t) => t[0] === sp.get('tab')) ? sp.get('tab') : 'all'
  const open = sp.get('open')
  const made = ['assemble', 'disassemble'].includes(kind)
  const next = { transfer: 'Receive', rdc: 'Receive back', floor_request: 'Issue', jw_out: 'Receive goods', jwi_in: 'Return goods' }[kind]
  const act = (r) => {
    if (kind === 'floor_request') return nav(`/accounting/${eid}/floor-issues?new=1&from=${r.id}`)
    if (kind === 'jw_out') return nav(`/accounting/${eid}/jobwork-receipts?new=1&from=${r.id}`)
    if (kind === 'jwi_in') return nav(`/accounting/${eid}/jobwork-in-returns?new=1&from=${r.id}`)
    return change({ open: r.id })
  }
  return (
    <>
      <Head title={receiving ? 'Receive transfer' : k.plural} help={receiving ? 'Goods on their way from another location. Open one to enter what arrived.' : HELP[kind]}>
        {create && !receiving && <Button variant="primary" icon={Plus} disabled={fy.status === 'closed'} onClick={() => nav(`/accounting/${eid}/${k.route}?new=1`)}>{kind === 'assemble' ? 'New production' : `New ${k.label.toLowerCase()}`}</Button>}
      </Head>
      <DataTable rows={rows} onRow={(r) => change({ open: r.id })} file={`${k.route}-${fy.short}`} placeholder="Number, name or item" empty={receiving ? 'Nothing is in transit' : `No ${k.plural.toLowerCase()} yet`}
        search={(r) => `${r.d.number} ${who[1](r.d)} ${item(r.d.itemId)?.name || ''} ${names(r.d).join(' ')} ${r.d.remarks} ${r.d.refNo || ''}`} tabs={receiving ? undefined : tabs} tab={tab} onTab={receiving ? undefined : (t) => change({ tab: t === 'all' ? '' : t })}
        cols={[
          { h: 'Number', c: (r) => <b className="mono">{r.d.number}</b>, csv: (r) => r.d.number }, { h: 'Date', c: (r) => <span className="nowrap">{fmtShort(r.d.date)}</span>, csv: (r) => r.d.date },
          ...(made ? [{ h: 'Item', c: (r) => <b>{item(r.d.itemId)?.name}</b>, csv: (r) => item(r.d.itemId)?.name }] : [{ h: who[0], c: (r) => who[1](r.d), csv: (r) => who[1](r.d) }, { h: 'Goods', c: (r) => <span className="muted">{list(r.d) || 'Material returned unused'}</span>, csv: (r) => names(r.d).join('; ') }]),
          ...extra, { h: 'Status', c: (r) => <Stage stage={r.stage} />, csv: (r) => r.stage.label },
          { h: '', c: (r) => create && next && isOut(r) && <Button size="xs" onClick={(e) => { e.stopPropagation(); act(r) }}>{next}</Button> },
        ]} />
      {open && <StockDrawer id={open} onClose={() => change({ open: '' })} />}
    </>
  )
}

function Receive({ doc, lines, label }) {
  const { books, today } = useBooks(); const api = useApi(); const run = useRun()
  const blank = () => Object.fromEntries(lines.map((l) => [l.id, String(l.open)]))
  const [date, setDate] = useState(today); const [qty, setQty] = useState(blank)
  const item = (id) => books.items.find((i) => i.id === id)
  return (
    <div className="mt" style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>
      <b className="small">{label}</b>
      <Field label="Date received" className="mt-s"><DateInput value={date} min={doc.date} max={today} onChange={setDate} /></Field>
      {lines.map((l) => <div key={l.id} className="row mt-s"><span className="small grow">{item(l.itemId)?.name} <span className="muted">({qtyText(l.open)} {item(l.itemId)?.unit} expected)</span></span><span style={{ width: 100 }}><Num aria-label={`Received: ${item(l.itemId)?.name}`} value={qty[l.id] ?? ''} onChange={(v) => setQty({ ...qty, [l.id]: v })} /></span></div>)}
      <Button className="mt-s" size="sm" variant="primary" icon={PackageCheck} onClick={() => run(() => api.stock.receiveStock(doc.id, { date, lines: lines.map((l) => ({ lineId: l.id, qty: Number(qty[l.id]) || 0 })) }), 'Received')}>Save receipt</Button>
    </div>
  )
}

function StockDrawer({ id, onClose }) {
  const { eid, books, db, today } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [print, setPrint] = useState(false)
  const doc = (books.stockDocs || []).find((d) => d.id === id && d.entityId === eid)
  const preview = useMemo(() => { if (doc?.status !== 'submitted') return null; try { return api.stock.previewCost(id) } catch { return null } }, [doc?.status, id, books]) // eslint-disable-line
  if (!doc) return null
  const k = S.STOCK_KINDS[doc.kind], map = taken(books, eid), stage = S.stockStage(books, doc, today, map)
  const item = (x) => books.items.find((i) => i.id === x), acc = (x) => books.accounts.find((a) => a.id === x)?.name
  const out = k.returns && doc.status === 'posted' ? S.outstandingLines(books, doc, map) : null
  const open = (out || []).filter((l) => l.open > 0)
  const jw = doc.kind === 'jw_out' ? S.jobWorkLines(books, eid).filter((x) => x.doc.id === id) : doc.kind === 'jwi_in' ? S.heldForCustomers(books, eid).filter((x) => x.doc.id === id) : null
  const edit = can(user, 'accounting.create')
  const maker = [doc.createdBy, doc.submittedBy, doc.editedBy].includes(user.id)
  const decide = doc.status === 'submitted' && can(user, 'accounting.approve') && !maker
  const mayCancel = doc.status === 'posted' && !S.cancelBlock(books, doc) && edit && (!k.check || can(user, 'accounting.reverse'))
  const go = (to) => { onClose(); nav(`/accounting/${eid}/${to}`) }
  const value = doc.value || preview
  // credit usually reversed on these goods: cost × the item's GST rate (an estimate; the reversal form can be changed)
  let lostTax = 0
  if (doc.status === 'posted' && S.BLOCKS_ITC.includes(doc.reason)) runStock(books, eid, doc.date, (ev, m, s, cost, dir) => { if (ev.docId === id && dir === 'out') lostTax += Math.round((cost * (s.item.rate || 0)) / 100) })
  const half = Math.floor(lostTax / 2)
  const sources = [...new Set([...(doc.lines || []).map((l) => l.src?.id), ...(doc.uses || []).map((l) => l.challanId), ...(doc.returned || []).map((l) => l.challanId)].filter(Boolean))].map((x) => findSource(books, x)).filter(Boolean)
  const usedIn = [...madeFrom(id, map), ...(doc.kind === 'jw_out' ? (books.stockDocs || []).filter((d) => d.kind === 'jw_in' && d.status !== 'cancelled' && [...(d.uses || []), ...(d.returned || [])].some((l) => l.challanId === id)) : [])]
  const table = (title, lines, more) => lines?.length > 0 && <div className="mt"><b className="small">{title}</b><div className="table-wrap"><table className="table dense"><thead><tr><th>Item</th><th className="amt">Quantity</th>{more?.map((m) => <th key={m[0]} className="amt">{m[0]}</th>)}</tr></thead><tbody>{lines.map((l, i) => <tr key={i}><td className="small">{item(l.itemId)?.name || l.desc}</td><td className="amt">{l.qty > 0 && doc.kind === 'adjust' ? '+' : ''}{qtyText(l.qty)} {item(l.itemId)?.unit || l.unit || ''}</td>{more?.map((m) => <td key={m[0]} className="amt">{m[1](l, i)}</td>)}</tr>)}</tbody></table></div></div>
  return (
    <Drawer wide title={`${k.label} ${doc.number}`} subtitle={[acc(doc.partyId) || (books.teams || []).find((t) => t.id === doc.teamId)?.name, fmtDate(doc.date)].filter(Boolean).join(' · ')} onClose={onClose} footer={<>
      {CHALLANS.includes(doc.kind) && <Button icon={Printer} onClick={() => setPrint(true)}>Print challan</Button>}
      <span className="grow" />
      {doc.status === 'draft' && edit && <><Button variant="danger" icon={Trash2} onClick={() => { if (run(() => api.stock.cancelStockDoc(id), 'Draft deleted')) onClose() }}>Delete draft</Button><Button variant="primary" icon={Pencil} onClick={() => go(`${k.route}?edit=${id}`)}>Edit</Button></>}
      {doc.status === 'submitted' && maker && edit && <AskReason label="Withdraw" icon={Ban} title={`Withdraw ${doc.number}?`} onDone={(r) => run(() => api.stock.cancelStockDoc(id, r), 'Withdrawn')} />}
      {mayCancel && <AskReason label="Cancel" icon={Ban} title={`Cancel ${doc.number}?`} tone="danger" confirmLabel="Cancel document" body={doc.journalId ? 'The stock change is undone and its journal is reversed. The document stays in the list as cancelled.' : 'What it did to stock is undone. The document stays in the list as cancelled.'} onDone={(r) => run(() => api.stock.cancelStockDoc(id, r), 'Cancelled')} />}
      {decide && <><AskReason label="Send back" icon={Undo2} onDone={(r) => run(() => api.stock.rejectStockDoc(id, r), 'Sent back')} /><Button variant="primary" icon={Check} onClick={() => run(() => api.stock.approveStockDoc(id), 'Approved')}>Approve</Button></>}
      {edit && doc.status === 'posted' && <>
        {doc.kind === 'rdc' && open.length > 0 && books.accounts.find((a) => a.id === doc.partyId)?.group === 'sundry_debtors' && <Button onClick={() => go(`sales?new=1&from=${id}`)}>Make sales invoice</Button>}
        {doc.kind === 'floor_request' && stage.key !== 'done' && <Button variant="primary" onClick={() => go(`floor-issues?new=1&from=${id}`)}>Issue material</Button>}
        {doc.kind === 'jw_out' && stage.key !== 'done' && <Button variant="primary" onClick={() => go(`jobwork-receipts?new=1&from=${id}`)}>Receive goods</Button>}
        {doc.kind === 'jwi_in' && stage.key !== 'done' && <Button variant="primary" onClick={() => go(`jobwork-in-returns?new=1&from=${id}`)}>Return goods</Button>}
        {doc.kind === 'jwi_out' && <Button variant="primary" onClick={() => go(`sales?new=1&party=${encodeURIComponent(doc.partyId)}`)}>Invoice job charges</Button>}
      </>}
    </>}>
      <div className="row wrap gap-s mb"><Stage stage={stage} />{doc.selfApproved && <span className="tiny muted">Approved by the person who made it</span>}{doc.cancelled && <span className="small muted">{doc.cancelled.reason}</span>}</div>
      {doc.note && <div className="bk-msg warn mb">Sent back: {doc.note}</div>}
      {doc.status === 'submitted' && !decide && <div className="bk-msg info mb">{maker ? 'Someone else must approve this.' : 'This is waiting for someone who can approve.'}</div>}
      <div className="bk-kv">
        {[['Reason', doc.reason], ['Charged to', acc(doc.chargeTo)], [k.toPlace || doc.toPlaceId ? 'From' : 'Location', !k.theirs && placeName(books, eid, doc.placeId)], ['To', doc.toPlaceId && placeName(books, eid, doc.toPlaceId)], ['Made', doc.itemId && `${qtyText(doc.qty)} ${item(doc.itemId)?.unit} of ${item(doc.itemId)?.name}`], ['Work', doc.process], ['Back by', doc.dueOn ? fmtDate(doc.dueOn) : ['jw_out', 'jwi_in'].includes(doc.kind) ? fmtDate(S.jobWorkDue(doc)) : ''], ['Needed by', doc.neededBy && fmtDate(doc.neededBy)], ['Their reference', doc.refNo], ['Vehicle', doc.vehicle], ['Expected', doc.expectId && item(doc.expectId)?.name]].filter(([, v]) => v).map(([l, v]) => <div key={l}><span>{doc.kind === 'disassemble' && l === 'Made' ? 'Taken apart' : l}</span>{v}</div>)}
      </div>
      {table(doc.kind === 'assemble' ? 'Materials used' : 'Material used by the job worker', doc.uses)}
      {table('Returned unused', doc.returned)}
      {table('By-products', doc.byProducts, [['Value', (l) => inrP(Math.round(l.rate * l.qty))]])}
      {table({ disassemble: 'Parts that came out', jw_in: 'Goods made' }[doc.kind] || 'Goods', doc.lines, doc.kind === 'adjust' && doc.lines.some((l) => l.counted != null) ? [['In the books', (l) => qtyText(l.book)], ['Counted', (l) => qtyText(l.counted)]]
        : doc.kind === 'receipt' ? [['Rate', (l) => (l.rate == null ? 'Average cost' : inrP(l.rate))]]
          : out ? [[doc.kind === 'transfer' ? 'Received' : 'Came back', (l, i) => qtyText(out[i].back)], ...(out.some((l) => l.sold) ? [[doc.kind === 'rdc' ? 'Invoiced' : 'Written off', (l, i) => qtyText(out[i].sold)]] : []), [doc.kind === 'transfer' ? 'In transit' : 'Still out', (l, i) => qtyText(out[i].open)]]
            : jw ? [['Used or returned', (l) => { const x = jw.find((y) => y.line.id === l.id); return qtyText((x?.used ?? x?.back ?? 0) + (x?.returned || 0)) }], ['Still there', (l) => qtyText(jw.find((y) => y.line.id === l.id)?.open)]]
              : doc.kind === 'floor_request' ? [['Issued', (l) => qtyText(map.get(`${id}|${l.id}`)?.qty || 0)]] : undefined)}
      {value && (value.out > 0 || value.in > 0) && <div className="bk-sum mt" style={{ maxWidth: 340, marginLeft: 'auto' }}>{value.out > 0 && <><span>Cost taken out of stock</span><b>{inrP(value.out)}</b></>}{doc.charges > 0 && <><span>{doc.kind === 'assemble' ? 'Conversion cost' : 'Job charges'}</span><b>{inrP(doc.charges)}</b></>}{value.in > 0 && <><span>Value put into stock</span><b>{inrP(value.in)}</b></>}<span className="big">Change in stock value</span><b className="big">{inrP(value.in - value.out)}</b></div>}
      {lostTax > 0 && <div className="bk-msg warn mt"><span className="grow">GST credit on these goods usually has to be reversed: about {inrP(lostTax)}.</span>{edit && <Button size="xs" onClick={() => go(`itc-reversals?new=1&rule=s17_5&cgst=${half}&sgst=${lostTax - half}&note=${encodeURIComponent(`${doc.reason}: ${doc.number}, cost ${(value.out / 100).toFixed(2)} at each item’s GST rate`)}`)}>Reverse credit</Button>}</div>}
      {doc.journalId && <Links title="Accounting entry" rows={books.journals.filter((j) => j.id === doc.journalId).map((j) => ({ id: j.id, kind: 'voucher', number: j.number, date: j.date }))} />}
      {doc.remarks && <p className="small mt">{doc.remarks}</p>}
      {out && edit && open.length > 0 && <Receive key={`${id}|${(doc.receipts || []).length}`} doc={doc} lines={open} label={doc.kind === 'transfer' ? `Receive at ${placeName(books, eid, doc.toPlaceId)}` : 'Receive goods back'} />}
      {doc.kind === 'transfer' && edit && open.length > 0 && (doc.receipts || []).length > 0 && <div className="mt-s"><Button size="sm" onClick={() => go(`stock-adjustments?new=1&from=${id}`)}>Write off what did not arrive</Button></div>}
      {(doc.receipts || []).length > 0 && <div className="small mt"><b>Received</b>{doc.receipts.map((r, i) => <div key={i} className="muted">{fmtDate(r.date)}: {r.lines.map((l) => `${qtyText(l.qty)} ${item(doc.lines.find((x) => x.id === l.lineId)?.itemId)?.name}`).join(', ')} ({userName(db, r.by)})</div>)}</div>}
      <Links title="Made from" rows={sources} />
      <Links title="Used in" rows={usedIn} />
      <p className="tiny faint mt">Made by {userName(db, doc.createdBy)} on {fmtDateTime(doc.createdAt)}{doc.approvedBy ? `. Approved by ${userName(db, doc.approvedBy)} on ${fmtDateTime(doc.approvedAt)}` : ''}</p>
      {print && <PrintDoc record={doc} onClose={() => setPrint(false)} />}
    </Drawer>
  )
}
