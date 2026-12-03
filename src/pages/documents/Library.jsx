// Documents → Documents tab: count boxes, folders, and the table (name, category, period, uploaded, expiry, status).
// The boxes, folder counts and table all come from documentRows(), so every number matches the list it opens.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Files, ShieldCheck, Hourglass, FileQuestion, CalendarClock, Folder, FolderOpen, FolderPlus, Search, ListFilter, Upload, X, FileText } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, IconButton, Field, Empty, FilterChips, Modal } from '../../components/ui.jsx'
import CountBox from '../../components/CountBox.jsx'
import { can } from '../../domain/rbac.js'
import { DOC_STATUS, FOLDERS, folderList } from '../../domain/documents.js'
import { documentRows, inDocBox, entityName, userName, EXPIRY_DAYS } from '../../state/selectors.js'
import { fmtDate, fmtShort, diffDays, isoOfMs } from '../../lib/dates.js'

const BOXES = ['all', 'verified', 'pending', 'missing', 'expiring']
const PAGE = 50

export function ExpiryText({ date, today }) {
  if (!date) return <span className="faint">—</span>
  const n = diffDays(date, today)
  if (n < 0) return <><Chip tone="bad" dot>Expired</Chip><div className="tiny muted">{fmtDate(date)}</div></>
  if (n <= EXPIRY_DAYS) return <><Chip tone="warn" dot>{n === 0 ? 'Today' : `In ${n} day${n === 1 ? '' : 's'}`}</Chip><div className="tiny muted">{fmtDate(date)}</div></>
  return fmtDate(date)
}

function AddFolder({ onClose, onAdded }) {
  const api = useApi(); const run = useRun()
  const [name, setName] = useState('')
  const save = () => { const added = run(() => api.docs.addFolder(name), 'Folder added'); if (added !== undefined) onAdded(added) }
  return (
    <Modal title="Add a folder" center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={name.trim().length < 2} onClick={save}>Add folder</Button></>}>
      <Field label="Folder name"><input className="input" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim().length >= 2 && save()} placeholder="e.g. Loans, Property papers" /></Field>
      <p className="tiny faint mt">The folder is added for every client. You can remove it while it is empty.</p>
    </Modal>
  )
}

