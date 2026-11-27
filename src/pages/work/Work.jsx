import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Seg, FilterChips, Updated, Modal, Field, Empty } from '../../components/ui.jsx'
import { TaskLine, TaskStatus, CapacityHeatmap, useTaskAction } from '../../components/work.jsx'
import { AllocationBoard } from '../home/ManagerDesk.jsx'
import { visibleTasks, todayBuckets, BUCKETS, approvalsFor, entityName, userName } from '../../state/selectors.js'
import { BOARD_COLUMNS, TASK_STATUS, availableActions, isOpen } from '../../domain/tasks.js'
import { can, teamOf, visibleEntityIds, LEVELS } from '../../domain/rbac.js'
import { TEMPLATES, SERVICES } from '../../data/templates.js'
import { fmtShort, addDays } from '../../lib/dates.js'

function NewTask({ onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const today = useToday(); const nav = useNavigate()
  const ents = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id))
  const [f, setF] = useState({ entityId: ents[0]?.id, templateId: 'notice_reply', title: '', dueDate: addDays(today, 5), assigneeId: '' })
  const staff = db.users.filter((u) => u.billRate > 0 && u.active !== false)
  return (
    <Modal title="New task" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.work.create(f), 'Task created'); if (id) { onClose(); nav(`/work/task/${id}`) } }}>Create</Button></>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value })}>{ents.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Template"><select className="select" value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.name}</option>)}</select></Field>
        <Field label="Title" className="span2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={TEMPLATES[f.templateId].name} /></Field>
        <Field label="Internal due date"><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Assign to"><select className="select" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">Engagement preparer</option>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      </div>
      <p className="tiny faint mt">Review chain from template: {TEMPLATES[f.templateId].chain.map((l) => LEVELS[l].label).join(' → ') || 'none'}</p>
    </Modal>
  )
}

