// Tax & compliance desks (Practice OS 04): ITR records with computation, GST desk (readiness checklist,
// e-invoice / e-way records, GSTR-9 working), notices register, Compliance Control Centre and MCA meetings.
import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Calculator, CheckCircle2, Send, AlertTriangle, Plus, FileSignature, ShieldAlert, Check, X, Gavel } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Empty, Updated, Seg } from '../../components/ui.jsx'
import { Ring, Bar } from '../../components/viz.jsx'
import { can, canSeeEntity, visibleEntityIds } from '../../domain/rbac.js'
import * as IT from '../../domain/itax.js'
import * as G from '../../domain/gstplus.js'
import { riskRadar } from '../../domain/practice.js'
import { CATEGORIES, OB_LABEL } from '../../domain/compliance.js'
import { obligationRows, userName } from '../../state/selectors.js'
import { inr, inrP, inrShort, pct, maskGstin } from '../../lib/format.js'
import { fmtDate, fmtShort, fmtMonth, monthKey, addMonths, monthStart, fyOf, fmtDateTime } from '../../lib/dates.js'

const rs = (n) => inr(n || 0)

/* ---------------- ITR ---------------- */
export function ItrRecords({ ay }) {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const ays = [...new Set((db.itrRecords || []).map((r) => r.ay))].sort().reverse()
  const [sel, setSel] = useState(ay || ays.find((a) => (db.itrRecords || []).some((r) => r.ay === a && !r.estimate)) || ays[0])
  const list = (db.itrRecords || []).filter((r) => r.ay === sel && ids.has(r.entityId))
  return (
    <Tile title="ITR records & tax computation" action={<Seg value={sel} onChange={setSel} options={ays.map((a) => [a, a])} />} pad={false}>
      {!list.length ? <Empty title="No ITR records for this year" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>Form</th><th>Regime</th><th className="amt">Taxable income</th><th className="amt">Tax</th><th className="amt">Payable / (refund)</th><th>Status</th><th>Ack. / refund</th></tr></thead>
        <tbody>{list.map((r) => { const e = db.entities.find((x) => x.id === r.entityId); const c = IT.computeTax(r, e.type); return <tr key={r.id} className="click" onClick={() => nav(`/compliance/itr/${r.id}`)}>
          <td className="small"><b>{e.tradeName}</b><div className="tiny faint">{e.type}{r.estimate ? ' · projection' : ''}</div></td><td className="small">{r.form}</td><td className="small">{IT.isPersonal(e.type) ? r.regime : c.regime}</td>
          <td className="amt">{rs(c.taxable)}</td><td className="amt">{rs(c.total)}</td><td className="amt" style={{ color: c.net > 0 ? 'var(--warn)' : 'var(--ok)' }}>{c.net >= 0 ? rs(c.net) : `(${rs(-c.net)})`}</td>
          <td><Chip tone={IT.ITR_STATUS[r.status].tone} dot>{IT.ITR_STATUS[r.status].label}</Chip></td>
          <td className="tiny">{r.ackNo && <div className="mono">{r.ackNo}</div>}{r.refund && <div>refund {r.refund.status} {rs(r.refund.amount)}</div>}</td></tr> })}</tbody></table></div>}
      <p className="tiny faint" style={{ padding: '8px 14px' }}>Computation uses the demo rule set {IT.RULESET}; marginal relief is not computed. A qualified CA must confirm rates, limits and eligibility before filing.</p>
    </Tile>
  )
}

