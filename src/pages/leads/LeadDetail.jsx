import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Phone, Users, FileSignature, CheckCircle2, UserPlus, XCircle, ShieldCheck, Link2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Field, Modal, Avatar, Empty } from '../../components/ui.jsx'
import { Stepper } from '../../components/viz.jsx'
import { LEAD_STAGES, SOURCES, stageLabel, conversionReady } from '../../domain/leads.js'
import { can } from '../../domain/rbac.js'
import { SERVICES, TEMPLATES } from '../../data/templates.js'
import { STATES, isPan } from '../../lib/validate.js'
import { userName } from '../../state/selectors.js'
import { inr, maskPhone } from '../../lib/format.js'
import { fmtDateTime, timeAgo } from '../../lib/dates.js'
import { markGuide } from '../../app/DemoGuide.jsx'

function Convert({ lead, onClose }) {
  const api = useApi(); const run = useRun(); const nav = useNavigate()
  const typeGuess = lead.service === 'llp_registration' ? 'LLP' : lead.service === 'company_incorporation' ? 'Pvt Ltd' : lead.entityType === 'Not yet registered' ? 'Proprietorship' : lead.entityType
  const [f, setF] = useState({ legalName: lead.company?.replace(/\s*\(proposed\)/i, '') || `${lead.name} ${typeGuess}`, type: typeGuess, pan: '', city: lead.city || 'Bengaluru', stateCode: '29', contactName: lead.name, services: [{ service: lead.service, fee: lead.proposal?.fee || SERVICES[lead.service]?.fee || 0 }], invitePortal: true })
  const svc = SERVICES[lead.service]
  const issues = conversionReady(lead)
  return (
    <Modal title="Convert lead to client" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={UserPlus} disabled={issues.length > 0} onClick={() => { const r = run(() => api.leads.convert(lead.id, f), (x) => `Client created — ${x.taskIds.length} tasks, ${x.requestIds.length} document requests, portal invite sent`); if (r) { onClose(); nav(`/clients/${r.entityId}`) } }}>Convert (one transaction)</Button></>}>
      {issues.length > 0 && <div className="mb"><Chip tone="bad" dot>{issues.join(' · ')}</Chip></div>}
      <div className="grid g2">
        <div className="col">
          <Field label="Legal / proposed name"><input className="input" value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="Entity type"><select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['LLP', 'Pvt Ltd', 'Partnership', 'Proprietorship', 'Individual', 'Trust'].map((t) => <option key={t}>{t}</option>)}</select></Field>
            <Field label="PAN" hint="if already allotted" error={f.pan && !isPan(f.pan) ? 'Format AAAAA9999A' : ''}><input className="input mono" value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase() })} maxLength={10} /></Field>
            <Field label="City"><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
            <Field label="State"><select className="select" value={f.stateCode} onChange={(e) => setF({ ...f, stateCode: e.target.value })}>{Object.entries(STATES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
          </div>
          <Field label="Engagement fee (₹)"><input className="input" value={f.services[0].fee} onChange={(e) => setF({ ...f, services: [{ ...f.services[0], fee: Number(e.target.value) || 0 }] })} /></Field>
          <label className="row small"><input type="checkbox" checked={f.invitePortal} onChange={(e) => setF({ ...f, invitePortal: e.target.checked })} />Send magic-link portal invite ({lead.consent?.given ? 'WhatsApp' : 'email'})</label>
        </div>
        <div className="tile" style={{ boxShadow: 'none', background: 'var(--sunken)' }}><div className="tile-b col gap-s small">
          <b>What will be created</b>
          <span>• Client entity “{f.legalName}” linked to this lead (attribution kept: {SOURCES[lead.source.channel]}{lead.source.utm?.campaign ? ` / ${lead.source.utm.campaign}` : ''})</span>
          <span>• Engagement: {svc?.name} — {inr(f.services[0].fee)} · {svc?.billing}</span>
          {svc?.chain?.length > 0 && <span>• Task chain: {svc.chain.map((c) => TEMPLATES[c].name).join(' → ')}</span>}
          {svc?.chain?.length > 0 && <span>• Document checklist via portal: {TEMPLATES[svc.chain[0]].docs.length} items, with automated reminders</span>}
          {svc?.frequency === 'one_time' && <span>• Billing schedule: 50% advance (draft invoice) · 50% on incorporation (auto-drafted at milestone)</span>}
          <span>• Webhook <span className="mono">lead.converted</span>; owner and billing notified</span>
        </div></div>
      </div>
    </Modal>
  )
}

