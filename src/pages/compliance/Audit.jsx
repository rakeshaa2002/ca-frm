// Audit engagement files (blueprint §9 Audit): programme by area, workpapers with preparer/reviewer,
// sampling notes, findings with management responses, materiality planning and three-level sign-off with UDIN.
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, FilePlus2, Check, CornerUpLeft, Plus, ShieldCheck, Lock, AlertTriangle, FolderSearch, Calculator } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Empty, Check2, Avatar } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import { can, canSeeEntity } from '../../domain/rbac.js'
import * as A from '../../domain/audit.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { fyOf } from '../../lib/dates.js'
import { userName } from '../../state/selectors.js'
import { inrP, inrShort } from '../../lib/format.js'
import { fmtDate, fmtDateTime, fmtShort } from '../../lib/dates.js'

export function AuditList() {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const files = (db.auditFiles || []).filter((f) => canSeeEntity(db, user, f.entityId))
  const [creating, setCreating] = useState(false); const [form, setForm] = useState({ entityId: '', type: 'statutory' })
  const candidates = db.entities.filter((e) => canSeeEntity(db, user, e.id) && db.engagements.some((g) => g.entityId === e.id && ['stat_audit', 'tax_audit'].includes(g.service)))
  return (
    <>
      <div className="row mb"><span className="small muted grow">Engagement files for statutory, internal and tax audits — programme, workpapers, sampling, findings and sign-offs in one place.</span>{can(user, 'tasks.review') && <Button variant="primary" icon={Plus} onClick={() => { setForm({ entityId: candidates[0]?.id || '', type: 'statutory' }); setCreating(true) }}>Open audit file</Button>}</div>
      {!files.length ? <Empty icon={FolderSearch} title="No audit files" /> : <div className="grid g2">{files.map((f) => {
        const p = A.auditProgress(f); const st = A.auditStage(f); const e = db.entities.find((x) => x.id === f.entityId)
        return <Tile key={f.id} onClick={() => nav(`/compliance/audit/${f.id}`)}>
          <div className="row top"><Ring value={p.steps ? p.done / p.steps : 0} size={46} stroke={5} tone={st === 'signed' ? 'ok' : 'accent'}>{Math.round((p.done / (p.steps || 1)) * 100)}</Ring>
            <div className="grow"><b>{e?.tradeName}</b><div className="small muted">{f.title}</div><div className="row wrap gap-s mt-s"><Chip tone={A.STAGE[st].tone} dot>{A.STAGE[st].label}</Chip>{p.toReview > 0 && <Chip tone="violet">{p.toReview} WP to review</Chip>}{p.openFindings > 0 && <Chip tone={p.openHigh ? 'bad' : 'warn'}>{p.openFindings} open finding(s)</Chip>}{f.signoffs.partner && <Chip tone="ok"><Lock size={11} />UDIN {f.signoffs.partner.udin}</Chip>}</div></div></div>
          <div className="row tiny faint mt-s"><span>{p.workpapers} workpapers · {p.samples} samples</span><span className="grow" /><span>{A.SIGNOFF_LEVELS.map(([k]) => (f.signoffs[k] ? '●' : '○')).join(' ')}</span></div>
        </Tile>
      })}</div>}
      {creating && <Modal title="Open an audit file" onClose={() => setCreating(false)} footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" disabled={!form.entityId} onClick={() => { const id = run(() => api.audit.create(form.entityId, { type: form.type }), 'Audit file opened from the standard programme'); if (id) { setCreating(false); nav(`/compliance/audit/${id}`) } }}>Open file</Button></>}>
        <div className="form-grid"><Field label="Client"><select className="select" value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })}>{candidates.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
          <Field label="Type"><select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{Object.entries(A.AUDIT_TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></Field></div>
        <p className="tiny faint mt">Creates the standard programme for the previous financial year, with areas and steps you can adapt. Engagement-team access rules apply.</p>
      </Modal>}
    </>
  )
}

