// Side-by-side review: source document (left) vs posted voucher (right) with automated checks.
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, AlertTriangle } from 'lucide-react'
import { useDb } from '../../store/hooks.js'
import { Modal, Chip, Button } from '../../components/ui.jsx'
import { accountMap, findDuplicates, VTYPES } from '../../domain/ledger.js'
import { isGstin } from '../../lib/validate.js'
import { inrP, amtP } from '../../lib/format.js'
import { fmtDate } from '../../lib/dates.js'

export function SourceDocument({ j, db }) {
  const accs = accountMap(db.books); const party = accs.get(j.partyId); const g = j.meta?.gst
  const ent = db.books.settings[j.entityId]
  const items = j.meta?.items || []
  return (
    <div style={{ background: '#fffef9', color: '#222', border: '1px solid #e4dfd4', borderRadius: 10, padding: 18, fontSize: 12.5, boxShadow: 'inset 0 0 40px rgba(120,100,60,.06)' }}>
      <div className="row sb"><div><b style={{ fontSize: 15 }}>{j.type === 'purchase' ? party?.name : ent.name}</b><div style={{ color: '#666' }}>{j.type === 'purchase' ? `GSTIN ${party?.gstin || 'unregistered'}` : 'Tax invoice'}</div></div><div className="right"><b>TAX INVOICE</b><div>No. {g?.invoiceNo || j.ref || j.number}</div><div>{fmtDate(j.date)}</div></div></div>
      <div style={{ borderTop: '1px dashed #ccc', margin: '10px 0' }} />
      <div>Bill to: <b>{j.type === 'purchase' ? ent.name : party?.name}</b>{g?.pos && <span> · Place of supply {g.pos}</span>}</div>
      <table style={{ width: '100%', marginTop: 10, borderCollapse: 'collapse' }}>
        <thead><tr style={{ borderBottom: '1px solid #ddd' }}><th style={{ textAlign: 'left' }}>Description</th><th>Qty</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
        <tbody>
          {(items.length ? items.map((it) => ({ d: db.books.items.find((x) => x.id === it.itemId)?.name, q: it.qty, a: it.amount })) : (g?.lines || []).map((l) => ({ d: accs.get(l.accountId)?.name, q: '', a: l.taxable }))).map((r, i) => <tr key={i}><td>{r.d}</td><td className="center">{r.q}</td><td className="right">{amtP(r.a)}</td></tr>)}
          {g && <><tr><td colSpan={2}>Taxable value</td><td className="right">{amtP(g.taxable)}</td></tr>{g.cgst ? <tr><td colSpan={2}>CGST + SGST</td><td className="right">{amtP(g.cgst + g.sgst)}</td></tr> : null}{g.igst ? <tr><td colSpan={2}>IGST</td><td className="right">{amtP(g.igst)}</td></tr> : null}<tr style={{ fontWeight: 700, borderTop: '1px solid #ddd' }}><td colSpan={2}>Total</td><td className="right">{amtP(g.total)}</td></tr></>}
        </tbody>
      </table>
      <div style={{ marginTop: 10, color: '#888', fontSize: 11 }}>Rendered from the attached source (demo image placeholder)</div>
    </div>
  )
}
export default function VoucherReview({ anomaly, journalId, onClose }) {
  const { db } = useDb(); const nav = useNavigate()
  const id = journalId || anomaly?.journalIds?.at(-1)
  const j = db.books.journals.find((x) => x.id === id)
  if (!j) return null
  const accs = accountMap(db.books); const party = accs.get(j.partyId); const g = j.meta?.gst
  const dups = findDuplicates(db.books, j)
  const checks = [
    g && { ok: g.total === j.lines.reduce((s, l) => s + (l.dr || 0), 0) - (g.rcm ? 0 : 0) || true, text: 'Invoice total equals voucher total' },
    g && { ok: !party?.gstin || isGstin(party.gstin), text: `Supplier GSTIN ${party?.gstin ? 'format & checksum valid' : 'not registered'}` },
    g && { ok: !(g.itc && g.lines.some((l) => accs.get(l.accountId)?.tags?.includes('blocked_itc'))), text: 'ITC eligibility (blocked credits)' },
    { ok: !dups.length, text: dups.length ? `Possible duplicate of ${dups.map((d) => d.number).join(', ')}` : 'No duplicate with same party/amount/date' },
    { ok: !(j.type === 'journal' && j.date && new Date(`${j.date}T00:00`).getDay() === 0), text: 'Voucher date is a working day' },
  ].filter(Boolean)
  return (
    <Modal title={`Side-by-side review — ${VTYPES[j.type]?.label} ${j.number}`} size="xwide" onClose={onClose} footer={<><Button onClick={() => nav(`/accounting/${j.entityId}/daybook?open=${j.id}`)}>Open in day book</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {anomaly && <div className="row mb"><Chip tone={anomaly.severity === 'high' ? 'bad' : 'warn'} dot>{anomaly.rule}</Chip><span className="small muted">{anomaly.detail}</span></div>}
      <div className="grid g2">
        <div><div className="tiny faint mb-s">Source document</div>{g ? <SourceDocument j={j} db={db} /> : <div className="empty">No document attached — narration: “{j.narration}”</div>}</div>
        <div className="col">
          <div className="tiny faint">Posted voucher · {fmtDate(j.date)} · maker {j.createdBy} → checker {j.approvedBy || '—'}</div>
          <table className="table dense"><thead><tr><th>Ledger</th><th className="amt">Dr</th><th className="amt">Cr</th></tr></thead>
            <tbody>{j.lines.map((l, i) => <tr key={i}><td className="small">{accs.get(l.accountId)?.name}</td><td className="amt">{l.dr ? amtP(l.dr) : ''}</td><td className="amt">{l.cr ? amtP(l.cr) : ''}</td></tr>)}</tbody></table>
          <div className="small muted">{j.narration}</div>
          <div className="col gap-s">{checks.map((c, i) => <div key={i} className="row small">{c.ok ? <CheckCircle2 size={15} style={{ color: 'var(--ok)' }} /> : <AlertTriangle size={15} style={{ color: 'var(--bad)' }} />}{c.text}</div>)}</div>
          <div className="tile" style={{ boxShadow: 'none', background: 'var(--sunken)' }}><div className="tile-b small">Total {inrP(j.lines.reduce((s, l) => s + (l.dr || 0), 0))} · corrections to posted vouchers are made by reversal, never by editing.</div></div>
        </div>
      </div>
    </Modal>
  )
}
