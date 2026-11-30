import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BellRing, FileText, Plus, ShieldAlert, ShieldCheck, Clock, Link2, Check, X, MessageCircle, Mail, Globe } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday, api as rawApi } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Seg, Modal, Drawer, Field, Empty, Updated } from '../../components/ui.jsx'
import { visibleEntityIds, can } from '../../domain/rbac.js'
import { REQ_STATUS, OPEN_REQ, SENSITIVITY, CATEGORIES, DOC_STATUS, docStatus, folderList, nextNudge } from '../../domain/documents.js'
import { DOC_TYPES } from '../../data/templates.js'
import { userName } from '../../state/selectors.js'
import { fmtShort, fmtDateTime, diffDays, addDays } from '../../lib/dates.js'
import Library, { ExpiryText } from './Library.jsx'
import UploadModal from './UploadModal.jsx'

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

function DocDrawer({ doc, onClose, onReject }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const today = useToday()
  const [link, setLink] = useState(null)
  const e = db.entities.find((x) => x.id === doc.entityId)
  const last = doc.versions.at(-1)
  const rq = doc.requestId ? db.docRequests.find((r) => r.id === doc.requestId) : null
  const status = docStatus(doc, rq)
  const reviewer = can(user, 'documents.review')
  const mine = last.byType === 'staff' && last.by === user.id
  const organise = (patch) => run(() => api.docs.organise(doc.id, patch), 'Saved')
  return (
    <Drawer title={doc.title} subtitle={`${e?.tradeName} · ${doc.folder}${doc.period ? ` · ${doc.period}` : ''}`} onClose={onClose} footer={<><Button icon={Link2} disabled={last.scan !== 'clean'} onClick={() => { const r = run(() => api.docs.downloadLink(doc.id)); if (r) setLink(r) }}>Signed download link</Button></>}>
      <div className="row wrap gap-s mb"><Chip tone={DOC_STATUS[status].tone} dot>{DOC_STATUS[status].label}</Chip><Chip tone={doc.sensitivity === 'restricted' ? 'bad' : doc.sensitivity === 'confidential' ? 'warn' : 'neutral'} dot>{SENSITIVITY[doc.sensitivity]}</Chip><Chip>Retain {doc.retentionYears} years</Chip><Chip tone="info">{doc.category}</Chip>{doc.taskId && <Chip tone="accent">Linked to task</Chip>}</div>
      {status === 'verified' && <div className="small muted mb">Verified by {userName(db, doc.verified.by)} · {fmtDateTime(doc.verified.at)}</div>}
      {status === 'scanning' && <div className="callout row sb mb small"><span>The virus scan has not finished.</span><Button size="sm" onClick={() => run(() => rawApi.docs.finishScan(doc.id, last.v), (v) => (v === 'clean' ? 'Scan clean' : 'File blocked by the virus scan'))}>Check now</Button></div>}
      {status === 'pending' && reviewer && <div className="callout row wrap sb mb small">
        <span className="grow">{mine ? 'You uploaded this file, so someone else must verify it.' : 'Check the file, then record the result.'}</span>
        {!mine && (rq?.status === 'uploaded'
          ? <span className="row gap-s"><Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.docs.review(rq.id, { accept: true }), 'Accepted and verified')}>Accept</Button><Button size="sm" icon={X} onClick={() => onReject(rq)}>Reject</Button></span>
          : <Button size="sm" variant="primary" icon={ShieldCheck} onClick={() => run(() => api.docs.verify(doc.id), 'Verified')}>Mark verified</Button>)}
      </div>}
      {reviewer && <div className="form-grid mb">
        <Field label="Folder"><select className="select" value={doc.folder} onChange={(ev) => organise({ folder: ev.target.value })}>{folderList(db).map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Category"><select className="select" value={doc.category} onChange={(ev) => organise({ category: ev.target.value })}>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Period"><input className="input" maxLength={40} defaultValue={doc.period} onBlur={(ev) => ev.target.value.trim() !== doc.period && organise({ period: ev.target.value })} placeholder="e.g. Oct 2026" /></Field>
        <Field label="Expiry date"><input type="date" className="input" defaultValue={doc.expiresOn || ''} onBlur={(ev) => ev.target.value !== (doc.expiresOn || '') && run(() => api.docs.setExpiry(doc.id, ev.target.value), 'Expiry updated')} /></Field>
      </div>}
      {!reviewer && doc.expiresOn && <div className="row gap-s small mb"><span className="muted">Expiry</span><ExpiryText date={doc.expiresOn} today={today} /></div>}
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
  // ?view=library and ?view=expiry are older links to the Documents tab
  const view = ['requests', 'security'].includes(sp.get('view')) ? sp.get('view') : 'docs'
  const setView = (v) => { const n = new URLSearchParams(); if (v !== 'docs') n.set('view', v); if (entity) n.set('entity', entity); setSp(n) }
  const set = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n) }
  const ids = useMemo(() => visibleEntityIds(db, user), [db, user])
  const entities = db.entities.filter((e) => ids.has(e.id))
  const [asking, setAsking] = useState(false); const [rej, setRej] = useState(null); const [uploading, setUploading] = useState(null)
  const status = sp.get('status') || 'open'; const entity = sp.get('entity')
  const reqs = db.docRequests.filter((r) => ids.has(r.entityId) && (!entity || r.entityId === entity))
  const shown = reqs.filter((r) => (status === 'open' ? OPEN_REQ.includes(r.status) : status === 'all' ? true : r.status === status)).sort((a, b) => (a.status === 'uploaded' ? -1 : 0) - (b.status === 'uploaded' ? -1 : 0) || a.dueDate.localeCompare(b.dueDate))
  const openDoc = sp.get('doc') && db.documents.find((d) => d.id === sp.get('doc') && ids.has(d.entityId))
  const inStatus = (k) => reqs.filter((r) => (k === 'open' ? OPEN_REQ.includes(r.status) : k === 'all' || r.status === k)).length
  const counts = { open: reqs.filter((r) => OPEN_REQ.includes(r.status)).length, uploaded: reqs.filter((r) => r.status === 'uploaded').length, escalated: reqs.filter((r) => r.escalatedAt && OPEN_REQ.includes(r.status)).length }
  const ent = (id) => db.entities.find((e) => e.id === id)
  const quarantined = db.documents.filter((d) => ids.has(d.entityId) && d.versions.some((v) => v.scan === 'infected'))
  return (
    <>
      <PageHeader title="Documents" subtitle="Every client file in folders: scanned, versioned, verified, and chased when missing."
        actions={<>{view === 'requests' && can(user, 'documents.request') && <Button icon={BellRing} onClick={() => run(() => rawApi.docs.runNudges(), (r) => `Nudge engine: ${r.sent} reminder(s), ${r.escalated} escalation(s)`)}>Run nudges now</Button>}{can(user, 'documents.request') && <Button variant={view === 'requests' ? 'primary' : ''} icon={Plus} onClick={() => setAsking(true)}>Request documents</Button>}</>} />
      <Tabs value={view} onChange={setView} tabs={[['docs', 'Documents'], ['requests', 'Requests', counts.open], ['security', 'Quarantine', quarantined.length]]} />
      {view === 'docs' && <Library entities={entities} onUpload={setUploading} onOpen={(r) => (r.kind === 'file' ? set('doc', r.id) : nav(`/documents?view=requests&status=open&entity=${r.entityId}`))} />}
      {view === 'requests' && (
        <>
          <div className="row wrap mb"><Seg value={status} onChange={(v) => set('status', v)} options={[['open', 'Open'], ['uploaded', 'To review'], ['accepted', 'Accepted'], ['all', 'All']].map(([k, l]) => [k, `${l} (${inStatus(k)})`])} />
            {counts.escalated > 0 && <Chip tone="bad" dot>{counts.escalated} escalated</Chip>}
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
      {view === 'security' && (
        <Tile title="Quarantined uploads" pad={false}>{!quarantined.length ? <Empty icon={ShieldCheck} title="No blocked files">Uploads are held in quarantine until the malware scan finishes; files that fail are never downloadable. Try uploading a file named <span className="mono">eicar-test.pdf</span> from the client portal.</Empty> : quarantined.map((d) => d.versions.filter((v) => v.scan === 'infected').map((v) => (
          <div key={`${d.id}-${v.v}`} className="list-item"><ShieldAlert size={16} style={{ color: 'var(--bad)' }} /><span className="grow small"><b>{v.fileName}</b> — {ent(d.entityId)?.tradeName}<div className="tiny muted">{v.note}</div></span><span className="tiny faint">{fmtDateTime(v.at)}</span></div>)))}</Tile>
      )}
      {asking && <RequestModal entities={entities} preset={entity} onClose={() => setAsking(false)} />}
      {rej && <Reject rq={rej} onClose={() => setRej(null)} />}
      {uploading && <UploadModal entities={entities} preset={uploading} onClose={() => setUploading(null)} />}
      {openDoc && <DocDrawer key={openDoc.id} doc={openDoc} onReject={(rq) => { set('doc', ''); setRej(rq) }} onClose={() => set('doc', '')} />}
    </>
  )
}
