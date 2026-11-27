import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, CalendarClock, Pencil, ShieldCheck } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, FilterChips, Updated, Empty } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import { obligationRows, complianceHealth, userName } from '../../state/selectors.js'
import { ruleSetsFor, CATEGORIES, OB_LABEL } from '../../domain/compliance.js'
import { can } from '../../domain/rbac.js'
import { filterObligations } from '../../app/CommandBar.jsx'
import { STATES } from '../../lib/validate.js'
import { maskGstin } from '../../lib/format.js'
import { fmtDate, fmtShort, MONTHS_LONG, toIso, fyOf, fmtDateTime } from '../../lib/dates.js'
import { ItrWorklist, TdsWorklist, RocWorklist, FilingsRegister } from './Worklists.jsx'
import { AuditList } from './Audit.jsx'
import { ItrRecords, GstDesk, ControlCentre, Meetings } from './Tax.jsx'

const WORKLISTS = ['control', 'gst', 'itr', 'tds', 'roc', 'audit', 'filings']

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
  const fq = (() => { const n = new URLSearchParams(sp); n.delete('view'); return n.toString() })() // filter params only
  const [tab, setTab] = useState(sp.get('view') || (fq ? 'list' : 'calendar'))
  const [cursor, setCursor] = useState(today.slice(0, 7))
  const [ov, setOv] = useState(null)
  useEffect(() => { if (fq) setTab('list') }, [fq])
  useEffect(() => { if (sp.get('view')) setTab(sp.get('view')) }, [sp])
  const pickTab = (t) => { setTab(t); const n = new URLSearchParams(sp); if (WORKLISTS.includes(t)) n.set('view', t); else n.delete('view'); setSp(n, { replace: true }) }
  const rows = useMemo(() => obligationRows(db, today, user), [db, today, user])
  const f = { rules: sp.get('rule')?.split(','), categories: sp.get('cat')?.split(','), states: sp.get('state')?.split(','), status: sp.get('status'), when: sp.get('when'), entityId: sp.get('entity'), staffId: sp.get('owner') }
  const filtered = fq ? filterObligations(rows, f, today) : rows.filter((r) => r.days >= -30 && r.days <= 40).sort((a, b) => a.due.localeCompare(b.due))
  const health = complianceHealth(rows, today)
  const setParam = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n); setTab('list') }
  const [y, m] = cursor.split('-').map(Number)
  const first = new Date(y, m - 1, 1); const offset = (first.getDay() + 6) % 7
  const cells = Array.from({ length: 42 }, (_, i) => toIso(new Date(y, m - 1, 1 - offset + i)))
  const byDay = useMemo(() => { const mp = {}; for (const r of rows) (mp[r.due] ||= []).push(r); return mp }, [rows])
  const [day, setDay] = useState(null)
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
  const fy = fyOf(today); const sets = ruleSetsFor(fy)
  const ruleName = (code) => sets.flatMap((s) => s.rules).find((r) => r.code === code)?.name || code
  const label = { rule: sp.get('rule') && [...new Set(sp.get('rule').split(',').map(ruleName))].join(', '), category: sp.get('cat'), state: sp.get('state') && sp.get('state').split(',').map((s) => STATES[s]?.name).join(', '), status: sp.get('status'), when: sp.get('when'), client: sp.get('entity') && db.entities.find((e) => e.id === sp.get('entity'))?.tradeName, owner: sp.get('owner') && userName(db, sp.get('owner')) }
  const keyMap = { rule: 'rule', category: 'cat', state: 'state', status: 'status', when: 'when', client: 'entity', owner: 'owner' }
  return (
    <>
      <PageHeader title="Compliance" subtitle="Obligations generated from versioned rule sets for every client — GST, ITR, TDS, ROC/MCA, LLP, PF/ESI, professional tax." actions={<div className="row"><Ring value={health.onTime} size={44} stroke={5} tone={health.overdue ? 'warn' : 'ok'}>{Math.round(health.onTime * 100)}</Ring><div className="small"><b>{Math.round(health.onTime * 100)}% on time</b><div className="muted">{health.overdue} overdue · {health.filed} filed</div></div></div>} />
      <div className="row wrap mb">{CATEGORIES.map((c) => { const n = rows.filter((r) => r.category === c && r.state !== 'filed' && r.days <= 30).length; const od = rows.filter((r) => r.category === c && r.overdue).length; return <button key={c} className={`chip ${od ? 't-bad' : 't-neutral'}`} style={{ border: 0 }} onClick={() => setParam('cat', c)}>{c} · {n} open{od ? ` · ${od} overdue` : ''}</button> })}</div>
      <Tabs value={tab} onChange={pickTab} tabs={[['control', 'Control centre'], ['calendar', 'Calendar'], ['list', 'List', filtered.length], ['gst', 'GST'], ['itr', 'Income tax'], ['tds', 'TDS/TCS'], ['roc', 'ROC/MCA'], ['audit', 'Audit', (db.auditFiles || []).filter((f) => !f.signoffs.partner).length], ['filings', 'Filings register'], ['rules', 'Rule sets & overrides']]} />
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
          <div className="row wrap mb"><FilterChips filters={label} onClear={(k) => { const n = new URLSearchParams(sp); n.delete(keyMap[k]); setSp(n) }} /><span className="grow" />{!fq && <span className="small muted">Showing 30 days back to 40 days ahead</span>}<Updated /></div>
          <Tile pad={false}>
            {!filtered.length ? <Empty title="No obligations match" /> : (
              <div className="table-wrap" style={{ maxHeight: '66vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Due</th><th>Obligation</th><th>Client</th><th>Status</th><th>Owner</th><th>Evidence</th><th /></tr></thead>
                <tbody>{filtered.map((r) => <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}>
                  <td className="small nowrap">{fmtShort(r.due)} <span className="faint">({r.days}d)</span>{r.override && <div className="tiny" style={{ color: 'var(--info)' }}>override</div>}</td>
                  <td className="small"><b>{r.name}</b> · {r.period.label}{r.gstin && <div className="tiny faint mono">{maskGstin(r.gstin)}</div>}</td>
                  <td className="small">{r.entity?.tradeName}<div className="tiny faint">{STATES[r.entity?.stateCode]?.short}</div></td>
                  <td><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot pulse={r.overdue || (r.days <= 2 && r.days >= 0 && r.state !== 'filed')}>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip></td>
                  <td className="small">{r.task ? userName(db, r.task.assigneeId) : <span className="faint">auto-generates {fmtShort(r.internalDue)}</span>}</td>
                  <td className="tiny mono">{r.filedRef || r.task?.ackRef || ''}</td>
                  <td>{can(user, 'compliance.override') && r.state !== 'filed' && <button className="icon-btn sm" title="Override due date" onClick={(e) => { e.stopPropagation(); setOv(r) }}><Pencil size={13} /></button>}</td>
                </tr>)}</tbody></table></div>
            )}
          </Tile>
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