// `entity` locks the list to one client (the client page tab)
export default function Library({ entities, onOpen, onUpload, entity }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [adding, setAdding] = useState(false); const [limit, setLimit] = useState(PAGE)
  const f = { folder: sp.get('folder') || '', entity: entity || sp.get('entity') || '', cat: sp.get('cat') || '', period: sp.get('period') || '' }
  const [filtering, setFiltering] = useState(!!(f.cat || f.period))
  const asked = sp.get('show') || (sp.get('view') === 'expiry' ? 'expiring' : 'all') // old "Expiry alerts" links
  const show = BOXES.includes(asked) ? asked : 'all'
  const set = (patch) => { const n = new URLSearchParams(sp); n.delete('view'); n.set('show', show); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); if (n.get('show') === 'all') n.delete('show'); setSp(n); setLimit(PAGE) }

  const all = documentRows(db, user).filter((r) => !entity || r.entityId === entity)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean) // every word must match, in any column
  const matches = (r) => { const text = `${r.title} ${r.category} ${r.period} ${r.fileName} ${entityName(db, r.entityId)}`.toLowerCase(); return words.every((w) => text.includes(w)) }
  const filtered = all.filter((r) => (!f.entity || r.entityId === f.entity) && (!f.cat || r.category === f.cat) && (!f.period || r.period === f.period) && matches(r))
  const inFolder = filtered.filter((r) => !f.folder || r.folder === f.folder)
  const n = Object.fromEntries(BOXES.map((b) => [b, inFolder.filter((r) => inDocBox(r, b, today)).length]))
  const inBox = filtered.filter((r) => inDocBox(r, show, today))
  const rows = inBox.filter((r) => !f.folder || r.folder === f.folder)
    .sort((a, b) => (show === 'missing' ? (a.dueDate || '').localeCompare(b.dueDate || '') : show === 'expiring' ? a.expiresOn.localeCompare(b.expiresOn) : b.at - a.at))
  const recopy = n.all - n.verified - n.pending
  const expired = inFolder.filter((r) => inDocBox(r, 'expiring', today) && r.expiresOn < today).length

  const manage = can(user, 'documents.review')
  const own = new Set((db.docFolders || []).map((x) => x.name))
  const used = new Set(db.documents.map((d) => d.folder))
  const categories = [...new Set(all.map((r) => r.category))].sort()
  const periods = [...new Set([...all].sort((a, b) => (b.at || 0) - (a.at || 0)).map((r) => r.period).filter(Boolean))]
  const active = [!entity && f.entity, f.cat, f.period].filter(Boolean).length
  const folderRow = (name, value, count) => {
    const on = f.folder === value; const I = on ? FolderOpen : Folder
    return (
      <div key={value || 'all'} className={`df-row ${on ? 'on' : ''}`}>
        <button type="button" aria-pressed={on} onClick={() => set({ folder: value })}><I size={15} /><span className="grow ellipsis">{name}</span><span className="tiny muted num">{count}</span></button>
        {manage && own.has(value) && !used.has(value) && <IconButton icon={X} size={12} className="sm" label={`Remove folder ${name}`} onClick={() => { if (run(() => api.docs.removeFolder(value), 'Folder removed') !== undefined && on) set({ folder: '' }) }} />}
      </div>
    )
  }
  const heading = { verified: 'Verified', pending: 'Pending review', missing: 'Missing / requested', expiring: 'Expiring soon' }[show]
  return (
    <>
      <div className="cw-boxes five mb">
        <CountBox icon={Files} label="Total documents" value={n.all} sub={recopy ? `${recopy} need${recopy === 1 ? 's' : ''} a new copy` : f.folder || 'all folders'} on={show === 'all'} onClick={() => set({ show: 'all' })} />
        <CountBox icon={ShieldCheck} label="Verified" value={n.verified} tone="ok" sub="checked by staff" on={show === 'verified'} onClick={() => set({ show: 'verified' })} />
        <CountBox icon={Hourglass} label="Pending review" value={n.pending} tone={n.pending ? 'violet' : undefined} sub="uploaded, not checked" on={show === 'pending'} onClick={() => set({ show: 'pending' })} />
        <CountBox icon={FileQuestion} label="Missing / requested" value={n.missing} tone={n.missing ? 'warn' : undefined} sub="waiting for the client" on={show === 'missing'} onClick={() => set({ show: 'missing' })} />
        <CountBox icon={CalendarClock} label="Expiring soon" value={n.expiring} tone={expired ? 'bad' : n.expiring ? 'warn' : undefined} sub={expired ? `${expired} already expired` : `next ${EXPIRY_DAYS} days`} on={show === 'expiring'} onClick={() => set({ show: 'expiring' })} />
      </div>
      <div className="df-split">
        <Tile title="Folders" action={manage && <Button size="xs" icon={FolderPlus} onClick={() => setAdding(true)}>Add folder</Button>}>
          <div className="df-list">
            {folderRow('All documents', '', inBox.length)}
            {folderList(db).map((name) => folderRow(name, name, inBox.filter((r) => r.folder === name).length))}
          </div>
        </Tile>
        <div className="col" style={{ minWidth: 0, gap: 12 }}>
          <div className="row wrap">
            <label className="search-pill" style={{ maxWidth: 340, minWidth: 180 }}><Search size={15} /><input aria-label="Search documents" style={{ border: 0, outline: 0, background: 'transparent', flex: 1, minWidth: 0, color: 'var(--text)' }} value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder="Search name, client, category, period" /></label>
            <Button icon={ListFilter} aria-expanded={filtering} onClick={() => setFiltering((v) => !v)}>Filter{active ? ` (${active})` : ''}</Button>
            <span className="grow" />
            {can(user, 'documents.view') && <Button variant="primary" icon={Upload} onClick={() => onUpload({ entityId: f.entity, folder: f.folder })}>Upload file</Button>}
          </div>
          {filtering && <div className="row wrap">
            {!entity && <select className="select" style={{ width: 'auto' }} aria-label="Client" value={f.entity} onChange={(e) => set({ entity: e.target.value })}><option value="">All clients</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select>}
            <select className="select" style={{ width: 'auto' }} aria-label="Category" value={f.cat} onChange={(e) => set({ cat: e.target.value })}><option value="">All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}</select>
            <select className="select" style={{ width: 'auto' }} aria-label="Period" value={f.period} onChange={(e) => set({ period: e.target.value })}><option value="">All periods</option>{periods.map((p) => <option key={p}>{p}</option>)}</select>
          </div>}
          {!filtering && <FilterChips filters={{ client: !entity && f.entity && entityName(db, f.entity), category: f.cat, period: f.period }} onClear={(k) => set({ [{ client: 'entity', category: 'cat', period: 'period' }[k]]: '' })} />}
          <Tile pad={false}>
            <div className="row sb wrap" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}><b style={{ fontSize: 15 }} className="df-title">{[f.folder, heading].filter(Boolean).join(' · ') || 'All documents'} ({rows.length})</b>{rows.length > limit && <span className="small muted">showing first {limit}</span>}</div>
            {!rows.length ? <Empty icon={FileText} title="No documents here">{show === 'missing' ? 'Nothing is waiting from clients in this view.' : 'Try another folder, box or filter.'}</Empty> : (
              <div className="table-wrap cw-scroll"><table className="table dense doc-table">
                <thead><tr><th>Document name</th><th>Category</th><th>Period</th><th>Uploaded</th><th>Expiry</th><th>Status</th></tr></thead>
                <tbody>{rows.slice(0, limit).map((r) => (
                  <tr key={r.id} className="click" onClick={() => onOpen(r)}>
                    <td className="small"><button type="button" className="df-name" onClick={(e) => { e.stopPropagation(); onOpen(r) }}>{r.title}</button>{!f.entity && <div className="tiny muted">{entityName(db, r.entityId)}</div>}</td>
                    <td className="small">{r.category}</td>
                    <td className="small">{r.period || <span className="faint">—</span>}</td>
                    <td className="small nowrap">{r.at ? <>{fmtDate(isoOfMs(r.at))}<div className="tiny muted">{r.byType === 'client' ? 'by client' : userName(db, r.by)}</div></> : <span className="faint">Not yet</span>}</td>
                    <td className="small nowrap"><ExpiryText date={r.expiresOn} today={today} /></td>
                    <td><Chip tone={DOC_STATUS[r.status].tone} dot>{DOC_STATUS[r.status].label}</Chip>{r.kind === 'request' && <div className="tiny" style={{ color: r.dueDate < today ? 'var(--bad)' : 'var(--text-2)' }}>{r.dueDate < today ? 'Was needed' : 'Needed'} by {fmtShort(r.dueDate)}</div>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            {rows.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((l) => l + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>}
          </Tile>
        </div>
      </div>
      {adding && <AddFolder onClose={() => setAdding(false)} onAdded={(name) => { setAdding(false); set({ folder: FOLDERS.includes(name) ? '' : name, show: 'all' }) }} />}
    </>
  )
}
