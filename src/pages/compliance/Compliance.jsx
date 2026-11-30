import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, CalendarClock, ShieldCheck } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Seg, Modal, Field, FilterChips, Updated, Empty } from '../../components/ui.jsx'
import { obligationRows, complianceCounts, userName } from '../../state/selectors.js'
import { ruleSetsFor, CATEGORIES, OB_LABEL } from '../../domain/compliance.js'
import { filterObligations } from '../../app/CommandBar.jsx'
import { STATES } from '../../lib/validate.js'
import { fmtDate, fmtShort, MONTHS_LONG, toIso, fyOf, fmtDateTime } from '../../lib/dates.js'
import { ItrWorklist, TdsWorklist, RocWorklist, FilingsRegister } from './Worklists.jsx'
import { AuditList } from './Audit.jsx'
import Obligations, { ComplianceBoxes, STATUS_NAME } from './Obligations.jsx'
import { ItrRecords, GstDesk, ControlCentre, Meetings } from './Tax.jsx'

// four main tabs; the return desks sit together and the rest is under More. Every ?view= link keeps working.
const RETURNS = [['gst', 'GST'], ['itr', 'Income tax'], ['tds', 'TDS/TCS'], ['roc', 'ROC/MCA'], ['audit', 'Audit']]
const MORE = [['control', 'Control centre'], ['rules', 'Rule sets & due-date changes']]
const GROUPS = { returns: RETURNS, more: MORE }
const VIEWS = ['list', 'calendar', 'filings', ...RETURNS.map(([k]) => k), ...MORE.map(([k]) => k)]

