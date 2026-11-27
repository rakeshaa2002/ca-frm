// Communication Centre (Practice OS 07): internal team chat, client query tracking with SLA, central
// communication history, message templates and scheduled messages. Email/WhatsApp are optional channels.
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Hash, Send, MessageSquare, Plus, Clock, Search, Mail, MessageCircle, Globe, StickyNote, CalendarClock, X } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Empty, Avatar, Seg, Updated } from '../../components/ui.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { fill } from '../../store/api/practice.js'
import { fmtDateTime, timeAgo, addDays, msOf } from '../../lib/dates.js'

const CH = { whatsapp: MessageCircle, email: Mail, portal: Globe, note: StickyNote, phone: MessageSquare }

function TeamChat() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const ids = visibleEntityIds(db, user)
  const chans = (db.chat?.channels || []).filter((c) => (!c.members || c.members.includes(user.id)) && (!c.entityId || ids.has(c.entityId)))
  const cur = chans.find((c) => c.id === sp.get('ch')) || chans[0]
  const [text, setText] = useState('')
  const msgs = (db.chat?.messages || []).filter((m) => m.channelId === cur?.id)
  return (
    <div className="side-split">
      <Tile pad={false}>{chans.map((c) => <button key={c.id} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: c.id === cur?.id ? 'var(--accent-soft)' : 'transparent' }} onClick={() => { const n = new URLSearchParams(sp); n.set('ch', c.id); setSp(n) }}><Hash size={14} className="faint" /><span className="grow small">{c.name}{c.entityId && <div className="tiny faint">client channel</div>}</span><span className="tiny faint">{(db.chat.messages || []).filter((m) => m.channelId === c.id).length}</span></button>)}</Tile>
      <Tile title={cur ? `# ${cur.name}` : 'Team chat'} action={<span className="tiny faint">Internal only — never visible to clients</span>}>
        <div className="col gap-s" style={{ maxHeight: '52vh', overflowY: 'auto', minHeight: 200 }}>{!msgs.length ? <Empty title="No messages yet" /> : msgs.map((m) => <div key={m.id} className="row top"><Avatar name={userName(db, m.by)} size={26} /><div className="grow"><span className="small"><b>{userName(db, m.by)}</b> <span className="tiny faint">{fmtDateTime(m.at)}</span></span><div className="small">{m.text.split(/(@\w+)/).map((p, i) => p.startsWith('@') ? <b key={i} style={{ color: 'var(--accent)' }}>{p}</b> : p)}</div></div></div>)}</div>
        {cur && <div className="row mt"><input className="input grow" placeholder={`Message #${cur.name} — use @name to mention`} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim() && run(() => api.practice.postChat(cur.id, text))) setText('') }} /><Button variant="primary" icon={Send} disabled={!text.trim()} onClick={() => { if (run(() => api.practice.postChat(cur.id, text))) setText('') }}>Send</Button></div>}
      </Tile>
    </div>
  )
}

