// Client page → Tax records: five boxes, the tax filings (All / IT / GST / TDS / Other, for one year), the tax summary
// of a year, the upcoming tax deadlines and the key tax documents.
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { IdCard, UserRound, MapPin, FileCheck2, Percent, Plus, ListTodo, Calculator, Paperclip, Copy, Pencil, Trash2, CalendarClock, FileText, Gavel, FolderOpen } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToast, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Confirm, Empty, Field, Modal, Seg } from '../../components/ui.jsx'
import CountBox from '../../components/CountBox.jsx'
import Reveal from '../../components/Reveal.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import { can } from '../../domain/rbac.js'
import { OB_LABEL } from '../../domain/compliance.js'
import { CUSTOM, TAX_GROUPS, fyOfKey, formPeriods, itrForm, taxForms, taxSummary } from '../../domain/taxrecords.js'
import { ackDoc, keyTaxDocs, taxDeadlines, taxRows, taxStatus } from '../../state/selectors.js'
import { inr, maskGstin, maskPan } from '../../lib/format.js'
import { fmtDate, fyOf, isoOfMs, prevFy, relDays } from '../../lib/dates.js'
import { stateName } from '../../lib/validate.js'
import '../../styles/dashboard.css'

const PAGE = 15
const DEADLINES = 6
const TABS = { all: 'All', it: 'IT', gst: 'GST', tds: 'TDS', other: 'Other' }
const STATE = { filed: ['Filed', 'ok'], overdue: ['Overdue', 'bad'], pending: ['Not filed yet', 'warn'] }
const GST_FREQ = { monthly: 'Monthly', qrmp: 'Quarterly (QRMP)' }
const KIND = { filed: ['As filed', 'ok'], draft: ['Draft, not filed', 'warn'], projection: ['Projection', 'info'] }
const stateOf = (r) => (r.filed ? 'filed' : r.overdue ? 'overdue' : 'pending')

// A box that only shows information. The ones that filter the table below use CountBox.
const InfoBox = ({ icon: I, label, sub, children }) => (
  <div className="kpi cw-box tx-info"><span className="row sb"><span className="l">{label}</span><I size={15} className="faint" /></span><span className="v">{children}</span><span className="tiny muted">{sub}</span></div>
)