function StatusBoard({ tasks }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const { act, dialog } = useTaskAction()
  const [drag, setDrag] = useState(null); const [over, setOver] = useState(null)
  const actionFor = (task, col) => {
    const docs = db.docRequests.filter((r) => task.docRequestIds?.includes(r.id))
    const acts = availableActions(task, user, { docRequests: docs })
    const map = { in_progress: ['start', 'resume'], waiting_client: ['wait_client'], ready_for_review: ['submit'], changes_requested: ['request_changes'], approved: ['approve'], filed: ['file', 'complete'], blocked: ['block'] }
    return acts.find((a) => (map[col] || []).includes(a.key))
  }
  return (
    <>
      <div className="board">
        {BOARD_COLUMNS.map((col) => {
          const list = tasks.filter((t) => (col === 'filed' ? ['filed', 'completed'].includes(t.status) : t.status === col) || (col === 'in_progress' && t.status === 'blocked'))
          return (
            <div key={col} className={`lane ${over === col ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(col) }} onDragLeave={() => setOver(null)}
              onDrop={() => { setOver(null); const t = tasks.find((x) => x.id === drag); if (!t) return; const a = actionFor(t, col); if (a && !a.disabled) act(t, a); else if (a) alert(a.reason); else alert('That move is not an allowed transition for your role') }}>
              <div className="lane-h"><Chip tone={TASK_STATUS[col].tone} dot>{TASK_STATUS[col].label}</Chip><span className="tiny muted">{list.length}</span></div>
              {list.slice(0, 40).map((t) => (
                <div key={t.id} className="card" draggable onDragStart={() => setDrag(t.id)} onClick={() => nav(`/work/task/${t.id}`)}>
                  <b className="small ellipsis" style={{ display: 'block' }}>{t.title}</b>
                  <div className="tiny muted ellipsis">{entityName(db, t.entityId)} · {userName(db, t.assigneeId).replace(/^CA /, '')}</div>
                  <div className="row sb mt-s">{t.status === 'ready_for_review' ? <Chip tone="violet">{LEVELS[t.chain[t.level]]?.label}</Chip> : t.status === 'blocked' ? <Chip tone="risk" dot>Blocked</Chip> : <span />}<span className="tiny" style={{ color: t.dueDate < today && isOpen(t) ? 'var(--bad)' : 'var(--text-3)' }}>{fmtShort(t.dueDate)}</span></div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <p className="tiny faint mt-s">Drag a card to the next column — only transitions your role is allowed to make are accepted (maker-checker enforced).</p>
      {dialog}
    </>
  )
}

export default function Work() {
  const { view = 'list' } = useParams()
  const [sp, setSp] = useSearchParams()
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [creating, setCreating] = useState(false)
  const all = useMemo(() => visibleTasks(db, user), [db, user])
  const scope = sp.get('scope') || (can(user, 'tasks.view_all') ? 'firm' : can(user, 'tasks.view_team') ? 'team' : 'me')
  const team = teamOf(db, user).map((u) => u.id)
  const filters = { scope, bucket: sp.get('bucket'), status: sp.get('status'), owner: sp.get('owner') && userName(db, sp.get('owner')), entity: sp.get('entity') && entityName(db, sp.get('entity')), q: sp.get('q') }
  const scoped = all.filter((t) => scope === 'firm' ? true : scope === 'team' ? team.includes(t.assigneeId) : t.assigneeId === user.id || Object.values(t.reviewers).includes(user.id))
  const buckets = todayBuckets(scoped, today)
  let rows = scoped
  if (filters.bucket === 'critical') rows = buckets.critical
  else if (filters.bucket) rows = buckets[filters.bucket] || rows
  if (sp.get('status')) rows = rows.filter((t) => t.status === sp.get('status'))
  if (sp.get('owner')) rows = rows.filter((t) => t.assigneeId === sp.get('owner'))
  if (sp.get('entity')) rows = rows.filter((t) => t.entityId === sp.get('entity'))
  if (sp.get('q')) rows = rows.filter((t) => `${t.title} ${entityName(db, t.entityId)}`.toLowerCase().includes(sp.get('q').toLowerCase()))
  const showDone = sp.get('done') === '1'
  if (!showDone && !sp.get('status')) rows = rows.filter((t) => !['filed', 'completed', 'archived'].includes(t.status))
  rows = [...rows].sort((a, b) => (a.statutoryDue || a.dueDate).localeCompare(b.statutoryDue || b.dueDate))
  const setParam = (k, v) => { const n = new URLSearchParams(sp); if (v == null || v === '') n.delete(k); else n.set(k, v); setSp(n) }
  const approvals = approvalsFor(db, user)
  const VIEWS = [['list', 'Tasks'], ['board', 'Team board'], ['review', `Review queue (${approvals.length})`], ['templates', 'Templates']]
  return (
    <>
      <PageHeader title="Work" subtitle="Every engagement becomes tasks with checklists, SOPs and a review chain." actions={<>{can(user, 'tasks.assign') && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New task</Button>}</>} />
      <div className="tabs">{VIEWS.map(([v, l]) => <button key={v} className={view === v ? 'on' : ''} onClick={() => nav(v === 'list' ? `/work${sp.toString() ? `?${sp}` : ''}` : `/work/${v}`)}>{l}</button>)}</div>
      {view === 'list' && (
        <>
          <div className="row wrap mb">
            <Seg value={scope} onChange={(v) => setParam('scope', v)} options={[['me', 'Mine'], ...(can(user, 'tasks.view_team') || can(user, 'tasks.view_all') ? [['team', 'My team']] : []), ...(can(user, 'tasks.view_all') ? [['firm', 'Whole firm']] : [])]} />
            {BUCKETS.map(([k, l, tone]) => <button key={k} className={`chip t-${filters.bucket === k ? tone : 'neutral'}`} style={{ border: 0 }} onClick={() => setParam('bucket', filters.bucket === k ? null : k)}>{l} · {buckets[k].length}</button>)}
            <input className="input" style={{ maxWidth: 220 }} placeholder="Filter tasks…" value={sp.get('q') || ''} onChange={(e) => setParam('q', e.target.value)} />
            <label className="row small muted"><input type="checkbox" checked={showDone} onChange={(e) => setParam('done', e.target.checked ? '1' : null)} />Show finished</label>
            <div className="grow" /><Updated />
          </div>
          <FilterChips filters={{ bucket: filters.bucket, status: filters.status, owner: filters.owner, client: filters.entity }} onClear={(k) => setParam(k === 'client' ? 'entity' : k, null)} />
          <Tile className="mt-s" pad={false}><div style={{ padding: 8 }}>{rows.length ? rows.slice(0, 80).map((t) => <TaskLine key={t.id} task={t} showOwner={scope !== 'me'} />) : <Empty title="No tasks match these filters" />}</div></Tile>
        </>
      )}
      {view === 'board' && (
        <div className="col gap-l">
          {(can(user, 'tasks.assign')) && <Tile title="Capacity — next 8 working days"><CapacityHeatmap userIds={teamOf(db, user).filter((u) => u.billRate > 0 && u.active !== false).map((u) => u.id)} /></Tile>}
          {can(user, 'tasks.assign') && <Tile title="Allocation — drag tasks between people"><AllocationBoard members={teamOf(db, user).filter((u) => u.billRate > 0 && u.active !== false && u.role !== 'partner')} /></Tile>}
          <Tile title="Status board"><StatusBoard tasks={scoped.filter((t) => t.status !== 'archived')} /></Tile>
        </div>
      )}
      {view === 'review' && (
        <Tile title="Waiting for your sign-off" action={<span className="tiny faint">Designated reviewers first; maker cannot approve own work</span>}>
          {!approvals.length && <Empty title="Nothing waiting for you" />}
          {approvals.map((a) => a.kind === 'task' ? <TaskLine key={a.id} task={db.tasks.find((t) => t.id === a.id)} showOwner /> : <div key={a.kind + a.id} className="list-item click" onClick={() => nav(a.link)}><Chip tone="info">{a.kind}</Chip><span className="grow small"><b>{a.title}</b> <span className="muted">· {a.entityId ? entityName(db, a.entityId) : ''} {a.sub}</span></span></div>)}
        </Tile>
      )}
      {view === 'templates' && (
        <div className="grid g2">
          {Object.entries(SERVICES).map(([k, s]) => (
            <Tile key={k} title={s.name} action={<Chip>{s.frequency.replace('_', '-')}</Chip>}>
              <div className="small muted mb-s">{s.sla} · from ₹{s.fee.toLocaleString('en-IN')}</div>
              {s.chain?.length > 0 && <div className="small"><b>Task chain:</b> {s.chain.map((c) => TEMPLATES[c].name).join(' → ')}</div>}
              {s.rules?.length > 0 && <div className="small"><b>Recurring obligations:</b> {s.rules.join(', ')}</div>}
              <div className="small"><b>Scope:</b> {s.scope.join(' · ')}</div>
            </Tile>
          ))}
          {Object.entries(TEMPLATES).filter(([, t]) => t.statutory).slice(0, 10).map(([k, t]) => (
            <Tile key={k} title={t.name} action={<Chip tone="violet">{t.chain.map((l) => LEVELS[l].label.split(' ')[0]).join(' → ') || 'no review'}</Chip>}>
              <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>{t.sop.map(([h, b]) => <li key={h}><b>{h}</b> — <span className="muted">{b}</span></li>)}</ol>
              <div className="tiny faint mt-s">Evidence: {t.evidenceLabel || '—'} · client docs: {t.docs.length} · ~{t.estHours} h</div>
            </Tile>
          ))}
        </div>
      )}
      {creating && <NewTask onClose={() => setCreating(false)} />}
    </>
  )
}