function Queries() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const ids = visibleEntityIds(db, user)
  const [filter, setFilter] = useState('open')
  const all = (db.queries || []).filter((q) => ids.has(q.entityId))
  const list = all.filter((q) => filter === 'all' || (filter === 'open' ? q.status !== 'closed' : filter === 'mine' ? q.assigneeId === user.id && q.status !== 'closed' : q.status === filter)).sort((a, b) => a.slaDueAt - b.slaDueAt)
  const sel = all.find((q) => q.id === sp.get('q'))
  const [reply, setReply] = useState(''); const [internal, setInternal] = useState(false); const [adding, setAdding] = useState(false)
  const [f, setF] = useState({ entityId: [...ids][0] || '', subject: '', body: '', priority: 'normal', channel: 'phone' })
  const now = Date.now()
  const slaChip = (q) => q.status === 'closed' ? <Chip tone="ok">closed</Chip> : q.firstResponseAt ? <Chip tone="info">answered {timeAgo(q.firstResponseAt)}</Chip> : q.slaDueAt < now ? <Chip tone="bad" dot pulse>SLA breached</Chip> : <Chip tone={q.slaDueAt - now < 4 * 3600000 ? 'warn' : 'neutral'}>respond by {fmtDateTime(q.slaDueAt)}</Chip>
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  return (
    <>
      <div className="grid g4 mb">
        <Tile><div className="small muted">Open queries</div><div className="big-num">{all.filter((q) => q.status !== 'closed').length}</div></Tile>
        <Tile><div className="small muted">SLA breached</div><div className="big-num" style={{ color: 'var(--bad)' }}>{all.filter((q) => q.status !== 'closed' && !q.firstResponseAt && q.slaDueAt < now).length}</div></Tile>
        <Tile><div className="small muted">Raised by clients (portal)</div><div className="big-num">{all.filter((q) => q.raisedByClient).length}</div></Tile>
        <Tile><div className="small muted">Avg first response</div><div className="big-num">{(() => { const r = all.filter((q) => q.firstResponseAt); return r.length ? `${Math.round(r.reduce((s, q) => s + (q.firstResponseAt - q.createdAt), 0) / r.length / 3600000)} h` : '—' })()}</div></Tile>
      </div>
      <div className="row mb"><Seg value={filter} onChange={setFilter} options={[['open', 'Open'], ['mine', 'Assigned to me'], ['answered', 'Answered'], ['closed', 'Closed'], ['all', 'All']]} /><span className="grow" />{can(user, 'comms.view') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Log query</Button>}</div>
      <div className="side-split" style={{ gridTemplateColumns: 'minmax(260px, 380px) minmax(0, 1fr)' }}>
        <Tile pad={false}>{!list.length ? <Empty title="No queries" /> : list.map((q) => <button key={q.id} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: q.id === sel?.id ? 'var(--accent-soft)' : 'transparent', alignItems: 'flex-start' }} onClick={() => { const n = new URLSearchParams(sp); n.set('q', q.id); setSp(n) }}><div className="grow small"><b>{q.subject}</b><div className="tiny faint">{db.entities.find((e) => e.id === q.entityId)?.tradeName} · {q.priority} · {userName(db, q.assigneeId)}</div><div className="mt-s">{slaChip(q)}</div></div></button>)}</Tile>
        {sel ? <Tile title={sel.subject} action={<div className="row gap-s"><select className="select" style={{ width: 'auto' }} value={sel.assigneeId} onChange={(e) => run(() => api.practice.setQuery(sel.id, { assigneeId: e.target.value }), 'Reassigned')}>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>{sel.status !== 'closed' && <Button size="sm" onClick={() => run(() => api.practice.setQuery(sel.id, { status: 'closed' }), 'Query closed')}>Close</Button>}</div>}>
          <div className="small muted mb">{db.entities.find((e) => e.id === sel.entityId)?.tradeName} · via {sel.channel} · raised {fmtDateTime(sel.createdAt)} by {sel.raisedByClient ? 'client' : userName(db, sel.raisedBy)} · {slaChip(sel)}</div>
          {sel.body && <div className="callout small mb">{sel.body}</div>}
          {sel.replies.map((r, i) => <div key={i} className="row top mb-s" style={{ opacity: r.internal ? 0.8 : 1 }}><Avatar name={r.client ? 'Client' : userName(db, r.by)} size={24} /><div className="grow small"><b>{r.client ? 'Client' : userName(db, r.by)}</b> {r.internal && <Chip tone="neutral">internal note</Chip>} <span className="tiny faint">{fmtDateTime(r.at)}</span><div>{r.text}</div></div></div>)}
          {sel.status !== 'closed' && <><textarea className="textarea mt" rows={3} placeholder={internal ? 'Internal note (not sent to client)' : 'Reply to client (sent to portal)'} value={reply} onChange={(e) => setReply(e.target.value)} /><div className="row mt-s"><label className="row small"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note</label><span className="grow" /><Button variant="primary" icon={Send} disabled={!reply.trim()} onClick={() => { if (run(() => api.practice.replyQuery(sel.id, { text: reply, internal }), internal ? 'Note added' : 'Reply sent')) setReply('') }}>{internal ? 'Add note' : 'Send reply'}</Button></div></>}
          <Button size="xs" className="mt" onClick={() => nav(`/clients/${sel.entityId}?tab=comms`)}>Client communication history</Button>
        </Tile> : <Empty icon={MessageSquare} title="Select a query" />}
      </div>
      {adding && <Modal title="Log a client query" onClose={() => setAdding(false)} footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.practice.raiseQuery(f.entityId, f), 'Query logged — SLA clock started'); if (id) { setAdding(false); const n = new URLSearchParams(sp); n.set('q', id); setSp(n) } }}>Log</Button></>}>
        <div className="form-grid"><Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{db.entities.filter((e) => ids.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field><Field label="Priority"><select className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="high">High · 4 business hours</option><option value="normal">Normal · 16 business hours</option><option value="low">Low · 40 business hours</option></select></Field>
          <Field label="Subject" className="span2"><input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field><Field label="Details" className="span2"><textarea className="textarea" rows={3} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <Field label="Received via"><select className="select" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{['phone', 'email', 'whatsapp', 'walk-in', 'portal'].map((c) => <option key={c}>{c}</option>)}</select></Field></div></Modal>}
    </>
  )
}

