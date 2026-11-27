import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BellRing, FileText, Plus, ShieldAlert, ShieldCheck, Clock, Link2, Check, X, MessageCircle, Mail, Globe, Siren, Search } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday, api as rawApi } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Seg, Modal, Drawer, Field, Empty, Updated, FilterChips } from '../../components/ui.jsx'
import { visibleEntityIds, can } from '../../domain/rbac.js'
import { REQ_STATUS, OPEN_REQ, FOLDERS, SENSITIVITY, nextNudge } from '../../domain/documents.js'
import { DOC_TYPES } from '../../data/templates.js'
import { userName } from '../../state/selectors.js'
import { fmtDate, fmtShort, fmtDateTime, diffDays, addDays } from '../../lib/dates.js'

const CH_ICON = { portal: Globe, whatsapp: MessageCircle, email: Mail }

function NudgeTrail({ rq, today }) {
  const nx = nextNudge(rq, today)
  return (
    <div className="row gap-s" style={{ gap: 4, flexWrap: 'wrap' }}>
      {(rq.nudges || []).map((n, i) => { const I = CH_ICON[n.channel] || BellRing; return <span key={i} title={`${n.channel} · ${fmtShort(n.on)}${n.note ? ` · ${n.note}` : ''}`} className="chip t-neutral" style={{ padding: '1px 6px' }}><I size={11} /></span> })}
      {nx && <span className="tiny faint" title="Next automatic reminder">→ {nx.channel} {fmtShort(nx.on)}</span>}
      {rq.escalatedAt && <Chip tone="bad" dot pulse>Escalated</Chip>}
    </div>
  )
}