function RecordForm({ entity, record, fyLabel, onClose, onSaved }) {
  const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun()
  const forms = taxForms(today)
  const years = []; for (let fy = fyOf(today); years.length < 8; fy = prevFy(fy)) years.push(fy)
  if (record && !years.some((y) => y.id === fyOfKey(record.period.key).id)) years.push(fyOfKey(record.period.key))
  const periodsOf = (form, fyId) => (form ? formPeriods(form, years.find((y) => y.id === fyId), entity, today) : [])
  const [f, setF] = useState(() => (record
    ? { form: record.form, name: record.form === CUSTOM ? record.name : '', fy: fyOfKey(record.period.key).id, periodKey: record.period.key, gstin: record.gstin || '', dueDate: record.dueDate || '', filedOn: record.filedOn, ackNo: record.ackNo, docId: record.docId || '' }
    : { form: '', name: '', fy: (years.find((y) => y.label === fyLabel) || years[1]).id, periodKey: '', gstin: '', dueDate: '', filedOn: '', ackNo: '', docId: '' }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const periods = periodsOf(f.form, f.fy)
  // a new return, year or period brings its usual due date, which can still be changed
  const choose = (patch) => {
    const next = { ...f, ...patch }; const list = periodsOf(next.form, next.fy)
    const p = list.find((x) => x.key === next.periodKey) || (list.length === 1 ? list[0] : null)
    setF({ ...next, periodKey: p?.key || '', dueDate: p?.due || '' })
  }
  const form = forms.find((x) => x.id === f.form)
  const files = db.documents.filter((d) => d.entityId === entity.id && (d.category === 'Filing acknowledgement' || d.id === f.docId))
  const askGstin = form?.group === 'gst' && entity.gstins.length > 1
  const ready = f.form && (f.form !== CUSTOM || f.name.trim()) && f.periodKey && f.filedOn && f.ackNo.trim() && (!askGstin || f.gstin)
  const save = () => {
    const id = run(() => api.tax.saveTaxRecord(record?.id || null, { entityId: entity.id, form: f.form, name: f.name, periodKey: f.periodKey, gstin: askGstin ? f.gstin : null, dueDate: f.dueDate || null, filedOn: f.filedOn, ackNo: f.ackNo, docId: f.docId || null }), record ? 'Record saved' : 'Record added')
    if (id) onSaved(years.find((y) => y.id === f.fy).label)
  }
  return (
    <Modal title={record ? 'Edit tax record' : 'Add tax record'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ready} onClick={save}>Save</Button></>}>
      <div className="callout small mb">For returns already filed outside this app, for example by a previous CA. Returns still to be filed come from Compliance.</div>
      <div className="form-grid">
        <Field label="Return / form"><select className="select" value={f.form} onChange={(e) => choose({ form: e.target.value, periodKey: '' })}><option value="">Choose…</option>{Object.entries(TAX_GROUPS).map(([g, l]) => <optgroup key={g} label={l}>{forms.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</select></Field>
        <Field label="Year"><select className="select" value={f.fy} onChange={(e) => choose({ fy: e.target.value, periodKey: '' })}>{years.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}</select></Field>
        {f.form === CUSTOM && <Field label="Name of the return" className="span2"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>}
        <Field label="Period"><select className="select" disabled={!f.form} value={f.periodKey} onChange={(e) => choose({ periodKey: e.target.value })}><option value="">Choose…</option>{periods.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></Field>
        <Field label="Due date" hint="usual date, please check"><input type="date" className="input" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></Field>
        {askGstin && <Field label="GSTIN" className="span2"><select className="select" value={f.gstin} onChange={(e) => set({ gstin: e.target.value })}><option value="">Choose…</option>{entity.gstins.map((g) => <option key={g.gstin} value={g.gstin}>{maskGstin(g.gstin)} · {stateName(g.stateCode)}</option>)}</select></Field>}
        <Field label="Filed on"><input type="date" className="input" max={today} value={f.filedOn} onChange={(e) => set({ filedOn: e.target.value })} /></Field>
        <Field label="Acknowledgement no." hint={f.form === 'itr' ? '15 digits' : 'or ARN, token, challan'}><input className="input mono" maxLength={30} value={f.ackNo} onChange={(e) => set({ ackNo: e.target.value })} /></Field>
        <Field label="Acknowledgement file" hint="from Documents, optional" className="span2"><select className="select" value={f.docId} onChange={(e) => set({ docId: e.target.value })}><option value="">None</option>{files.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
      </div>
    </Modal>
  )
}

function Filings({ entity, rows, years, group, fy, onGroup, onYear, onShow }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const toast = useToast(); const nav = useNavigate()
  const [limit, setLimit] = useState(PAGE); const [form, setForm] = useState(null); const [removing, setRemoving] = useState(null)
  const add = can(user, 'tasks.file'); const compliance = can(user, 'compliance.view'); const files = can(user, 'documents.view')
  const work = ['tasks.view_all', 'tasks.view_team', 'tasks.view_own'].some((p) => can(user, p))
  const inYear = rows.filter((r) => fy === 'all' || r.fy.label === fy)
  const list = inYear.filter((r) => group === 'all' || r.group === group)
  const copy = async (ack) => { try { await navigator.clipboard.writeText(ack); toast('Acknowledgement number copied', 'ok') } catch { toast('Could not copy. Select the number and copy it', 'bad') } }
  const items = (r) => {
    const doc = files ? ackDoc(db, r) : null
    return [
      r.task && work && { label: r.filed ? 'View task' : 'Open task', icon: ListTodo, onClick: () => nav(`/work/task/${r.task.id}`) },
      r.itr && compliance && { label: 'View tax computation', icon: Calculator, onClick: () => nav(`/compliance/itr/${r.itr.id}`) },
      r.ruleCode && compliance && { label: 'See in Compliance', icon: CalendarClock, onClick: () => nav(`/compliance?entity=${entity.id}&rule=${r.ruleCode}&status=all`) },
      doc && { label: 'View acknowledgement', icon: Paperclip, onClick: () => nav(`/documents?doc=${doc.id}`) },
      r.ackNo && { label: 'Copy acknowledgement no.', icon: Copy, onClick: () => copy(r.ackNo) },
      r.record && add && { label: 'Edit record', icon: Pencil, onClick: () => setForm({ record: r.record }) },
      r.record && can(user, 'compliance.override') && { label: 'Remove record', icon: Trash2, onClick: () => setRemoving(r) },
    ].filter(Boolean)
  }
  return (
    <Tile pad={false} className="tx-filings">
      <div className="row wrap" style={{ padding: '12px 16px', gap: 10 }}>
        <b style={{ fontSize: 15 }} className="tx-title">Tax filings ({list.length})</b><span className="grow" />
        <select className="select" style={{ width: 'auto' }} aria-label="Year of the returns" value={fy} onChange={(e) => { onYear(e.target.value); setLimit(PAGE) }}>{years.map((y) => <option key={y}>{y}</option>)}<option value="all">All years</option></select>
        {add && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>Add record</Button>}
      </div>
      <div className="x-scroll" style={{ padding: '0 16px 12px' }}><Seg value={group} onChange={(g) => { onGroup(g); setLimit(PAGE) }} options={Object.entries(TABS).map(([k, l]) => [k, `${l} (${inYear.filter((r) => k === 'all' || r.group === k).length})`])} /></div>
      {!list.length ? <Empty icon={FileText} title="No returns here">{rows.length ? 'Try another tab or year.' : 'Returns show here from Compliance, or when you add a record.'}</Empty> : (
        <div className="table-wrap"><table className="table dense aq-table tx-table">
          <thead><tr><th>Return / form</th><th>Period</th><th>Due date</th><th>Filed on</th><th><span className="tx-long">Acknowledgement no.</span><span className="tx-short">Ack. no.</span></th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{list.slice(0, limit).map((r) => {
            const [label, tone] = r.filed ? STATE.filed : r.overdue ? STATE.overdue : OB_LABEL[r.state] || STATE.pending
            return (
              <tr key={r.id}>
                <td className="small"><b>{r.name}</b>{r.sub && <div className="tiny muted">{r.sub}</div>}{r.gstin && entity.gstins.length > 1 && <div className="tiny faint mono">{maskGstin(r.gstin)}</div>}</td>
                <td className="small">{r.period}</td>
                <td className="small nowrap">{fmtDate(r.due)}</td>
                <td className="small nowrap">{fmtDate(r.filedOn)}{r.late && <div className="tiny" style={{ color: 'var(--bad)' }}>filed late</div>}</td>
                <td className="mono tiny tx-ack">{r.ackNo || '—'}</td>
                <td><Chip tone={tone} dot>{label}</Chip>{r.note && <div className="tiny muted">{r.note}</div>}</td>
                <td><RowMenu label={`Actions for ${r.name} ${r.period}`} items={items(r)} /></td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {list.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((x) => x + PAGE)}>Show {Math.min(PAGE, list.length - limit)} more</Button></div>}
      {form && <RecordForm entity={entity} record={form.record} fyLabel={fy} onClose={() => setForm(null)} onSaved={(label) => { setForm(null); onShow({ group: '', fy: label }) }} />}
      {removing && <Confirm title="Remove this tax record?" tone="danger" confirmLabel="Remove" body={<span className="small">{removing.name}, {removing.period}. The activity log keeps a record of it.</span>} onClose={() => setRemoving(null)} onConfirm={() => { if (run(() => api.tax.removeTaxRecord(removing.id), 'Record removed')) setRemoving(null) }} />}
    </Tile>
  )
}

function Summary({ entity, year, onYear }) {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate()
  const recs = (db.itrRecords || []).filter((r) => r.entityId === entity.id).sort((a, b) => b.ay.localeCompare(a.ay))
  const rec = recs.find((r) => r.fyLabel === year) || recs.find((r) => !r.estimate) || recs[0] // a real year before a projection
  if (!rec) return <Tile title="Tax summary"><Empty icon={Calculator} title="No tax figures yet">They appear once this client has an ITR record in Compliance.</Empty></Tile>
  const s = taxSummary(rec, entity.type); const [label, tone] = KIND[s.kind]
  const lines = [['Turnover', s.turnover ? inr(s.turnover) : '—'], ['Taxable income', inr(s.taxable)], ['Income tax liability', inr(s.liability)], ['TDS deducted', `− ${inr(s.tds)}`], ['Advance and other tax paid', `− ${inr(s.otherPaid)}`]]
  return (
    <Tile title="Tax summary" className="tx-summary" action={<select className="select" style={{ width: 'auto' }} aria-label="Tax summary year" value={rec.fyLabel} onChange={(e) => onYear(e.target.value)}>{recs.map((r) => <option key={r.id}>{r.fyLabel}</option>)}</select>}>
      <div className="row sb mb-s"><Chip tone={tone} dot>{label}</Chip>{can(user, 'compliance.view') && <Button size="xs" onClick={() => nav(`/compliance/itr/${rec.id}`)}>View computation</Button>}</div>
      {lines.map(([l, v]) => <div key={l} className="tx-line small"><span>{l}</span><span className="num">{v}</span></div>)}
      <div className="tx-line tx-net"><b>{s.netLabel}</b><b className="num" style={{ color: s.net < 0 ? 'var(--ok)' : undefined }}>{inr(Math.abs(s.net))}</b></div>
      <div className="tiny faint mt-s">Uses the demo tax rules ({s.ruleset}). A CA must check these figures before use.</div>
    </Tile>
  )
}

function Deadlines({ rows, entity }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [all, setAll] = useState(false)
  const list = taxDeadlines(db, rows, entity.id, today)
  const work = ['tasks.view_all', 'tasks.view_team', 'tasks.view_own'].some((p) => can(user, p)); const compliance = can(user, 'compliance.view')
  const open = (x) => (x.kind === 'notice' ? compliance && (() => nav('/compliance?view=gst&desk=notices')) : x.row.task && work ? () => nav(`/work/task/${x.row.task.id}`) : x.row.ruleCode && compliance && (() => nav(`/compliance?entity=${entity.id}&rule=${x.row.ruleCode}&status=all`)))
  return (
    <Tile title={`Upcoming tax deadlines (${list.length})`} className="tx-deadlines">
      {!list.length && <Empty icon={CalendarClock} title="No tax deadlines" />}
      {(all ? list : list.slice(0, DEADLINES)).map((x) => {
        const go = open(x); const Row = go ? 'button' : 'div'
        return (
          <Row key={x.id} {...(go ? { type: 'button', onClick: go } : {})} className={`cw-due small ${go ? '' : 'tx-flat'}`}>
            <span>{x.kind === 'notice' && <Gavel size={13} className="faint tx-gavel" />}<b>{x.title}</b><span className="tiny muted" style={{ display: 'block' }}>{x.sub}</span></span>
            <span className="nowrap" style={{ textAlign: 'right', color: x.date < today ? 'var(--bad)' : undefined }}>{fmtDate(x.date)}<span className="tiny" style={{ display: 'block' }}>{x.date < today ? `overdue, ${relDays(x.date, today)}` : relDays(x.date, today)}</span></span>
          </Row>
        )
      })}
      {!all && list.length > DEADLINES && <Button size="sm" className="mt-s" onClick={() => setAll(true)}>Show all {list.length}</Button>}
    </Tile>
  )
}

export default function TaxRecords({ entity }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const set = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); setSp(n) }
  const rows = taxRows(db, today, entity.id)
  const { itr, gst } = taxStatus(rows, today)
  const thisYear = fyOf(today).label
  const years = [...new Set([thisYear, ...rows.map((r) => r.fy.label)])].sort().reverse()
  const group = TABS[sp.get('group')] ? sp.get('group') : 'all'
  const fy = sp.get('fy') === 'all' || years.includes(sp.get('fy')) ? sp.get('fy') : thisYear
  const main = entity.gstins.find((g) => g.primary) || entity.gstins[0]
  const more = entity.gstins.length - 1
  const docs = can(user, 'documents.view') ? keyTaxDocs(db, entity.id) : null
  const itrState = itr && STATE[stateOf(itr)]
  return (
    <div className="col gap-l">
      <div className="cw-boxes five tx-boxes">
        <InfoBox icon={UserRound} label="Tax profile" sub={[itrForm(entity), entity.tan && 'deducts TDS'].filter(Boolean).join(' · ')}>{entity.type}</InfoBox>
        <InfoBox icon={IdCard} label="PAN" sub="Permanent account number"><Reveal entityId={entity.id} field="pan" masked={maskPan(entity.pan)} /></InfoBox>
        <InfoBox icon={MapPin} label="GSTIN" sub={main ? `${stateName(main.stateCode)} · ${GST_FREQ[main.frequency] || main.frequency}${more ? ` · +${more} more` : ''}` : 'No GST registration'}>{main ? <Reveal entityId={entity.id} field="gstin" masked={maskGstin(main.gstin)} /> : 'Not registered'}</InfoBox>
        {itr ? <CountBox icon={FileCheck2} label={`ITR status (${itr.fy.label})`} value={itrState[0]} tone={itrState[1]} sub={itr.filed ? `filed on ${fmtDate(itr.filedOn)}` : itr.due ? `due ${fmtDate(itr.due)}` : ''} on={group === 'it' && fy === itr.fy.label} onClick={() => set({ group: 'it', fy: itr.fy.label })} />
          : <InfoBox icon={FileCheck2} label="ITR status" sub="No income tax return yet">—</InfoBox>}
        {gst ? <CountBox icon={Percent} label={`GST status (${gst.period})`} value={STATE[gst.state][0]} tone={STATE[gst.state][1]} sub={gst.returns.every((r) => r.filed) ? gst.returns.map((r) => r.name).join(', ') : `to file: ${gst.returns.filter((r) => !r.filed).map((r) => r.name).join(', ')}`} on={group === 'gst' && fy === gst.fy.label} onClick={() => set({ group: 'gst', fy: gst.fy.label })} />
          : <InfoBox icon={Percent} label="GST status" sub="No GST returns">—</InfoBox>}
      </div>

      <Filings entity={entity} rows={rows} years={years} group={group} fy={fy} onGroup={(g) => set({ group: g === 'all' ? '' : g })} onYear={(y) => set({ fy: y === thisYear ? '' : y })} onShow={set} />

      <div className="tx-split">
        <Summary entity={entity} year={sp.get('sum')} onYear={(y) => set({ sum: y })} />
        <Deadlines rows={rows} entity={entity} />
      </div>

      {docs && <Tile title="Key tax documents" className="tx-docs" action={<Button size="sm" icon={FolderOpen} onClick={() => nav(`/documents?entity=${entity.id}`)}>View all documents</Button>}>
        {!docs.length ? <Empty icon={FileText} title="No tax documents yet" /> : <div className="tx-doc-grid">{docs.map((d) => (
          <button key={d.id} type="button" className="cw-due small" onClick={() => nav(`/documents?doc=${d.id}`)}>
            <span className="row" style={{ gap: 9, minWidth: 0 }}><FileText size={15} className="faint" style={{ flex: 'none' }} /><span style={{ minWidth: 0 }}><b>{d.title}</b><span className="tiny muted" style={{ display: 'block' }}>{d.category} · added {fmtDate(isoOfMs(d.versions.at(-1).at))}</span></span></span>
          </button>
        ))}</div>}
      </Tile>}
    </div>
  )
}
