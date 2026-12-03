// Pay: my payslips, stipend statements and CTC breakup; payroll run; article stipend; pay changes and advances;
// statutory dues. Salary, stipend and reimbursements stay separate items.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banknote, Check, X, Plus } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Empty, Seg } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import { salaryBreakup, articleOf, activeStaff, STATUTORY } from '../../domain/hrlife.js'
import { isFinance } from '../../store/api/hrlife.js'
import { userName } from '../../state/selectors.js'
import { inr } from '../../lib/format.js'
import { fmtDate, fmtMonth, monthKey, addMonths } from '../../lib/dates.js'
import { Payroll, Payslips } from './Hr.jsx'
import { Table, Lines, ExportButton, exportCsv } from './parts.jsx'

const RUN_TONE = { approved: 'ok', rejected: 'bad', submitted: 'warn', proposed: 'warn' }
export const canSeeRuns = (u) => can(u, 'payroll.view') || can(u, 'payroll.manage')

/* ---------- payment of an approved run ---------- */
export function Payments({ kind, run: r }) {
  const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [ref, setRef] = useState('')
  if (r.status !== 'approved' || !(isFinance(user) || can(user, 'payroll.manage'))) return null
  const unpaid = r.lines.filter((l) => r.payments?.[l.userId]?.status !== 'paid')
  const mark = (ids, status) => run(() => api.hrlife.recordPayment(kind, r.id, ids, { status, date: today, reference: ref }), `Marked ${status}`)
  return (
    <Tile title={`Payments — ${r.lines.length - unpaid.length} of ${r.lines.length} paid`} action={<Button size="sm" disabled={!unpaid.length} onClick={() => { const f = run(() => api.hrlife.bankExport(kind, r.id), 'Bank file downloaded (logged)'); if (f) exportCsv(`bank-${kind}-${r.month}`, f) }}>Bank transfer file</Button>} pad={false}>
      {unpaid.length > 0 && <div className="row wrap gap-s" style={{ padding: '10px 16px' }}><input className="input" style={{ maxWidth: 240 }} aria-label="Bank reference" placeholder="Bank reference" value={ref} onChange={(e) => setRef(e.target.value)} /><Button size="sm" variant="primary" icon={Check} disabled={!ref.trim()} onClick={() => mark(unpaid.map((l) => l.userId), 'paid')}>Mark {unpaid.length} paid</Button></div>}
      <div className="table-wrap"><table className="table dense"><thead><tr><th>Name</th><th className="amt">Net</th><th>Payment</th><th>Reference</th><th /></tr></thead>
        <tbody>{r.lines.map((l) => { const p = r.payments?.[l.userId]; return <tr key={l.userId}><td className="small">{l.name}</td><td className="amt">{inr(l.net)}</td><td>{p ? <Chip tone={p.status === 'paid' ? 'ok' : 'bad'} dot>{p.status} {fmtDate(p.date)}</Chip> : <Chip>not paid</Chip>}</td><td className="small">{p?.ref || '—'}</td>
          <td>{p?.status === 'paid' && <Button size="xs" onClick={() => mark([l.userId], 'returned')}>Returned by bank</Button>}</td></tr> })}</tbody></table></div>
    </Tile>
  )
}

/* ---------- my pay ---------- */
function MyPay() {
  const { db } = useDb(); const { user } = useSession()
  const article = articleOf(db, user.id)
  const salary = db.salaries?.[user.id]
  if (article) {
    const mine = (db.stipendRuns || []).filter((r) => r.status === 'approved').flatMap((r) => r.lines.filter((l) => l.userId === user.id).map((l) => ({ r, l })))
    return (
      <div className="grid g2">
        <Tile title="My stipend"><div className="big-num">{inr(db.stipends?.[user.id]?.amount || 0)}</div><div className="tiny muted">a month from {fmtDate(db.stipends?.[user.id]?.from)} · principal {userName(db, article.principalId)}</div></Tile>
        <Tile title="Stipend statement" action={<ExportButton name="stipend-statement" data={{ head: ['Month', 'Stipend', 'Deduction', 'Net', 'Payment', 'Reference'], rows: mine.map(({ r, l }) => [r.label, l.amount, l.deduction, l.net, r.payments?.[user.id]?.status || 'not paid', r.payments?.[user.id]?.ref || '']) }} />} pad={false}>
          <Table head={['Month', 'Net', 'Paid on', 'Reference']} empty="No stipend released yet" rows={mine.map(({ r, l }) => [r.label, inr(l.net), r.payments?.[user.id]?.status === 'paid' ? fmtDate(r.payments[user.id].date) : 'not paid', r.payments?.[user.id]?.ref])} />
        </Tile>
      </div>
    )
  }
  if (!salary) return <Empty title="No salary record for you">Partners draw a profit share; payslips apply to salaried staff.</Empty>
  return <div className="col gap-l"><CtcCard structure={salary} /><Payslips /></div>
}