function History() {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const [q, setQ] = useState(''); const [ch, setCh] = useState('all'); const [ent, setEnt] = useState('')
  const rows = (db.communications || []).filter((m) => ids.has(m.entityId) && (ch === 'all' || m.channel === ch) && (!ent || m.entityId === ent) && (!q || `${m.body} ${m.subject}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.at - a.at).slice(0, 300)
  return (
    <>
      <div className="row wrap mb"><div className="search-pill" style={{ maxWidth: 280 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search messages" /></div><Seg value={ch} onChange={setCh} options={[['all', 'All'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['portal', 'Portal'], ['note', 'Notes']]} /><select className="select" style={{ width: 'auto' }} value={ent} onChange={(e) => setEnt(e.target.value)}><option value="">All clients</option>{db.entities.filter((e) => ids.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select><span className="grow" /><Updated extra={`${rows.length} messages`} /></div>
      <Tile pad={false}>{!rows.length ? <Empty title="No messages" /> : rows.map((m) => { const I = CH[m.channel] || MessageSquare; return <div key={m.id} className="list-item top click" onClick={() => nav(`/clients/${m.entityId}?tab=comms`)}><I size={15} className="faint" style={{ marginTop: 2 }} /><div className="grow small"><b>{db.entities.find((e) => e.id === m.entityId)?.tradeName}</b> <span className="tiny faint">{m.direction === 'in' ? '← from client' : `→ ${m.from === 'system' ? 'automated' : userName(db, m.from)}`} · {fmtDateTime(m.at)}</span>{m.subject && <div className="tiny bold">{m.subject}</div>}<div className="muted ellipsis">{m.body}</div></div><Chip tone={m.status === 'failed' ? 'bad' : m.status === 'read' ? 'ok' : 'neutral'}>{m.status || m.channel}</Chip></div> })}</Tile>
      <p className="tiny faint mt">One history across WhatsApp, email, portal and call notes for every client — previews never show PAN or bank numbers.</p>
    </>
  )
}

function Templates() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const ids = visibleEntityIds(db, user)
  const [edit, setEdit] = useState(null); const [sched, setSched] = useState(null)
  const sample = db.entities.find((e) => ids.has(e.id))
  const vars = sample ? { client: sample.tradeName, contact: sample.contacts?.[0]?.name?.split(' ')[0] || 'Sir', firm: db.firm.name, link: 'secure link', month: 'last month' } : {}
  const scheduled = db.scheduledMsgs || []
  return (
    <div className="col gap-l">
      <Tile title="Message templates" action={can(user, 'comms.view') && <Button size="sm" icon={Plus} onClick={() => setEdit({ name: '', category: 'General', channel: 'whatsapp', body: 'Hello {{contact}}, … — {{firm}}' })}>New template</Button>} pad={false}>
        {(db.msgTemplates || []).map((t) => <div key={t.id} className="list-item top"><div className="grow small"><b>{t.name}</b> <Chip tone="neutral">{t.category}</Chip> <Chip tone={t.channel === 'whatsapp' ? (t.approved ? 'ok' : 'warn') : 'info'}>{t.channel}{t.channel === 'whatsapp' && !t.approved ? ' · approval pending' : ''}</Chip> <span className="tiny faint">v{t.version}</span><div className="tiny muted mt-s">{fill(t.body, vars)}</div></div><Button size="xs" onClick={() => setEdit(t)}>Edit</Button><Button size="xs" icon={CalendarClock} onClick={() => setSched({ templateId: t.id, channel: t.channel, when: `${addDays(today, 1)}T10:00`, entityIds: [] })}>Schedule</Button></div>)}
      </Tile>
      <Tile title="Scheduled messages" pad={false}>{!scheduled.length ? <Empty title="Nothing scheduled" /> : scheduled.map((s) => { const t = (db.msgTemplates || []).find((x) => x.id === s.templateId); return <div key={s.id} className="list-item"><Clock size={14} className="faint" /><span className="grow small"><b>{t?.name}</b> → {s.entityIds.length} client(s) via {s.channel}<div className="tiny faint">{fmtDateTime(s.sendAt)} · by {userName(db, s.createdBy)}</div></span><Chip tone={s.status === 'sent' ? 'ok' : s.status === 'cancelled' ? 'neutral' : 'info'} dot>{s.status}</Chip>{s.status === 'scheduled' && <Button size="xs" icon={X} onClick={() => run(() => api.practice.cancelScheduled(s.id), 'Cancelled')}>Cancel</Button>}</div> })}</Tile>
      <p className="tiny faint">Placeholders: {'{{client}} {{contact}} {{month}} {{link}} {{firm}}'}. WhatsApp sends only to contacts with recorded consent; others fall back to email. WhatsApp templates need provider approval before use.</p>
      {edit && <Modal title={edit.id ? `Edit — ${edit.name}` : 'New template'} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.practice.saveTemplate(edit), 'Template saved')) setEdit(null) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="Category"><input className="input" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></Field><Field label="Channel"><select className="select" value={edit.channel} onChange={(e) => setEdit({ ...edit, channel: e.target.value })}>{['whatsapp', 'email', 'portal'].map((c) => <option key={c}>{c}</option>)}</select></Field></div>
        <Field label="Body" className="mt"><textarea className="textarea" rows={5} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field><div className="tiny muted mt-s">Preview: {fill(edit.body, vars)}</div></Modal>}
      {sched && <Modal title="Schedule message" onClose={() => setSched(null)} footer={<><Button onClick={() => setSched(null)}>Cancel</Button><Button variant="primary" disabled={!sched.entityIds.length} onClick={() => { const [d, t] = sched.when.split('T'); const [hh, mm] = t.split(':').map(Number); if (run(() => api.practice.scheduleMessage({ ...sched, sendAt: msOf(d, hh, mm) }), 'Scheduled')) setSched(null) }}>Schedule</Button></>}>
        <Field label="Send at"><input type="datetime-local" className="input" value={sched.when} onChange={(e) => setSched({ ...sched, when: e.target.value })} /></Field>
        <Field label="Clients" className="mt"><div className="row wrap gap-s"><button className="chip t-neutral" style={{ border: 0, cursor: 'pointer' }} onClick={() => setSched({ ...sched, entityIds: db.entities.filter((e) => ids.has(e.id)).map((e) => e.id) })}>All</button><button className="chip t-neutral" style={{ border: 0, cursor: 'pointer' }} onClick={() => setSched({ ...sched, entityIds: db.entities.filter((e) => ids.has(e.id) && e.services.includes('gst_monthly')).map((e) => e.id) })}>GST clients</button>{db.entities.filter((e) => ids.has(e.id)).map((e) => <button key={e.id} className={`chip ${sched.entityIds.includes(e.id) ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setSched({ ...sched, entityIds: sched.entityIds.includes(e.id) ? sched.entityIds.filter((x) => x !== e.id) : [...sched.entityIds, e.id] })}>{e.tradeName}</button>)}</div></Field></Modal>}
    </div>
  )
}

export default function Comms() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') || 'queries'
  const { db } = useDb(); const { user } = useSession()
  const open = (db.queries || []).filter((q) => q.status !== 'closed' && visibleEntityIds(db, user).has(q.entityId)).length
  return (
    <>
      <PageHeader title="Communication Centre" subtitle="Team chat, client queries with service levels, one history across channels, templates and scheduled messages." />
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[['queries', 'Client queries', open], ['team', 'Team chat'], ['history', 'Communication history'], ['templates', 'Templates & scheduling']]} />
      {tab === 'team' && <TeamChat />}{tab === 'queries' && <Queries />}{tab === 'history' && <History />}{tab === 'templates' && <Templates />}
    </>
  )
}
