// Reimbursements: money paid personally for office or client expenses. Manager review → finance approval →
// payment. Never part of salary or stipend.
import { useState } from 'react'
import { Plus, Check, Paperclip } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Empty } from '../../components/ui.jsx'
import { CLAIM_CATS, CLAIM_STAGE } from '../../domain/hrlife.js'
import { isFinance } from '../../store/api/hrlife.js'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { saveFile, fileUrl } from '../../lib/chatFiles.js'
import { userName } from '../../state/selectors.js'
import { inr } from '../../lib/format.js'
import { fmtDate, fmtDateTime } from '../../lib/dates.js'
import { ExportButton } from './parts.jsx'

const MAX = 5 * 1024 * 1024

function Receipt({ receipt }) {
  const [missing, setMissing] = useState(false)
  const open = async () => { const url = receipt.fileId ? await fileUrl(receipt.fileId) : null; if (url) window.open(url, '_blank', 'noopener'); else setMissing(true) }
  return <button type="button" className="df-name tiny" onClick={open} title="Open receipt"><Paperclip size={12} /> {receipt.name}{missing && <span className="faint"> — file is not in this browser</span>}</button>
}

function ClaimForm({ claim, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => ({ date: claim?.date || today, category: claim?.category || 'travel', amount: claim?.amount || '', purpose: claim?.purpose || '', entityId: claim?.entityId || '', notes: claim?.notes || '' }))
  const [file, setFile] = useState(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const clients = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id))
  const send = async () => {
    setBusy(true)
    let receipt = null
    try {
      if (file) { const saved = await saveFile(file, file.name); receipt = { fileId: saved.id, name: file.name } }
    } catch { setError('The receipt could not be saved in this browser'); setBusy(false); return }
    const ok = run(() => api.hrlife.submitClaim({ ...f, id: claim?.id, receipt }), 'Claim sent')
    setBusy(false)
    if (ok !== undefined) onClose()
  }
  const pick = (x) => { setError(''); if (x && x.size > MAX) { setError('Keep the receipt under 5 MB'); setFile(null) } else setFile(x || null) }
  return (
    <Modal title={claim ? 'Send claim again' : 'New expense claim'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={send}>Send</Button></>}>
      <div className="form-grid">
        <Field label="Spent on"><input type="date" className="input" max={today} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Category"><select className="select" value={f.category} onChange={(e) => set({ category: e.target.value })}>{Object.entries(CLAIM_CATS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Amount ₹"><input className="input num" inputMode="numeric" value={f.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
        <Field label="Client" hint="if for a client"><select className="select" value={f.entityId} onChange={(e) => set({ entityId: e.target.value })}><option value="">Office</option>{clients.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Business purpose" className="span2"><input className="input" value={f.purpose} onChange={(e) => set({ purpose: e.target.value })} /></Field>
        <Field label="Receipt" hint="PDF or photo" error={error} className="span2"><input type="file" className="input" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => pick(e.target.files?.[0])} />{claim?.receipt && !file && <span className="tiny muted">Keeping {claim.receipt.name}</span>}</Field>
        <Field label="Notes" className="span2"><input className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function ClaimRow({ claim: c, actions }) {
  const { db } = useDb()
  return (
    <div className="list-item top">
      <div className="grow small" style={{ minWidth: 0 }}>
        <b>{userName(db, c.userId)}</b> · {c.purpose}
        <div className="tiny muted">{CLAIM_CATS[c.category]?.label} · {fmtDate(c.date)}{c.entityId ? ` · ${db.entities.find((e) => e.id === c.entityId)?.tradeName}` : ''}</div>
        <Receipt receipt={c.receipt} />
        <div className="tiny faint" title={c.history.map((h) => `${fmtDateTime(h.at)} ${userName(db, h.by)}: ${h.text}`).join('\n')}>{userName(db, c.history.at(-1).by)}: {c.history.at(-1).text}</div>
      </div>
      <b className="num small">{inr(c.amount)}</b>
      <Chip tone={CLAIM_STAGE[c.status].tone} dot>{CLAIM_STAGE[c.status].label}</Chip>
      {actions}
    </div>
  )
}

export default function Claims() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [form, setForm] = useState(null); const [ask, setAsk] = useState(null); const [pay, setPay] = useState(null)
  const finance = isFinance(user)
  const all = db.claims || []
  const mine = all.filter((c) => c.userId === user.id)
  const managerOf = (c) => db.users.find((u) => u.id === c.userId)?.managerId === user.id || can(user, 'settings.manage')
  const queue = all.filter((c) => c.userId !== user.id && ((c.status === 'submitted' && managerOf(c)) || (finance && (c.status === 'reviewed' || c.status === 'approved'))))
  const others = finance ? all.filter((c) => c.userId !== user.id && !queue.includes(c)) : []
  const decide = (c, decision, note) => run(() => api.hrlife.decideClaim(c.id, decision, note), decision === 'approve' ? 'Approved' : decision === 'return' ? 'Returned' : 'Rejected')
  return (
    <div className="col gap-l">
      <div className="row wrap gap-s"><span className="small muted grow">Claim what you paid yourself for office or client work. Your manager reviews it, then finance approves and pays.</span>
        {finance && <ExportButton name="reimbursement-claims" data={{ head: ['Claimant', 'Date', 'Category', 'Client', 'Purpose', 'Amount', 'Status', 'Paid on', 'Reference'], rows: all.map((c) => [userName(db, c.userId), c.date, CLAIM_CATS[c.category]?.label, db.entities.find((e) => e.id === c.entityId)?.tradeName || '', c.purpose, c.amount, CLAIM_STAGE[c.status].label, c.paidOn || '', c.ref || '']) }} />}
        <Button variant="primary" icon={Plus} onClick={() => setForm({ claim: null })}>New claim</Button></div>
      {queue.length > 0 && <Tile title={`Waiting for you (${queue.length})`} pad={false}>{queue.map((c) => <ClaimRow key={c.id} claim={c} actions={c.status === 'approved'
        ? <Button size="xs" variant="primary" onClick={() => setPay({ id: c.id, date: today, reference: '', amount: c.amount })}>Record payment</Button>
        : <span className="row gap-s"><Button size="xs" variant="primary" icon={Check} onClick={() => decide(c, 'approve')}>{c.status === 'submitted' ? 'Send to finance' : 'Approve'}</Button><Button size="xs" onClick={() => setAsk({ c, decision: 'return', note: '' })}>Return</Button><Button size="xs" onClick={() => setAsk({ c, decision: 'reject', note: '' })}>Reject</Button></span>} />)}</Tile>}
      <Tile title={`My claims (${mine.length})`} pad={false}>{!mine.length ? <Empty title="No claims yet" /> : mine.map((c) => <ClaimRow key={c.id} claim={c} actions={c.status === 'returned' ? <Button size="xs" onClick={() => setForm({ claim: c })}>Correct and resend</Button> : null} />)}</Tile>
      {others.length > 0 && <Tile title="Other claims" pad={false}>{others.map((c) => <ClaimRow key={c.id} claim={c} />)}</Tile>}
      {form && <ClaimForm claim={form.claim} onClose={() => setForm(null)} />}
      {ask && <Modal title={`${ask.decision === 'return' ? 'Return' : 'Reject'} claim`} onClose={() => setAsk(null)} footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button variant="primary" disabled={!ask.note.trim()} onClick={() => { if (decide(ask.c, ask.decision, ask.note) !== undefined) setAsk(null) }}>Confirm</Button></>}>
        <Field label="Reason"><input className="input" autoFocus value={ask.note} onChange={(e) => setAsk({ ...ask, note: e.target.value })} /></Field></Modal>}
      {pay && <Modal title={`Pay ${inr(pay.amount)}`} onClose={() => setPay(null)} footer={<><Button onClick={() => setPay(null)}>Cancel</Button><Button variant="primary" disabled={!pay.reference.trim()} onClick={() => { if (run(() => api.hrlife.payClaim(pay.id, pay), 'Payment recorded')) setPay(null) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Paid on"><input type="date" className="input" max={today} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field><Field label="Payment reference"><input className="input" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field></div></Modal>}
    </div>
  )
}
