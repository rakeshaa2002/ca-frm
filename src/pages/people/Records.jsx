// People records: a person's profile (employee or article), recruitment and joining, and exits with
// full-and-final. "My profile" is the same record seen by its owner, with HR requests and policies.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Search, Eye, Check } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Drawer, Field, Empty, Avatar, Seg } from '../../components/ui.jsx'
import { can, ROLES, STAFF_ROLES } from '../../domain/rbac.js'
import * as H from '../../domain/hrlife.js'
import { isFinance, isHr } from '../../store/api/hrlife.js'
import { isOpen } from '../../domain/tasks.js'
import { empDocState, EMPLOYEE_DOC_TYPES, EMPLOYEE_DOC_TYPE_LABELS } from '../../domain/hrms.js'
import { userName } from '../../state/selectors.js'
import { inr, maskAcc, hrs, cap } from '../../lib/format.js'
import { fmtDate, addDays } from '../../lib/dates.js'
import { Table, Lines } from './parts.jsx'

const PROFILE = [['phone', 'Mobile'], ['personalEmail', 'Personal email'], ['address', 'Address'], ['emergencyName', 'Emergency contact'], ['emergencyPhone', 'Emergency number']]
const HR_ONLY = [['probationEnds', 'Probation ends', 'date'], ['confirmedOn', 'Confirmed on', 'date'], ['pan', 'PAN'], ['bankAccount', 'Bank account'], ['ifsc', 'IFSC'], ['uan', 'UAN']]
const SECRET = ['pan', 'bankAccount', 'uan']
const mask = (k, v) => (!v ? '—' : k === 'bankAccount' ? maskAcc(v) : `•••• ${v.slice(-3)}`)

function Secret({ userId, field, value }) {
  const api = useApi(); const run = useRun(); const [shown, setShown] = useState(null)
  return <span className="row gap-s">{shown ?? mask(field, value)}{value && shown == null && <button type="button" className="icon-btn sm" aria-label={`Show ${field}`} onClick={() => { const v = run(() => api.hrlife.revealField(userId, field)); if (v !== undefined) setShown(v) }}><Eye size={13} /></button>}</span>
}