function Num({ label, value, onChange, disabled, hint }) {
  return <Field label={label} hint={hint}><input className="input num right" disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value.replace(/[^\d.-]/g, ''))} /></Field>
}
export function ItrRecord() {
  const { id } = useParams(); const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate(); const today = useToday()
  const rec = (db.itrRecords || []).find((r) => r.id === id)
  const [f, setF] = useState(null)
  const [ack, setAck] = useState('')
  if (!rec) return <Empty title="ITR record not found" />
  if (!canSeeEntity(db, user, rec.entityId)) return <Empty title="You don’t have access to this client" />
  const e = db.entities.find((x) => x.id === rec.entityId)
  const form = f || { income: { ...rec.income }, deductions: { ...rec.deductions }, taxesPaid: { ...rec.taxesPaid }, ais: { ...rec.ais }, regime: rec.regime, notes: rec.notes || '' }
  const setPart = (part, k, v) => setF({ ...form, [part]: { ...form[part], [k]: v } })
  const live = { ...rec, ...form, income: Object.fromEntries(Object.entries(form.income).map(([k, v]) => [k, Number(v) || 0])), deductions: Object.fromEntries(Object.entries(form.deductions).map(([k, v]) => [k, Number(v) || 0])), taxesPaid: Object.fromEntries(Object.entries(form.taxesPaid).map(([k, v]) => [k, Number(v) || 0])), ais: Object.fromEntries(Object.entries(form.ais).map(([k, v]) => [k, Number(v) || 0])) }
  const c = IT.computeTax(live, e.type)
  const cmp = IT.bestRegime(live, e.type)
  const ais = IT.aisDifferences(live)
  const prev = (db.itrRecords || []).filter((r) => r.entityId === rec.entityId && r.ay < rec.ay && !r.estimate).sort((a, b) => b.ay.localeCompare(a.ay))[0]
  const py = IT.priorYearDiff(live, prev, e.type)
  const locked = ['filed', 'processed'].includes(rec.status) || !can(user, 'itr.edit')
  const dirty = !!f
  const personal = IT.isPersonal(e.type)
  const plan = rec.estimate ? IT.advanceTaxPlan(c.total - (live.taxesPaid.tds || 0), fyOf(today).startYear) : null
  return (
    <>
      <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav('/compliance?view=itr')}>ITR worklist</Button>
      <PageHeader title={`${e.tradeName} — ${rec.ay}`} subtitle={`${rec.form} · ${e.type}${rec.estimate ? ' · advance-tax projection' : ''} · income of ${rec.fyLabel}`} actions={<div className="row"><Chip tone={IT.ITR_STATUS[rec.status].tone} dot>{IT.ITR_STATUS[rec.status].label}</Chip>{rec.ackNo && <span className="mono small">Ack {rec.ackNo}</span>}</div>} />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', gap: 16 }}>
        <div className="col gap">
          <Tile title="Income">{(personal ? IT.HEADS : IT.HEADS.filter(([k]) => ['business', 'otherSources'].includes(k))).map(([k, l]) => <Num key={k} label={l} value={form.income[k]} disabled={locked} onChange={(v) => setPart('income', k, v)} />)}</Tile>
          {personal && <Tile title="Deductions" action={<Seg value={form.regime} onChange={(v) => !locked && setF({ ...form, regime: v })} options={[['new', 'New regime'], ['old', 'Old regime']]} />}>
            <div className="form-grid">{IT.DEDUCTIONS.map(([k, l, cap]) => <Num key={k} label={l} hint={cap !== Infinity ? `max ${inr(cap)}` : ''} value={form.deductions[k]} disabled={locked} onChange={(v) => setPart('deductions', k, v)} />)}</div>
            {form.regime === 'new' && <p className="tiny faint mt-s">Most deductions are not allowed under the new regime; they are kept for comparison.</p>}</Tile>}
          <Tile title="Taxes paid"><div className="form-grid">{[['tds', 'TDS'], ['tcs', 'TCS'], ['advanceTax', 'Advance tax'], ['selfAssessment', 'Self-assessment tax']].map(([k, l]) => <Num key={k} label={l} value={form.taxesPaid[k]} disabled={locked} onChange={(v) => setPart('taxesPaid', k, v)} />)}</div></Tile>
          <Tile title="AIS / Form 26AS (as downloaded)"><div className="form-grid">{[['salary', 'Salary'], ['interest', 'Interest & dividend'], ['securities', 'Gains on securities'], ['businessReceipts', 'Business receipts'], ['tds', 'TDS/TCS credit']].map(([k, l]) => <Num key={k} label={l} value={form.ais[k]} disabled={locked} onChange={(v) => setPart('ais', k, v)} />)}</div></Tile>
          <Field label="Reviewer notes (explain AIS differences, assumptions)"><textarea className="textarea" rows={3} disabled={locked} value={form.notes} onChange={(ev) => setF({ ...form, notes: ev.target.value })} /></Field>
          {!locked && <div className="row"><Button disabled={!dirty} onClick={() => { if (run(() => api.tax.saveItr(rec.id, form), 'Saved — status back to data collection')) setF(null) }}>Save</Button><Button variant="primary" icon={Calculator} onClick={() => { if (dirty && !run(() => api.tax.saveItr(rec.id, form))) return; setF(null); run(() => api.tax.computeItr(rec.id), (r) => `Computed: tax ${inr(r.total)}`) }}>Save & compute</Button></div>}
        </div>
        <div className="col gap">
          <Tile title="Computation" action={<span className="tiny faint">{IT.RULESET}</span>}>
            {[['Gross total income', c.gross], ...(personal ? [['Standard deduction', -(c.stdDed || 0)], ['Deductions (VI-A, 24b)', -(c.chapterVI || 0)]] : []), ['Taxable income', c.taxable, true], ['Tax at normal rates', c.slab], ['Tax on special-rate income', c.special], ['Rebate u/s 87A', -c.rebate], ['Surcharge', c.surcharge], ['Health & education cess (4%)', c.cess], ['Total tax liability', c.total, true], ['Taxes paid', -c.paidTotal], [c.net >= 0 ? 'Balance payable' : 'Refund due', Math.abs(c.net), true]].map(([l, v, b]) => <div key={l} className="row sb small" style={{ padding: '3px 0', borderTop: b ? '1px solid var(--line)' : undefined, fontWeight: b ? 650 : 400 }}><span>{l}</span><span className="num">{v < 0 ? `(${inr(-v)})` : inr(v)}</span></div>)}
            {c.notes.map((n) => <div key={n} className="tiny mt-s" style={{ color: 'var(--info)' }}>• {n}</div>)}
          </Tile>
          {cmp && <Tile title="Regime comparison"><div className="row sb small"><span>New regime</span><b className="num">{inr(cmp.new.total)}</b></div><div className="row sb small"><span>Old regime</span><b className="num">{inr(cmp.old.total)}</b></div><div className="small mt-s" style={{ color: 'var(--ok)' }}>{cmp.saving ? `${cmp.better === 'new' ? 'New' : 'Old'} regime saves ${inr(cmp.saving)}` : 'Both regimes give the same tax'}{cmp.better !== form.regime && cmp.saving > 0 ? ' — consider switching (check eligibility for business income)' : ''}</div></Tile>}
          <Tile title="AIS / 26AS reconciliation" pad={false}>{!ais.length ? <Empty title="No AIS figures entered" /> : <table className="table dense"><thead><tr><th>Item</th><th className="amt">AIS</th><th className="amt">Return</th><th className="amt">Difference</th></tr></thead><tbody>{ais.map((x) => <tr key={x.label}><td className="small">{x.label}</td><td className="amt">{rs(x.ais)}</td><td className="amt">{rs(x.returned)}</td><td className="amt" style={{ color: x.flag ? 'var(--warn)' : undefined }}>{x.diff ? rs(x.diff) : '—'}{x.flag && ' ⚠'}</td></tr>)}</tbody></table>}</Tile>
          {py.length > 0 && <Tile title={`Compared with ${prev.ay}`} pad={false}><table className="table dense"><thead><tr><th /><th className="amt">{rec.ay}</th><th className="amt">{prev.ay}</th><th className="amt">Change</th></tr></thead><tbody>{py.map((x) => <tr key={x.label}><td className="small">{x.label}</td><td className="amt">{rs(x.now)}</td><td className="amt">{rs(x.before)}</td><td className="amt">{x.change == null ? '—' : pct(x.change)}</td></tr>)}</tbody></table></Tile>}
          {plan && <Tile title="Advance-tax instalments (projection)" pad={false}><table className="table dense"><tbody>{plan.map((p) => <tr key={p.date}><td className="small">{fmtDate(p.date)} · {Math.round(p.cumulative * 100)}% cumulative</td><td className="amt">{inr(p.amount)}</td><td>{p.date < today ? <Chip tone="neutral">past</Chip> : <Chip tone="info">upcoming</Chip>}</td></tr>)}</tbody></table></Tile>}
          <Tile title="Review & filing">
            <div className="small">Prepared by {userName(db, rec.preparedBy)}{rec.reviewedBy ? ` · reviewed by ${userName(db, rec.reviewedBy)}` : ''}{rec.filedOn ? ` · filed ${fmtDate(rec.filedOn)}` : ''}</div>
            <div className="row wrap mt">
              {rec.status === 'computed' && can(user, 'tasks.review') && <Button variant="primary" icon={CheckCircle2} disabled={dirty} onClick={() => run(() => api.tax.reviewItr(rec.id), 'Reviewed')}>Approve computation</Button>}
              {rec.status === 'reviewed' && can(user, 'tasks.file') && !rec.estimate && <><input className="input mono" style={{ width: 200 }} maxLength={15} placeholder="15-digit acknowledgement" value={ack} onChange={(ev) => setAck(ev.target.value.replace(/\D/g, ''))} /><Button variant="primary" icon={Send} onClick={() => run(() => api.tax.fileItr(rec.id, { ackNo: ack }), 'Filing recorded')}>Record filing</Button></>}
              {rec.status === 'filed' && rec.refund?.status === 'expected' && <Button onClick={() => run(() => api.tax.setRefund(rec.id, { status: 'issued' }), 'Refund marked issued')}>Refund received</Button>}
            </div>
            <p className="tiny faint mt-s">The return itself is filed on the income-tax portal; this record keeps the computation, review trail and acknowledgement as evidence.</p>
          </Tile>
        </div>
      </div>
    </>
  )
}

