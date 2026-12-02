import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, Undo2, CheckCheck, Send, Trash2, XCircle, Eye } from 'lucide-react'
import { useApi, useRun, useSession, useDb } from '../../store/hooks.js'
import { Tile, Chip, Button, Drawer, Confirm, Field, Empty } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { can } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { amtP, inrP } from '../../lib/format.js'
import { fmtDate, fmtDateTime } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'
import VoucherReview from './VoucherReview.jsx'
import { VoucherExtra } from './DocView.jsx'

export function VoucherDrawer({ id, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [ask, setAsk] = useState(null); const [review, setReview] = useState(false)
  const { eid } = useBooks()
  const j = db.books.journals.find((x) => x.id === id && x.entityId === eid) // never another client's voucher
  if (!j) return null
  const accs = L.accountMap(db.books)
  const t = L.sumLines(j.lines)
  const mine = j.createdBy === user.id
  const trail = [['Created', j.createdBy, j.createdAt], ['Submitted', j.submittedBy, j.submittedAt], ['Approved', j.approvedBy, j.approvedAt], ['Posted', j.postedBy, j.postedAt]].filter((x) => x[1])
  const rev = j.reversedById && db.books.journals.find((x) => x.id === j.reversedById)
  const orig = j.reversalOf && db.books.journals.find((x) => x.id === j.reversalOf)
  return (
    <Drawer wide={!!j.meta?.gst} title={`${L.VTYPES[j.type]?.label} ${j.number || '(not posted)'}`} subtitle={`${fmtDate(j.date)} · ${j.narration}`} onClose={onClose} footer={<>
      {j.status === 'draft' && (mine || can(user, 'accounting.approve')) && <Button variant="danger" icon={Trash2} onClick={() => setAsk('delete')}>Delete draft</Button>}
      {j.status === 'draft' && mine && <Button variant="primary" icon={Send} onClick={() => run(() => api.accounting.submit(j.id), 'Submitted')}>Submit</Button>}
      {j.status === 'submitted' && can(user, 'accounting.approve') && <><Button icon={XCircle} onClick={() => setAsk('reject')} disabled={mine}>Send back</Button><Button variant="primary" icon={CheckCheck} disabled={mine} title={mine ? 'Maker-checker: you entered this voucher' : ''} onClick={() => run(() => can(user, 'accounting.post') ? api.accounting.approveAndPost(j.id) : api.accounting.approve(j.id), 'Approved')}>{can(user, 'accounting.post') ? 'Approve & post' : 'Approve'}</Button></>}
      {j.status === 'approved' && can(user, 'accounting.post') && <Button variant="primary" onClick={() => run(() => api.accounting.post(j.id), 'Posted')}>Post</Button>}
      {j.status === 'posted' && !j.reversedById && !j.reversalOf && can(user, 'accounting.reverse') && <Button icon={Undo2} onClick={() => setAsk('reverse')}>Reverse</Button>}
    </>}>
      <div className="row wrap mb"><Chip tone={L.JSTATUS[j.status].tone} dot>{L.JSTATUS[j.status].label}</Chip>{j.reversedById && <Chip tone="risk">Reversed by {rev?.number}</Chip>}{orig && <Chip tone="info">Reversal of {orig.number}</Chip>}{j.source && <Chip>{j.source}</Chip>}{j.rejectionNote && <Chip tone="risk">Sent back: {j.rejectionNote}</Chip>}{j.meta?.gst && <Button size="xs" icon={Eye} onClick={() => setReview(true)}>Side-by-side</Button>}</div>
      <VoucherExtra j={j} />
      {j.meta?.gst && <h4 className="mt mb-s" style={{ fontSize: 13 }}>Accounting entry</h4>}
      <table className="table dense"><thead><tr><th>Ledger</th><th className="amt">Dr</th><th className="amt">Cr</th></tr></thead>
        <tbody>{j.lines.map((l, i) => <tr key={i}><td className="small">{accs.get(l.accountId)?.name}{l.memo && <div className="tiny faint">{l.memo}</div>}</td><td className="amt">{l.dr ? amtP(l.dr) : ''}</td><td className="amt">{l.cr ? amtP(l.cr) : ''}</td></tr>)}<tr className="total"><td>Total</td><td className="amt">{amtP(t.dr)}</td><td className="amt">{amtP(t.cr)}</td></tr></tbody></table>
      {j.meta?.gst && <div className="small mt">GST: taxable {inrP(j.meta.gst.taxable)} · CGST {inrP(j.meta.gst.cgst)} · SGST {inrP(j.meta.gst.sgst)} · IGST {inrP(j.meta.gst.igst)} · POS {j.meta.gst.pos}{j.meta.gst.rcm ? ' · RCM' : ''}{j.meta.gst.itc === false ? ' · ITC not claimed' : ''}</div>}
      {j.meta?.tds && <div className="small">TDS {j.meta.tds.section} @ {j.meta.tds.rate}% = {inrP(j.meta.tds.amount)}</div>}
      {j.ref && <div className="small muted">Ref: {j.ref}</div>}
      <h4 className="mt" style={{ fontSize: 13 }}>Maker-checker trail</h4>
      <div className="timeline mt-s">{trail.map(([a, by, at]) => <div key={a} className="tl-item"><div className="small"><b>{a}</b> by {userName(db, by)}</div><div className="tiny faint">{fmtDateTime(at)}</div></div>)}{(j.history || []).filter((h) => !['created', 'submitted', 'approved', 'posted'].includes(h.action)).map((h, i) => <div key={i} className="tl-item"><div className="small"><b>{h.action}</b> by {userName(db, h.by)} {h.note && `— ${h.note}`}</div><div className="tiny faint">{fmtDateTime(h.at)}</div></div>)}</div>
      {ask === 'reverse' && <Confirm title="Reverse this voucher?" body={<span className="small">A new, balanced reversal entry will be posted and linked. The original stays in the books (posted entries are never edited or deleted).</span>} input={{ label: 'Reason', required: true }} confirmLabel="Post reversal" onClose={() => setAsk(null)} onConfirm={(reason) => { run(() => api.accounting.reverse(j.id, { date: j.date, reason }), 'Reversal posted'); setAsk(null) }} />}
      {ask === 'reject' && <Confirm title="Send back to maker" body={<span className="small">The voucher returns to draft with your comment.</span>} input={{ label: 'Comment for the maker', required: true }} confirmLabel="Send back" onClose={() => setAsk(null)} onConfirm={(note) => { run(() => api.accounting.reject(j.id, note), 'Sent back'); setAsk(null) }} />}
      {ask === 'delete' && <Confirm title="Delete draft?" body={<span className="small">Drafts were never posted, so deleting leaves no ledger effect.</span>} confirmLabel="Delete" tone="danger" onClose={() => setAsk(null)} onConfirm={() => { run(() => api.accounting.deleteDraft(j.id), 'Draft deleted'); setAsk(null); onClose() }} />}
      {review && <VoucherReview journalId={j.id} onClose={() => setReview(false)} />}
    </Drawer>
  )
}

export default function DayBook() {
  const { eid, fy, books, db } = useBooks()
  const [sp, setSp] = useSearchParams()
  const [type, setType] = useState('')
  const [q, setQ] = useState('')
  const status = sp.get('status') || ''
  const open = sp.get('open')
  const accs = L.accountMap(books)
  const rows = useMemo(() => L.dayBook(books, eid, { from: fy.start, to: fy.end, type: type || undefined, status: status || undefined }).filter((j) => !q || `${j.number} ${j.narration} ${j.ref || ''} ${accs.get(j.partyId)?.name || ''}`.toLowerCase().includes(q.toLowerCase())), [books, eid, fy, type, status, q, accs])
  const exportCsv = () => download(`daybook-${eid}-${fy.short}.csv`, toCsv([['Date', 'Voucher', 'Type', 'Party', 'Narration', 'Amount', 'Status'], ...rows.map((j) => [j.date, j.number || 'draft', j.type, accs.get(j.partyId)?.name || '', j.narration, (L.journalTotal(j) / 100).toFixed(2), j.status])]))
  const setStatus = (s) => { const n = new URLSearchParams(sp); if (s) n.set('status', s); else n.delete('status'); setSp(n) }
  return (
    <Tile pad={false}>
      <div className="row wrap" style={{ padding: 12 }}>
        <select className="select" style={{ width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{Object.entries(L.VTYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{Object.entries(L.JSTATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Search number, narration, party, ref" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="grow small muted">{rows.length} voucher(s)</span>
        <Button size="sm" icon={Download} onClick={exportCsv}>CSV</Button>
      </div>
      <div className="table-wrap" style={{ maxHeight: '64vh', overflowY: 'auto' }}>
        {!rows.length ? <Empty title="No vouchers match" /> : (
          <table className="table dense"><thead><tr><th>Date</th><th>Voucher</th><th>Party / ledgers</th><th>Narration</th><th className="amt">Amount</th><th>Status</th><th>Maker → checker</th></tr></thead>
            <tbody>{rows.slice(0, 400).map((j) => (
              <tr key={j.id} className="click" onClick={() => { const n = new URLSearchParams(sp); n.set('open', j.id); setSp(n) }}>
                <td className="small nowrap">{fmtDate(j.date)}</td><td className="mono">{j.number || '—'}<div className="tiny faint">{L.VTYPES[j.type]?.label}</div></td>
                <td className="small ellipsis" style={{ maxWidth: 220 }}>{accs.get(j.partyId)?.name || j.lines.map((l) => accs.get(l.accountId)?.name).slice(0, 2).join(' / ')}</td>
                <td className="small muted ellipsis" style={{ maxWidth: 280 }}>{j.narration}</td><td className="amt">{amtP(L.journalTotal(j))}</td>
                <td>{j.reversedById ? <Chip tone="risk">Reversed</Chip> : <Chip tone={L.JSTATUS[j.status].tone} dot>{L.JSTATUS[j.status].label}</Chip>}</td>
                <td className="tiny muted nowrap">{userName(db, j.createdBy).split(' ').slice(-1)[0]} → {j.approvedBy ? userName(db, j.approvedBy).split(' ').slice(-1)[0] : '—'}</td>
              </tr>))}</tbody></table>)}
      </div>
      {open && <VoucherDrawer id={open} onClose={() => { const n = new URLSearchParams(sp); n.delete('open'); setSp(n) }} />}
    </Tile>
  )
}
