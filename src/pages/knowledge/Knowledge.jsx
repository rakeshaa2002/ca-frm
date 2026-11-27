// Firm Knowledge & Training Centre + Firm Memory (Practice OS 05 / signature features).
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BookOpen, Search, Plus, CheckCircle2, Pin, Brain, GraduationCap, History } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Empty, Seg } from '../../components/ui.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { fmtDateTime, timeAgo } from '../../lib/dates.js'
import { Training } from '../people/Hr.jsx'

const NOTE_TONE = { fact: 'neutral', preference: 'info', history: 'violet', risk: 'bad', handover: 'warn' }

function Library() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [cat, setCat] = useState('all'); const [edit, setEdit] = useState(null); const [hist, setHist] = useState(false)
  const arts = (db.knowledge || []).filter((a) => (cat === 'all' || a.category === cat) && (!q || `${a.title} ${a.body} ${a.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase())))
  const cats = [...new Set((db.knowledge || []).map((a) => a.category))]
  const sel = (db.knowledge || []).find((a) => a.id === sp.get('a')) || arts[0]
  const read = sel?.reads?.some((r) => r.userId === user.id && r.version === sel.version)
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  return (
    <>
      <div className="row wrap mb"><div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SOPs, policies, updates" /></div><Seg value={cat} onChange={setCat} options={[['all', 'All'], ...cats.map((c) => [c, c])]} /><span className="grow" />{can(user, 'knowledge.manage') && <Button variant="primary" icon={Plus} onClick={() => setEdit({ title: '', category: 'SOP', body: '', tags: [] })}>New article</Button>}</div>
      <div className="side-split" style={{ gridTemplateColumns: 'minmax(240px, 320px) minmax(0, 1fr)' }}>
        <Tile pad={false} style={{ maxHeight: '70vh', overflowY: 'auto' }}>{!arts.length ? <Empty title="Nothing found" /> : arts.map((a) => <button key={a.id} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: a.id === sel?.id ? 'var(--accent-soft)' : 'transparent' }} onClick={() => setSp({ tab: 'library', a: a.id })}><BookOpen size={14} className="faint" /><span className="grow small">{a.title}<div className="tiny faint">{a.category} · v{a.version}</div></span>{a.reads.some((r) => r.userId === user.id && r.version === a.version) && <CheckCircle2 size={13} style={{ color: 'var(--ok)' }} />}</button>)}</Tile>
        {sel ? <Tile title={sel.title} action={<div className="row gap-s"><Chip>{sel.category}</Chip><span className="tiny faint">v{sel.version} · {userName(db, sel.updatedBy)} · {timeAgo(sel.updatedAt)}</span>{can(user, 'knowledge.manage') && <Button size="xs" onClick={() => setEdit(sel)}>Edit</Button>}{sel.history?.length > 0 && <Button size="xs" icon={History} onClick={() => setHist(true)}>History</Button>}</div>}>
          <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{sel.body}</div>
          <div className="row wrap gap-s mt">{sel.tags.map((t) => <span key={t} className="chip t-neutral">{t}</span>)}</div>
          <div className="row mt">{read ? <Chip tone="ok" dot>You confirmed v{sel.version}</Chip> : <Button variant="primary" icon={CheckCircle2} onClick={() => run(() => api.practice.markRead(sel.id), 'Marked as read & understood')}>Read & understood</Button>}<span className="grow" /><span className="tiny faint">{sel.reads.filter((r) => r.version === sel.version).length} of {staff.length} staff confirmed this version</span></div>
        </Tile> : <Empty icon={BookOpen} title="No article selected" />}
      </div>
      {edit && <Modal title={edit.id ? `Edit — ${edit.title}` : 'New article'} size="wide" onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.practice.saveArticle({ ...edit, tags: typeof edit.tags === 'string' ? edit.tags.split(',').map((x) => x.trim()).filter(Boolean) : edit.tags }), edit.id ? 'New version published — staff must re-confirm' : 'Published'); if (id) { setEdit(null); setSp({ tab: 'library', a: id }) } }}>Publish</Button></>}>
        <div className="form-grid"><Field label="Title" className="span2"><input className="input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field><Field label="Category"><select className="select" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{['SOP', 'Policy', 'Tax update', 'Template', 'Training'].map((c) => <option key={c}>{c}</option>)}</select></Field><Field label="Tags (comma separated)"><input className="input" value={Array.isArray(edit.tags) ? edit.tags.join(', ') : edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} /></Field></div>
        <Field label="Content" className="mt"><textarea className="textarea" rows={12} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field></Modal>}
      {hist && sel && <Modal title={`Version history — ${sel.title}`} onClose={() => setHist(false)}>{[...(sel.history || [])].reverse().map((h) => <div key={h.version} className="mb"><b className="small">v{h.version}</b> <span className="tiny faint">{userName(db, h.by)} · {fmtDateTime(h.at)}</span><div className="tiny muted" style={{ whiteSpace: 'pre-wrap' }}>{h.body}</div></div>)}</Modal>}
    </>
  )
}

export function FirmMemory({ entityId }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const notes = (db.clientNotes || []).filter((n) => ids.has(n.entityId) && (!entityId || n.entityId === entityId)).sort((a, b) => b.pinned - a.pinned || b.at - a.at)
  const [f, setF] = useState({ entityId: entityId || [...ids][0] || '', kind: 'fact', text: '' })
  return (
    <Tile title={<span className="row gap-s"><Brain size={15} />Firm memory{entityId ? '' : ' — across clients'}</span>} pad={false}>
      {can(user, 'clients.view') && <div className="row wrap" style={{ padding: '10px 14px' }}>{!entityId && <select className="select" style={{ width: 'auto' }} value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{db.entities.filter((e) => ids.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select>}<select className="select" style={{ width: 'auto' }} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.keys(NOTE_TONE).map((k) => <option key={k}>{k}</option>)}</select><input className="input grow" placeholder="What should the next person on this client know?" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /><Button size="sm" icon={Plus} disabled={!f.text.trim()} onClick={() => { if (run(() => api.practice.addClientNote(f.entityId, f), 'Saved to firm memory')) setF({ ...f, text: '' }) }}>Add</Button></div>}
      {!notes.length ? <Empty title="No notes yet">Preferences, history and risks that survive staff changes and handovers.</Empty> : notes.map((n) => <div key={n.id} className="list-item top"><Chip tone={NOTE_TONE[n.kind]}>{n.kind}</Chip><div className="grow small">{!entityId && <a className="link bold" onClick={() => nav(`/clients/${n.entityId}?tab=memory`)}>{db.entities.find((e) => e.id === n.entityId)?.tradeName} · </a>}{n.text}<div className="tiny faint">{userName(db, n.by)} · {timeAgo(n.at)}</div></div><button className="icon-btn sm" title={n.pinned ? 'Unpin' : 'Pin'} onClick={() => run(() => api.practice.togglePin(n.id))}><Pin size={13} style={{ color: n.pinned ? 'var(--accent)' : undefined }} /></button></div>)}
    </Tile>
  )
}

export default function Knowledge() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') || (sp.get('a') ? 'library' : 'library')
  return (
    <>
      <PageHeader title="Knowledge & Training" subtitle="SOPs, policies and tax updates with version history and read-acknowledgement; training with knowledge checks; firm memory per client." />
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[['library', 'Knowledge base'], ['training', 'Training'], ['memory', 'Firm memory']]} />
      {tab === 'library' && <Library />}{tab === 'training' && <Training />}{tab === 'memory' && <FirmMemory />}
      <p className="tiny faint mt"><GraduationCap size={11} /> Staff confirm each new version of a policy; the confirmation is part of the audit trail.</p>
    </>
  )
}
