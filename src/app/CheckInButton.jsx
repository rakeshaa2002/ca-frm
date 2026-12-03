// Check in / check out from anywhere: the header button, and the same panel on "My day".
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LogIn, LogOut, Building2, House, Briefcase, LocateFixed, CircleCheck, CheckCircle2, User } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToast, useToday } from '../store/hooks.js'
import { Button, Chip, Field } from '../components/ui.jsx'
import { can, visibleEntityIds } from '../domain/rbac.js'
import { WORK_MODES, requestFor, placeLabel, hoursBetween, fmtDuration } from '../domain/hrms.js'
import { userName } from '../state/selectors.js'
import { fmtTime, fmtShort } from '../lib/dates.js'
import '../styles/hrms.css'

export const MODE_ICON = { office: Building2, wfh: House, client: Briefcase }

// re-render every 30 s while someone is checked in, so the worked time stays current
function useTick(active) {
  const [, set] = useState(0)
  useEffect(() => { if (!active) return undefined; const t = setInterval(() => set((n) => n + 1), 30000); return () => clearInterval(t) }, [active])
}

export function useMyDay() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday()
  const rec = db.attendance.find((a) => a.userId === user.id && a.date === today)
  const leave = db.leaves.find((l) => l.userId === user.id && l.status === 'approved' && today >= l.from && today <= l.to)
  useTick(!!rec?.in && !rec.out)
  return { db, user, today, rec, leave, worked: rec?.in ? hoursBetween(rec.in, rec.out || Date.now()) : 0 }
}

export const ApprovalChip = ({ status }) => (status ? <Chip tone={status === 'approved' ? 'ok' : status === 'rejected' ? 'bad' : 'warn'}>{status === 'pending' ? 'Awaiting approval' : status}</Chip> : null)

export const ModePicker = ({ value, onChange, modes = Object.keys(WORK_MODES) }) => (
  <div className="ci-modes" role="radiogroup" aria-label="Where are you working from" style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
    {modes.map((m) => { const Icon = MODE_ICON[m]; return <button type="button" key={m} role="radio" aria-checked={value === m} className={`ci-mode ${value === m ? 'on' : ''}`} onClick={() => onChange(m)}><Icon size={18} />{WORK_MODES[m].label}</button> })}
  </div>
)

// client picker with a free-text fallback for a place that is not in the client list
export function ClientPlace({ db, user, clientId, place, onClient, onPlace }) {
  const clients = useMemo(() => { const ids = visibleEntityIds(db, user); return db.entities.filter((e) => ids.has(e.id) && e.status !== 'former').sort((a, b) => a.tradeName.localeCompare(b.tradeName)) }, [db, user])
  return (
    <>
      <Field label="Client"><select className="select" value={clientId} onChange={(e) => onClient(e.target.value)}><option value="">{clients.length ? 'Choose client, or type below' : 'Type the place below'}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.tradeName}</option>)}</select></Field>
      {!clientId && <Field label="Place"><input className="input" value={place} onChange={(e) => onPlace(e.target.value)} placeholder="e.g. Peenya factory, bank branch" /></Field>}
    </>
  )
}

