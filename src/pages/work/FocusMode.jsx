import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Send, MessageCircle, Mail, Globe, StickyNote, KeyRound, Eye, Copy, ExternalLink, Sparkles, FileText, CheckCircle2, XCircle, Upload, BellRing, ShieldAlert, Bot } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, DueChip, Check2, Field, Modal, Avatar, Seg, Empty } from '../../components/ui.jsx'
import { Stepper, Sparkline, Ring } from '../../components/viz.jsx'
import { TaskStatus, useTaskAction, AnomalyList } from '../../components/work.jsx'
import { availableActions, canApproveTask, TASK_STATUS, progressOf } from '../../domain/tasks.js'
import { LEVELS, can, canSeeEntity } from '../../domain/rbac.js'
import { REQ_STATUS, nextNudge } from '../../domain/documents.js'
import { gstSummary, monthlySeries, fyFor } from '../../domain/ledger.js'
import { reconcile2b, R2B } from '../../domain/gst2b.js'
import { detectAnomalies } from '../../domain/anomalies.js'
import { TEMPLATES, DOC_TYPES } from '../../data/templates.js'
import { entityName, userName, entityOf } from '../../state/selectors.js'
import { inrP, inrShort, maskGstin } from '../../lib/format.js'
import { fmtDateTime, timeAgo, fyOf, monthEnd, fmtShort } from '../../lib/dates.js'
import VoucherReview from '../accounting/VoucherReview.jsx'

const CH = { whatsapp: MessageCircle, email: Mail, portal: Globe, note: StickyNote, sms: MessageCircle }

function Thread({ entity, task }) {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const c = entity.contacts?.[0]
  const [channel, setChannel] = useState(c?.whatsappConsent?.given ? 'whatsapp' : 'email')
  const [text, setText] = useState('')
  const msgs = db.communications.filter((m) => m.entityId === entity.id).sort((a, b) => a.at - b.at).slice(-25)
  const pending = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id) && ['requested', 'rejected'].includes(r.status))
  const link = db.portalLinks.find((l) => l.entityId === entity.id)?.token || 'secure link'
  const templates = [
    ['Request pending documents', `Hello ${c?.name?.split(' ')[0] || ''} ji, for ${task.title} we still need: ${pending.map((r) => r.title).join(', ') || 'a few documents'}. Upload from your phone: ${link}`],
    ['Share summary for approval', `${task.title} is ready for your approval. Please check the summary and approve with the OTP on your secure link.`],
    ['Filed confirmation', `${task.title} has been filed. The acknowledgement is in your documents.`],
  ]
  return (
    <Tile title={<span className="row gap-s"><MessageCircle size={15} />Client conversation</span>} action={<span className="tiny faint">{c?.name}</span>}>
      <div className="thread">
        {!msgs.length && <Empty title="No messages yet" />}
        {msgs.map((m) => { const I = CH[m.channel] || Globe; return (
          <div key={m.id} className={`bubble ${m.channel === 'note' ? 'note' : m.direction === 'in' ? 'in' : 'out'}`}>
            <div className="row gap-s tiny faint" style={{ marginBottom: 2 }}><I size={11} />{m.channel}{m.auto ? ' · auto' : ''} · {timeAgo(m.at)}{m.status && m.direction === 'out' ? ` · ${m.status}` : ''}</div>{m.body}
          </div>) })}
      </div>
      <div className="divider" />
      <div className="row wrap gap-s mb-s">{templates.map(([l, t]) => <button key={l} className="btn xs" onClick={() => setText(t)}>{l}</button>)}</div>
      <div className="row mb-s"><Seg value={channel} onChange={setChannel} options={[['whatsapp', 'WhatsApp'], ['email', 'Email'], ['portal', 'Portal'], ['note', 'Note']]} /></div>
      {channel === 'whatsapp' && !c?.whatsappConsent?.given && <Chip tone="bad" dot>Client has not consented to WhatsApp</Chip>}
      <textarea className="textarea mt-s" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" />
      <div className="row mt-s"><span className="tiny faint grow">Sent messages attach to this client’s history.</span><Button size="sm" variant="primary" icon={Send} disabled={!text.trim() || (channel === 'whatsapp' && !c?.whatsappConsent?.given)} onClick={() => { if (run(() => api.clients.sendMessage({ entityId: entity.id, channel, body: text, taskId: task.id }), 'Sent') !== undefined) setText('') }}>Send</Button></div>
    </Tile>
  )
}

