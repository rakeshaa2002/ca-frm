// People & HRMS screens (Practice OS 06): payroll run & approval, payslips, appraisals, training and QR attendance.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banknote, Check, X, QrCode, Star, GraduationCap, Send, Printer } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Empty, Avatar, Seg, Updated } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import * as H from '../../domain/hr.js'
import { payrollFlags, report, activeStaff } from '../../domain/hrlife.js'
import { Payments } from './Pay.jsx'
import { ExportButton } from './parts.jsx'
import { userName } from '../../state/selectors.js'
import { utilization } from '../../domain/people.js'
import { inr, inrShort } from '../../lib/format.js'
import { fmtDate, fmtShort, fmtDateTime, monthKey, fmtMonth, addMonths, monthStart, addDays } from '../../lib/dates.js'

export function Payroll() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const runs = db.payrollRuns || []
  const [sel, setSel] = useState(runs[0]?.id || null); const [rej, setRej] = useState(''); const [adj, setAdj] = useState(null)
  const r = runs.find((x) => x.id === sel)
  const month = monthKey(today)
  const canPrep = can(user, 'payroll.manage')
  const canApprove = can(user, 'payroll.manage')
  const flags = r ? payrollFlags(db, r) : []
  const articles = new Set((db.articles || []).filter((a) => a.status === 'active').map((a) => a.userId))
  const salaried = activeStaff(db).filter((u) => db.salaries?.[u.id] && !articles.has(u.id))
  return (
    <div className="col gap-l">
      <div className="row wrap"><span className="small muted grow">Monthly payroll with PF, ESI, professional tax and salary TDS. Approval posts one journal to the firm’s own books and releases payslips.</span>{canPrep && !runs.some((x) => x.month === month && x.status !== 'rejected') && <Button variant="primary" icon={Banknote} onClick={() => setAdj({})}>Prepare {fmtMonth(month)} payroll</Button>}</div>
      <div className="row wrap gap-s">{runs.map((x) => <button key={x.id} className={`chip ${x.id === sel ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setSel(x.id)}>{x.label} · {x.status}</button>)}</div>
      {!r ? <Empty icon={Banknote} title="No payroll runs yet" /> : <>
        <div className="grid g4">
          <Tile><div className="small muted">Gross</div><div className="big-num">{inrShort(r.totals.gross / 100)}</div><div className="tiny faint">{r.lines.length} staff · OT {inrShort(r.totals.ot / 100)}</div></Tile>
          <Tile><div className="small muted">Net pay</div><div className="big-num">{inrShort(r.totals.net / 100)}</div></Tile>
          <Tile><div className="small muted">PF / ESI / PT</div><div className="big-num">{inrShort((r.totals.pf + r.totals.esi + r.totals.pt) / 100)}</div><div className="tiny faint">incl. employer {inrShort(r.totals.employer / 100)}</div></Tile>
          <Tile><div className="small muted">Status</div><div className="row mt-s"><Chip tone={r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'} dot>{r.status}</Chip></div><div className="tiny faint mt-s">Prepared by {userName(db, r.preparedBy)}{r.approvedBy ? ` · approved by ${userName(db, r.approvedBy)}` : ''}</div></Tile>
        </div>
        {r.status === 'submitted' && canApprove && <Tile><div className="row wrap"><span className="grow small">{r.preparedBy === user.id ? 'You prepared this run — another approver must sign it off (maker-checker).' : 'Check the register below, then approve to post the salary journal and release payslips.'}</span><input className="input" style={{ maxWidth: 260 }} placeholder="Reason (to return)" value={rej} onChange={(e) => setRej(e.target.value)} /><Button icon={X} onClick={() => run(() => api.hr.rejectPayroll(r.id, rej), 'Returned to HR')}>Return</Button><Button variant="primary" icon={Check} disabled={r.preparedBy === user.id} onClick={() => run(() => api.hr.approvePayroll(r.id), (n) => `Approved — posted as ${n}`)}>Approve & post</Button></div></Tile>}
        {r.note && <div className="callout small">Returned: {r.note}</div>}
        {flags.length > 0 && <Tile title={`Check before approving (${flags.length})`}>{flags.map((f) => <div key={f.userId} className="row sb small" style={{ padding: '3px 0' }}><b>{f.name}</b><span className="muted">{f.flags.join(' · ')}</span></div>)}</Tile>}
        <Tile title={`Payroll register — ${r.label}`} action={<ExportButton name={`payroll-register-${r.month}`} data={report(db, 'payroll', r.month)} />} pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Employee</th><th className="amt">Basic</th><th className="amt">HRA</th><th className="amt">Special</th><th className="amt">OT</th><th className="amt">Incentive</th><th className="amt">LOP</th><th className="amt">Gross</th><th className="amt">PF</th><th className="amt">ESI</th><th className="amt">PT</th><th className="amt">TDS</th><th className="amt">Advance</th><th className="amt">Net</th></tr></thead>
          <tbody>{r.lines.map((l) => <tr key={l.userId}><td className="small"><b>{l.name}</b>{l.otHours ? <div className="tiny faint">{l.otHours} OT hrs · {l.lop} LOP days</div> : l.lop ? <div className="tiny faint">{l.lop} LOP days</div> : null}</td><td className="amt">{inr(l.earnings.basic)}</td><td className="amt">{inr(l.earnings.hra)}</td><td className="amt">{inr(l.earnings.special)}</td><td className="amt">{l.earnings.overtime ? inr(l.earnings.overtime) : '—'}</td><td className="amt">{l.earnings.incentive ? inr(l.earnings.incentive) : '—'}</td><td className="amt">{l.earnings.lopDeduction ? inr(l.earnings.lopDeduction) : '—'}</td><td className="amt"><b>{inr(l.gross)}</b></td><td className="amt">{inr(l.deductions.pf)}</td><td className="amt">{inr(l.deductions.esi)}</td><td className="amt">{inr(l.deductions.pt)}</td><td className="amt">{inr(l.deductions.tds)}</td><td className="amt">{l.deductions.advance ? inr(l.deductions.advance) : '—'}</td><td className="amt"><b>{inr(l.net)}</b></td></tr>)}</tbody></table></div></Tile>
        <p className="tiny faint">Demo statutory values: PF 12% on basic up to ₹15,000; ESI 0.75% / 3.25% up to ₹21,000 gross; Karnataka PT ₹200 (₹300 in February); salary TDS projected under the new regime; overtime at 1.5× for eligible staff from attendance beyond 9 hours. Validate with the firm’s payroll advisor.</p>
      </>}
      {r && <Payments kind="payroll" run={r} />}
      {adj && <Modal title={`Prepare ${fmtMonth(month)} payroll`} onClose={() => setAdj(null)} footer={<><Button onClick={() => setAdj(null)}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.hr.preparePayroll(month, { incentives: adj }), 'Payroll prepared — sent for approval'); if (id) { setSel(id); setAdj(null) } }}>Prepare</Button></>}>
        <div className="small muted mb">Add any bonus, incentive or arrears for this month. Leave the rest blank.</div>
        {salaried.map((u) => <div key={u.id} className="row sb small" style={{ padding: '3px 0' }}><span>{u.name}</span><input className="input num" style={{ maxWidth: 130 }} aria-label={`Extra pay for ${u.name}`} value={adj[u.id] || ''} onChange={(e) => setAdj({ ...adj, [u.id]: e.target.value })} /></div>)}
      </Modal>}
    </div>
  )
}

export function Payslips() {
  const { db } = useDb(); const { user } = useSession()
  const mine = (db.payrollRuns || []).filter((r) => r.status === 'approved').map((r) => ({ r, l: r.lines.find((x) => x.userId === user.id) })).filter((x) => x.l)
  const [open, setOpen] = useState(mine[0]?.r.id || null)
  const cur = mine.find((x) => x.r.id === open)
  return (
    <div className="side-split">
      <Tile title="Payslips" pad={false}>{!mine.length ? <Empty title="No payslips released yet">They appear when payroll is approved.</Empty> : mine.map((x) => <button key={x.r.id} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: x.r.id === open ? 'var(--accent-soft)' : 'transparent' }} onClick={() => setOpen(x.r.id)}><span className="grow small">{x.r.label}</span><b className="small num">{inr(x.l.net)}</b></button>)}</Tile>
      {cur ? <Tile title={`Payslip — ${cur.r.label}`} action={<Button size="xs" icon={Printer} onClick={() => window.print()}>Print</Button>}>
        <div className="row mb"><Avatar name={user.name} size={36} /><div><b>{user.name}</b><div className="tiny muted">{user.title} · {db.firm.name}</div></div><span className="grow" /><div className="tiny faint">{cur.l.workingDays} working days · {cur.l.lop} LOP</div></div>
        <div className="grid g2"><div>{Object.entries({ Basic: cur.l.earnings.basic, HRA: cur.l.earnings.hra, 'Special allowance': cur.l.earnings.special, Overtime: cur.l.earnings.overtime, Incentive: cur.l.earnings.incentive, 'Loss of pay': cur.l.earnings.lopDeduction }).filter(([, v]) => v).map(([k, v]) => <div key={k} className="row sb small"><span>{k}</span><span className="num">{inr(v)}</span></div>)}<div className="row sb small bold mt-s"><span>Gross</span><span className="num">{inr(cur.l.gross)}</span></div></div>
          <div>{Object.entries({ 'Provident fund': cur.l.deductions.pf, ESI: cur.l.deductions.esi, 'Professional tax': cur.l.deductions.pt, 'Income tax (TDS)': cur.l.deductions.tds, 'Advance recovery': cur.l.deductions.advance }).filter(([, v]) => v).map(([k, v]) => <div key={k} className="row sb small"><span>{k}</span><span className="num">{inr(v)}</span></div>)}<div className="row sb small bold mt-s"><span>Deductions</span><span className="num">{inr(cur.l.totalDeductions)}</span></div></div></div>
        <div className="callout row sb mt"><b>Net pay</b><b className="num">{inr(cur.l.net)}</b></div>
        <div className="tiny faint mt-s">Employer contributions: PF {inr(cur.l.employer.pf)} · ESI {inr(cur.l.employer.esi)}. Computer-generated payslip.</div>
      </Tile> : <Empty title="Choose a payslip" />}
    </div>
  )
}

export function Performance() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const all = db.appraisals || []
  const mine = all.find((a) => a.userId === user.id)
  const team = all.filter((a) => a.userId !== user.id && (user.role === 'partner' || user.role === 'hr' || a.managerId === user.id))
  const [open, setOpen] = useState(null); const [form, setForm] = useState(null)
  const startEdit = (a, mode) => { setOpen({ a, mode }); setForm({ goals: a.goals.map((g) => ({ ...g })), comment: mode === 'self' ? a.selfComment : a.managerComment, final: a.rating || 3, note: '' }) }
  const evidence = (uid) => { const u = utilization(db, uid, addDays(today, -90), addDays(today, -1)); const done = db.tasks.filter((t) => t.assigneeId === uid && ['filed', 'completed'].includes(t.status)).length; return `${Math.round(u.util * 100)}% billable utilisation (90 days) · ${done} tasks completed` }
  const Row = ({ a }) => <div className="list-item"><Avatar name={userName(db, a.userId)} size={28} /><span className="grow small"><b>{userName(db, a.userId)}</b> · {a.cycle}<div className="tiny faint">{evidence(a.userId)}</div></span>{a.finalRating ? <Chip tone="ok"><Star size={11} />{a.finalRating}</Chip> : a.rating ? <Chip tone="info">{a.rating}</Chip> : null}<Chip tone={H.APPRAISAL_STAGE[a.stage].tone} dot>{H.APPRAISAL_STAGE[a.stage].label}</Chip>
    {a.stage === 'manager' && can(user, 'appraisal.manage') && (a.managerId === user.id || user.role === 'partner') && <Button size="xs" variant="primary" onClick={() => startEdit(a, 'manager')}>Review</Button>}
    {a.stage === 'hr' && ['hr', 'partner'].includes(user.role) && <Button size="xs" variant="primary" onClick={() => startEdit(a, 'hr')}>Calibrate & close</Button>}
    {a.stage === 'closed' && <Button size="xs" onClick={() => startEdit(a, 'view')}>View</Button>}</div>
  return (
    <div className="col gap-l">
      {mine && <Tile title={`My appraisal — ${mine.cycle}`} action={<Chip tone={H.APPRAISAL_STAGE[mine.stage].tone} dot>{H.APPRAISAL_STAGE[mine.stage].label}</Chip>}>
        {mine.goals.map((g) => <div key={g.id} className="row sb small" style={{ padding: '4px 0' }}><span>{g.text} <span className="tiny faint">({g.weight}%)</span></span><span className="tiny">{g.selfRating ? `self ${g.selfRating}` : ''}{g.managerRating ? ` · manager ${g.managerRating}` : ''}</span></div>)}
        {mine.stage === 'self' && <Button className="mt" variant="primary" icon={Send} onClick={() => startEdit(mine, 'self')}>Complete self-review</Button>}
        {mine.finalRating && <div className="callout small mt">Final rating {mine.finalRating} — {H.RATING[Math.round(mine.finalRating)]}. {mine.managerComment}</div>}</Tile>}
      {team.length > 0 && <Tile title="Team appraisals" pad={false}>{team.map((a) => <Row key={a.id} a={a} />)}</Tile>}
      {!mine && !team.length && <Empty icon={Star} title="No appraisal assigned in this cycle" />}
      {open && form && <Modal title={`${open.mode === 'self' ? 'Self-review' : open.mode === 'manager' ? 'Manager review' : open.mode === 'hr' ? 'Calibrate & close' : 'Appraisal'} — ${userName(db, open.a.userId)}`} size="wide" onClose={() => setOpen(null)} footer={open.mode === 'view' ? <Button onClick={() => setOpen(null)}>Close</Button> : <><Button onClick={() => setOpen(null)}>Cancel</Button><Button variant="primary" onClick={() => { const ok = open.mode === 'self' ? run(() => api.hr.submitSelf(open.a.id, { goals: form.goals, comment: form.comment }), 'Self-review submitted') : open.mode === 'manager' ? run(() => api.hr.managerReview(open.a.id, { goals: form.goals, comment: form.comment }), (r) => `Reviewed — ${r} / 5`) : run(() => api.hr.closeAppraisal(open.a.id, { finalRating: form.final, note: form.note }), 'Appraisal closed'); if (ok !== undefined) setOpen(null) }}>Submit</Button></>}>
        <div className="tiny faint mb">Evidence: {evidence(open.a.userId)}</div>
        <table className="table dense"><thead><tr><th>Goal</th><th>Weight</th><th>Self</th><th>Manager</th></tr></thead><tbody>{form.goals.map((g, i) => <tr key={g.id}><td className="small">{g.text}</td><td className="small">{g.weight}%</td>
          <td>{open.mode === 'self' ? <select className="select" value={g.selfRating || ''} onChange={(e) => setForm({ ...form, goals: form.goals.map((x, k) => (k === i ? { ...x, selfRating: Number(e.target.value) } : x)) })}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {H.RATING[n]}</option>)}</select> : g.selfRating || '—'}</td>
          <td>{open.mode === 'manager' ? <select className="select" value={g.managerRating || ''} onChange={(e) => setForm({ ...form, goals: form.goals.map((x, k) => (k === i ? { ...x, managerRating: Number(e.target.value) } : x)) })}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {H.RATING[n]}</option>)}</select> : g.managerRating || '—'}</td></tr>)}</tbody></table>
        {['self', 'manager'].includes(open.mode) && <Field label="Comment" className="mt"><textarea className="textarea" rows={3} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} /></Field>}
        {open.mode !== 'self' && open.a.selfComment && <div className="small mt"><b>Self:</b> {open.a.selfComment}</div>}
        {['hr', 'view'].includes(open.mode) && open.a.managerComment && <div className="small mt-s"><b>Manager ({open.a.rating}):</b> {open.a.managerComment}</div>}
        {open.mode === 'hr' && <div className="form-grid mt"><Field label="Final rating"><input className="input num" value={form.final} onChange={(e) => setForm({ ...form, final: e.target.value })} /></Field><Field label="Calibration note (required for ±1 change)"><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field></div>}
      </Modal>}
    </div>
  )
}

export function Training() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const st = H.trainingStatus(db, user.id, today)
  const [quiz, setQuiz] = useState(null); const [ans, setAns] = useState([])
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  const manager = can(user, 'people.view')
  return (
    <div className="col gap-l">
      <Tile title="My training" pad={false}>{st.map((s) => <div key={s.course.id} className="list-item"><GraduationCap size={16} className="faint" /><span className="grow small"><b>{s.course.title}</b>{s.course.mandatory && <span className="tiny faint"> · mandatory</span>}<div className="tiny faint">{s.course.articleIds.map((id) => db.knowledge?.find((k) => k.id === id)?.title).filter(Boolean).join(' · ')}</div></span>
        {s.done ? <Chip tone="ok" dot>Passed {s.score}/{s.course.quiz.length}</Chip> : <Chip tone={s.overdue ? 'bad' : 'warn'} dot>{s.overdue ? `overdue ${-s.days}d` : `due ${fmtShort(s.due)}`}</Chip>}
        {!s.done && <Button size="xs" variant="primary" onClick={() => { setQuiz(s.course); setAns([]) }}>Take check</Button>}
        {s.course.articleIds[0] && <Button size="xs" onClick={() => nav(`/knowledge?a=${s.course.articleIds[0]}`)}>Read</Button>}</div>)}</Tile>
      {manager && <Tile title="Team completion (mandatory courses)" pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Staff</th>{(db.courses || []).map((c) => <th key={c.id} className="center tiny">{c.title.split(' ')[0]} {c.title.split(' ')[1] || ''}</th>)}</tr></thead>
        <tbody>{staff.map((u) => <tr key={u.id}><td className="small">{u.name}</td>{(db.courses || []).map((c) => { const applies = !c.roles?.length || c.roles.includes(u.role); const p = db.trainingProgress?.[u.id]?.[c.id]; return <td key={c.id} className="center">{!applies ? <span className="faint">·</span> : p?.passedAt ? <Check size={14} style={{ color: 'var(--ok)' }} /> : c.dueDate < today ? <X size={14} style={{ color: 'var(--bad)' }} /> : <span className="tiny faint">due</span>}</td> })}</tr>)}</tbody></table></div></Tile>}
      {quiz && <Modal title={`Knowledge check — ${quiz.title}`} onClose={() => setQuiz(null)} footer={<><Button onClick={() => setQuiz(null)}>Cancel</Button><Button variant="primary" disabled={ans.filter((x) => x != null).length < quiz.quiz.length} onClick={() => { const r = run(() => api.hr.completeCourse(quiz.id, ans), (x) => (x.passed ? `Passed ${x.score}/${x.of}` : `Scored ${x.score}/${x.of} — read the material and retry`)); if (r) setQuiz(null) }}>Submit</Button></>}>
        {quiz.quiz.map((q, i) => <div key={i} className="mb"><b className="small">{i + 1}. {q.q}</b>{q.options.map((o, k) => <label key={k} className="row small" style={{ padding: '3px 0' }}><input type="radio" name={`q${i}`} checked={ans[i] === k} onChange={() => setAns(Object.assign([...ans], { [i]: k }))} /> {o}</label>)}</div>)}
        <p className="tiny faint">Pass mark: 2 of 3. Attempts are recorded.</p></Modal>}
    </div>
  )
}

// Office screen QR (rotates every 10 minutes) + staff "scan" check-in.
export function QrPanel() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const cfg = db.settings.attendance || {}
  const [code, setCode] = useState('')
  const token = H.qrToken(today, Date.now(), cfg.qrSecret)
  const cells = useMemo(() => Array.from({ length: 121 }, (_, i) => { const r = Math.floor(i / 11), c = i % 11; const finder = (r < 3 && c < 3) || (r < 3 && c > 7) || (r > 7 && c < 3); return finder || ((token.charCodeAt(i % token.length) * (i + 7)) % 5 < 2) }), [token])
  const showScreen = can(user, 'people.manage') || user.role === 'admin' || user.role === 'partner'
  const mine = db.attendance.find((a) => a.userId === user.id && a.date === today)
  return (
    <Tile title={<span className="row gap-s"><QrCode size={15} />QR attendance{cfg.geofence?.enabled ? ' · geofenced' : ''}</span>}>
      <div className="row top wrap" style={{ gap: 20 }}>
        {showScreen && <div className="col center" style={{ gap: 6 }}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(11, 9px)', gap: 1, padding: 8, background: '#fff', borderRadius: 8 }}>{cells.map((on, i) => <i key={i} style={{ width: 9, height: 9, background: on ? '#111' : '#fff', display: 'block' }} />)}</div><span className="mono small">{token}</span><span className="tiny faint">Office screen · rotates every 10 min</span></div>}
        <div className="grow col gap-s">
          {mine?.in ? <div className="small">Checked in at {new Date(mine.in).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} via {mine.source || 'web'}.</div> : <>
            <div className="small muted">Scan the office QR with your phone, or type the 6-character code shown on the screen.</div>
            <div className="row"><input className="input mono" style={{ maxWidth: 140 }} maxLength={6} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="CODE" /><Button variant="primary" onClick={() => run(() => api.hr.checkInQr(code), (s) => `Checked in (${s})`)}>Check in</Button></div></>}
          <div className="tiny faint">Biometric devices are optional adapters; QR, web and mobile check-in work without hardware. Geofence {cfg.geofence?.enabled ? `on (${cfg.geofence.radiusM} m of ${cfg.geofence.label})` : 'off'}.</div>
        </div>
      </div>
    </Tile>
  )
}