function EditProfile({ userId, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const current = db.hrProfiles?.[userId] || {}
  const fields = isHr(user) ? [...PROFILE, ...HR_ONLY] : PROFILE
  // bank and tax numbers stay blank: what is typed replaces them, nothing is read back
  const [f, setF] = useState(() => Object.fromEntries(fields.map(([k]) => [k, SECRET.includes(k) ? '' : current[k] || ''])))
  const save = () => {
    const patch = Object.fromEntries(Object.entries(f).filter(([k, v]) => (SECRET.includes(k) ? v.trim() : v !== (current[k] || ''))))
    if (!Object.keys(patch).length || run(() => api.hrlife.saveProfile(userId, patch), 'Saved')) onClose()
  }
  return (
    <Modal title={`Edit details — ${userName(db, userId)}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="form-grid">{fields.map(([k, label, type]) => <Field key={k} label={label} hint={SECRET.includes(k) && current[k] ? 'blank keeps it' : undefined}><input type={type || 'text'} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>
    </Modal>
  )
}

function Articleship({ userId, article: a }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [text, setText] = useState(''); const [edit, setEdit] = useState(null)
  const person = db.users.find((u) => u.id === userId)
  const signs = isHr(user) || user.id === a.principalId || user.id === person.managerId
  const hours = db.timesheets.filter((t) => t.userId === userId && t.date >= addDays(today, -90)).reduce((s, t) => s + t.hours, 0)
  const exam = db.leaves.filter((l) => l.userId === userId && /exam/i.test(l.type) && l.status === 'approved').reduce((s, l) => s + l.days, 0)
  const add = (milestone) => { if (run(() => api.hrlife.addTraining(userId, { text, milestone }), 'Added')) setText('') }
  return (
    <Tile title="Articleship" action={isHr(user) && <Button size="xs" onClick={() => setEdit({ principalId: a.principalId, regNo: a.regNo, start: a.start, expectedEnd: a.expectedEnd })}>Edit</Button>}>
      <Lines lines={[['Principal', userName(db, a.principalId)], ['Registration', a.regNo || 'not recorded'], ['Started', fmtDate(a.start)], ['Expected completion', fmtDate(a.expectedEnd)], ['Work diary, last 90 days', hrs(hours)], ['Exam leave taken', `${exam} days`], ...a.exams.map((x) => [x.name, fmtDate(x.date)])]} />
      <div className="divider" />
      <b className="small">Training milestones</b>
      {a.milestones.map((m, i) => <label key={`${m.text}${i}`} className="row small gap-s" style={{ padding: '3px 0' }}><input type="checkbox" checked={m.done} disabled={!signs} onChange={(e) => run(() => api.hrlife.tickMilestone(userId, i, e.target.checked), 'Updated')} /><span className="grow">{m.text}</span><span className="tiny faint">{m.done ? fmtDate(m.date) : ''}</span></label>)}
      {a.log.length > 0 && <><div className="divider" /><b className="small">Reviews</b>{a.log.map((l, i) => <div key={i} className="small" style={{ padding: '3px 0' }}>{l.text}<div className="tiny faint">{fmtDate(l.date)} · {userName(db, l.by)}</div></div>)}</>}
      {signs && <div className="row wrap gap-s mt"><input className="input grow" aria-label="Review or milestone" placeholder="Review note or new milestone" value={text} onChange={(e) => setText(e.target.value)} /><Button size="sm" disabled={!text.trim()} onClick={() => add(false)}>Add review</Button><Button size="sm" disabled={!text.trim()} onClick={() => add(true)}>Add milestone</Button></div>}
      {edit && <Modal title="Articleship record" onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.hrlife.saveArticle(userId, edit), 'Saved')) setEdit(null) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Principal"><select className="select" value={edit.principalId} onChange={(e) => setEdit({ ...edit, principalId: e.target.value })}>{H.activeStaff(db).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field><Field label="Registration no."><input className="input" value={edit.regNo} onChange={(e) => setEdit({ ...edit, regNo: e.target.value })} /></Field><Field label="Start"><input type="date" className="input" value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} /></Field><Field label="Expected completion"><input type="date" className="input" value={edit.expectedEnd} onChange={(e) => setEdit({ ...edit, expectedEnd: e.target.value })} /></Field></div></Modal>}
    </Tile>
  )
}

function Documents({ userId }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [add, setAdd] = useState(null)
  const record = (db.employees || []).find((e) => e.userId === userId)
  const docs = (db.employeeDocs || []).filter((d) => d.employeeId === record?.id)
  return (
    <Tile title="Documents" action={record && isHr(user) && <Button size="xs" icon={Plus} onClick={() => setAdd({ type: EMPLOYEE_DOC_TYPES[0][0], title: '', expiryOn: '' })}>Add</Button>}>
      {!record && <div className="small muted">No employee record yet.{isHr(user) && <> <Button size="xs" onClick={() => { const u = db.users.find((x) => x.id === userId); run(() => api.people.addEmployee({ userId, designation: u.title, department: u.team, managerId: u.managerId, employedOn: u.joinedOn, employment: 'permanent' }), 'Record created') }}>Create record</Button></>}</div>}
      {record && !docs.length && <div className="small muted">No documents on file</div>}
      {docs.map((d) => { const s = empDocState(d, today); return <div key={d.id} className="row sb small gap-s" style={{ padding: '3px 0' }}><span className="grow">{d.title || EMPLOYEE_DOC_TYPE_LABELS[d.type]}<span className="tiny faint"> · {EMPLOYEE_DOC_TYPE_LABELS[d.type]}</span></span><Chip tone={s.state === 'current' ? 'ok' : s.state === 'expired' ? 'bad' : 'neutral'}>{s.label}</Chip></div> })}
      {add && <Modal title="Add document record" onClose={() => setAdd(null)} footer={<><Button onClick={() => setAdd(null)}>Cancel</Button><Button variant="primary" disabled={!add.title.trim()} onClick={() => { if (run(() => api.people.addEmployeeDoc({ employeeId: record.id, ...add }), 'Added')) setAdd(null) }}>Add</Button></>}>
        <div className="form-grid"><Field label="Type"><select className="select" value={add.type} onChange={(e) => setAdd({ ...add, type: e.target.value })}>{EMPLOYEE_DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field><Field label="Title"><input className="input" value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} /></Field><Field label="Expires on"><input type="date" className="input" value={add.expiryOn} onChange={(e) => setAdd({ ...add, expiryOn: e.target.value })} /></Field></div></Modal>}
    </Tile>
  )
}

export function Profile({ userId }) {
  const { db } = useDb(); const { user } = useSession()
  const [edit, setEdit] = useState(false)
  const u = db.users.find((x) => x.id === userId)
  const p = db.hrProfiles?.[userId] || {}
  const record = (db.employees || []).find((e) => e.userId === userId)
  const article = H.articleOf(db, userId)
  const own = user.id === userId
  const sensitive = own || isHr(user) || can(user, 'payroll.manage')
  const assets = (db.staffAssets || []).filter((a) => a.assignedTo === userId)
  const ratings = (db.performance || []).filter((x) => x.employeeId === record?.id)
  const balance = u.leaveBalance
  return (
    <div className="col gap-l">
      <Tile title="Details" action={(own || isHr(user)) && <Button size="xs" onClick={() => setEdit(true)}>Edit</Button>}>
        <Lines lines={[['Role', record?.designation || u.title], ['Department', record?.department || u.team], ['Reports to', u.managerId ? userName(db, u.managerId) : '—'], ['Joined', fmtDate(record?.employedOn || u.joinedOn)], ['Status', article ? 'Article' : cap(record?.employment || 'permanent')], ['Work email', u.email], ...PROFILE.map(([k, l]) => [l, sensitive || k.startsWith('emergency') ? p[k] || (k === 'phone' ? u.phone : '—') : '—'])]} />
        {sensitive && <><div className="divider" /><Lines lines={HR_ONLY.map(([k, l, type]) => [l, SECRET.includes(k) ? <Secret key={k} userId={userId} field={k} value={p[k]} /> : type === 'date' ? fmtDate(p[k]) : p[k] || '—'])} /></>}
      </Tile>
      {article && <Articleship userId={userId} article={article} />}
      {sensitive && <Documents userId={userId} />}
      <Tile title="Leave, assets and performance">
        <Lines lines={[['Leave left', balance ? Object.entries(balance).map(([k, v]) => `${v} ${k}`).join(' · ') : '—'], ['Assets issued', assets.map((a) => a.tag).join(', ') || 'None'], ...(sensitive ? ratings.slice(0, 3).map((r) => [`Performance ${r.period}`, `${r.productivity}/10${r.rating ? ` · rated ${r.rating}` : ''}`]) : [])]} />
      </Tile>
      {sensitive && (db.salaryRevisions || []).some((r) => r.userId === userId && r.status === 'approved') && <Tile title="Pay history" pad={false}><Table head={['From', 'Was', 'Now', 'Reason']} rows={db.salaryRevisions.filter((r) => r.userId === userId && r.status === 'approved').map((r) => [fmtDate(r.from), r.previous ? inr(r.previous) : '', inr(r.amount), r.reason])} /></Tile>}
      {edit && <EditProfile userId={userId} onClose={() => setEdit(false)} />}
    </div>
  )
}

/* ---------- my profile: record, HR requests, policies, resignation ---------- */
export function MyProfile() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [req, setReq] = useState({ kind: 'Salary certificate', note: '' }); const [resign, setResign] = useState(null)
  const mine = (db.hrRequests || []).filter((r) => r.userId === user.id)
  const policies = (db.knowledge || []).filter((k) => k.category === 'Policy')
  const ack = db.hrProfiles?.[user.id]?.policyAck || {}
  const exit = (db.exits || []).find((x) => x.userId === user.id && x.status !== 'closed')
  return (
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <Profile userId={user.id} />
      <div className="col gap-l">
        <Tile title="Ask HR">
          <div className="form-grid"><Field label="Need"><select className="select" value={req.kind} onChange={(e) => setReq({ ...req, kind: e.target.value })}>{['Salary certificate', 'Experience letter', 'Address proof letter', 'Other'].map((k) => <option key={k}>{k}</option>)}</select></Field><Field label="Details"><input className="input" value={req.note} onChange={(e) => setReq({ ...req, note: e.target.value })} /></Field></div>
          <Button className="mt" size="sm" variant="primary" disabled={!req.note.trim()} onClick={() => { if (run(() => api.hrlife.askHr(req), 'Sent to HR')) setReq({ ...req, note: '' }) }}>Send</Button>
          {mine.map((r) => <div key={r.id} className="list-item small"><span className="grow"><b>{r.kind}</b> — {r.note}{r.reply && <div className="tiny muted">HR: {r.reply}</div>}</span><Chip tone={r.status === 'done' ? 'ok' : 'warn'}>{r.status}</Chip></div>)}
        </Tile>
        <Tile title="Policies">{policies.map((k) => <div key={k.id} className="list-item small"><span className="grow">{k.title}</span>{ack[k.id] ? <Chip tone="ok" dot>Acknowledged {fmtDate(ack[k.id])}</Chip> : <Button size="xs" icon={Check} onClick={() => run(() => api.hrlife.acknowledgePolicy(k.id), 'Acknowledged')}>I have read it</Button>}</div>)}</Tile>
        {!can(user, 'settings.manage') && <Tile title="Resignation">{exit ? <div className="small">Last working day {fmtDate(exit.lastDay)} · {exit.status === 'requested' ? 'waiting for approval' : 'serving notice'}</div> : <Button size="sm" onClick={() => setResign({ type: 'resignation', noticeDate: today, lastDay: H.lastDayFor(db, today), reason: '' })}>{H.articleOf(db, user.id) ? 'Ask HR about completion or transfer' : 'Submit resignation'}</Button>}</Tile>}
      </div>
      {resign && (H.articleOf(db, user.id)
        ? <Modal title="Completion or transfer" onClose={() => setResign(null)} footer={<><Button onClick={() => setResign(null)}>Close</Button><Button variant="primary" disabled={!resign.reason.trim()} onClick={() => { if (run(() => api.hrlife.askHr({ kind: 'Completion or transfer', note: resign.reason }), 'Sent to HR')) setResign(null) }}>Send to HR</Button></>}><Field label="What you need"><input className="input" value={resign.reason} onChange={(e) => setResign({ ...resign, reason: e.target.value })} /></Field></Modal>
        : <ExitForm userId={user.id} initial={resign} onClose={() => setResign(null)} />)}
    </div>
  )
}

/* ---------- team: records ---------- */
function Directory() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [q, setQ] = useState(''); const [open, setOpen] = useState(null); const [reply, setReply] = useState({})
  const all = isHr(user) || can(user, 'payroll.manage')
  const people = H.activeStaff(db).filter((u) => (all || u.managerId === user.id || H.articleOf(db, u.id)?.principalId === user.id) && `${u.name} ${u.title}`.toLowerCase().includes(q.toLowerCase()))
  const requests = isHr(user) ? (db.hrRequests || []).filter((r) => r.status === 'open' && r.userId !== user.id) : []
  return (
    <div className="col gap-l">
      {requests.length > 0 && <Tile title={`HR requests (${requests.length})`}>{requests.map((r) => <div key={r.id} className="list-item small"><span className="grow"><b>{userName(db, r.userId)}</b> · {r.kind}<div className="tiny muted">{r.note}</div></span><input className="input" style={{ maxWidth: 260 }} aria-label="Reply" placeholder="Reply" value={reply[r.id] || ''} onChange={(e) => setReply({ ...reply, [r.id]: e.target.value })} /><Button size="xs" variant="primary" disabled={!reply[r.id]?.trim()} onClick={() => run(() => api.hrlife.answerHr(r.id, reply[r.id]), 'Replied')}>Send</Button></div>)}</Tile>}
      <div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input aria-label="Search people" style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or role" /></div>
      <Tile title={`${all ? 'Everyone' : 'My team'} (${people.length})`} pad={false}>
        {!people.length ? <Empty title="Nobody found" /> : people.map((u) => <button key={u.id} type="button" className="list-item click" style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left' }} onClick={() => setOpen(u.id)}><Avatar name={u.name} size={28} /><span className="grow small"><b>{u.name}</b><span className="tiny muted" style={{ display: 'block' }}>{u.title}</span></span>{H.articleOf(db, u.id) && <Chip tone="violet">Article</Chip>}{db.hrProfiles?.[u.id]?.probationEnds && !db.hrProfiles[u.id].confirmedOn && <Chip tone="warn">Probation to {fmtDate(db.hrProfiles[u.id].probationEnds)}</Chip>}</button>)}
      </Tile>
      {open && <Drawer wide title={userName(db, open)} subtitle={db.users.find((u) => u.id === open)?.title} onClose={() => setOpen(null)}><Profile key={open} userId={open} /></Drawer>}
    </div>
  )
}

/* ---------- recruitment and joining ---------- */
function Candidate({ id, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const c = db.candidates.find((x) => x.id === id)
  const items = H.joinItems(c)
  const roles = STAFF_ROLES.filter((r) => !ROLES[r].perms.some((p) => ['settings.users', 'settings.manage'].includes(p)))
  const [join, setJoin] = useState(c.joinDate || '')
  const [f, setF] = useState({ email: '', role: c.kind === 'article' ? 'article' : 'senior', department: 'Tax', managerId: '', ctcAnnual: '', stipend: '', principalId: '' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const done = c.stage === 'joined' || c.stage === 'rejected'
  return (
    <Drawer title={c.name} subtitle={`${c.position} · ${c.kind === 'article' ? 'article' : 'employee'} · ${c.email}`} onClose={onClose}>
      <div className="col gap-l">
        <div className="row wrap gap-s"><Chip tone={c.stage === 'joined' ? 'ok' : c.stage === 'rejected' ? 'bad' : 'info'} dot>{H.CANDIDATE_STAGES[c.stage]}</Chip>{c.joinDate && <span className="small muted">Joining {fmtDate(c.joinDate)}</span>}</div>
        {!done && <div className="form-grid"><Field label="Joining date"><input type="date" className="input" value={join} onChange={(e) => setJoin(e.target.value)} /></Field>
          <Field label="Move to"><select className="select" value={c.stage} onChange={(e) => run(() => api.hrlife.moveCandidate(c.id, e.target.value, { joinDate: join }), 'Updated')}>{Object.entries(H.CANDIDATE_STAGES).filter(([k]) => k !== 'joined').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>}
        {['offered', 'joining'].includes(c.stage) && <Tile title="Joining checklist">{Object.entries(items).map(([k, label]) => <label key={k} className="row small gap-s" style={{ padding: '3px 0' }}><input type="checkbox" checked={!!c.checklist[k]} onChange={(e) => run(() => api.hrlife.tickJoining(c.id, k, e.target.checked), 'Updated')} /> {label}</label>)}</Tile>}
        {c.stage === 'joining' && can(user, 'settings.users') && <Tile title="Create staff profile">
          <div className="form-grid">
            <Field label="Work email"><input className="input" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
            <Field label="Access role"><select className="select" value={f.role} onChange={(e) => set({ role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}</select></Field>
            <Field label="Department"><input className="input" value={f.department} onChange={(e) => set({ department: e.target.value })} /></Field>
            <Field label="Reports to"><select className="select" value={f.managerId} onChange={(e) => set({ managerId: e.target.value })}><option value="">—</option>{H.activeStaff(db).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
            {c.kind === 'article' ? <><Field label="Principal"><select className="select" value={f.principalId} onChange={(e) => set({ principalId: e.target.value })}><option value="">—</option>{H.activeStaff(db).filter((u) => can(u, 'tasks.approve')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field><Field label="Stipend a month ₹"><input className="input num" value={f.stipend} onChange={(e) => set({ stipend: e.target.value })} /></Field></> : <Field label="CTC a year ₹"><input className="input num" value={f.ctcAnnual} onChange={(e) => set({ ctcAnnual: e.target.value })} /></Field>}
          </div>
          <Button className="mt" variant="primary" onClick={() => run(() => api.hrlife.convertCandidate(c.id, f), 'Profile created — pay is waiting for approval')}>Create profile</Button>
        </Tile>}
        <Tile title="History">{c.history.map((h, i) => <div key={i} className="small" style={{ padding: '2px 0' }}>{h.text} <span className="tiny faint">· {userName(db, h.by)}</span></div>)}</Tile>
      </div>
    </Drawer>
  )
}

function Joining() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [open, setOpen] = useState(null); const [add, setAdd] = useState(null)
  const list = db.candidates || []
  return (
    <div className="col gap-l">
      <div className="row"><span className="small muted grow">Applicants, selection and joining.</span><Button variant="primary" icon={Plus} onClick={() => setAdd({ name: '', email: '', position: '', kind: 'employee' })}>Add applicant</Button></div>
      <Tile title={`Applicants (${list.length})`} pad={false}>{!list.length ? <Empty title="No applicants" /> : list.map((c) => <button key={c.id} type="button" className="list-item click" style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left' }} onClick={() => setOpen(c.id)}><Avatar name={c.name} size={28} /><span className="grow small"><b>{c.name}</b><span className="tiny muted" style={{ display: 'block' }}>{c.position}{c.joinDate ? ` · joining ${fmtDate(c.joinDate)}` : ''}</span></span><Chip tone={c.stage === 'joined' ? 'ok' : c.stage === 'rejected' ? 'bad' : 'info'}>{H.CANDIDATE_STAGES[c.stage]}</Chip></button>)}</Tile>
      {open && <Candidate key={open} id={open} onClose={() => setOpen(null)} />}
      {add && <Modal title="Add applicant" onClose={() => setAdd(null)} footer={<><Button onClick={() => setAdd(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.hrlife.addCandidate(add), 'Added')) setAdd(null) }}>Add</Button></>}>
        <div className="form-grid"><Field label="Name"><input className="input" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></Field><Field label="Email"><input className="input" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} /></Field><Field label="Position"><input className="input" value={add.position} onChange={(e) => setAdd({ ...add, position: e.target.value })} /></Field><Field label="Joining as"><select className="select" value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}><option value="employee">Employee</option><option value="article">Article</option></select></Field></div></Modal>}
    </div>
  )
}

/* ---------- exits and full-and-final ---------- */
function ExitForm({ userId = '', initial, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => ({ userId, type: '', noticeDate: today, lastDay: H.lastDayFor(db, today), reason: '', ...initial }))
  const kind = H.articleOf(db, f.userId) ? 'article' : 'employee'
  const type = H.EXIT_TYPES[kind][f.type] ? f.type : Object.keys(H.EXIT_TYPES[kind])[0]
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const own = userId === user.id
  return (
    <Modal title={own ? 'Submit resignation' : 'Record an exit'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.userId} onClick={() => { if (run(() => api.hrlife.startExit(f.userId, { ...f, type }), 'Recorded')) onClose() }}>Save</Button></>}>
      <div className="form-grid">
        {!own && <Field label="Person"><select className="select" value={f.userId} onChange={(e) => set({ userId: e.target.value })}><option value="">Choose</option>{H.activeStaff(db).filter((u) => u.id !== user.id && !can(u, 'settings.manage')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
        {!own && <Field label="Type"><select className="select" value={type} onChange={(e) => set({ type: e.target.value })}>{Object.entries(H.EXIT_TYPES[kind]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        <Field label="Notice given"><input type="date" className="input" value={f.noticeDate} onChange={(e) => set({ noticeDate: e.target.value })} /></Field>
        <Field label="Last working day"><input type="date" className="input" min={f.noticeDate} value={f.lastDay} onChange={(e) => set({ lastDay: e.target.value })} /></Field>
        <Field label="Reason" className="span2"><input className="input" value={f.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function ExitCard({ exit: x }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [to, setTo] = useState(''); const [ref, setRef] = useState(''); const [adj, setAdj] = useState({ adjustment: '', note: '' })
  const person = db.users.find((u) => u.id === x.userId)
  const open = db.tasks.filter((t) => t.assigneeId === x.userId && isOpen(t)).length
  const preview = x.settlement || H.settlement(db, x)
  const hr = isHr(user); const pay = can(user, 'payroll.manage')
  return (
    <Tile title={`${person.name} — ${H.EXIT_TYPES[x.kind][x.type]}`} action={<Chip tone={x.status === 'closed' ? 'ok' : 'warn'} dot>{x.status === 'requested' ? 'To approve' : x.status === 'notice' ? 'In progress' : 'Closed'}</Chip>}>
      <div className="small muted">Notice {fmtDate(x.noticeDate)} · last day {fmtDate(x.lastDay)} · {x.reason}</div>
      {x.status === 'requested' && hr && <Button className="mt" size="sm" variant="primary" disabled={x.requestedBy === user.id} title={x.requestedBy === user.id ? 'Someone else must approve what you recorded' : ''} onClick={() => run(() => api.hrlife.approveExit(x.id), 'Approved')}>Approve exit</Button>}
      {x.status !== 'requested' && <div className="grid g2 mt" style={{ alignItems: 'start' }}>
        <div>
          <b className="small">Clearance</b>
          {Object.entries(H.exitItems(x)).map(([k, label]) => <label key={k} className="row small gap-s" style={{ padding: '3px 0' }}><input type="checkbox" checked={!!x.checklist[k]} disabled={!hr || x.status === 'closed'} onChange={(e) => run(() => api.hrlife.tickExit(x.id, k, e.target.checked), 'Updated')} /> {label}</label>)}
          {x.status === 'notice' && open > 0 && can(user, 'handover.manage') && <div className="row wrap gap-s mt-s"><span className="tiny muted">{open} open task(s)</span><select className="select" style={{ width: 'auto' }} aria-label="Hand over to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Hand over to…</option>{H.activeStaff(db).filter((u) => u.id !== x.userId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select><Button size="xs" disabled={!to} title="Moves the work and removes access now" onClick={() => run(() => api.people.handover(x.userId, { defaultTo: to, exitDate: x.lastDay, notes: x.reason }), 'Handed over and access removed')}>Hand over</Button></div>}
        </div>
        <div>
          <b className="small">Full and final</b> {x.settlement && <Chip tone={x.settlement.status === 'paid' ? 'ok' : 'warn'}>{x.settlement.status}</Chip>}
          <Lines lines={[...preview.lines.map(([k, v]) => [k, inr(v)]), [preview.total < 0 ? 'To recover' : 'To pay', <b key="t">{inr(Math.abs(preview.total))}</b>]]} />
          {x.status === 'notice' && pay && x.settlement?.status !== 'paid' && <div className="row wrap gap-s mt-s"><input className="input num" style={{ width: 100 }} aria-label="Adjustment" placeholder="± ₹" value={adj.adjustment} onChange={(e) => setAdj({ ...adj, adjustment: e.target.value })} /><input className="input grow" aria-label="Adjustment reason" placeholder="Adjustment reason" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} /><Button size="xs" onClick={() => run(() => api.hrlife.prepareSettlement(x.id, adj), 'Prepared')}>{x.settlement ? 'Recalculate' : 'Prepare'}</Button></div>}
          {x.settlement?.status === 'prepared' && <Button className="mt-s" size="xs" variant="primary" disabled={x.settlement.preparedBy === user.id} title={x.settlement.preparedBy === user.id ? 'Someone else must approve' : ''} onClick={() => run(() => api.hrlife.approveSettlement(x.id), 'Approved')}>Approve settlement</Button>}
          {x.settlement?.status === 'approved' && <div className="row wrap gap-s mt-s"><input className="input grow" aria-label="Payment reference" placeholder="Payment reference" value={ref} onChange={(e) => setRef(e.target.value)} /><Button size="xs" variant="primary" disabled={!ref.trim()} onClick={() => run(() => api.hrlife.paySettlement(x.id, { date: today, reference: ref }), 'Recorded')}>Record payment</Button></div>}
          {x.settlement?.ref && <div className="tiny muted">Paid {fmtDate(x.settlement.paidOn)} · {x.settlement.ref}</div>}
        </div>
      </div>}
      {x.status === 'notice' && hr && <Button className="mt" size="sm" onClick={() => run(() => api.hrlife.closeExit(x.id), 'Record closed')}>Close record</Button>}
    </Tile>
  )
}

function Exits() {
  const { db } = useDb(); const [add, setAdd] = useState(false)
  const list = db.exits || []
  return (
    <div className="col gap-l">
      <div className="row"><span className="small muted grow">Resignation, completion or transfer, clearance and full-and-final. Settlement arithmetic is a demo rule.</span><Button variant="primary" icon={Plus} onClick={() => setAdd(true)}>Record exit</Button></div>
      {!list.length ? <Empty title="No exits in progress" /> : list.map((x) => <ExitCard key={x.id} exit={x} />)}
      {add && <ExitForm onClose={() => setAdd(false)} />}
    </div>
  )
}

export const canSeeTeam = (u) => can(u, 'people.view') || isFinance(u)
export default function Team({ view = 'records' }) {
  const { user } = useSession(); const nav = useNavigate()
  const options = [['records', 'Records'], ...(isHr(user) ? [['joining', 'Joining'], ['exits', 'Exits']] : [])]
  const current = options.some(([k]) => k === view) ? view : 'records'
  return (
    <div className="col gap-l">
      {options.length > 1 && <div><Seg value={current} onChange={(v) => nav(`/people/team/${v}`)} options={options} /></div>}
      {current === 'joining' ? <Joining /> : current === 'exits' ? <Exits /> : <Directory />}
    </div>
  )
}