function DocsPanel({ task, entity }) {
  const { db } = useDb(); const api = useApi(); const run = useRun(); const { user } = useSession(); const today = useToday()
  const [ask, setAsk] = useState(false); const [sel, setSel] = useState([]); const [reject, setReject] = useState(null)
  const reqs = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id))
  const tpl = TEMPLATES[task.templateId]
  return (
    <div>
      <div className="row sb mb-s"><b className="small">Client documents</b>{can(user, 'documents.request') && <Button size="xs" icon={BellRing} onClick={() => { setSel(tpl?.docs?.filter((d) => !reqs.some((r) => r.docType === d)) || []); setAsk(true) }}>Request</Button>}</div>
      {!reqs.length && <div className="small faint">No documents requested for this task.</div>}
      {reqs.map((r) => {
        const doc = db.documents.find((d) => r.documentIds.includes(d.id)); const v = doc?.versions.at(-1); const nn = nextNudge(r, today)
        return (
          <div key={r.id} className="list-item" style={{ alignItems: 'flex-start', padding: '7px 4px' }}>
            <FileText size={15} className="faint" style={{ marginTop: 3 }} />
            <div className="grow"><b className="small">{r.title}</b>
              <div className="tiny muted">{r.status === 'requested' || r.status === 'rejected' ? `${r.nudges?.length || 0} auto-reminder(s)${nn ? ` · next ${nn.channel} ${fmtShort(nn.on)}` : ''}${r.escalatedAt ? ' · escalated' : ''}` : v ? `${v.fileName} · ${v.scan === 'pending' ? 'scanning…' : v.scan === 'infected' ? 'BLOCKED by malware scan' : 'scan clean'}` : ''}{r.rejectionReason ? ` · ${r.rejectionReason}` : ''}</div></div>
            <Chip tone={REQ_STATUS[r.status].tone} dot>{REQ_STATUS[r.status].label}</Chip>
            {r.status === 'uploaded' && can(user, 'documents.review') && <><Button size="xs" variant="ok" icon={CheckCircle2} onClick={() => run(() => api.docs.review(r.id, { accept: true }), 'Accepted')}>Accept</Button><Button size="xs" icon={XCircle} onClick={() => setReject(r)} /></>}
          </div>
        )
      })}
      {ask && (
        <Modal title={`Request documents — ${entity.tradeName}`} onClose={() => setAsk(false)} footer={<><Button onClick={() => setAsk(false)}>Cancel</Button><Button variant="primary" disabled={!sel.length} onClick={() => { if (run(() => api.docs.request({ entityId: entity.id, taskId: task.id, docTypes: sel }), 'Requested via portal + message; auto-reminders scheduled') !== undefined) setAsk(false) }}>Send request</Button></>}>
          <div className="col gap-s">{Object.entries(DOC_TYPES).slice(0, 14).map(([k, l]) => <Check2 key={k} done={sel.includes(k)} onClick={() => setSel((s) => s.includes(k) ? s.filter((x) => x !== k) : [...s, k])}>{l}</Check2>)}</div>
          <p className="tiny faint mt">The client gets one message with a magic link; reminders follow automatically (WhatsApp day 2, email day 4…) and escalate to you if the deadline is at risk.</p>
        </Modal>
      )}
      {reject && <RejectDoc r={reject} onClose={() => setReject(null)} />}
    </div>
  )
}
function RejectDoc({ r, onClose }) {
  const api = useApi(); const run = useRun(); const [reason, setReason] = useState('')
  return <Modal title={`Reject ${r.title}`} center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => { if (run(() => api.docs.review(r.id, { accept: false, reason }), 'Sent back to client') !== undefined) onClose() }}>Reject & re-request</Button></>}><Field label="What should the client fix?"><textarea className="textarea" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. statement is for the wrong month" /></Field></Modal>
}