function WorkpaperModal({ file, areaKey, onClose }) {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ title: '', conclusion: '', docId: '' })
  const docs = db.documents.filter((d) => d.entityId === file.entityId && d.versions.at(-1).scan === 'clean')
  return <Modal title={`New workpaper — area ${areaKey}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.title.trim()} onClick={() => { if (run(() => api.audit.addWorkpaper(file.id, areaKey, { ...f, docId: f.docId || null }), 'Workpaper prepared — sent for review')) onClose() }}>Save as prepared</Button></>}>
    <Field label="Title"><input className="input" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Debtor confirmations — summary" /></Field>
    <Field label="Work done & conclusion" className="mt"><textarea className="textarea" rows={4} value={f.conclusion} onChange={(e) => setF({ ...f, conclusion: e.target.value })} /></Field>
    <Field label="Evidence from the client's document library (optional)" className="mt"><select className="select" value={f.docId} onChange={(e) => setF({ ...f, docId: e.target.value })}><option value="">—</option>{docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
  </Modal>
}
function SampleModal({ file, areaKey, onClose }) {
  const api = useApi(); const run = useRun()
  const [f, setF] = useState({ population: '', populationValue: '', size: '', method: 'Random (systematic)', exceptions: 0, notes: '' })
  return <Modal title={`Record sample — area ${areaKey}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.audit.addSample(file.id, areaKey, { ...f, populationValue: Math.round(Number(f.populationValue || 0) * 100) }), 'Sample recorded')) onClose() }}>Save</Button></>}>
    <div className="form-grid"><Field label="Population (items)"><input className="input num" value={f.population} onChange={(e) => setF({ ...f, population: e.target.value })} /></Field><Field label="Population value ₹ (optional)"><input className="input num" value={f.populationValue} onChange={(e) => setF({ ...f, populationValue: e.target.value })} /></Field>
      <Field label="Sample size"><input className="input num" value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} /></Field><Field label="Selection method"><select className="select" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['Random (systematic)', 'Monetary unit sampling', 'Haphazard', 'Judgemental — high value', '100% above threshold'].map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Exceptions found"><input className="input num" value={f.exceptions} onChange={(e) => setF({ ...f, exceptions: e.target.value })} /></Field><Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
  </Modal>
}
function FindingModal({ file, onClose }) {
  const api = useApi(); const run = useRun()
  const [f, setF] = useState({ areaKey: file.areas[0].key, severity: 'medium', title: '', detail: '', recommendation: '' })
  return <Modal title="Raise a finding" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.title.trim()} onClick={() => { if (run(() => api.audit.raiseFinding(file.id, f), 'Finding raised')) onClose() }}>Raise</Button></>}>
    <div className="form-grid"><Field label="Area"><select className="select" value={f.areaKey} onChange={(e) => setF({ ...f, areaKey: e.target.value })}>{file.areas.map((a) => <option key={a.key} value={a.key}>{a.key} · {a.label}</option>)}</select></Field>
      <Field label="Severity"><select className="select" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{Object.entries(A.FINDING_SEVERITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
      <Field label="Finding" className="span2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Detail" className="span2"><textarea className="textarea" rows={2} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></Field>
      <Field label="Recommendation" className="span2"><textarea className="textarea" rows={2} value={f.recommendation} onChange={(e) => setF({ ...f, recommendation: e.target.value })} /></Field></div>
  </Modal>
}
function Planning({ file, locked }) {
  const { user } = useSession(); const { db } = useDb(); const api = useApi(); const run = useRun()
  const pl = file.planning
  const [f, setF] = useState({ materiality: pl.materiality ? pl.materiality / 100 : '', performanceMateriality: pl.performanceMateriality ? pl.performanceMateriality / 100 : '', basis: pl.basis, risks: pl.risks.length ? pl.risks : [{ area: '', level: 'medium', response: '' }] })
  const edit = can(user, 'tasks.review') && !locked
  return (
    <div className="grid g2">
      <Tile title="Materiality">
        <div className="form-grid"><Field label="Overall materiality ₹"><input className="input num" disabled={!edit} value={f.materiality} onChange={(e) => setF({ ...f, materiality: e.target.value })} /></Field>
          <Field label="Performance materiality ₹" hint="usually 50–75% of overall"><input className="input num" disabled={!edit} value={f.performanceMateriality} onChange={(e) => setF({ ...f, performanceMateriality: e.target.value })} /></Field>
          <Field label="Benchmark & basis" className="span2"><input className="input" disabled={!edit} value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })} placeholder="e.g. 0.5% of revenue" /></Field></div>
        {pl.approvedBy && <div className="tiny faint mt-s">Approved by {userName(db, pl.approvedBy)} · {fmtDateTime(pl.approvedAt)}</div>}
      </Tile>
      <Tile title="Significant risks & planned response">
        {f.risks.map((r, i) => <div key={i} className="row wrap mb-s"><input className="input grow" disabled={!edit} placeholder="Risk area" value={r.area} onChange={(e) => setF({ ...f, risks: f.risks.map((x, k) => (k === i ? { ...x, area: e.target.value } : x)) })} /><select className="select" style={{ width: 'auto' }} disabled={!edit} value={r.level} onChange={(e) => setF({ ...f, risks: f.risks.map((x, k) => (k === i ? { ...x, level: e.target.value } : x)) })}>{['low', 'medium', 'high'].map((l) => <option key={l}>{l}</option>)}</select><input className="input" style={{ flex: '1 1 100%' }} disabled={!edit} placeholder="Audit response" value={r.response} onChange={(e) => setF({ ...f, risks: f.risks.map((x, k) => (k === i ? { ...x, response: e.target.value } : x)) })} /></div>)}
        {edit && <Button size="xs" icon={Plus} onClick={() => setF({ ...f, risks: [...f.risks, { area: '', level: 'medium', response: '' }] })}>Add risk</Button>}
      </Tile>
      {edit && <div className="row"><Button variant="primary" onClick={() => run(() => api.audit.setPlanning(file.id, { ...f, materiality: Math.round(Number(f.materiality) * 100), performanceMateriality: Math.round(Number(f.performanceMateriality) * 100) }), 'Planning approved')}>Approve planning</Button></div>}
    </div>
  )
}