function CheckInForm({ onDone, modes = Object.keys(WORK_MODES), initialMode, allowSwitch = false, onCancel }) {
  const { db, user, today, rec } = useMyDay()
  const api = useApi(); const run = useRun(); const toast = useToast()
  const planned = ['wfh', 'client'].map((m) => requestFor(db, user.id, m, today, { status: ['approved', 'pending'] })).find(Boolean)
  const [mode, setMode] = useState(initialMode || planned?.mode || modes[0] || 'office')
  const [clientId, setClient] = useState(planned?.clientId || '')
  const [place, setPlace] = useState(planned?.place || '')
  const [note, setNote] = useState('')
  const [coords, setCoords] = useState(null)
  const [locating, setLocating] = useState(false)
  const scope = { clientId: mode === 'client' ? clientId : '' }
  const approved = mode === 'office' ? null : requestFor(db, user.id, mode, today, scope)
  const waiting = mode === 'office' || approved ? null : requestFor(db, user.id, mode, today, { ...scope, status: ['pending'] })
  const needsRequest = mode !== 'office' && !approved && !waiting
  const needsReason = needsRequest && user.role !== 'partner'
  const missing = (mode === 'client' && !clientId && !place.trim()) || (needsReason && note.trim().length < 3)
  const locate = () => {
    if (!navigator.geolocation) { toast('Location is not available in this browser', 'bad'); return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => { setCoords({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating(false) },
      () => { setLocating(false); toast('Could not get your location — you can still check in', 'bad') },
      { timeout: 8000 })
  }
  const submit = () => {
    const fn = allowSwitch && rec?.in ? api.people.switchWorkMode : api.people.checkIn
    const r = run(() => fn({ mode, clientId: mode === 'client' ? clientId : '', place: mode === 'client' && !clientId ? place : '', note, coords }), (s) => `Checked in — ${WORK_MODES[mode].label} (${s})`)
    if (r !== undefined) onDone?.()
  }
  return (
    <div className="ci">
      <ModePicker value={mode} onChange={setMode} modes={modes} />
      {mode === 'client' && <ClientPlace db={db} user={user} clientId={clientId} place={place} onClient={setClient} onPlace={setPlace} />}
      {approved && <div className="small"><Chip tone="ok" dot>Already approved</Chip> {approved.reason}</div>}
      {waiting && <div className="small"><Chip tone="warn" dot>Request waiting for approval</Chip></div>}
      {needsRequest && <Field label={mode === 'wfh' ? 'Reason' : 'Purpose of visit'} hint={needsReason ? '' : 'optional'}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !missing && submit()} placeholder={mode === 'wfh' ? 'e.g. Focused work on notice reply' : 'e.g. Stock verification'} /></Field>}
      {needsReason && <div className="tiny muted">{userName(db, user.managerId || 'u_anitha')} will be asked to approve this.</div>}
      {mode !== 'office' && (coords ? <Chip tone="ok" dot>Location added</Chip> : <Button size="xs" icon={LocateFixed} disabled={locating} onClick={locate}>{locating ? 'Locating…' : 'Add my location (optional)'}</Button>)}
      <div className="row gap-s" style={{ width: '100%' }}>
        {onCancel && <Button size="sm" onClick={onCancel}>Back</Button>}
        <Button size="sm" variant="primary" className={onCancel ? 'grow' : ''} style={onCancel ? { justifyContent: 'center' } : undefined} icon={LogIn} disabled={missing} onClick={submit}>Check In</Button>
      </div>
    </div>
  )
}

export function CheckInPanel({ onDone }) {
  const { db, rec, leave, worked } = useMyDay()
  const api = useApi(); const run = useRun()
  if (leave) return <div className="ci"><Chip tone="info" dot>On approved leave today</Chip><div className="small muted">{leave.type} · until {fmtShort(leave.to)}</div></div>
  if (!rec?.in) return <CheckInForm onDone={onDone} />
  const mode = rec.mode || 'office'; const Icon = MODE_ICON[mode]
  return (
    <div className="ci">
      <div className="row" style={{ alignItems: 'baseline', gap: 8 }}><span className="big-num">{fmtDuration(worked)}</span><span className="small muted">{rec.out ? 'worked today' : 'so far today'}</span></div>
      <div className="small">In {fmtTime(rec.in)}{rec.out ? ` · Out ${fmtTime(rec.out)}` : ''}{rec.status === 'late' ? ' · late' : ''}</div>
      <div className="row wrap gap-s"><Chip tone={WORK_MODES[mode].tone}><Icon size={12} />{placeLabel(db, rec)}</Chip><ApprovalChip status={rec.approval} />{rec.location && <Chip>Location added</Chip>}</div>
      {rec.out ? <div className="small row gap-s"><CircleCheck size={15} style={{ color: 'var(--ok)' }} />Done for today</div> : <Button size="sm" variant="primary" icon={LogOut} onClick={() => run(() => api.people.checkOut(), 'Checked out')}>Check out</Button>}
    </div>
  )
}

export default function CheckInButton() {
  const { user, rec, leave, worked } = useMyDay()
  const api = useApi(); const run = useRun()
  const [open, setOpen] = useState(false)
  const [remote, setRemote] = useState(false)
  const ref = useRef(null)
  const loc = useLocation()
  useEffect(() => { setOpen(false); setRemote(false) }, [loc.pathname])
  useEffect(() => {
    if (!open) return undefined
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) { setOpen(false); setRemote(false) } }
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); setRemote(false) } }
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key) }
  }, [open])
  if (!can(user, 'attendance.self')) return null
  const working = !!rec?.in && !rec.out
  const Icon = leave ? House : working ? MODE_ICON[rec.mode || 'office'] : rec?.out ? CircleCheck : LogIn
  const label = leave ? 'On leave' : 'Check In'
  const title = leave ? 'On approved leave today' : working ? `Checked in at ${fmtTime(rec.in)} (${fmtDuration(worked)})` : rec?.out ? `Checked out (${fmtDuration(worked)})` : 'Check in for today'
  const checkInOffice = () => {
    const fn = rec?.in ? api.people.switchWorkMode : api.people.checkIn
    if (run(() => fn({ mode: 'office' }), 'Checked in — At the office') !== undefined) { setOpen(false); setRemote(false) }
  }
  return (
    <div className="ci-wrap" ref={ref}>
      <button type="button" className={`btn sm ci-btn ${working ? 'is-live' : ''}`} title={title} aria-label={`${title}. ${label}`} aria-expanded={open} disabled={!!leave} onClick={() => { setOpen((o) => !o); setRemote(false) }}>
        {working ? <i className="ci-live" /> : leave ? <Icon size={14} /> : null}<span className="ci-label">{label}</span>
      </button>
      {open && (
        <div className={`popover ci-pop ${remote ? 'wide' : ''}`} role="dialog" aria-label="Where are you working from?">
          <div className="ci-head">WHERE ARE YOU WORKING FROM?</div>
          {!remote ? (
            <div className="col" style={{ gap: 2 }}>
              <button type="button" className="list-item click ci-opt" onClick={checkInOffice}>
                <CheckCircle2 size={16} className="faint" />
                <span className="grow">At the office</span>
                {working && rec.mode === 'office' && <Chip tone="ok" dot>Active</Chip>}
              </button>
              <button type="button" className="list-item click ci-opt" onClick={() => setRemote(true)}>
                <User size={16} className="faint" />
                <span className="grow">Client place / Remote</span>
                {working && rec.mode !== 'office' && <Chip tone="info" dot>{WORK_MODES[rec.mode]?.short}</Chip>}
              </button>
            </div>
          ) : (
            <CheckInForm modes={['client', 'wfh']} initialMode="client" allowSwitch onCancel={() => setRemote(false)} onDone={() => { setOpen(false); setRemote(false) }} />
          )}
          {rec?.in && (
            <>
              <div className="divider" style={{ margin: '8px 0' }} />
              <div className="row sb gap-s" style={{ padding: '2px 6px' }}>
                <span className="tiny muted">In {fmtTime(rec.in)}{rec.out ? ` · Out ${fmtTime(rec.out)}` : ''} · {fmtDuration(worked)}</span>
                {!rec.out && <Button size="xs" icon={LogOut} onClick={() => { if (run(() => api.people.checkOut(), 'Checked out') !== undefined) setOpen(false) }}>Check out</Button>}
              </div>
            </>
          )}
          <div className="divider" style={{ margin: '8px 0' }} />
          <Link className="link tiny" style={{ padding: '0 6px' }} to="/people" onClick={() => { setOpen(false); setRemote(false) }}>My day, leave and requests →</Link>
        </div>
      )}
    </div>
  )
}