/* ---------------- GST desk ---------------- */
const DESKS = [['readiness', 'Return readiness'], ['einvoice', 'E-invoice & e-way bills'], ['gstr9', 'GSTR-9 working'], ['notices', 'Notices']]
export function GstDesk() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const gstClients = db.entities.filter((e) => ids.has(e.id) && e.gstins?.length)
  const [sp, setSp] = useSearchParams() // links to a notice open its tab with &desk=notices
  const tab = DESKS.some(([k]) => k === sp.get('desk')) ? sp.get('desk') : DESKS[0][0]
  const setTab = (k) => { const n = new URLSearchParams(sp); n.set('desk', k); setSp(n) }
  const [month, setMonth] = useState(monthKey(addMonths(monthStart(today), -1)))
  const months = [0, 1, 2, 3].map((k) => monthKey(addMonths(monthStart(today), -k)))
  const ready = useMemo(() => gstClients.map((e) => G.gstReadiness(db, e.id, month, today)), [db, month, today])
  const booksClients = gstClients.filter((e) => db.books.settings[e.id])
  const [eid, setEid] = useState(booksClients[0]?.id || '')
  const fy = fyOf(today)
  const reg = useMemo(() => (eid ? G.einvoiceRegister(db, eid, { from: fy.start, to: today }) : []), [db, eid, today])
  const g9 = useMemo(() => { const st = db.books.settings[eid]; const pf = st?.fys.find((f) => f.end < fy.start); return pf ? { fy: pf, ...G.gstr9Summary(db.books, eid, pf) } : null }, [db, eid])
  const [ewb, setEwb] = useState(null)
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={DESKS} />
      {tab === 'readiness' && <>
        <div className="row wrap mb"><Seg value={month} onChange={setMonth} options={months.map((m) => [m, fmtMonth(m)])} /><span className="grow" /><span className="small muted">{ready.filter((r) => r.ready).length} of {ready.length} clients ready to file</span><Updated /></div>
        <div className="grid g2">{ready.sort((a, b) => a.score - b.score).map((r) => <Tile key={r.entity.id} title={<span className="row gap-s"><Ring value={r.score} size={30} stroke={4} tone={r.ready ? 'ok' : r.score >= 0.7 ? 'warn' : 'bad'} />{r.entity.tradeName}</span>} action={r.due && <Chip tone={r.filed === r.total && r.total ? 'ok' : r.daysToDue < 0 ? 'bad' : r.daysToDue <= 3 ? 'warn' : 'neutral'} dot pulse={r.daysToDue >= 0 && r.daysToDue <= 2 && r.filed < r.total}>{r.filed === r.total && r.total ? 'Filed' : r.daysToDue < 0 ? `Overdue ${-r.daysToDue}d` : `Due ${fmtShort(r.due)}`}</Chip>}>
          {r.items.map((i) => <div key={i.key} className="row small click" style={{ padding: '3px 0' }} onClick={() => nav(i.link)}>{i.ok ? <Check size={14} style={{ color: 'var(--ok)', flex: 'none' }} /> : <X size={14} style={{ color: 'var(--bad)', flex: 'none' }} />}<span className="grow">{i.label}</span><span className="tiny faint" style={{ maxWidth: '45%', textAlign: 'right' }}>{i.detail}</span></div>)}
        </Tile>)}</div>
        <p className="tiny faint mt">Every item is computed from the books, document requests and tasks — not ticked by hand. Clients without books here show only the items we can verify.</p>
      </>}
      {tab === 'einvoice' && <>
        <div className="row wrap mb"><select className="select" style={{ width: 'auto' }} value={eid} onChange={(ev) => setEid(ev.target.value)}>{booksClients.map((e) => <option key={e.id} value={e.id}>{e.tradeName} · turnover ₹{e.turnoverCr} Cr</option>)}</select><span className="grow" /><span className="small muted">{reg.filter((x) => x.required && !x.irn).length} invoice(s) need an IRN · {reg.filter((x) => x.ewbRequired && !x.ewb).length} need an e-way bill</span></div>
        <Tile pad={false}>{!reg.length ? <Empty title="No sales invoices this year" /> : <div className="table-wrap" style={{ maxHeight: '58vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Date</th><th>Invoice</th><th>Buyer</th><th className="amt">Value</th><th>IRN</th><th>E-way bill</th></tr></thead>
          <tbody>{[...reg].reverse().map((x) => <tr key={x.j.id}><td className="small nowrap">{fmtShort(x.date)}</td><td className="mono tiny">{x.number}</td><td className="small">{x.party}{x.gstin && <div className="mono tiny faint">{maskGstin(x.gstin)}</div>}</td><td className="amt">{inrP(x.total)}</td>
            <td className="small">{x.irn ? <span className="mono tiny" title={x.irn}>{x.irn.slice(0, 10)}… <span className="faint">ack {x.ackNo}</span></span> : x.required ? (can(user, 'accounting.create') ? <Button size="xs" onClick={() => run(() => api.tax.recordIrn(x.j.id), 'IRN recorded (sandbox)')}>Generate IRN</Button> : <Chip tone="warn">required</Chip>) : <span className="faint tiny">not required</span>}</td>
            <td className="small">{x.ewb ? <span className="mono tiny">{x.ewb}</span> : x.ewbRequired ? <Button size="xs" onClick={() => setEwb(x)}>Record EWB</Button> : <span className="faint tiny">—</span>}</td></tr>)}</tbody></table></div>}</Tile>
        <p className="tiny faint mt">IRN and e-way bill numbers here are sandbox records. Live generation needs an authorised IRP/GSP connection — the platform does not claim direct filing.</p>
        {ewb && <EwbModal row={ewb} onClose={() => setEwb(null)} />}
      </>}
      {tab === 'gstr9' && <>
        <div className="row wrap mb"><select className="select" style={{ width: 'auto' }} value={eid} onChange={(ev) => setEid(ev.target.value)}>{booksClients.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select><span className="grow" />{g9 && <span className="small muted">Annual return working for {g9.fy.label} from posted books</span>}</div>
        {!g9 ? <Empty title="No closed financial year in these books" /> : <Tile pad={false}><table className="table dense"><thead><tr><th>Month</th><th className="amt">Outward taxable</th><th className="amt">Output tax</th><th className="amt">Inward taxable</th><th className="amt">ITC</th><th className="amt">RCM</th><th className="amt">Cash paid</th></tr></thead>
          <tbody>{g9.months.map((m) => <tr key={m.month}><td className="small">{fmtMonth(m.month)}</td><td className="amt">{inrP(m.outward)}</td><td className="amt">{inrP(m.outTax)}</td><td className="amt">{inrP(m.inward)}</td><td className="amt">{inrP(m.itc)}</td><td className="amt">{inrP(m.rcm)}</td><td className="amt">{inrP(m.cash)}</td></tr>)}
            <tr style={{ fontWeight: 650 }}><td className="small">Total (Tables 4–9)</td><td className="amt">{inrP(g9.totals.outward)}</td><td className="amt">{inrP(g9.totals.outTax)}</td><td className="amt">{inrP(g9.totals.inward)}</td><td className="amt">{inrP(g9.totals.itc)}</td><td className="amt">{inrP(g9.totals.rcm)}</td><td className="amt">{inrP(g9.totals.cash)}</td></tr></tbody></table>
          <p className="tiny faint" style={{ padding: '8px 14px' }}>Compare these totals with GSTR-1/3B as filed and the audited accounts before preparing GSTR-9/9C. Differences go into the reconciliation statement.</p></Tile>}
      </>}
      {tab === 'notices' && <Notices />}
    </>
  )
}
function EwbModal({ row, onClose }) {
  const api = useApi(); const run = useRun(); const [v, setV] = useState(''); const [km, setKm] = useState('')
  return <Modal title={`E-way bill — ${row.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.tax.recordEwb(row.j.id, { vehicle: v, distanceKm: km }), 'E-way bill recorded (sandbox)')) onClose() }}>Record</Button></>}>
    <div className="form-grid"><Field label="Vehicle number"><input className="input mono" value={v} onChange={(e) => setV(e.target.value.toUpperCase())} placeholder="KA05AB1234" /></Field><Field label="Distance (km)"><input className="input num" value={km} onChange={(e) => setKm(e.target.value)} /></Field></div>
    <p className="tiny faint mt">Validity: 1 day per 200 km (regular cargo).</p></Modal>
}

export function Notices() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const ids = visibleEntityIds(db, user)
  const list = (db.notices || []).filter((n) => ids.has(n.entityId)).sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || a.replyBy.localeCompare(b.replyBy))
  const [adding, setAdding] = useState(false); const [note, setNote] = useState({})
  const [f, setF] = useState({ entityId: [...ids][0] || '', dept: 'GST', section: '', ref: '', period: '', replyBy: today, demand: '', summary: '' })
  const next = { received: 'drafting', drafting: 'replied', replied: 'closed', hearing: 'closed' }
  return (
    <>
      <div className="row mb"><span className="small muted grow">GST, income-tax, TDS and MCA notices with reply deadlines — linked to the Compliance Risk Radar.</span>{can(user, 'itr.edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Record notice</Button>}</div>
      {!list.length ? <Empty icon={Gavel} title="No notices" /> : list.map((n) => { const e = db.entities.find((x) => x.id === n.entityId); const days = Math.round((Date.parse(n.replyBy) - Date.parse(today)) / 86400000); return (
        <Tile key={n.id} className="mb">
          <div className="row top"><Gavel size={18} className="faint" /><div className="grow"><b>{e?.tradeName} — {n.dept} · {n.section}</b><div className="tiny faint mono">{n.ref} · {n.period}</div><div className="small mt-s">{n.summary}</div>{n.demand > 0 && <div className="small">Demand / amount in question: <b>{inr(n.demand)}</b></div>}</div>
            <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}><Chip tone={G.NOTICE_STATUS[n.status].tone} dot>{G.NOTICE_STATUS[n.status].label}</Chip>{n.status !== 'closed' && <Chip tone={days < 0 ? 'bad' : days <= 3 ? 'warn' : 'neutral'} pulse={days >= 0 && days <= 2}>{days < 0 ? `reply overdue ${-days}d` : `reply by ${fmtShort(n.replyBy)}`}</Chip>}</div></div>
          <div className="tiny faint mt-s">{n.history.map((h, i) => <span key={i}>{i ? ' → ' : ''}{h.status}{h.note ? ` (${h.note})` : ''}</span>)}</div>
          {n.status !== 'closed' && can(user, 'itr.edit') && <div className="row mt-s"><input className="input" style={{ maxWidth: 360 }} placeholder={next[n.status] === 'closed' ? 'Outcome (required to close)' : 'Note'} value={note[n.id] || ''} onChange={(ev) => setNote({ ...note, [n.id]: ev.target.value })} /><Button size="sm" onClick={() => run(() => api.tax.updateNotice(n.id, { status: next[n.status], note: note[n.id] || '' }), 'Updated')}>Mark {G.NOTICE_STATUS[next[n.status]].label.toLowerCase()}</Button></div>}
        </Tile>) })}
      {adding && <Modal title="Record a notice" onClose={() => setAdding(false)} footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.tax.addNotice(f.entityId, { ...f, demand: Number(f.demand) || 0 }), 'Notice recorded')) setAdding(false) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Client"><select className="select" value={f.entityId} onChange={(ev) => setF({ ...f, entityId: ev.target.value })}>{db.entities.filter((x) => ids.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.tradeName}</option>)}</select></Field>
          <Field label="Department"><select className="select" value={f.dept} onChange={(ev) => setF({ ...f, dept: ev.target.value })}>{['GST', 'Income Tax', 'TDS', 'MCA'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Section / form"><input className="input" value={f.section} onChange={(ev) => setF({ ...f, section: ev.target.value })} placeholder="e.g. ASMT-10, 143(1)(a)" /></Field><Field label="Reference / DIN"><input className="input mono" value={f.ref} onChange={(ev) => setF({ ...f, ref: ev.target.value })} /></Field>
          <Field label="Period"><input className="input" value={f.period} onChange={(ev) => setF({ ...f, period: ev.target.value })} /></Field><Field label="Reply by"><input type="date" className="input" value={f.replyBy} onChange={(ev) => setF({ ...f, replyBy: ev.target.value })} /></Field>
          <Field label="Demand ₹"><input className="input num" value={f.demand} onChange={(ev) => setF({ ...f, demand: ev.target.value })} /></Field><Field label="Summary"><input className="input" value={f.summary} onChange={(ev) => setF({ ...f, summary: ev.target.value })} /></Field></div></Modal>}
    </>
  )
}

/* ---------------- Compliance Control Centre ---------------- */
export function ControlCentre() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const radar = useMemo(() => riskRadar(db, user, today), [db, user, today])
  const rows = useMemo(() => obligationRows(db, today, user), [db, today, user])
  const worst = (eid, cat) => {
    const r = rows.filter((x) => x.entityId === eid && x.category === cat && x.days <= 30 && (x.state !== 'filed' || x.days >= -45))
    if (!r.length) return null
    if (r.some((x) => x.overdue)) return 'bad'
    if (r.some((x) => x.state !== 'filed' && x.days <= 7)) return 'warn'
    if (r.some((x) => x.state !== 'filed')) return 'info'
    return 'ok'
  }
  const cats = CATEGORIES.filter((c) => rows.some((r) => r.category === c))
  const color = { bad: 'var(--bad)', warn: 'var(--warn)', info: 'var(--info)', ok: 'var(--ok)' }
  return (
    <div className="col gap-l">
      <div className="grid g3">{['high', 'medium', 'low'].map((l) => <Tile key={l}><div className="small muted">{l === 'high' ? 'High-risk clients' : l === 'medium' ? 'Medium risk' : 'Low risk'}</div><div className="big-num" style={{ color: l === 'high' ? 'var(--bad)' : l === 'medium' ? 'var(--warn)' : 'var(--ok)' }}>{radar.filter((r) => r.level === l).length}</div></Tile>)}</div>
      <Tile title="Compliance matrix — next 30 days and recent filings" action={<span className="row tiny faint">{Object.entries({ bad: 'overdue', warn: 'due ≤ 7 days', info: 'open', ok: 'filed' }).map(([k, v]) => <span key={k} className="row" style={{ gap: 4 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: color[k], display: 'inline-block' }} />{v}</span>)}</span>} pad={false}>
        <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>Risk</th>{cats.map((c) => <th key={c} className="center tiny">{c}</th>)}</tr></thead>
          <tbody>{radar.map((r) => <tr key={r.entity.id} className="click" onClick={() => nav(`/clients/${r.entity.id}?tab=compliance`)}><td className="small"><b>{r.entity.tradeName}</b></td><td style={{ minWidth: 110 }}><div className="row"><div className="grow"><Bar value={r.score} max={100} tone={r.level === 'high' ? 'bad' : r.level === 'medium' ? 'warn' : 'ok'} /></div><span className="tiny num">{r.score}</span></div></td>
            {cats.map((c) => { const w = worst(r.entity.id, c); return <td key={c} className="center">{w ? <span title={c} style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: color[w], opacity: 0.85 }} /> : <span className="faint">·</span>}</td> })}</tr>)}</tbody></table></div>
      </Tile>
      <Tile title="Compliance Risk Radar — why each client is flagged">{radar.filter((r) => r.score > 0).slice(0, 12).map((r) => <div key={r.entity.id} className="list-item top"><ShieldAlert size={16} style={{ color: r.level === 'high' ? 'var(--bad)' : r.level === 'medium' ? 'var(--warn)' : 'var(--text-3)', flex: 'none', marginTop: 2 }} /><div className="grow small"><b>{r.entity.tradeName}</b> <Chip tone={r.level === 'high' ? 'bad' : r.level === 'medium' ? 'warn' : 'neutral'}>{r.score}</Chip>{r.reasons.slice(0, 4).map((x, i) => <div key={i} className="tiny click" onClick={() => nav(x.link)}>+{x.pts} · {x.text}</div>)}</div></div>)}</Tile>
      <p className="tiny faint">Points: overdue statutory filing 25 · due within 7 days with documents pending 15 · open notice 10–20 · DSC expired 10 / expiring 5. Capped at 100.</p>
    </div>
  )
}

/* ---------------- MCA meetings & resolutions ---------------- */
export function Meetings() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const ids = visibleEntityIds(db, user)
  const ents = db.entities.filter((e) => ids.has(e.id) && (e.cin || e.llpin))
  const list = (db.meetings || []).filter((m) => ids.has(m.entityId)).sort((a, b) => b.date.localeCompare(a.date))
  const [adding, setAdding] = useState(false); const [res, setRes] = useState(null); const [srn, setSrn] = useState({})
  const [f, setF] = useState({ entityId: ents[0]?.id || '', type: 'Board meeting', date: today, agenda: '' })
  const [r, setR] = useState({ text: '', kind: 'ordinary' })
  const edit = can(user, 'itr.edit')
  return (
    <Tile title="Meetings & resolutions register" action={edit && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Record meeting</Button>} pad={false}>
      {!list.length ? <Empty title="No meetings recorded" /> : list.map((m) => { const e = db.entities.find((x) => x.id === m.entityId); return (
        <div key={m.id} className="list-item top">
          <FileSignature size={16} className="faint" style={{ marginTop: 2 }} />
          <div className="grow small"><b>{e?.tradeName} — {m.type}</b> · {fmtDate(m.date)} {m.minutesSigned ? <Chip tone="ok">minutes signed</Chip> : <Chip tone="warn">minutes pending</Chip>}<div className="tiny muted">{m.agenda}</div>
            {m.resolutions.map((x) => { const days = Math.round((Date.parse(today) - Date.parse(m.date)) / 86400000); return <div key={x.id} className="row tiny mt-s" style={{ gap: 6 }}><Chip tone={x.kind === 'special' ? 'violet' : x.kind === 'board_mgt14' ? 'info' : 'neutral'}>{x.kind === 'board_mgt14' ? 'board · MGT-14' : x.kind}</Chip><span className="grow">{x.text}</span>{x.mgt14Required && (x.mgt14 ? <span className="mono">SRN {x.mgt14.srn}</span> : <><Chip tone={days > 30 ? 'bad' : 'warn'}>{days > 30 ? `MGT-14 late (${days - 30}d)` : `MGT-14 due in ${30 - days}d`}</Chip>{can(user, 'tasks.file') && <><input className="input mono" style={{ width: 120 }} placeholder="SRN" value={srn[x.id] || ''} onChange={(ev) => setSrn({ ...srn, [x.id]: ev.target.value.toUpperCase() })} /><Button size="xs" onClick={() => run(() => api.tax.fileMgt14(m.id, x.id, { srn: srn[x.id] }), 'MGT-14 recorded')}>Filed</Button></>}</>)}</div> })}
            {edit && !m.minutesSigned && <div className="row mt-s"><Button size="xs" icon={Plus} onClick={() => { setR({ text: '', kind: 'ordinary' }); setRes(m) }}>Resolution</Button><Button size="xs" disabled={!m.resolutions.length} onClick={() => run(() => api.tax.signMinutes(m.id), 'Minutes signed')}>Sign minutes</Button></div>}
          </div>
        </div>) })}
      {adding && <Modal title="Record a meeting" onClose={() => setAdding(false)} footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.tax.addMeeting(f.entityId, f), 'Meeting recorded')) setAdding(false) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Company / LLP"><select className="select" value={f.entityId} onChange={(ev) => setF({ ...f, entityId: ev.target.value })}>{ents.map((x) => <option key={x.id} value={x.id}>{x.tradeName}</option>)}</select></Field><Field label="Type"><select className="select" value={f.type} onChange={(ev) => setF({ ...f, type: ev.target.value })}>{['Board meeting', 'AGM', 'EGM', 'Partners meeting', 'Committee meeting'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Date"><input type="date" className="input" value={f.date} onChange={(ev) => setF({ ...f, date: ev.target.value })} /></Field><Field label="Agenda"><input className="input" value={f.agenda} onChange={(ev) => setF({ ...f, agenda: ev.target.value })} /></Field></div></Modal>}
      {res && <Modal title={`Resolution — ${res.type} ${fmtShort(res.date)}`} onClose={() => setRes(null)} footer={<><Button onClick={() => setRes(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.tax.addResolution(res.id, r), 'Resolution added')) setRes(null) }}>Add</Button></>}>
        <Field label="Resolution"><textarea className="textarea" rows={3} value={r.text} onChange={(ev) => setR({ ...r, text: ev.target.value })} /></Field>
        <Field label="Type" className="mt"><select className="select" value={r.kind} onChange={(ev) => setR({ ...r, kind: ev.target.value })}><option value="ordinary">Ordinary</option><option value="special">Special (MGT-14)</option><option value="board_mgt14">Board resolution needing MGT-14 (s.179(3))</option></select></Field></Modal>}
    </Tile>
  )
}
