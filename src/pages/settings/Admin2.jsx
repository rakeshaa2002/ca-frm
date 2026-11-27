// Licence controls and client data deletion (Practice OS 08).
import { useState } from 'react'
import { KeyRound, Trash2, Check, X } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Field, Empty, Modal } from '../../components/ui.jsx'
import { Bar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { fmtDate, fmtDateTime, diffDays } from '../../lib/dates.js'

export function Licence() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const L = db.licence
  const [seats, setSeats] = useState(L?.seats || 0)
  if (!L) return <Empty title="No licence record" />
  const active = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false).length
  const days = diffDays(L.validTill, today)
  return (
    <div className="grid g2">
      <Tile title={<span className="row gap-s"><KeyRound size={15} />{L.plan}</span>}>
        <div className="small">Licensed to <b>{L.licensee}</b> · {L.deployment}</div>
        <div className="small mt-s">Valid {fmtDate(L.validFrom)} → {fmtDate(L.validTill)} <Chip tone={days < 30 ? 'bad' : days < 90 ? 'warn' : 'ok'}>{days} days left</Chip></div>
        <div className="mt"><div className="row sb small"><span>Staff seats</span><b>{active} / {L.seats}</b></div><Bar value={active} max={L.seats} tone={active / L.seats > 0.9 ? 'warn' : 'accent'} /></div>
        <div className="small mt">Support: {L.support}</div>
        {can(user, 'licence.manage') && <div className="row mt"><Field label="Seats"><input className="input num" style={{ width: 100 }} value={seats} onChange={(e) => setSeats(e.target.value)} /></Field><Button onClick={() => run(() => api.practice.updateLicence({ seats: Number(seats) }), 'Licence updated')}>Update seats</Button></div>}
        <p className="tiny faint mt">Client portal users and the website do not consume seats. Source-code ownership and hosting terms follow the signed agreement, not this screen.</p>
      </Tile>
      <Tile title="Modules in this licence">{L.modules.map((m) => <div key={m} className="row small" style={{ padding: '3px 0' }}><Check size={14} style={{ color: 'var(--ok)' }} />{m}</div>)}<p className="tiny faint mt">Optional channels (WhatsApp Business, email relay, biometric devices, payment gateway) are adapters — the platform works without them.</p></Tile>
    </div>
  )
}

export function DeletionRequests() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const reqs = db.deletionRequests || []
  const [open, setOpen] = useState(false); const [f, setF] = useState({ entityId: '', reason: '' })
  const eligible = db.entities.filter((e) => e.status !== 'offboarded' && !db.engagements.some((g) => g.entityId === e.id && g.status === 'active'))
  return (
    <Tile title={<span className="row gap-s"><Trash2 size={15} />Client data deletion</span>} action={can(user, 'data.delete') && <Button size="sm" onClick={() => { setF({ entityId: eligible[0]?.id || '', reason: '' }); setOpen(true) }}>Request deletion</Button>} pad={false}>
      {!reqs.length ? <Empty title="No deletion requests">Clients must have no active engagements. Personal data is erased on approval; financial records stay restricted until the statutory retention period ends.</Empty> : reqs.map((r) => <div key={r.id} className="list-item top"><div className="grow small"><b>{r.entityName}</b> — {r.reason}<div className="tiny faint">requested by {userName(db, r.requestedBy)} · {fmtDateTime(r.requestedAt)} · retain records until {fmtDate(r.retainUntil)}{r.decidedBy ? ` · decided by ${userName(db, r.decidedBy)}` : ''}</div></div>
        <Chip tone={r.status === 'pending' ? 'warn' : r.status === 'rejected' ? 'neutral' : 'ok'}>{r.status.replace(/_/g, ' ')}</Chip>
        {r.status === 'pending' && user.role === 'partner' && r.requestedBy !== user.id && <><Button size="xs" variant="danger" icon={Check} onClick={() => run(() => api.practice.decideDeletion(r.id, true), 'Personal data erased; records restricted')}>Approve</Button><Button size="xs" icon={X} onClick={() => run(() => api.practice.decideDeletion(r.id, false), 'Rejected')}>Reject</Button></>}</div>)}
      {open && <Modal title="Request client data deletion" onClose={() => setOpen(false)} footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="danger" disabled={!f.entityId || !f.reason.trim()} onClick={() => { if (run(() => api.practice.requestDeletion(f.entityId, { reason: f.reason }), 'Request sent — a partner must approve')) setOpen(false) }}>Request</Button></>}>
        {!eligible.length ? <Empty title="No eligible clients">End all engagements for a client first (Client → Engagements).</Empty> : <><Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{eligible.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
          <Field label="Reason / client request reference" className="mt"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field><p className="tiny faint mt">Export the client’s data first if they asked for a copy (Backups & data → Export).</p></>}</Modal>}
    </Tile>
  )
}