function Credentials({ entity, portal }) {
  const { user } = useSession(); const api = useApi(); const run = useRun()
  const [shown, setShown] = useState(null); const [ask, setAsk] = useState(null); const [reason, setReason] = useState('')
  const v = entity.vault?.find((x) => portal && x.portal.toLowerCase().includes(portal.split(' ')[0].toLowerCase())) || entity.vault?.[0]
  if (!v) return null
  const url = { 'GST portal': 'https://www.gst.gov.in/', 'Income-tax e-filing': 'https://www.incometax.gov.in/', 'MCA V3': 'https://www.mca.gov.in/', TRACES: 'https://www.tdscpc.gov.in/' }[v.portal]
  return (
    <div className="tile" style={{ boxShadow: 'none', background: 'var(--sunken)' }}><div className="tile-b">
      <div className="row sb"><span className="row gap-s small"><KeyRound size={14} /><b>{v.portal}</b></span>{url && <a className="btn xs" href={url} target="_blank" rel="noreferrer"><ExternalLink size={12} />Open portal</a>}</div>
      <div className="row mt-s small"><span className="muted">User</span><span className="mono">{v.username}</span><span className="muted">Password</span><span className="mono">{shown ? shown.secret : '••••••••'}</span>
        {can(user, 'vault.view') ? (shown ? <Button size="xs" icon={Copy} onClick={() => { navigator.clipboard?.writeText(shown.secret); setShown(null) }}>Copy & hide</Button> : <Button size="xs" icon={Eye} onClick={() => setAsk(v)}>Reveal</Button>) : <Chip>Vault locked for your role</Chip>}
      </div>
      {v.rotateDue && <Chip tone="warn" dot>Rotation due (staff exit)</Chip>}
      {ask && <Modal title={`Reveal ${ask.portal} credential`} center onClose={() => setAsk(null)} footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button variant="primary" disabled={!reason.trim()} onClick={() => { const r = run(() => api.clients.revealSecret(entity.id, ask.id, reason)); if (r) { setShown(r); setAsk(null); setTimeout(() => setShown(null), 30000) } }}>Reveal for 30 s</Button></>}><Field label="Reason (logged in the audit trail)"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. file GSTR-3B" /></Field></Modal>}
    </div></div>
  )
}

function Summary({ task, entity }) {
  const { db } = useDb(); const today = useToday()
  const [review, setReview] = useState(null)
  const ob = db.obligations.find((o) => o.id === task.obligationId)
  const books = db.books.settings[entity.id]
  const data = useMemo(() => {
    if (!books) return null
    const month = ob?.period?.key?.match(/^\d{4}-\d{2}$/) ? ob.period.key : today.slice(0, 7)
    const from = `${month}-01`, to = monthEnd(from) < today ? monthEnd(from) : today
    const fy = fyFor(db.books, entity.id, to) || fyOf(to)
    return { month, gst: gstSummary(db.books, entity.id, { from, to }), r2b: reconcile2b(db.books, entity.id, month), series: monthlySeries(db.books, entity.id, fy).filter((m) => m.key <= today.slice(0, 7)), anomalies: detectAnomalies(db.books, entity.id, { from: fy.start, to: today }) }
  }, [db, entity.id, books, ob, today])
  if (!data) return (
    <Tile title={<span className="row gap-s"><Sparkles size={15} />Client snapshot</span>}>
      <div className="small muted mb-s">Books for {entity.tradeName} are maintained outside this system.</div>
      {db.obligations.filter((o) => o.entityId === entity.id && !['filed', 'na'].includes(o.status) && o.dueDate >= today).slice(0, 5).map((o) => <div key={o.id} className="row sb small"><span>{o.name} · {o.period.label}</span><span className="faint">{fmtShort(o.dueDate)}</span></div>)}
    </Tile>
  )
  const g = data.gst; const s = data.r2b.summary
  return (
    <Tile title={<span className="row gap-s"><Bot size={15} />Auto-summary from posted books</span>} action={<Chip tone="accent">{data.month}</Chip>}>
      <div className="tiny faint mb-s">Computed from {entity.tradeName}’s posted vouchers · verify before filing</div>
      <div className="grid g2" style={{ gap: 8 }}>
        <div className="kpi"><span className="l">Taxable sales</span><span className="v" style={{ fontSize: 17 }}>{inrShort(g.taxableSales / 100)}</span></div>
        <div className="kpi"><span className="l">Output tax + RCM</span><span className="v" style={{ fontSize: 17 }}>{inrShort(g.totalOut / 100)}</span></div>
        <div className="kpi"><span className="l">ITC as per books</span><span className="v" style={{ fontSize: 17 }}>{inrShort(g.totalIn / 100)}</span></div>
        <div className="kpi"><span className="l">ITC as per 2B</span><span className="v" style={{ fontSize: 17 }}>{s ? inrShort(s.itc2b / 100) : '—'}</span></div>
      </div>
      <div className="row sb mt"><span className="small muted">Estimated cash payable</span><b className="num">{inrP(g.netPayable)}</b></div>
      {s && <div className="row sb small"><span className="muted">ITC at risk (not in 2B / short)</span><b className="num" style={{ color: s.atRisk ? 'var(--bad)' : undefined }}>{inrP(s.atRisk)}</b></div>}
      {data.r2b.available && <div className="col gap-s mt-s">{data.r2b.rows.filter((r) => r.status !== 'matched').map((r, i) => <div key={i} className="row small"><Chip tone={R2B[r.status][1]}>{R2B[r.status][0]}</Chip><span className="ellipsis grow">{(r.book || r.twob).party || r.twob?.supplier} · {(r.book || r.twob).invoiceNo}</span></div>)}</div>}
      <div className="row sb mt"><span className="small muted">Monthly sales trend</span><Sparkline data={data.series.map((m) => m.sales)} width={130} height={30} /></div>
      <div className="divider" />
      <div className="row gap-s mb-s"><ShieldAlert size={14} /><b className="small">Flags in the books ({data.anomalies.length})</b></div>
      <AnomalyList items={data.anomalies} max={4} onOpen={(a) => a.journalIds?.length && setReview(a)} />
      <p className="tiny faint mt-s">Provenance: posted journals, GSTR-2B import {data.r2b.importedOn ? `(${data.r2b.importedOn})` : '(none)'}; rule-based checks. Confidence: deterministic.</p>
      {review && <VoucherReview anomaly={review} onClose={() => setReview(null)} />}
    </Tile>
  )
}

