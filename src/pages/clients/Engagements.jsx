// Client engagements (blueprint §5 Engagement record, §15 POST /clients/{id}/engagements): add a service with its
// recurring obligations and tasks, or end one while keeping its history.
import { useState } from 'react'
import { Plus, CircleStop } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Avatar } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import { SERVICES } from '../../data/templates.js'
import { userName } from '../../state/selectors.js'
import { inr } from '../../lib/format.js'
import { fmtShort } from '../../lib/dates.js'

export default function Engagements({ entity, lead }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const list = db.engagements.filter((g) => g.entityId === entity.id).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1))
  const [adding, setAdding] = useState(false); const [ending, setEnding] = useState(null)
  const active = new Set(list.filter((g) => g.status === 'active').map((g) => g.service))
  const options = Object.entries(SERVICES).filter(([k]) => !active.has(k))
  const [f, setF] = useState({ service: '', fee: '', billingTerms: '' })
  const [reason, setReason] = useState('')
  const manage = can(user, 'clients.manage')
  const pick = (k) => setF({ service: k, fee: SERVICES[k]?.fee || '', billingTerms: SERVICES[k]?.billing || '' })
  return (
    <Tile title="Engagements" action={manage && <Button size="xs" icon={Plus} onClick={() => { pick(options[0]?.[0] || ''); setAdding(true) }}>Add service</Button>}>
      {list.map((g) => <div key={g.id} className="row sb small" style={{ padding: '5px 0', opacity: g.status === 'active' ? 1 : 0.55 }}>
        <span><b>{g.name}</b> <span className="muted">· {g.billingTerms}</span>{g.status !== 'active' && <span className="tiny"> · ended {fmtShort(g.end)} — {g.endReason}</span>}</span>
        <span className="row gap-s"><span className="num">{inr(g.fee)}{g.frequency === 'monthly' ? '/mo' : ''}</span><Avatar name={userName(db, g.team?.preparer)} size={20} />{manage && g.status === 'active' && <button className="icon-btn sm" title="End engagement" onClick={() => { setReason(''); setEnding(g) }}><CircleStop size={13} /></button>}</span>
      </div>)}
      {lead && <div className="tiny faint mt-s">Converted from lead via {lead.source.channel}{lead.source.utm?.campaign ? ` (${lead.source.utm.campaign})` : ''}</div>}
      {adding && <Modal title={`Add a service for ${entity.tradeName}`} onClose={() => setAdding(false)} footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" disabled={!f.service} onClick={() => { if (run(() => api.clients.addEngagement(entity.id, f), (r) => `Engagement added — ${r.tasks} task(s) generated`)) setAdding(false) }}>Add engagement</Button></>}>
        <div className="form-grid">
          <Field label="Service" className="span2"><select className="select" value={f.service} onChange={(e) => pick(e.target.value)}>{options.map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
          <Field label={`Fee ₹ (${SERVICES[f.service]?.frequency || ''})`}><input className="input num" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></Field>
          <Field label="Billing terms"><input className="input" value={f.billingTerms} onChange={(e) => setF({ ...f, billingTerms: e.target.value })} /></Field>
        </div>
        {SERVICES[f.service]?.scope?.length > 0 && <div className="small mt"><b>Scope:</b> {SERVICES[f.service].scope.join(' · ')}</div>}
        <p className="tiny faint mt">The default team is assigned and the compliance calendar is extended from the current rule set; tasks are created for anything due in the next 30 days.</p>
      </Modal>}
      {ending && <Modal title={`End ${ending.name}?`} onClose={() => setEnding(null)} footer={<><Button onClick={() => setEnding(null)}>Cancel</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => { if (run(() => api.clients.endEngagement(ending.id, { reason }), (r) => `Engagement ended${r.openTasks ? ` — ${r.openTasks} open task(s) to close` : ''}`)) setEnding(null) }}>End engagement</Button></>}>
        <Field label="Reason"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client moved GST work in-house from next quarter" /></Field>
        <p className="tiny faint mt">History, documents and invoices stay on the client. No new obligations are generated for this service.</p>
      </Modal>}
    </Tile>
  )
}