function Override({ ob, onClose }) {
  const api = useApi(); const run = useRun()
  const [d, setD] = useState(ob.due); const [reason, setReason] = useState('')
  return <Modal title={`Override due date — ${ob.name} ${ob.period.label}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!reason.trim()} onClick={() => { if (run(() => api.work.overrideDue(ob.id, { dueDate: d, reason }), 'Override recorded in audit trail')) onClose() }}>Save override</Button></>}>
    <p className="small muted mb">Statutory date per rule {ob.ruleVersion}: {fmtDate(ob.dueDate)}. Use for government extensions — the change is audited with before/after values.</p>
    <div className="form-grid"><Field label="New due date"><input type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} /></Field><Field label="Reason / notification reference"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Notification No. __/2026 extending due date" /></Field></div>
  </Modal>
}

export default function Compliance() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const view = sp.get('view')
  const tab = VIEWS.includes(view) ? view : 'list'
  const group = Object.keys(GROUPS).find((g) => GROUPS[g].some(([k]) => k === tab)) || tab
  const [cursor, setCursor] = useState(today.slice(0, 7))
  const [ov, setOv] = useState(null)
  const edit = (fn) => { const n = new URLSearchParams(sp); fn(n); setSp(n) }
  const pickTab = (t) => edit((n) => { const v = GROUPS[t]?.[0][0] || t; if (v === 'list') n.delete('view'); else n.set('view', v) })
  const everything = useMemo(() => obligationRows(db, today, user, { withNa: true }), [db, today, user])
  const rows = useMemo(() => everything.filter((r) => r.state !== 'na'), [everything])
  const f = { rules: sp.get('rule')?.split(','), categories: sp.get('cat')?.split(','), states: sp.get('state')?.split(','), status: sp.get('status'), when: sp.get('when'), date: sp.get('date'), entityId: sp.get('entity'), staffId: sp.get('owner') }
  // Opened plainly, the page covers this financial year. Links that carry filters cover what they ask for.
  const narrowed = [...sp.keys()].some((k) => !['view', 'desk', 'fy', 'status'].includes(k))
  const thisFy = fyOf(today)
  const fyId = sp.get('fy') || (narrowed || f.status ? '' : thisFy.id)
  const status = f.status || (narrowed ? null : 'all')
  const inYear = everything.filter((r) => !fyId || fyOf(r.due).id === fyId)
  const wide = { ...f, when: null, date: null }
  const base = [...filterObligations(inYear, { ...wide, status: 'all' }, today), ...filterObligations(inYear, { ...wide, status: 'na' }, today)]
  const counts = complianceCounts(base)
  const filtered = filterObligations(inYear, { ...f, status }, today)
  const yearLabel = fyId ? fyOf(`${fyId.slice(2, 6)}-04-01`).label : 'All years'
  const keepYear = (n) => { n.delete('view'); if (fyId) n.set('fy', fyId) }
  const pickStatus = (v) => edit((n) => { keepYear(n); if (n.get('date')) n.delete('rule'); n.delete('when'); n.delete('date'); n.set('status', v) })
  const pickCategory = (v) => edit((n) => { keepYear(n); n.set('status', status || 'all'); if (v) n.set('cat', v); else n.delete('cat') })
  const pickDay = (g) => edit((n) => { keepYear(n); n.delete('when'); n.set('status', 'remaining'); n.set('date', g.due); n.set('rule', g.rule) })
  const [y, m] = cursor.split('-').map(Number)
  const first = new Date(y, m - 1, 1); const offset = (first.getDay() + 6) % 7
  const cells = Array.from({ length: 42 }, (_, i) => toIso(new Date(y, m - 1, 1 - offset + i)))
  const byDay = useMemo(() => { const mp = {}; for (const r of rows) (mp[r.due] ||= []).push(r); return mp }, [rows])
  const [day, setDay] = useState(null)
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
  const sets = ruleSetsFor(thisFy)
  const ruleName = (code) => sets.flatMap((s) => s.rules).find((r) => r.code === code)?.name || code
  const label = { 'due date': sp.get('date') && fmtDate(sp.get('date')), rule: sp.get('rule') && [...new Set(sp.get('rule').split(',').map(ruleName))].join(', '), category: sp.get('cat'), state: sp.get('state') && sp.get('state').split(',').map((s) => STATES[s]?.name).join(', '), status: f.status && (f.status === 'all' ? 'all' : STATUS_NAME[f.status] || f.status), when: sp.get('when'), client: sp.get('entity') && db.entities.find((e) => e.id === sp.get('entity'))?.tradeName, owner: sp.get('owner') && userName(db, sp.get('owner')), year: sp.get('fy') && fyOf(`${sp.get('fy').slice(2, 6)}-04-01`).label }
  const keyMap = { 'due date': 'date', rule: 'rule', category: 'cat', state: 'state', status: 'status', when: 'when', client: 'entity', owner: 'owner', year: 'fy' }
  return (
    <>
      <PageHeader title="Compliance" subtitle="Every filing for every client, from versioned rule sets. Demo due dates: verify against current notifications." />
      {tab === 'list' && <ComplianceBoxes n={counts} status={f.when || f.date ? null : status} yearLabel={yearLabel} onPick={pickStatus} />}
      <Tabs value={group} onChange={pickTab} tabs={[['list', 'Obligations'], ['calendar', 'Calendar'], ['filings', 'Filings'], ['returns', 'Returns & statements'], ['more', 'More']]} />
      {GROUPS[group] && <div className="x-scroll mb"><Seg value={tab} onChange={pickTab} options={GROUPS[group]} /></div>}
      {tab === 'control' && <ControlCentre />}
      {tab === 'gst' && <GstDesk />}
      {tab === 'itr' && <div className="col gap-l"><ItrRecords /><ItrWorklist /></div>}
      {tab === 'tds' && <TdsWorklist />}
      {tab === 'roc' && <div className="col gap-l"><RocWorklist /><Meetings /></div>}
      {tab === 'audit' && <AuditList />}
      {tab === 'filings' && <FilingsRegister />}
      {tab === 'calendar' && (
        <Tile>
          <div className="row wrap mb"><Button size="sm" icon={ChevronLeft} onClick={() => shift(-1)} /><b style={{ minWidth: 150, textAlign: 'center' }}>{MONTHS_LONG[m - 1]} {y}</b><Button size="sm" icon={ChevronRight} onClick={() => shift(1)} /><Button size="sm" onClick={() => setCursor(today.slice(0, 7))}>Today</Button><span className="grow" /><span className="tiny faint">Colour intensity = number of filings due; red ring = overdue</span></div>
          <div className="x-scroll"><div className="grid" style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6, minWidth: 560 }}>
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="tiny faint center">{d}</div>)}
            {cells.map((d) => {
              const list = byDay[d] || []; const open = list.filter((r) => r.state !== 'filed'); const od = list.filter((r) => r.overdue).length
              const inMonth = d.slice(0, 7) === cursor
              return (
                <button key={d} onClick={() => list.length && setDay(d)} className="tile" style={{ textAlign: 'left', padding: 8, minHeight: 78, opacity: inMonth ? 1 : 0.4, background: list.length ? `color-mix(in oklab, var(--accent) ${Math.min(40, 6 + list.length * 3)}%, var(--surface))` : undefined, outline: d === today ? '2px solid var(--accent)' : od ? '2px solid var(--bad)' : 'none', border: '1px solid var(--line)', cursor: list.length ? 'pointer' : 'default' }}>
                  <div className="row sb"><b className="small">{Number(d.slice(8))}</b>{list.length > 0 && <span className="tiny">{list.length}</span>}</div>
                  {list.length > 0 && <div className="col gap-s mt-s" style={{ gap: 2 }}>{[...new Set(list.map((r) => r.name))].slice(0, 2).map((n) => <span key={n} className="tiny ellipsis">{n}</span>)}{open.length > 0 && <span className="tiny" style={{ color: od ? 'var(--bad)' : 'var(--text-2)' }}>{open.length} open</span>}</div>}
                </button>
              )
            })}
          </div></div>
        </Tile>
      )}
      {tab === 'list' && (
        <>
          <div className="row wrap mb">
            <select className="select" style={{ width: 'auto' }} aria-label="Type of filing" value={sp.get('cat') || ''} onChange={(e) => pickCategory(e.target.value)}><option value="">All types</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            <FilterChips filters={label} onClear={(k) => edit((n) => n.delete(keyMap[k]))} />
            <span className="grow" />{!status && !f.when && <span className="small muted">Showing recent filings and the next 45 days</span>}<Updated />
          </div>
          <Obligations key={sp.toString()} base={base} rows={filtered} n={counts} yearLabel={yearLabel} title={status === 'all' ? 'All obligations' : STATUS_NAME[status] || 'Obligations'} onPick={pickStatus} onDay={pickDay} onCalendar={() => pickTab('calendar')} onExtend={setOv} />
        </>
      )}
      {tab === 'rules' && (
        <div className="col gap-l">
          <div className="grid g2">{sets.map((s) => <Tile key={s.version} title={s.version} action={<Chip tone={s.status === 'current' ? 'ok' : 'neutral'} dot>{s.status}</Chip>}><div className="small">Effective {fmtDate(s.effectiveFrom)}{s.effectiveTo ? ` to ${fmtDate(s.effectiveTo)}` : ' onwards'} · reviewed by {userName(db, s.reviewedBy)}</div><div className="small muted mt-s">{s.notes}</div><div className="tiny faint mt-s">{s.rules.length} rules</div></Tile>)}</div>
          <Tile title="Rules in the current set" pad={false}><table className="table dense"><thead><tr><th>Rule</th><th>Category</th><th>Frequency</th><th>Due</th><th>Internal lead</th><th>Source</th></tr></thead><tbody>{sets.at(-1).rules.map((r) => <tr key={r.code}><td className="small"><b>{r.name}</b> <span className="mono tiny faint">{r.code}</span></td><td className="small">{r.category}</td><td className="small">{r.freq.replace('_', ' ')}</td><td className="small">{r.due.day ? `day ${r.due.day}` : r.due.m ? `${r.due.d}/${r.due.m}` : r.due.type.replace('_', ' ')}</td><td className="small">{r.internalLead} d</td><td className="tiny faint">{r.source}</td></tr>)}</tbody></table></Tile>
          <Tile title="Overrides (audited)">{db.overrides.length ? db.overrides.map((o) => <div key={o.id} className="list-item"><ShieldCheck size={14} /><span className="grow small">{db.obligations.find((x) => x.id === o.obligationId)?.name} — {fmtShort(o.from)} → {fmtShort(o.to)} · {o.reason}</span><span className="tiny faint">{userName(db, o.by)} · {fmtDateTime(o.at)}</span></div>) : <Empty title="No overrides recorded">Use the pencil on an obligation to record a government extension.</Empty>}</Tile>
          <p className="tiny faint">Due dates are a demo rule set — the firm must verify every rule against current notifications. Filing happens on the respective government portal; this system records evidence.</p>
        </div>
      )}
      {day && <Modal title={`Due on ${fmtDate(day)}`} size="wide" onClose={() => setDay(null)}>{(byDay[day] || []).map((r) => <div key={r.id} className={`list-item ${r.task ? 'click' : ''}`} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}><CalendarClock size={15} className="faint" /><span className="grow small"><b>{r.name} · {r.period.label}</b> — {r.entity?.tradeName}</span><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip></div>)}</Modal>}
      {ov && <Override ob={ov} onClose={() => setOv(null)} />}
    </>
  )
}