export function AuditFile() {
  const { id } = useParams(); const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const file = (db.auditFiles || []).find((f) => f.id === id)
  const [tab, setTab] = useState('programme'); const [areaKey, setAreaKey] = useState('A'); const [modal, setModal] = useState(null); const [note, setNote] = useState({}); const [udin, setUdin] = useState('')
  const entity = file && db.entities.find((e) => e.id === file.entityId)
  const anomalies = useMemo(() => { if (!file || !db.books.settings[file.entityId]) return []; const fy = fyOf(today); try { return detectAnomalies(db.books, file.entityId, { from: fy.start, to: today }) } catch { return [] } }, [db, file, today])
  if (!file) return <Empty title="Audit file not found" />
  if (!canSeeEntity(db, user, file.entityId)) return <Empty title="You don’t have access to this client" />
  const p = A.auditProgress(file); const stage = A.auditStage(file); const locked = !!file.signoffs.partner
  const area = file.areas.find((a) => a.key === areaKey) || file.areas[0]
  const docTitle = (docId) => db.documents.find((d) => d.id === docId)?.title
  return (
    <>
      <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav('/compliance?view=audit')}>Audit files</Button>
      <PageHeader title={entity?.tradeName} subtitle={file.title} actions={<div className="row"><Ring value={p.done / (p.steps || 1)} size={46} stroke={5} tone={locked ? 'ok' : 'accent'}>{Math.round((p.done / (p.steps || 1)) * 100)}</Ring><div className="small"><Chip tone={A.STAGE[stage].tone} dot>{A.STAGE[stage].label}</Chip><div className="tiny muted mt-s">{p.done}/{p.steps} steps · {p.reviewed}/{p.workpapers} WPs reviewed</div></div></div>} />
      {locked && <div className="callout small mb row"><Lock size={14} />Signed {fmtDate(file.signedAt)} by {userName(db, file.signoffs.partner.by)} · UDIN <b className="mono">{file.signoffs.partner.udin}</b>. The file is locked; changes need a post-signing note.</div>}
      <Tabs value={tab} onChange={setTab} tabs={[['programme', 'Programme & workpapers', p.toReview || null], ['planning', 'Planning'], ['findings', 'Findings', p.openFindings || null], ['signoff', 'Sign-off']]} />
      {tab === 'programme' && (
        <div className="side-split">
          <Tile pad={false}>{file.areas.map((a) => { const d = a.steps.filter((s) => s.done).length; return <button key={a.key} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: a.key === area.key ? 'var(--accent-soft)' : 'transparent' }} onClick={() => setAreaKey(a.key)}><b className="mono small" style={{ width: 18 }}>{a.key}</b><span className="grow small">{a.label}<div className="tiny faint">{d}/{a.steps.length} steps · {a.workpapers.length} WP</div></span>{d === a.steps.length ? <Check size={14} style={{ color: 'var(--ok)' }} /> : a.workpapers.some((w) => w.status !== 'reviewed') ? <span className="tiny" style={{ color: 'var(--violet)' }}>●</span> : null}</button> })}</Tile>
          <div className="col gap">
            <Tile title={`${area.key} · ${area.label} — programme`}>{area.steps.map((s) => <Check2 key={s.id} done={s.done} disabled={locked} onClick={() => run(() => api.audit.toggleStep(file.id, area.key, s.id, !s.done))}><span className="small">{s.text}</span>{s.done && <span className="tiny faint"> · {userName(db, s.by)} {fmtShort(new Date(s.at).toISOString().slice(0, 10))}</span>}</Check2>)}</Tile>
            <Tile title="Workpapers" action={!locked && <Button size="sm" icon={FilePlus2} onClick={() => setModal({ t: 'wp' })}>Add workpaper</Button>} pad={false}>
              {!area.workpapers.length ? <Empty title="No workpapers in this area yet" /> : area.workpapers.map((w) => (
                <div key={w.id} className="list-item top">
                  <b className="mono small" style={{ width: 28 }}>{w.ref}</b>
                  <div className="grow small"><b>{w.title}</b>{w.conclusion && <div className="muted">{w.conclusion}</div>}{w.docId && <div className="tiny" style={{ color: 'var(--accent)' }}>Evidence: {docTitle(w.docId)}</div>}
                    <div className="tiny faint">Prepared {userName(db, w.preparedBy)} {fmtDateTime(w.preparedAt)}{w.reviewedBy ? ` · reviewed ${userName(db, w.reviewedBy)} ${fmtDateTime(w.reviewedAt)}` : ''}</div>
                    {w.reviewNotes.map((n, i) => <div key={i} className="tiny" style={{ color: 'var(--risk)' }}>Review note ({userName(db, n.by)}): {n.text}</div>)}
                    {!locked && w.status === 'prepared' && can(user, 'tasks.review') && w.preparedBy !== user.id && <div className="row mt-s"><input className="input" style={{ maxWidth: 320 }} placeholder="Review note (needed to return)" value={note[w.id] || ''} onChange={(e) => setNote({ ...note, [w.id]: e.target.value })} /><Button size="xs" variant="primary" icon={Check} onClick={() => run(() => api.audit.reviewWorkpaper(file.id, w.id, { ok: true, note: note[w.id] || '' }), 'Reviewed')}>Reviewed</Button><Button size="xs" icon={CornerUpLeft} onClick={() => run(() => api.audit.reviewWorkpaper(file.id, w.id, { ok: false, note: note[w.id] || '' }), 'Returned to preparer')}>Return</Button></div>}
                    {!locked && w.status === 'returned' && <Button size="xs" className="mt-s" onClick={() => run(() => api.audit.resubmitWorkpaper(file.id, w.id, {}), 'Resubmitted')}>Resubmit after fixing</Button>}
                  </div>
                  <Chip tone={w.status === 'reviewed' ? 'ok' : w.status === 'returned' ? 'risk' : 'violet'} dot>{w.status === 'prepared' ? 'To review' : w.status}</Chip>
                </div>))}
            </Tile>
            <Tile title="Sampling" action={!locked && <Button size="sm" icon={Calculator} onClick={() => setModal({ t: 'sample' })}>Record sample</Button>} pad={false}>
              {!area.samples.length ? <Empty title="No samples recorded" /> : <table className="table dense"><thead><tr><th>Method</th><th className="amt">Population</th><th className="amt">Sample</th><th className="amt">Coverage</th><th className="amt">Exceptions</th><th>Notes</th></tr></thead>
                <tbody>{area.samples.map((s) => <tr key={s.id}><td className="small">{s.method}</td><td className="amt">{s.population}{s.populationValue ? <div className="tiny faint">{inrShort(s.populationValue / 100)}</div> : null}</td><td className="amt">{s.size}</td><td className="amt">{Math.round((s.size / s.population) * 1000) / 10}%</td><td className="amt" style={{ color: s.exceptions ? 'var(--bad)' : undefined }}>{s.exceptions}</td><td className="tiny">{s.notes}</td></tr>)}</tbody></table>}
            </Tile>
            {anomalies.length > 0 && ['C', 'E', 'G', 'B'].includes(area.key) && <Tile title={<span className="row gap-s"><AlertTriangle size={14} />Ledger analytics from the client's books ({anomalies.length})</span>} action={<Button size="xs" onClick={() => nav(`/accounting/${file.entityId}`)}>Open books</Button>}>{anomalies.slice(0, 5).map((a, i) => <div key={i} className="list-item small"><Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.rule}</Chip><span className="grow">{a.title}</span>{a.amount ? <span className="num">{inrP(a.amount)}</span> : null}</div>)}<p className="tiny faint">Same exception engine accountants see before sign-off; consider them in sample selection.</p></Tile>}
          </div>
        </div>
      )}
      {tab === 'planning' && <Planning file={file} locked={locked} />}
      {tab === 'findings' && <>
        <div className="row mb"><span className="small muted grow">Observations for the management letter / audit report. High-severity findings must be resolved or reported before manager sign-off.</span>{!locked && <Button variant="primary" icon={Plus} onClick={() => setModal({ t: 'finding' })}>Raise finding</Button>}</div>
        {!file.findings.length ? <Empty title="No findings" /> : file.findings.map((x) => (
          <Tile key={x.id} className="mb">
            <div className="row top"><Chip tone={A.FINDING_SEVERITY[x.severity].tone}>{A.FINDING_SEVERITY[x.severity].label}</Chip><div className="grow"><b>{x.title}</b><div className="tiny faint">Area {x.areaKey} · raised by {userName(db, x.raisedBy)} {fmtDateTime(x.at)}</div></div><Chip tone={A.FINDING_STATUS[x.status].tone} dot>{A.FINDING_STATUS[x.status].label}</Chip></div>
            {x.detail && <p className="small mt-s">{x.detail}</p>}{x.recommendation && <p className="small muted">Recommendation: {x.recommendation}</p>}
            <Field label="Management response" className="mt-s"><input className="input" disabled={locked} defaultValue={x.managementResponse} onBlur={(e) => e.target.value !== x.managementResponse && run(() => api.audit.updateFinding(file.id, x.id, { managementResponse: e.target.value }), 'Response recorded')} placeholder="Response, owner and target date" /></Field>
            {!locked && x.status === 'open' && <div className="row mt-s">{can(user, 'tasks.review') && <Button size="xs" onClick={() => run(() => api.audit.updateFinding(file.id, x.id, { status: 'resolved' }), 'Resolved')}>Mark resolved</Button>}<Button size="xs" onClick={() => run(() => api.audit.updateFinding(file.id, x.id, { status: 'reported' }), 'Will be reported')}>Report in letter</Button></div>}
          </Tile>))}
      </>}
      {tab === 'signoff' && (
        <div className="grid g3">{A.SIGNOFF_LEVELS.map(([lvl, label]) => {
          const s = file.signoffs[lvl]; const blockers = A.signoffBlockers(file, lvl, user, { udin })
          return <Tile key={lvl} title={label}>
            {s ? <div className="col gap-s"><div className="row"><Avatar name={userName(db, s.by)} size={30} /><div><b className="small">{userName(db, s.by)}</b><div className="tiny faint">{fmtDateTime(s.at)}</div></div></div>{s.udin && <div className="small">UDIN <b className="mono">{s.udin}</b></div>}<Chip tone="ok" dot><ShieldCheck size={11} />Signed</Chip></div> : <>
              {lvl === 'partner' && <Field label="UDIN" hint="18 characters"><input className="input mono" maxLength={18} value={udin} onChange={(e) => setUdin(e.target.value.toUpperCase())} placeholder="26045612ABCDEF1234" /></Field>}
              {blockers.length ? <div className="col gap-s mt-s">{blockers.map((b) => <div key={b} className="tiny" style={{ color: 'var(--warn)' }}>• {b}</div>)}</div> : <div className="tiny mt-s" style={{ color: 'var(--ok)' }}>All conditions met.</div>}
              <Button className="mt" variant="primary" disabled={!!blockers.length} onClick={() => run(() => api.audit.signoff(file.id, lvl, { udin }), 'Signed off')}>Sign off</Button>
            </>}
          </Tile>
        })}</div>
      )}
      {modal?.t === 'wp' && <WorkpaperModal file={file} areaKey={area.key} onClose={() => setModal(null)} />}
      {modal?.t === 'sample' && <SampleModal file={file} areaKey={area.key} onClose={() => setModal(null)} />}
      {modal?.t === 'finding' && <FindingModal file={file} onClose={() => setModal(null)} />}
    </>
  )
}
