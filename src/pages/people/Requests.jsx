// One place for every request: leave, work from home, client visit and attendance fix — and one approvals list.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, X, Send } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Field, Empty, Avatar, Confirm, Seg } from '../../components/ui.jsx'
import { ClientPlace } from '../../app/CheckInButton.jsx'
import { can } from '../../domain/rbac.js'
import { WORK_MODES, placeLabel } from '../../domain/hrms.js'
import { isOpen } from '../../domain/tasks.js'
import { userName } from '../../state/selectors.js'
import { fmtShort, addDays, diffDays, isSunday } from '../../lib/dates.js'

const LEAVE_TYPES = ['Casual leave', 'Earned leave', 'Sick leave', 'Exam leave (articles)', 'Unpaid leave']
const range = (from, to) => (from === to ? fmtShort(from) : `${fmtShort(from)} → ${fmtShort(to)}`)
export const StatusChip = ({ status }) => <Chip tone={status === 'approved' ? 'ok' : status === 'rejected' ? 'bad' : 'warn'}>{status}</Chip>

// leave, work requests and attendance fixes in one common shape
function allRequests(db) {
  return [
    ...db.leaves.map((l) => ({ ...l, kind: 'leave', when: `${range(l.from, l.to)} · ${l.days} d`, detail: l.reason })),
    ...(db.workRequests || []).map((r) => ({ ...r, kind: 'work', type: WORK_MODES[r.mode].label, when: `${range(r.from, r.to)} · ${r.days} d`, detail: [r.mode === 'client' ? placeLabel(db, r) : '', r.reason].filter(Boolean).join(' — ') })),
    ...db.attendanceCorrections.map((c) => ({ ...c, kind: 'fix', type: 'Attendance fix', when: `${fmtShort(c.date)} · ${c.field === 'in' ? 'check-in' : 'check-out'} ${c.requested}`, detail: c.reason })),
  ].sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0))
}
export const myRequests = (db, userId) => allRequests(db).filter((r) => r.userId === userId)
export const requestsToApprove = (db, user) => (can(user, 'leave.approve')
  ? allRequests(db).filter((r) => r.status === 'pending' && r.userId !== user.id && (user.role === 'partner' || user.role === 'hr' || db.users.find((u) => u.id === r.userId)?.managerId === user.id))
  : [])

const KINDS = [['leave', 'Leave'], ['wfh', 'Work from home'], ['client', 'Client visit'], ['fix', 'Fix attendance']]