// CTC, gross, deductions and take-home are different figures and are shown as such.
export function CtcCard({ structure }) {
  const b = salaryBreakup(structure)
  const rows = [['Basic', b.basic], ['HRA', b.hra], ['Special allowance', b.special], ['Gross earnings', b.gross], ['Provident fund', -b.deductions.pf], ['ESI', -b.deductions.esi], ['Professional tax', -b.deductions.pt], ['Income tax (TDS)', -b.deductions.tds], ['Take-home (net)', b.net], ['Employer PF', b.employer.pf], ['Employer ESI', b.employer.esi], ['Cost to company (CTC)', b.ctcMonthly]]
  return (
    <Tile title="Compensation statement" action={<ExportButton name="compensation-statement" data={{ head: ['Component', 'Monthly', 'Annual'], rows: rows.map(([k, v]) => [k, v, v * 12]) }} />}>
      <div className="grid g4 mb">{[['CTC a year', structure.ctcAnnual], ['Gross a month', b.gross], ['Deductions a month', b.totalDeductions], ['Take-home a month', b.net]].map(([l, v]) => <div key={l}><div className="tiny muted">{l}</div><b className="num">{inr(v)}</b></div>)}</div>
      <div className="grid g3">
        <div><b className="small">Earnings</b><Lines lines={rows.slice(0, 4).filter((r) => r[1]).map(([k, v]) => [k, inr(v)])} /></div>
        <div><b className="small">Deducted from gross</b><Lines lines={rows.slice(4, 8).filter((r) => r[1]).map(([k, v]) => [k, inr(-v)])} />{!b.totalDeductions && <div className="small muted">None</div>}</div>
        <div><b className="small">Paid by the firm on top</b><Lines lines={rows.slice(9, 11).filter((r) => r[1]).map(([k, v]) => [k, inr(v)])} />{!b.employer.pf && !b.employer.esi && <div className="small muted">None</div>}</div>
      </div>
      <div className="tiny faint mt-s">A full month with no leave or overtime, effective {fmtDate(structure.revisedOn)}. Demo statutory values — validate with the firm’s payroll advisor.</div>
    </Tile>
  )
}