function RequestModal({ entities, onClose, preset }) {
  const api = useApi(); const run = useRun(); const today = useToday()
  const [entityId, setEntityId] = useState(preset || entities[0]?.id || '')
  const [types, setTypes] = useState(['bank_statement']); const [title, setTitle] = useState('')
  const [due, setDue] = useState(addDays(today, 3)); const [note, setNote] = useState('')
  const toggle = (k) => setTypes((t) => (t.includes(k) ? t.filter((x) => x !== k) : [...t, k]))
  const submit = () => { if (run(() => api.docs.request({ entityId, docTypes: types, title, dueDate: due, note }), 'Request sent — portal + WhatsApp/email, auto-reminders scheduled')) onClose() }
  return (
    <Modal title="Request documents from a client" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!entityId || (!types.length && !title.trim())} onClick={submit}>Send request</Button></>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" value={entityId} onChange={(e) => setEntityId(e.target.value)}>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Needed by"><input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      <Field label="Documents" className="mt"><div className="row wrap gap-s">{Object.entries(DOC_TYPES).map(([k, v]) => <button type="button" key={k} className={`chip ${types.includes(k) ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => toggle(k)}>{types.includes(k) && <Check size={11} />} {v}</button>)}</div></Field>
      {!types.length && <Field label="Custom document" className="mt"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Loan sanction letter" /></Field>}
      <Field label="Note to client (optional)" className="mt"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="A photo from your phone is fine" /></Field>
      <p className="tiny faint mt">The client gets a password-less portal link. Reminders follow the plan: portal day 0 → WhatsApp day 2 (only with consent, else email) → email day 4 → every 3 days; escalates to the task owner when the deadline is 3 days away.</p>
    </Modal>
  )
}

function DocDrawer({ doc, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [link, setLink] = useState(null)
  const e = db.entities.find((x) => x.id === doc.entityId)
  const last = doc.versions.at(-1)
  return (
    <Drawer title={doc.title} subtitle={`${e?.tradeName} · ${doc.folder}${doc.period ? ` · ${doc.period}` : ''}`} onClose={onClose} footer={<><Button icon={Link2} disabled={last.scan !== 'clean'} onClick={() => { const r = run(() => api.docs.downloadLink(doc.id)); if (r) setLink(r) }}>Signed download link</Button></>}>
      <div className="row wrap gap-s mb"><Chip tone={doc.sensitivity === 'restricted' ? 'bad' : doc.sensitivity === 'confidential' ? 'warn' : 'neutral'} dot>{SENSITIVITY[doc.sensitivity]}</Chip><Chip>Retain {doc.retentionYears} years</Chip>{doc.docType && <Chip tone="info">{DOC_TYPES[doc.docType] || doc.docType}</Chip>}{doc.taskId && <Chip tone="accent">Linked to task</Chip>}</div>
      {link && <div className="callout mb small">Link valid for {link.expiresInSec / 60} minutes (issuance logged):<div className="mono tiny ellipsis">{link.url}</div></div>}
      <h4 className="mb-s">Versions</h4>
      {[...doc.versions].reverse().map((v) => (
        <div key={v.v} className="list-item top">
          {v.scan === 'clean' ? <ShieldCheck size={16} style={{ color: 'var(--ok)' }} /> : v.scan === 'pending' ? <Clock size={16} style={{ color: 'var(--warn)' }} /> : <ShieldAlert size={16} style={{ color: 'var(--bad)' }} />}
          <div className="grow small"><b>v{v.v}</b> · {v.fileName} <span className="faint">({Math.round(v.size / 1024)} KB)</span>
            <div className="tiny muted">{v.byType === 'client' ? 'Client' : userName(db, v.by)} · {fmtDateTime(v.at)} · {v.note}</div>
            <div className="tiny faint mono ellipsis" title={v.sha256}>sha256 {v.sha256 || '—'}</div></div>
          <Chip tone={v.scan === 'clean' ? 'ok' : v.scan === 'pending' ? 'warn' : 'bad'}>{v.scan === 'clean' ? 'Scan clean' : v.scan === 'pending' ? 'Scanning' : 'Quarantined'}</Chip>
        </div>
      ))}
      {can(user, 'documents.review') && <Field label="Expiry date (alerts 30 days before)" className="mt"><input type="date" className="input" defaultValue={doc.expiresOn || ''} onBlur={(ev) => ev.target.value !== (doc.expiresOn || '') && run(() => api.docs.setExpiry(doc.id, ev.target.value), 'Expiry updated')} /></Field>}
      {doc.ocrText && <><h4 className="mt mb-s">Extracted text</h4><div className="tiny muted mono" style={{ whiteSpace: 'pre-wrap' }}>{doc.ocrText}</div></>}
    </Drawer>
  )
}

function Reject({ rq, onClose }) {
  const api = useApi(); const run = useRun(); const [reason, setReason] = useState('')
  return <Modal title={`Reject ${rq.title}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => { if (run(() => api.docs.review(rq.id, { accept: false, reason }), 'Rejected — client asked to re-upload')) onClose() }}>Reject & re-request</Button></>}>
    <Field label="What should the client fix?"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Pages 3–4 missing; statement must cover the full month" /></Field>
    <div className="row wrap gap-s mt">{['Blurry photo — please rescan', 'Wrong period', 'Pages missing', 'Password-protected PDF — share password separately'].map((s) => <button key={s} className="chip t-neutral" style={{ border: 0, cursor: 'pointer' }} onClick={() => setReason(s)}>{s}</button>)}</div>
  </Modal>
}

export default function Documents() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const view = sp.get('view') || 'requests'
  const setView = (v) => { const n = new URLSearchParams(); n.set('view', v); setSp(n) }
  const set = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n) }
  const ids = useMemo(() => visibleEntityIds(db, user), [db, user])
  const entities = db.entities.filter((e) => ids.has(e.id))
  const [asking, setAsking] = useState(false); const [rej, setRej] = useState(null); const [q, setQ] = useState('')
  const status = sp.get('status') || 'open'; const entity = sp.get('entity'); const folder = sp.get('folder')
  const reqs = db.docRequests.filter((r) => ids.has(r.entityId) && (!entity || r.entityId === entity))
  const shown = reqs.filter((r) => (status === 'open' ? OPEN_REQ.includes(r.status) : status === 'all' ? true : r.status === status)).sort((a, b) => (a.status === 'uploaded' ? -1 : 0) - (b.status === 'uploaded' ? -1 : 0) || a.dueDate.localeCompare(b.dueDate))
  const docs = db.documents.filter((d) => ids.has(d.entityId) && (!entity || d.entityId === entity) && (!folder || d.folder === folder) && (!q || `${d.title} ${d.period} ${d.versions.at(-1).fileName}`.toLowerCase().includes(q.toLowerCase())))
  const expiring = db.documents.filter((d) => ids.has(d.entityId) && d.expiresOn && diffDays(d.expiresOn, today) <= 60).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))
  const openDoc = sp.get('doc') && db.documents.find((d) => d.id === sp.get('doc'))
  const counts = { open: reqs.filter((r) => OPEN_REQ.includes(r.status)).length, uploaded: reqs.filter((r) => r.status === 'uploaded').length, escalated: reqs.filter((r) => r.escalatedAt && OPEN_REQ.includes(r.status)).length }
  const ent = (id) => db.entities.find((e) => e.id === id)
  const quarantined = db.documents.filter((d) => ids.has(d.entityId) && d.versions.some((v) => v.scan === 'infected'))
  return (
    <>
      <PageHeader title="Documents" subtitle="Client requests with automatic chasing, a versioned and scanned library, and expiry alerts."
        actions={<>{can(user, 'documents.request') && <Button icon={BellRing} onClick={() => run(() => rawApi.docs.runNudges(), (r) => `Nudge engine: ${r.sent} reminder(s), ${r.escalated} escalation(s)`)}>Run nudges now</Button>}{can(user, 'documents.request') && <Button variant="primary" icon={Plus} onClick={() => setAsking(true)}>Request documents</Button>}</>} />
      <div className="grid g4 mb">
        <Tile onClick={() => { setView('requests'); }}><div className="big-num">{counts.open}</div><div className="small muted">Open requests</div></Tile>
        <Tile onClick={() => set('status', 'uploaded')}><div className="big-num" style={{ color: counts.uploaded ? 'var(--violet)' : undefined }}>{counts.uploaded}</div><div className="small muted">Uploaded — waiting for your review</div></Tile>
        <Tile><div className="big-num" style={{ color: counts.escalated ? 'var(--bad)' : undefined }}>{counts.escalated}</div><div className="small muted">Escalated to a human (deadline at risk)</div></Tile>
        <Tile onClick={() => setView('expiry')}><div className="big-num" style={{ color: expiring.some((d) => d.expiresOn < today) ? 'var(--bad)' : undefined }}>{expiring.length}</div><div className="small muted">Expiring within 60 days</div></Tile>
      </div>
      <Tabs value={view} onChange={setView} tabs={[['requests', 'Requests', counts.open], ['library', 'Library'], ['expiry', 'Expiry alerts', expiring.length], ['security', 'Quarantine', quarantined.length]]} />
      {view === 'requests' && (
        <>
          <div className="row wrap mb"><Seg value={status} onChange={(v) => set('status', v)} options={[['open', 'Open'], ['uploaded', 'To review'], ['accepted', 'Accepted'], ['all', 'All']]} />
            <select className="select" style={{ width: 'auto' }} value={entity || ''} onChange={(e) => set('entity', e.target.value)}><option value="">All clients</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select>
            <span className="grow" /><Updated extra={`${shown.length} shown`} /></div>
          <Tile pad={false}>{!shown.length ? <Empty icon={FileText} title="Nothing here">No requests in this view.</Empty> : (
            <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>Document</th><th>Requested</th><th>Needed by</th><th>Status</th><th>Reminders (auto)</th><th /></tr></thead>
              <tbody>{shown.map((r) => { const late = OPEN_REQ.includes(r.status) && r.dueDate < today; const doc = r.documentIds.length && db.documents.find((d) => d.id === r.documentIds.at(-1)); return (
                <tr key={r.id}>
                  <td className="small"><a className="link" onClick={() => nav(`/clients/${r.entityId}?tab=documents`)}>{ent(r.entityId)?.tradeName}</a></td>
                  <td className="small"><b>{r.title}</b>{r.taskId && <div className="tiny"><a className="link" onClick={() => nav(`/work/task/${r.taskId}`)}>{db.tasks.find((t) => t.id === r.taskId)?.title}</a></div>}{r.rejectionReason && r.status === 'rejected' && <div className="tiny" style={{ color: 'var(--risk)' }}>Rejected: {r.rejectionReason}</div>}</td>
                  <td className="small nowrap">{fmtShort(r.requestedOn)} <span className="faint">({diffDays(today, r.requestedOn)}d ago)</span><div className="tiny faint">{userName(db, r.requestedBy)}</div></td>
                  <td className="small nowrap" style={{ color: late ? 'var(--bad)' : undefined }}>{fmtShort(r.dueDate)}{late && ' · late'}</td>
                  <td><Chip tone={REQ_STATUS[r.status].tone} dot pulse={r.status === 'uploaded'}>{REQ_STATUS[r.status].label}</Chip></td>
                  <td><NudgeTrail rq={r} today={today} /></td>
                  <td className="nowrap">{r.status === 'uploaded' && can(user, 'documents.review') && <div className="row gap-s">{doc && <Button size="sm" onClick={() => set('doc', doc.id)}>View</Button>}<Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.docs.review(r.id, { accept: true }), 'Accepted')}>Accept</Button><Button size="sm" icon={X} onClick={() => setRej(r)}>Reject</Button></div>}{r.status === 'accepted' && doc && <Button size="sm" onClick={() => set('doc', doc.id)}>View</Button>}</td>
                </tr>) })}</tbody></table></div>)}
          </Tile>
        </>
      )}
      {view === 'library' && (
        <div className="side-split">
          <Tile pad={false} style={{ alignSelf: 'start', maxHeight: '70vh', overflowY: 'auto' }}>
            <button className={`list-item click ${!entity ? 'active' : ''}`} style={{ width: '100%', border: 0, background: !entity ? 'var(--accent-soft)' : 'transparent', textAlign: 'left' }} onClick={() => set('entity', '')}><span className="small grow">All clients</span><span className="tiny faint">{db.documents.filter((d) => ids.has(d.entityId)).length}</span></button>
            {entities.map((e) => <button key={e.id} className="list-item click" style={{ width: '100%', border: 0, background: entity === e.id ? 'var(--accent-soft)' : 'transparent', textAlign: 'left' }} onClick={() => set('entity', e.id)}><span className="small grow ellipsis">{e.tradeName}</span><span className="tiny faint">{db.documents.filter((d) => d.entityId === e.id).length}</span></button>)}
          </Tile>
          <div className="col gap" style={{ minWidth: 0 }}>
            <div className="row wrap"><div className="search-pill" style={{ maxWidth: 300 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, period, file name" /></div>
              <select className="select" style={{ width: 'auto' }} value={folder || ''} onChange={(e) => set('folder', e.target.value)}><option value="">All folders</option>{FOLDERS.map((f) => <option key={f}>{f}</option>)}</select><span className="grow" /><FilterChips filters={{ client: entity && ent(entity)?.tradeName, folder }} onClear={(k) => set(k === 'client' ? 'entity' : k, '')} /></div>
            <Tile pad={false}>{!docs.length ? <Empty icon={FileText} title="No documents" /> : (
              <div className="table-wrap" style={{ maxHeight: '62vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Document</th>{!entity && <th>Client</th>}<th>Folder</th><th>Versions</th><th>Sensitivity</th><th>Uploaded</th></tr></thead>
                <tbody>{docs.map((d) => { const v = d.versions.at(-1); return <tr key={d.id} className="click" onClick={() => set('doc', d.id)}>
                  <td className="small"><b>{d.title}</b><div className="tiny faint">{v.fileName}</div></td>{!entity && <td className="small">{ent(d.entityId)?.tradeName}</td>}<td className="small">{d.folder}</td>
                  <td className="small">v{v.v} {v.scan !== 'clean' && <Chip tone={v.scan === 'pending' ? 'warn' : 'bad'}>{v.scan}</Chip>}</td>
                  <td><Chip tone={d.sensitivity === 'restricted' ? 'bad' : d.sensitivity === 'confidential' ? 'warn' : 'neutral'}>{SENSITIVITY[d.sensitivity].split(' ')[0]}</Chip></td>
                  <td className="small nowrap">{fmtShort(new Date(v.at).toISOString().slice(0, 10))}<div className="tiny faint">{v.byType === 'client' ? 'by client' : userName(db, v.by)}</div></td>
                </tr> })}</tbody></table></div>)}</Tile>
          </div>
        </div>
      )}
      {view === 'expiry' && (
        <Tile pad={false}>{!expiring.length ? <Empty title="Nothing expiring in 60 days" /> : expiring.map((d) => { const n = diffDays(d.expiresOn, today); return (
          <div key={d.id} className="list-item click" onClick={() => set('doc', d.id)}>
            <Siren size={16} style={{ color: n < 0 ? 'var(--bad)' : n <= 30 ? 'var(--warn)' : 'var(--text-3)' }} />
            <span className="grow small"><b>{d.title}</b> — {ent(d.entityId)?.tradeName}</span>
            <Chip tone={n < 0 ? 'bad' : n <= 30 ? 'warn' : 'neutral'} dot pulse={n < 0}>{n < 0 ? `Expired ${-n}d ago` : `Expires ${fmtDate(d.expiresOn)} (${n}d)`}</Chip>
          </div>) })}</Tile>
      )}
      {view === 'security' && (
        <Tile title="Quarantined uploads" pad={false}>{!quarantined.length ? <Empty icon={ShieldCheck} title="No blocked files">Uploads are held in quarantine until the malware scan finishes; files that fail are never downloadable. Try uploading a file named <span className="mono">eicar-test.pdf</span> from the client portal.</Empty> : quarantined.map((d) => d.versions.filter((v) => v.scan === 'infected').map((v) => (
          <div key={`${d.id}-${v.v}`} className="list-item"><ShieldAlert size={16} style={{ color: 'var(--bad)' }} /><span className="grow small"><b>{v.fileName}</b> — {ent(d.entityId)?.tradeName}<div className="tiny muted">{v.note}</div></span><span className="tiny faint">{fmtDateTime(v.at)}</span></div>)))}</Tile>
      )}
      {asking && <RequestModal entities={entities} preset={entity} onClose={() => setAsking(false)} />}
      {rej && <Reject rq={rej} onClose={() => setRej(null)} />}
      {openDoc && <DocDrawer doc={openDoc} onClose={() => set('doc', '')} />}
    </>
  )
}
