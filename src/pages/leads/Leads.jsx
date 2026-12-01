import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Pencil, Trash2, Search, Eye, Clock } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, IconButton, Modal, Field, Empty, Confirm, Avatar } from '../../components/ui.jsx'
import { LEAD_STAGES, SOURCES, stageLabel, ENTITY_TYPES } from '../../domain/leads.js'
import { can } from '../../domain/rbac.js'
import { SERVICES } from '../../data/templates.js'
import { userName } from '../../state/selectors.js'
import { maskPhone } from '../../lib/format.js'
import { timeAgo, fmtDateTime } from '../../lib/dates.js'

const STAGE_CREATE_OPTIONS = LEAD_STAGES.filter((s) => !['won', 'lost'].includes(s.key))

function AddLeadModal({ onClose, owners }) {
  const api = useApi(); const run = useRun()
  const [f, setF] = useState({
    name: '', phone: '', email: '', company: '',
    service: 'gst_monthly', channel: 'walkin', entityType: 'Proprietorship',
    city: 'Bengaluru', ownerId: '', stage: 'new', note: '', consent: true,
  })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <Modal title="Add lead" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || !f.phone.trim()} onClick={() => { if (run(() => api.leads.create(f), 'Lead added to CRM') !== undefined) onClose() }}>Add lead</Button></>}>
      <div className="form-grid">
        <Field label="Name"><input className="input" value={f.name} onChange={set('name')} autoFocus placeholder="Full name" /></Field>
        <Field label="Mobile"><input className="input" value={f.phone} onChange={set('phone')} placeholder="10-digit mobile" /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={set('email')} placeholder="Optional" /></Field>
        <Field label="Company"><input className="input" value={f.company} onChange={set('company')} placeholder="Business / proposed name" /></Field>
        <Field label="Service"><select className="select" value={f.service} onChange={set('service')}>{Object.entries(SERVICES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
        <Field label="Source"><select className="select" value={f.channel} onChange={set('channel')}>{Object.entries(SOURCES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}</select></Field>
        <Field label="Entity type"><select className="select" value={f.entityType} onChange={set('entityType')}>{ENTITY_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Owner"><select className="select" value={f.ownerId} onChange={set('ownerId')}><option value="">Auto-assign (round-robin)</option>{owners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Initial status"><select className="select" value={f.stage} onChange={set('stage')}>{STAGE_CREATE_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
        <Field label="Notes" className="span2"><textarea className="textarea" rows={2} value={f.note} onChange={set('note')} placeholder="Initial call summary or requirements…" /></Field>
      </div>
      <label className="row small mt"><input type="checkbox" checked={f.consent} onChange={set('consent')} />Contact consent obtained</label>
    </Modal>
  )
}

function UpdateLeadModal({ lead, owners, onClose }) {
  const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [f, setF] = useState({
    name: lead.name || '', phone: lead.phone || '', email: lead.email || '', company: lead.company || '',
    service: lead.service || 'gst_monthly', channel: lead.source?.channel || 'walkin',
    entityType: lead.entityType || 'Proprietorship', city: lead.city || '',
    ownerId: lead.ownerId || '', stage: lead.stage || 'new', lostReason: lead.lostReason || '', note: '',
  })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const stageOptions = LEAD_STAGES.filter((s) => s.key !== 'won' || lead.stage === 'won')
  const save = () => {
    if (f.stage === 'won' && lead.stage !== 'won') { onClose(); nav(`/leads/${lead.id}?convert=1`); return }
    if (run(() => api.leads.update(lead.id, f), 'Lead updated') !== undefined) onClose()
  }
  return (
    <Modal title={`Update lead — ${lead.company || lead.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={f.stage === 'lost' && !f.lostReason.trim() && !f.note.trim()} onClick={save}>Save changes</Button></>}>
      <div className="form-grid">
        <Field label="Status"><select className="select" value={f.stage} disabled={!!lead.convertedEntityId} onChange={set('stage')}>{stageOptions.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
        <Field label="Owner"><select className="select" value={f.ownerId} onChange={set('ownerId')}><option value="">Unassigned</option>{owners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Name"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="Mobile"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={set('email')} /></Field>
        <Field label="Company"><input className="input" value={f.company} onChange={set('company')} /></Field>
        <Field label="Service"><select className="select" value={f.service} onChange={set('service')}>{Object.entries(SERVICES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
        <Field label="Source"><select className="select" value={f.channel} onChange={set('channel')}>{Object.entries(SOURCES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}</select></Field>
        <Field label="Entity type"><select className="select" value={f.entityType} onChange={set('entityType')}>{ENTITY_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        {f.stage === 'lost' && <Field label="Reason for loss" className="span2"><input className="input" value={f.lostReason} onChange={set('lostReason')} placeholder="e.g. Budget, chose another firm…" /></Field>}
        <Field label="Status / follow-up note" className="span2"><textarea className="textarea" rows={2} value={f.note} onChange={set('note')} placeholder="Add an update note (recorded in timeline)…" /></Field>
      </div>
    </Modal>
  )
}

function LossModal({ lead, onClose }) {
  const api = useApi(); const run = useRun()
  const [reason, setReason] = useState('')
  return (
    <Modal title={`Mark lost — ${lead.company || lead.name}`} center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => { if (run(() => api.leads.markLost(lead.id, reason), 'Lead status updated to Lost') !== undefined) onClose() }}>Mark lost</Button></>}>
      <Field label="Reason"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Price, went with another CA, no response…" /></Field>
    </Modal>
  )
}

export default function Leads() {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const [creating, setCreating] = useState(sp.get('new') === '1')
  const [editing, setEditing] = useState(null)
  const [losing, setLosing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [stageFilter, setStageFilter] = useState(() => (LEAD_STAGES.some((s) => s.key === sp.get('stage')) ? sp.get('stage') : 'all'))
  const [sourceFilter, setSourceFilter] = useState(() => (sp.get('source') && SOURCES[sp.get('source')] ? sp.get('source') : ''))
  const [ownerFilter, setOwnerFilter] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    const st = sp.get('stage')
    const src = sp.get('source')
    if (st !== null) setStageFilter(LEAD_STAGES.some((s) => s.key === st) ? st : 'all')
    if (src !== null) setSourceFilter(SOURCES[src] ? src : '')
  }, [sp])

  const manage = can(user, 'leads.manage')
  const owners = useMemo(() => db.users.filter((u) => ['article', 'senior', 'manager', 'partner'].includes(u.role) && u.active !== false), [db.users])
  const leads = db.leads
  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase()
    return [...leads]
      .filter((l) => (stageFilter === 'all' || l.stage === stageFilter)
        && (!sourceFilter || l.source?.channel === sourceFilter)
        && (!ownerFilter || l.ownerId === ownerFilter)
        && (!query || `${l.name} ${l.company} ${l.phone} ${l.email} ${l.city}`.toLowerCase().includes(query)))
      .sort((a, b) => b.createdAt - a.createdAt)
  }, [leads, stageFilter, sourceFilter, ownerFilter, q])

  const changeStatus = (l, nextStage) => {
    if (nextStage === l.stage) return
    if (nextStage === 'won') { nav(`/leads/${l.id}?convert=1`); return }
    if (nextStage === 'lost') { setLosing(l); return }
    run(() => api.leads.setStage(l.id, nextStage), `Status updated to ${stageLabel(nextStage)}`)
  }

  return (
    <>
      <PageHeader title="Leads" subtitle="CRM lead management — add leads, assign owners, and update status."
        actions={manage && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Add lead</Button>} />

      <div className="row wrap mb gap-s">
        <button className={`chip ${stageFilter === 'all' ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setStageFilter('all')}>
          All · {leads.length}
        </button>
        {LEAD_STAGES.map((s) => {
          const count = leads.filter((l) => l.stage === s.key).length
          return (
            <button key={s.key} className={`chip ${stageFilter === s.key ? `t-${s.tone}` : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setStageFilter(stageFilter === s.key ? 'all' : s.key)}>
              {s.label} · {count}
            </button>
          )
        })}
        <div className="grow" />
        <div className="search-pill" style={{ maxWidth: 260, padding: '5px 10px' }}>
          <Search size={14} />
          <input style={{ border: 0, outline: 0, background: 'transparent', flex: 1, fontSize: 13 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads…" />
        </div>
        <select className="select" style={{ width: 'auto' }} value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} aria-label="Filter by source">
          <option value="">All sources</option>
          {Object.entries(SOURCES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}
        </select>
        <select className="select" style={{ width: 'auto' }} value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)}>
          <option value="">All owners</option>
          {owners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </div>

      <Tile pad={false}>
        <div className="row sb wrap" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
          <b style={{ fontSize: 15 }}>{filtered.length} {filtered.length === 1 ? 'lead' : 'leads'}</b>
          <span className="small muted">{manage ? 'Update status directly or click a lead for timeline & conversion' : 'Click any lead to view details'}</span>
        </div>
        {!filtered.length ? <Empty title="No leads match these filters" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>SL NO</th>
                  <th>LEAD / COMPANY</th>
                  <th>SERVICE</th>
                  <th>SOURCE</th>
                  <th>OWNER</th>
                  <th>STATUS</th>
                  <th>FOLLOW-UP</th>
                  <th>CREATED</th>
                  <th className="right" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((l, i) => {
                  const stageMeta = LEAD_STAGES.find((s) => s.key === l.stage) || { tone: 'neutral' }
                  const locked = !!l.convertedEntityId
                  return (
                    <tr key={l.id} className="click" onClick={() => nav(`/leads/${l.id}`)}>
                      <td className="num muted">{i + 1}</td>
                      <td>
                        <b className="small">{l.company || l.name}</b>
                        <div className="tiny muted">{l.name} · {maskPhone(l.phone)}{l.city ? ` · ${l.city}` : ''}</div>
                      </td>
                      <td className="small">{SERVICES[l.service]?.name || l.service}</td>
                      <td className="small">{SOURCES[l.source?.channel] || l.source?.channel || '—'}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {manage ? (
                          <select className="select" style={{ width: 'auto', minWidth: 145, padding: '4px 8px', fontSize: 12.5 }} value={l.ownerId || ''} onChange={(e) => run(() => api.leads.assign(l.id, e.target.value), 'Owner updated')}>
                            <option value="">Unassigned</option>
                            {owners.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                          </select>
                        ) : (
                          <span className="row gap-s small"><Avatar name={userName(db, l.ownerId)} size={20} />{userName(db, l.ownerId)}</span>
                        )}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {manage && !locked ? (
                          <select className="select" style={{ width: 'auto', minWidth: 135, padding: '4px 8px', fontSize: 12.5 }} value={l.stage} onChange={(e) => changeStatus(l, e.target.value)} aria-label={`Status for ${l.name}`}>
                            {LEAD_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                          </select>
                        ) : (
                          <Chip tone={stageMeta.tone} dot>{stageLabel(l.stage)}</Chip>
                        )}
                      </td>
                      <td className="small">
                        {['won', 'lost'].includes(l.stage) ? <span className="muted">{l.stage === 'lost' && l.lostReason ? l.lostReason : '—'}</span>
                          : <span style={{ color: l.followUpAt < Date.now() ? 'var(--bad)' : undefined }}><Clock size={12} /> {fmtDateTime(l.followUpAt)}</span>}
                      </td>
                      <td className="small faint">{timeAgo(l.createdAt)}</td>
                      <td className="right nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="row gap-s" style={{ justifyContent: 'flex-end' }}>
                          <IconButton icon={Eye} size={15} className="sm" label="View lead" onClick={() => nav(`/leads/${l.id}`)} />
                          {manage && <IconButton icon={Pencil} size={15} className="sm" label="Update lead & status" onClick={() => setEditing(l)} />}
                          {manage && !locked && <IconButton icon={Trash2} size={15} className="sm" label="Delete lead" onClick={() => setDeleting(l)} />}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Tile>

      {creating && <AddLeadModal owners={owners} onClose={() => { setCreating(false); if (sp.get('new')) setSp({}) }} />}
      {editing && <UpdateLeadModal lead={editing} owners={owners} onClose={() => setEditing(null)} />}
      {losing && <LossModal lead={losing} onClose={() => setLosing(null)} />}
      {deleting && <Confirm title={`Delete lead "${deleting.company || deleting.name}"?`} body="This removes the lead from the CRM and records the deletion in the audit log." confirmLabel="Delete" tone="danger" onClose={() => setDeleting(null)} onConfirm={() => { run(() => api.leads.remove(deleting.id), 'Lead deleted'); setDeleting(null) }} />}
    </>
  )
}