/* ---------- article stipend run ---------- */
function Stipend() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const runs = db.stipendRuns || []
  const [sel, setSel] = useState(null); const [note, setNote] = useState('')
  const r = runs.find((x) => x.id === sel) || runs[0]
  const month = monthKey(today)
  const manage = can(user, 'payroll.manage')
  return (
    <div className="col gap-l">
      <div className="row wrap gap-s">{runs.map((x) => <button key={x.id} className={`chip ${x.id === r?.id ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setSel(x.id)}>{x.label} · {x.status}</button>)}<span className="grow" />
        {manage && !runs.some((x) => x.month === month && x.status !== 'rejected') && <Button variant="primary" icon={Banknote} onClick={() => { const id = run(() => api.hrlife.prepareStipend(month), 'Stipend prepared — sent for approval'); if (id) setSel(id) }}>Prepare {fmtMonth(month)} stipend</Button>}</div>
      {!r ? <Empty title="No stipend runs yet" /> : <>
        <Tile title={`Stipend — ${r.label}`} action={<Chip tone={RUN_TONE[r.status]} dot>{r.status}</Chip>} pad={false}>
          <Table head={['Article', 'Stipend', 'Unpaid days', 'Deduction', 'Net']} rows={r.lines.map((l) => [l.name, inr(l.amount), l.unpaid || '', l.deduction ? inr(l.deduction) : '', <b key="n">{inr(l.net)}</b>])} />
          {r.status === 'submitted' && manage && <div className="row wrap gap-s" style={{ padding: 16 }}><span className="small grow">{r.preparedBy === user.id ? 'You prepared this — someone else must approve it.' : 'Approval posts one journal to the firm’s books and releases statements.'}</span>
            <input className="input" style={{ maxWidth: 220 }} placeholder="Reason (to return)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button icon={X} onClick={() => run(() => api.hrlife.decideStipend(r.id, false, note), 'Returned')}>Return</Button>
            <Button variant="primary" icon={Check} disabled={r.preparedBy === user.id} onClick={() => run(() => api.hrlife.decideStipend(r.id, true), (n) => `Approved — posted as ${n}`)}>Approve & post</Button></div>}
        </Tile>
        <Payments kind="stipend" run={r} />
      </>}
    </div>
  )
}

/* ---------- pay changes and advances ---------- */
function PayModal({ mode, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const people = activeStaff(db).filter((u) => u.id !== user.id && (db.salaries?.[u.id] || db.stipends?.[u.id]))
  const load = (userId) => { const s = db.salaries?.[userId]; const art = articleOf(db, userId); return { userId, kind: art ? 'stipend' : 'salary', amount: art ? db.stipends?.[userId]?.amount || '' : s?.ctcAnnual || '', basicPct: s?.basicPct ?? 0.4, pf: s?.pf ?? true, otEligible: s?.otEligible ?? false, from: `${monthKey(addMonths(`${monthKey(today)}-01`, 1))}-01`, reason: '', monthly: '' } }
  const [f, setF] = useState(() => ({ ...load(people[0]?.id || ''), ...(mode === 'advance' ? { amount: '' } : {}) }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const save = () => {
    const ok = mode === 'advance' ? run(() => api.hrlife.addAdvance(f.userId, f), 'Advance recorded') : run(() => api.hrlife.proposeRevision(f.userId, f), 'Sent for approval')
    if (ok !== undefined) onClose()
  }
  return (
    <Modal title={mode === 'advance' ? 'Salary advance' : 'Change pay'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{mode === 'advance' ? 'Record' : 'Send for approval'}</Button></>}>
      <div className="form-grid">
        <Field label="Person"><select className="select" value={f.userId} onChange={(e) => set({ ...load(e.target.value), ...(mode === 'advance' ? { amount: '' } : {}) })}>{people.filter((u) => mode !== 'advance' || db.salaries?.[u.id]).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label={mode === 'advance' ? 'Advance ₹' : f.kind === 'stipend' ? 'Stipend a month ₹' : 'CTC a year ₹'}><input className="input num" value={f.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
        {mode === 'advance' ? <Field label="Recover a month ₹"><input className="input num" value={f.monthly} onChange={(e) => set({ monthly: e.target.value })} /></Field> : <Field label="Applies from"><input type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>}
        {mode !== 'advance' && f.kind === 'salary' && <Field label="Basic share of CTC" hint="0.4 = 40%"><input className="input num" value={f.basicPct} onChange={(e) => set({ basicPct: e.target.value })} /></Field>}
        <Field label="Reason" className="span2"><input className="input" value={f.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>
      </div>
      {mode !== 'advance' && f.kind === 'salary' && <div className="row mt"><label className="row small"><input type="checkbox" checked={f.pf} onChange={(e) => set({ pf: e.target.checked })} /> PF applicable</label><label className="row small"><input type="checkbox" checked={f.otEligible} onChange={(e) => set({ otEligible: e.target.checked })} /> Overtime eligible</label></div>}
    </Modal>
  )
}

function Changes() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [modal, setModal] = useState(null); const [open, setOpen] = useState('')
  const manage = can(user, 'payroll.manage')
  const revisions = db.salaryRevisions || []
  const people = activeStaff(db).filter((u) => db.salaries?.[u.id] && !articleOf(db, u.id))
  const decide = (id, ok) => run(() => api.hrlife.decideRevision(id, ok), ok ? 'Approved' : 'Rejected')
  return (
    <div className="col gap-l">
      {manage && <div className="row wrap gap-s"><Button variant="primary" icon={Plus} onClick={() => setModal('change')}>Change pay</Button><Button icon={Plus} onClick={() => setModal('advance')}>Salary advance</Button></div>}
      <Tile title="Pay changes" pad={false}>
        <Table head={['Person', 'Type', 'Was', 'Now', 'From', 'Reason', 'Status', '']} empty="No changes recorded" rows={revisions.map((r) => [userName(db, r.userId), r.kind, r.previous ? inr(r.previous) : '', inr(r.amount), fmtDate(r.from), r.reason,
          <Chip key="s" tone={RUN_TONE[r.status]} dot>{r.status}</Chip>,
          r.status === 'proposed' && manage && r.proposedBy !== user.id && r.userId !== user.id ? <span key="a" className="row gap-s"><Button size="xs" variant="primary" onClick={() => decide(r.id, true)}>Approve</Button><Button size="xs" onClick={() => decide(r.id, false)}>Reject</Button></span> : ''])} />
      </Tile>
      {(db.advances || []).length > 0 && <Tile title="Advances" pad={false}><Table head={['Person', 'Advance', 'A month', 'Recovered', 'Outstanding', 'Reason']} rows={db.advances.map((a) => [userName(db, a.userId), inr(a.amount), inr(a.monthly), inr(a.recovered), inr(a.amount - a.recovered), a.reason])} /></Tile>}
      <Tile title="Salary structure of a person">
        <select className="select mb" style={{ maxWidth: 320 }} aria-label="Person" value={open} onChange={(e) => setOpen(e.target.value)}><option value="">Choose a person</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        {db.salaries?.[open] && <CtcCard structure={db.salaries[open]} />}
      </Tile>
      {modal && <PayModal mode={modal} onClose={() => setModal(null)} />}
    </div>
  )
}

/* ---------- statutory dues ---------- */
function Dues() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [pay, setPay] = useState(null)
  const list = [...(db.statutory || [])].sort((a, b) => (a.status === b.status ? a.due.localeCompare(b.due) : a.status === 'due' ? -1 : 1))
  const may = isFinance(user) || can(user, 'payroll.manage')
  return (
    <div className="col gap-l">
      <Tile title="Statutory dues from approved payroll" action={<ExportButton name="statutory-dues" data={{ head: ['Month', 'Head', 'Amount', 'Due', 'Status', 'Paid on', 'Reference', 'Evidence'], rows: list.map((s) => [s.month, STATUTORY[s.type], s.amount, s.due, s.status, s.paidOn || '', s.ref || '', s.evidence || '']) }} />} pad={false}>
        <Table head={['Month', 'Head', 'Amount', 'Due', 'Status', 'Challan / reference', '']} empty="Approve a payroll run to see its dues" rows={list.map((s) => [fmtMonth(s.month), STATUTORY[s.type], inr(s.amount), fmtDate(s.due),
          <Chip key="s" tone={s.status === 'paid' ? 'ok' : s.due < today ? 'bad' : 'warn'} dot>{s.status === 'paid' ? `paid ${fmtDate(s.paidOn)}` : s.due < today ? 'overdue' : 'due'}</Chip>,
          [s.ref, s.evidence].filter(Boolean).join(' · '),
          s.status !== 'paid' && may ? <Button key="b" size="xs" onClick={() => setPay({ id: s.id, label: `${STATUTORY[s.type]} — ${fmtMonth(s.month)}`, paidOn: today, reference: '', evidence: '' })}>Record payment</Button> : ''])} />
      </Tile>
      <p className="tiny faint">Due days are firm settings under More → Rules, and the amounts use demo rates. Applicability, thresholds and dates must be checked against current law.</p>
      {pay && <Modal title={pay.label} onClose={() => setPay(null)} footer={<><Button onClick={() => setPay(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.hrlife.payStatutory(pay.id, pay), 'Recorded')) setPay(null) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Paid on"><input type="date" className="input" max={today} value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} /></Field><Field label="Challan / reference"><input className="input" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field><Field label="Evidence" hint="where the receipt is kept" className="span2"><input className="input" value={pay.evidence} onChange={(e) => setPay({ ...pay, evidence: e.target.value })} /></Field></div>
      </Modal>}
    </div>
  )
}

const VIEWS = { mine: MyPay, run: Payroll, stipend: Stipend, salary: Changes, dues: Dues }
export default function Pay({ view }) {
  const { user } = useSession(); const nav = useNavigate()
  const options = [['mine', 'My pay'], ...(canSeeRuns(user) ? [['run', 'Payroll'], ['stipend', 'Stipend'], ['salary', 'Pay changes'], ['dues', 'Statutory dues']] : [])]
  const View = options.some(([k]) => k === view) ? VIEWS[view] : null
  return (
    <div className="col gap-l">
      {options.length > 1 && <div className="x-scroll"><Seg value={view} onChange={(v) => nav(v === 'mine' ? '/people/pay' : `/people/pay/${v}`)} options={options} /></div>}
      {View ? <View /> : <Empty title="Payroll is restricted to HR, accounts and partners" />}
    </div>
  )
}