export default function FocusMode() {
  const { id } = useParams()
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const api = useApi(); const run = useRun()
  const { act, dialog } = useTaskAction()
  const [comment, setComment] = useState('')
  const task = db.tasks.find((t) => t.id === id)
  if (!task) return <Empty title="Task not found" />
  const entity = entityOf(db, task.entityId)
  if (!canSeeEntity(db, user, task.entityId)) return <Empty title="You don’t have access to this client" />
  const tpl = TEMPLATES[task.templateId]
  const docs = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id))
  const actions = [...availableActions(task, user, { docRequests: docs })]
  if (can(user, 'tasks.approve') && canApproveTask(task, user).ok && (task.status !== 'ready_for_review' || (task.chain?.length || 0) > 1)) {
    actions.push({ key: 'approve_all', label: task.status === 'ready_for_review' ? 'Final approve' : 'Approve task', primary: task.status === 'ready_for_review' })
  }
  if (task.status === 'approved' && task.clientApproval === 'pending' && can(user, 'tasks.file')) {
    actions.unshift({ key: 'client_approval', label: 'Record client approval', primary: true, needsClientApproval: true })
  }
  const steps = ['Prepare', ...task.chain.map((l) => LEVELS[l].label.replace(' review', '').replace(' approval', '')), task.statutory ? 'Filed' : 'Done']
  const cur = ['filed', 'completed', 'archived'].includes(task.status) ? steps.length - 1 : task.status === 'approved' ? steps.length - 1 : task.status === 'ready_for_review' ? task.level + 1 : 0
  const done = task.checklist.filter((c) => c.done).length
  const events = [...task.events, ...task.comments.map((c) => ({ ...c, type: 'comment', comment: c.text }))].sort((a, b) => b.at - a.at)
  const deps = (task.dependsOn || []).map((d) => db.tasks.find((t) => t.id === d)).filter(Boolean)
  return (
    <>
      <div className="row mb wrap">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav(-1)}>Back</Button>
        <div className="grow"><div className="row gap-s wrap"><h1 style={{ fontSize: 20, fontWeight: 650 }}>{task.title}</h1><TaskStatus task={task} today={today} />{task.statutory && <DueChip date={task.statutoryDue || task.dueDate} today={today} statutory done={['filed', 'completed'].includes(task.status)} />}</div>
          <div className="small muted"><a onClick={() => nav(`/clients/${entity.id}`)} style={{ cursor: 'pointer' }}>{entity.tradeName}</a>{task.gstin ? ` · ${maskGstin(task.gstin)}` : ''} · internal due {fmtShort(task.dueDate)}{task.statutoryDue ? ` · statutory ${fmtShort(task.statutoryDue)}` : ''} · assignee {userName(db, task.assigneeId)}</div></div>
        <div className="row wrap">{actions.map((a) => <Button key={a.key} size="sm" variant={a.primary && !a.disabled ? 'primary' : ''} disabled={a.disabled} title={a.reason} onClick={() => act(task, a)}>{a.label}</Button>)}</div>
      </div>
      {actions.some((a) => a.disabled && a.reason) && <div className="row mb small" style={{ color: 'var(--warn)' }}><ShieldAlert size={14} />{actions.find((a) => a.disabled && a.reason).reason}</div>}
      <Tile className="mb"><div className="row sb wrap"><Stepper steps={steps} current={cur} /><div className="row gap-s">{task.approvals.map((a) => <span key={a.level} className="chip t-ok"><Avatar name={userName(db, a.by)} size={16} />{LEVELS[a.level].label} ✓</span>)}<Ring value={progressOf(task)} size={36} stroke={4}>{Math.round(progressOf(task) * 100)}</Ring></div></div>
        {task.ackRef && <div className="small mt-s"><Chip tone="ok" dot>{task.evidenceLabel}: {task.ackRef}</Chip> <span className="faint">filed {fmtDateTime(task.filedAt)} by {userName(db, task.filedBy)}</span></div>}
        {deps.length > 0 && <div className="small mt-s muted">Depends on: {deps.map((d) => `${d.title} (${TASK_STATUS[d.status].label})`).join(', ')}</div>}
      </Tile>
      <div className="focus">
        <div className="pane"><Thread entity={entity} task={task} /></div>
        <div className="pane col gap-l">
          <Tile title={`Checklist · ${done}/${task.checklist.length}`} action={tpl?.portal && <span className="tiny faint">Portal: {tpl.portal}</span>}>
            {task.checklist.map((c) => <Check2 key={c.id} done={c.done} onClick={() => run(() => api.work.toggleChecklist(task.id, c.id))}>{c.text}{c.required && <span className="tiny faint"> · required</span>}{c.done && c.by && <span className="tiny faint"> · {userName(db, c.by).split(' ')[0]}</span>}</Check2>)}
          </Tile>
          {tpl?.sop?.length > 0 && <Tile title="SOP — step by step"><ol style={{ margin: 0, paddingLeft: 18 }} className="small">{tpl.sop.map(([h, b], i) => <li key={i} style={{ marginBottom: 6 }}><b>{h}</b><div className="muted">{b}</div></li>)}</ol></Tile>}
          <Tile><DocsPanel task={task} entity={entity} /><div className="mt"><Credentials entity={entity} portal={tpl?.portal} /></div></Tile>
          <Tile title="Activity & audit trail">
            <div className="row mb"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment — use @name to mention" onKeyDown={(e) => { if (e.key === 'Enter' && comment.trim() && run(() => api.work.comment(task.id, comment)) !== undefined) setComment('') }} /><Button size="sm" onClick={() => { if (run(() => api.work.comment(task.id, comment)) !== undefined) setComment('') }} disabled={!comment.trim()}>Post</Button></div>
            <div className="timeline">{events.slice(0, 30).map((e) => <div key={e.id} className="tl-item"><div className="small"><b>{e.by?.startsWith?.('e_') ? `${entity.tradeName} (client)` : userName(db, e.by)}</b> <span className="muted">{e.type === 'status' ? `${TASK_STATUS[e.from]?.label || e.from} → ${TASK_STATUS[e.to]?.label || e.to}` : e.type === 'level_approved' ? `approved ${LEVELS[e.level]?.label}` : e.type === 'assign' ? `reassigned ${userName(db, e.from)} → ${userName(db, e.to)}` : e.type === 'client_approval' ? (e.approved ? 'client approved (OTP)' : 'client asked for changes') : e.type}</span>{e.comment && <div className="small">“{e.comment}”</div>}{e.ackRef && <div className="small mono">{e.ackRef}</div>}</div><div className="tiny faint">{fmtDateTime(e.at)}</div></div>)}</div>
          </Tile>
        </div>
        <div className="pane"><Summary task={task} entity={entity} /></div>
      </div>
      {dialog}
    </>
  )
}