function NewRequest() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const kind = KINDS.some(([k]) => k === sp.get('new')) ? sp.get('new') : 'leave'
  const start = isSunday(addDays(today, 1)) ? addDays(today, 2) : addDays(today, 1) // next working day
  const [f, setF] = useState({ type: LEAVE_TYPES[0], from: start, to: start, reason: '', clientId: '', place: '', date: addDays(today, -1), field: 'out', time: '18:30' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const ready = f.reason.trim() && (kind !== 'client' || f.clientId || f.place.trim())
  const days = f.from && f.to && f.to >= f.from ? diffDays(f.to, f.from) + 1 : 0
  const send = () => {
    const r = kind === 'leave' ? run(() => api.people.requestLeave({ type: f.type, from: f.from, to: f.to, reason: f.reason }), 'Leave requested — your manager and HR are notified')
      : kind === 'fix' ? run(() => api.people.requestCorrection({ date: f.date, field: f.field, time: f.time, reason: f.reason }), 'Sent to your manager for approval')
        : run(() => api.people.requestWork({ mode: kind, from: f.from, to: f.to, clientId: kind === 'client' ? f.clientId : '', place: kind === 'client' && !f.clientId ? f.place : '', reason: f.reason }), user.role === 'partner' ? 'Recorded' : 'Sent to your manager for approval')
    if (r !== undefined) set({ reason: '' })
  }
  return (
    <Tile title="New request">
      <div className="x-scroll mb"><Seg value={kind} onChange={(v) => setSp({ new: v }, { replace: true })} options={KINDS} /></div>
      {kind === 'leave' && user.leaveBalance && <div className="row wrap gap-s mb">{Object.entries(user.leaveBalance).map(([k, v]) => <Chip key={k} tone="accent">{v} {k} left</Chip>)}</div>}
      <div className="form-grid">
        {kind === 'fix' ? (
          <>
            <Field label="Date"><input type="date" className="input" max={today} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            <Field label="Which punch"><select className="select" value={f.field} onChange={(e) => set({ field: e.target.value })}><option value="in">Check-in</option><option value="out">Check-out</option></select></Field>
            <Field label="Correct time"><input type="time" className="input" value={f.time} onChange={(e) => set({ time: e.target.value })} /></Field>
          </>
        ) : (
          <>
            {kind === 'leave' && <Field label="Leave type"><select className="select" value={f.type} onChange={(e) => set({ type: e.target.value })}>{LEAVE_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>}
            {kind === 'client' && <ClientPlace db={db} user={user} clientId={f.clientId} place={f.place} onClient={(v) => set({ clientId: v })} onPlace={(v) => set({ place: v })} />}
            <Field label="From"><input type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></Field>
            <Field label="To"><input type="date" className="input" min={f.from} value={f.to} onChange={(e) => set({ to: e.target.value })} /></Field>
          </>
        )}
        <Field label={kind === 'client' ? 'Purpose of visit' : 'Reason'}><input className="input" value={f.reason} onChange={(e) => set({ reason: e.target.value })} placeholder={{ leave: 'e.g. Family function', wfh: 'e.g. Focused work on notice reply', client: 'e.g. Interim audit fieldwork', fix: 'e.g. Forgot to check out' }[kind]} /></Field>
      </div>
      <Button variant="primary" className="mt" icon={Send} disabled={!ready} onClick={send}>{kind === 'fix' ? 'Send fix request' : `Request ${days} day(s)`}</Button>
    </Tile>
  )
}

export default function Requests() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [rej, setRej] = useState(null)
  const [back, setBack] = useState(null)
  const queue = requestsToApprove(db, user)
  const mine = myRequests(db, user.id)
  const away = [
    ...db.leaves.filter((l) => l.status === 'approved' && l.to >= today).map((l) => ({ ...l, label: 'Leave', tone: 'warn' })),
    ...(db.workRequests || []).filter((r) => r.status === 'approved' && r.to >= today).map((r) => ({ ...r, label: r.mode === 'client' ? placeLabel(db, r) : 'Home', tone: WORK_MODES[r.mode].tone })),
  ].sort((a, b) => a.from.localeCompare(b.from))
  const clash = (r) => db.tasks.filter((t) => t.assigneeId === r.userId && isOpen(t) && t.dueDate >= r.from && t.dueDate <= addDays(r.to, 1)).map((t) => t.title).slice(0, 3)
  const decide = (r, ok, note = '') => run(() => (r.kind === 'leave' ? api.people.decideLeave(r.id, ok, note) : r.kind === 'work' ? api.people.decideWork(r.id, ok, note) : api.people.decideCorrection(r.id, ok)), ok ? 'Approved' : 'Rejected')
  return (
    <div className="col gap-l">
      {queue.length > 0 && (
        <Tile title={`Waiting for your approval (${queue.length})`}>{queue.map((r) => {
          const deadlines = r.kind === 'leave' ? clash(r) : []
          return (
            <div key={r.id} className="list-item top"><Avatar name={userName(db, r.userId)} size={26} />
              <div className="grow small"><b>{userName(db, r.userId)}</b> — {r.type}, {r.when}<div className="tiny muted">{r.detail}</div>{deadlines.length > 0 && <div className="tiny" style={{ color: 'var(--warn)' }}>Deadlines in this window: {deadlines.join(' · ')} — reassign before approving</div>}</div>
              <Button size="sm" variant="primary" icon={Check} onClick={() => decide(r, true)}>Approve</Button>
              <Button size="sm" onClick={() => setBack(r)}>Return</Button>
              <Button size="sm" icon={X} onClick={() => (r.kind === 'fix' ? decide(r, false) : setRej(r))}>Reject</Button>
            </div>
          )
        })}</Tile>
      )}
      <div className="grid g2">
        <NewRequest />
        <Tile title="Away from office">{away.length ? away.map((r) => <div key={r.id} className="list-item small"><Avatar name={userName(db, r.userId)} size={22} /><span className="grow"><b>{userName(db, r.userId)}</b></span><Chip tone={r.tone}>{r.label}</Chip><span className="tiny muted">{r.from <= today ? 'Today' : ''} {range(r.from, r.to)}</span></div>) : <Empty title="Everyone is in the office" />}</Tile>
      </div>
      <Tile title="My requests" pad={false}>{mine.length ? <div className="table-wrap"><table className="table dense"><thead><tr><th>Request</th><th>When</th><th>Details</th><th>Status</th><th>Decided by</th></tr></thead><tbody>{mine.map((r) => <tr key={r.id}><td className="small nowrap">{r.type}</td><td className="small nowrap">{r.when}</td><td className="small muted">{r.detail}</td><td><StatusChip status={r.status} /></td><td className="small">{r.decidedBy ? userName(db, r.decidedBy) : '—'}{r.note && r.kind !== 'fix' ? ` · ${r.note}` : ''}</td></tr>)}</tbody></table></div> : <Empty title="No requests yet" />}</Tile>
      {back && <Confirm title={`Return ${back.type.toLowerCase()} to ${userName(db, back.userId)}?`} body="Say what to change — they can send a new request." input={{ label: 'Note', required: true }} confirmLabel="Return" onClose={() => setBack(null)} onConfirm={(note) => { run(() => api.hrlife.returnRequest(back.kind, back.id, note), 'Returned'); setBack(null) }} />}
      {rej && <Confirm title={`Reject ${rej.type.toLowerCase()} for ${userName(db, rej.userId)}?`} body="Add a short note — the employee sees it." input={{ label: 'Reason', placeholder: 'e.g. Needed in office for the filing' }} confirmLabel="Reject" tone="danger" onClose={() => setRej(null)} onConfirm={(note) => { decide(rej, false, note || ''); setRej(null) }} />}
    </div>
  )
}