export default function LeadDetail() {
  const { id } = useParams(); const [sp] = useSearchParams()
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [note, setNote] = useState(''); const [noteType, setNoteType] = useState('call')
  const [proposal, setProposal] = useState(false); const [convert, setConvert] = useState(sp.get('convert') === '1'); const [losing, setLosing] = useState(false)
  const lead = db.leads.find((l) => l.id === id)
  useEffect(() => { markGuide('lead_detail') }, [])
  if (!lead) return <Empty title="Lead not found" />
  const order = ['new', 'contacted', 'consultation', 'proposal', 'won']
  const cur = lead.stage === 'lost' ? -1 : order.indexOf(lead.stage)
  const owners = db.users.filter((u) => ['article', 'senior', 'manager', 'partner'].includes(u.role) && u.active !== false)
  const manage = can(user, 'leads.manage')
  return (
    <>
      <div className="row mb wrap"><Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav('/leads')}>Leads</Button>
        <div className="grow"><div className="row gap-s"><h1 style={{ fontSize: 20, fontWeight: 650 }}>{lead.company || lead.name}</h1><Chip tone={LEAD_STAGES.find((s) => s.key === lead.stage)?.tone} dot>{stageLabel(lead.stage)}</Chip>{lead.spam?.flagged && <Chip tone="warn">Spam signals: {lead.spam.reasons.join(', ')}</Chip>}</div>
          <div className="small muted">{lead.name} · {SERVICES[lead.service]?.name} · created {fmtDateTime(lead.createdAt)}</div></div>
        {manage && !lead.convertedEntityId && lead.stage !== 'lost' && <>
          <Button icon={FileSignature} onClick={() => setProposal(true)}>{lead.proposal ? 'Revise proposal' : 'Send proposal'}</Button>
          {lead.proposal?.status === 'sent' && <Button icon={CheckCircle2} onClick={() => run(() => api.leads.acceptProposal(lead.id, 'Client confirmed on call'), 'Acceptance recorded')}>Mark accepted</Button>}
          {can(user, 'leads.convert') && <Button variant="primary" icon={UserPlus} onClick={() => setConvert(true)}>Convert to client</Button>}
          <Button variant="danger" icon={XCircle} onClick={() => setLosing(true)}>Lost</Button>
        </>}
        {lead.convertedEntityId && <Button variant="primary" onClick={() => nav(`/clients/${lead.convertedEntityId}`)}>Open client</Button>}
      </div>
      <Tile className="mb"><Stepper steps={['New', 'Contacted', 'Consultation', 'Proposal', 'Client']} current={cur < 0 ? 0 : cur} /></Tile>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(300px, 1fr)', alignItems: 'start' }}>
        <div className="col gap-l">
          {manage && !['won', 'lost'].includes(lead.stage) && (
            <Tile title="Log activity">
              <div className="row mb-s">{[['call', 'Call', Phone], ['meeting', 'Meeting', Users], ['note', 'Note', FileSignature]].map(([k, l, I]) => <button key={k} className={`btn sm ${noteType === k ? 'primary' : ''}`} onClick={() => setNoteType(k)}><I size={13} />{l}</button>)}</div>
              <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder={noteType === 'call' ? 'What did you discuss? Next step?' : 'Notes'} />
              <div className="row mt-s"><span className="tiny faint grow">Logging a call moves New → Contacted and sets the next follow-up.</span><Button size="sm" variant="primary" disabled={!note.trim()} onClick={() => { if (run(() => api.leads.addNote(lead.id, note, noteType), 'Logged') !== undefined) setNote('') }}>Save</Button></div>
            </Tile>
          )}
          <Tile title="Timeline">
            <div className="timeline">{[...lead.events].reverse().map((e, i) => <div key={i} className="tl-item"><div className="small"><b>{e.by === 'system' ? 'System' : userName(db, e.by)}</b> <span className="muted">{e.type}</span></div><div className="small">{e.text}</div><div className="tiny faint">{fmtDateTime(e.at)}</div></div>)}</div>
          </Tile>
        </div>
        <div className="col gap-l">
          <Tile title="Contact">
            <div className="col gap-s small"><span className="row"><Avatar name={lead.name} size={30} /><b>{lead.name}</b></span><span>{maskPhone(lead.phone)} · {lead.email || 'no email'}</span><span>{lead.entityType} · {lead.city}</span><span className="muted">Callback: {lead.callbackTime}</span>{lead.message && <span className="muted">“{lead.message}”</span>}</div>
          </Tile>
          <Tile title="Attribution">
            <dl className="small" style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '4px 8px', margin: 0 }}>
              <dt className="muted">Channel</dt><dd style={{ margin: 0 }}>{SOURCES[lead.source.channel]}</dd>
              {Object.entries(lead.source.utm || {}).map(([k, v]) => [<dt key={k} className="muted">utm_{k}</dt>, <dd key={`${k}v`} className="mono" style={{ margin: 0 }}>{v}</dd>])}
              <dt className="muted">Page</dt><dd className="ellipsis" style={{ margin: 0 }}>{lead.source.pageUrl || '—'}</dd>
              <dt className="muted">Referrer</dt><dd style={{ margin: 0 }}>{lead.source.referrer || 'direct'}</dd>
            </dl>
            {lead.conversation && <div className="small mt-s" style={{ background: 'var(--sunken)', padding: 8, borderRadius: 8 }}><b>Chatbot summary:</b> {lead.conversation}</div>}
          </Tile>
          <Tile title="Consent"><div className="row small"><ShieldCheck size={15} style={{ color: lead.consent?.given ? 'var(--ok)' : 'var(--bad)' }} />{lead.consent?.given ? `Given ${fmtDateTime(lead.consent.at)} · IP ${lead.consent.ip}` : 'Not recorded'}</div><p className="tiny faint mt-s">{lead.consent?.text}</p></Tile>
          <Tile title="Owner & SLA">
            {manage ? <select className="select" value={lead.ownerId || ''} onChange={(e) => run(() => api.leads.assign(lead.id, e.target.value), 'Reassigned')}>{owners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select> : <span>{userName(db, lead.ownerId)}</span>}
            <div className="small mt-s">{lead.firstResponseAt ? <Chip tone="ok" dot>First response {timeAgo(lead.firstResponseAt)}</Chip> : <Chip tone={lead.slaDueAt < Date.now() ? 'bad' : 'warn'} pulse={lead.slaDueAt < Date.now()}>Call by {fmtDateTime(lead.slaDueAt)}</Chip>}</div>
          </Tile>
          {lead.proposal && <Tile title="Proposal"><div className="big">{inr(lead.proposal.fee)}</div><div className="small muted">+ government fees · status <b>{lead.proposal.status}</b>{lead.proposal.acceptedNote ? ` — ${lead.proposal.acceptedNote}` : ''}</div><ul className="small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>{lead.proposal.scope.map((s) => <li key={s}>{s}</li>)}</ul></Tile>}
        </div>
      </div>
      {proposal && <ProposalModal lead={lead} onClose={() => setProposal(false)} />}
      {convert && <Convert lead={lead} onClose={() => setConvert(false)} />}
      {losing && <LossDetailModal lead={lead} onClose={() => setLosing(false)} />}
    </>
  )
}
function LossDetailModal({ lead, onClose }) {
  const api = useApi(); const run = useRun()
  const [reason, setReason] = useState('')
  return (
    <Modal title={`Mark lost — ${lead.company || lead.name}`} center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => { if (run(() => api.leads.markLost(lead.id, reason), 'Closed as lost') !== undefined) onClose() }}>Mark lost</Button></>}>
      <Field label="Reason"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Price, went with another CA, no response…" /></Field>
    </Modal>
  )
}
function ProposalModal({ lead, onClose }) {
  const api = useApi(); const run = useRun(); const svc = SERVICES[lead.service]
  const [fee, setFee] = useState(lead.proposal?.fee || svc?.fee || 10000)
  const [scope, setScope] = useState((lead.proposal?.scope || svc?.scope || []).join('\n'))
  return (
    <Modal title="Proposal" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Link2} onClick={() => { if (run(() => api.leads.sendProposal(lead.id, { fee: Number(fee), scope: scope.split('\n').filter(Boolean) }), 'Proposal sent') !== undefined) onClose() }}>Send to client</Button></>}>
      <Field label="Professional fee (₹, excl. GST & govt fees)"><input className="input" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
      <Field label="Scope (one per line)" className="mt"><textarea className="textarea" rows={6} value={scope} onChange={(e) => setScope(e.target.value)} /></Field>
      <p className="tiny faint mt">Sent by {lead.consent?.given ? 'WhatsApp' : 'email'} with the firm’s standard terms. Fees should follow the firm’s approved fee guidelines.</p>
    </Modal>
  )
}
