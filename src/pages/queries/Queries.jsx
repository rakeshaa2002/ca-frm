// Queries: search and filter, All / Open / Awaiting client / Resolved, and one table. Used for every client (the
// Queries menu) and for one client (the client page). A query's messages open in Communication.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, ListFilter, Plus, MessageCircleQuestion } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Empty, Field, Modal, Seg } from '../../components/ui.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { QUERY_CATEGORIES, QUERY_STATUS, queryAssignees, queryStaff } from '../../domain/queries.js'
import { RESPONSE_HOURS } from '../../domain/comms.js'
import { isFormer, queryRows, userName } from '../../state/selectors.js'
import { fmtDate, fmtDateTime, fmtTime, isoOfMs } from '../../lib/dates.js'
import '../../styles/dashboard.css'

const PAGE = 25
const SHOW = { all: 'All', open: 'Open', answered: 'Awaiting client', closed: 'Resolved' }

function RaiseQuery({ entity, entities, staff, onClose, onRaised }) {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ entityId: entity?.id || '', from: 'client', category: '', assigneeId: '', priority: 'normal', channel: 'phone', subject: '', body: '' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const ours = f.from === 'firm'
  const ready = f.entityId && f.category && f.subject.trim()
  const save = () => {
    const id = run(() => api.practice.raiseQuery(f.entityId, { subject: f.subject, body: f.body, category: f.category, assigneeId: f.assigneeId, priority: f.priority, channel: f.channel, fromFirm: ours }), ours ? 'Question sent to the client portal' : 'Query raised')
    if (id) onRaised(id)
  }
  return (
    <Modal title="Raise query" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ready} onClick={save}>{ours ? 'Send to client' : 'Raise query'}</Button></>}>
      <div className="col">
        <Seg value={f.from} onChange={(from) => set({ from })} options={[['client', 'Client asked us'], ['firm', 'We are asking the client']]} />
        <div className="form-grid">
          <Field label="Client"><select className="select" disabled={!!entity} value={f.entityId} onChange={(e) => set({ entityId: e.target.value, assigneeId: '' })}><option value="">Choose…</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
          <Field label="Category"><select className="select" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">Choose…</option>{QUERY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Subject" className="span2"><input className="input" value={f.subject} onChange={(e) => set({ subject: e.target.value })} /></Field>
          <Field label="Details" hint="optional" className="span2"><textarea className="textarea" rows={3} value={f.body} onChange={(e) => set({ body: e.target.value })} /></Field>
          <Field label="Assign to"><select className="select" value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })}><option value="">The client’s preparer</option>{(f.entityId ? queryAssignees(db, f.entityId, staff) : []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="Our reply time"><select className="select" value={f.priority} onChange={(e) => set({ priority: e.target.value })}>{Object.entries(RESPONSE_HOURS).map(([k, h]) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}: {h} working hours</option>)}</select></Field>
          {!ours && <Field label="Received through"><select className="select" value={f.channel} onChange={(e) => set({ channel: e.target.value })}>{[['phone', 'Phone'], ['email', 'Email'], ['whatsapp', 'WhatsApp'], ['walk-in', 'Walk-in']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        </div>
      </div>
    </Modal>
  )
}

export function QueryList({ entity }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [limit, setLimit] = useState(PAGE); const [raising, setRaising] = useState(false)
  const f = { category: sp.get('category') || '', who: sp.get('who') || '', client: entity ? '' : sp.get('client') || '' }
  const active = Object.values(f).filter(Boolean).length
  const [filtering, setFiltering] = useState(active > 0)
  const show = SHOW[sp.get('status')] ? sp.get('status') : 'all'
  const set = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v && v !== 'all') n.set(k, v); else n.delete(k); setSp(n); setLimit(PAGE) }
  const staff = useMemo(() => queryStaff(db), [db])

  const all = queryRows(db, user, entity?.id)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const base = all.filter((r) => (!f.category || r.category === f.category) && (!f.client || r.entityId === f.client) && (!f.who || r.assigneeId === (f.who === 'me' ? user.id : f.who))
    && (!words.length || ((text) => words.every((w) => text.includes(w)))(`${r.no} ${r.q.subject} ${r.q.body || ''} ${r.client} ${r.category}`.toLowerCase())))
  const inShow = (r, k) => k === 'all' || r.status === k
  const rows = base.filter((r) => inShow(r, show))
  const open = (id) => nav(`/comms?c=query:${id}`)
  const people = [...new Set(all.map((r) => r.assigneeId))].filter((id) => id !== user.id).map((id) => [id, userName(db, id)]).sort((a, b) => a[1].localeCompare(b[1]))
  const entities = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id) && !isFormer(e))
  return (
    <>
      <Tile pad={false}>
        <div className="row wrap" style={{ padding: '12px 16px', gap: 10 }}>
          <b style={{ fontSize: 15 }} className="q-title">Queries ({rows.length})</b>
          <span className="grow" />
          <label className="search-pill aq-search"><Search size={15} /><input aria-label="Search queries" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder={entity ? 'Q ID or subject' : 'Q ID, subject or client'} /></label>
          <Button icon={ListFilter} aria-expanded={filtering} onClick={() => setFiltering((v) => !v)}>Filter{active ? ` (${active})` : ''}</Button>
          <Button variant="primary" icon={Plus} onClick={() => setRaising(true)}>Raise query</Button>
        </div>
        {filtering && <div className="row wrap" style={{ padding: '0 16px 12px' }}>
          <select className="select" style={{ width: 'auto' }} aria-label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">All categories</option>{QUERY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="select" style={{ width: 'auto' }} aria-label="Assigned to" value={f.who} onChange={(e) => set({ who: e.target.value })}><option value="">Assigned to anyone</option><option value="me">Assigned to me</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
          {!entity && <select className="select" style={{ width: 'auto' }} aria-label="Client" value={f.client} onChange={(e) => set({ client: e.target.value })}><option value="">All clients</option>{[...new Map(all.map((r) => [r.entityId, r.client]))].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
          {active > 0 && <Button size="sm" onClick={() => set({ category: '', who: '', client: '' })}>Clear</Button>}
        </div>}
        <div className="x-scroll" style={{ padding: '0 16px 12px' }}><Seg value={show} onChange={(v) => set({ status: v })} options={Object.entries(SHOW).map(([k, l]) => [k, `${l} (${base.filter((r) => inShow(r, k)).length})`])} /></div>
        {!rows.length ? <Empty icon={MessageCircleQuestion} title="No queries here">{all.length ? 'Try another tab, search or filter.' : 'Use Raise query to add the first one.'}</Empty> : (
          <div className="table-wrap"><table className="table dense aq-table">
            <thead><tr><th>Q ID</th><th>Subject</th><th>Category</th><th>Raised on</th><th>Status</th><th>Assigned to</th></tr></thead>
            <tbody>{rows.slice(0, limit).map((r) => { const [label, tone] = QUERY_STATUS[r.status]; const options = queryAssignees(db, r.entityId, staff); return (
              <tr key={r.id}>
                <td className="small mono nowrap">{r.no}</td>
                <td className="small"><button type="button" className="df-name" onClick={() => open(r.id)}>{r.q.subject}</button><div className="tiny muted">{entity ? '' : `${r.client} · `}{r.q.fromFirm ? 'asked by us' : 'asked by the client'}</div></td>
                <td className="small">{r.category}</td>
                <td className="small nowrap">{fmtDate(isoOfMs(r.q.createdAt))}<div className="tiny muted">{fmtTime(r.q.createdAt)}</div></td>
                <td><span className="row wrap" style={{ gap: 4 }}><Chip tone={tone} dot>{label}</Chip>{r.overdue && <Chip tone="bad" title={`Reply was due ${fmtDateTime(r.dueAt)}`}>Overdue</Chip>}</span></td>
                <td><select className="select aq-assign" aria-label={`Assign ${r.no} to`} value={r.assigneeId} onChange={(e) => run(() => api.practice.setQuery(r.id, { assigneeId: e.target.value }), `${r.no} assigned to ${userName(db, e.target.value)}`)}>
                  {!options.some((u) => u.id === r.assigneeId) && <option value={r.assigneeId} disabled>{userName(db, r.assigneeId)}</option>}
                  {options.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select></td>
              </tr>
            ) })}</tbody>
          </table></div>
        )}
        {rows.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((x) => x + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>}
      </Tile>
      {raising && <RaiseQuery entity={entity} entities={entity ? [entity] : entities} staff={staff} onClose={() => setRaising(false)} onRaised={() => { setRaising(false); setQ(''); set({ status: '', category: '', who: '', client: '' }) }} />}
    </>
  )
}

export default function Queries() {
  const { user } = useSession()
  if (!can(user, 'comms.view')) return <Empty title="Not available for your role" />
  return <><PageHeader title="Queries" subtitle="Questions from clients, and questions we have asked them." /><QueryList /></>
}
