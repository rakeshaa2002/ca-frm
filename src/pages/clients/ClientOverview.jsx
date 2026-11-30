// Client overview: health, open work, upcoming compliance and pending documents at a glance; today's work with
// who is assigned; the compliance snapshot; and fees & engagements. Identifiers and contacts are under Details.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { HeartPulse, ListTodo, CalendarClock, FileWarning, ListChecks, ClipboardList } from 'lucide-react'
import { useDb, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Empty } from '../../components/ui.jsx'
import TaskTable from '../../components/TaskTable.jsx'
import { clientWork } from '../../state/selectors.js'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import { OB_LABEL } from '../../domain/compliance.js'
import { OPEN_REQ } from '../../domain/documents.js'
import { maskGstin } from '../../lib/format.js'
import { fmtDate, fmtShort, addDays, diffDays } from '../../lib/dates.js'
import { HealthCard } from './Client360.jsx'
import Engagements from './Engagements.jsx'

const Head = ({ icon: I, children }) => <span className="row gap-s"><I size={15} />{children}</span>

function Summary({ icon: I, label, value, sub, tone, onClick }) {
  return (
    <Tile onClick={onClick} className="co-sum">
      <div className="row sb"><span className="small muted">{label}</span><I size={15} className="faint" /></div>
      <div className="big-num" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</div>
      <div className="tiny muted ellipsis">{sub}</div>
    </Tile>
  )
}

export default function ClientOverview({ entity, data, go, lead }) {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const id = entity.id
  const h = useMemo(() => clientHealth(db, id, today), [db, id, today])
  const work = useMemo(() => clientWork(db, today, id), [db, id, today])
  const horizon = addDays(today, 30)
  const open = data.obs.filter((r) => r.state !== 'filed' && r.state !== 'na').sort((a, b) => a.due.localeCompare(b.due))
  const upcoming = open.filter((r) => r.due >= today && r.due <= horizon)
  const overdue = open.filter((r) => r.overdue)
  const filed = data.obs.filter((r) => r.state === 'filed')
  const docs = data.reqs.filter((r) => OPEN_REQ.includes(r.status))
  const oldest = docs.reduce((m, r) => Math.max(m, diffDays(today, r.requestedOn)), 0)
  const weakest = [...h.factors].sort((a, b) => a.score - b.score)[0]
  const snapshot = [...overdue, ...open.filter((r) => !r.overdue)].slice(0, 8)
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Summary icon={HeartPulse} label="Client health" value={<span className="row gap-s" style={{ alignItems: 'baseline' }}>{h.score}<Chip tone={HEALTH_BAND[h.band].tone} dot>{HEALTH_BAND[h.band].label}</Chip></span>} sub={weakest ? `Weakest: ${weakest.label.toLowerCase()}` : ''} onClick={() => document.getElementById('co-health')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
        <Summary icon={ListTodo} label="Open work" value={work.rows.length} sub={`${work.counts.overdue} overdue · ${work.counts.approval} waiting approval`} tone={work.counts.overdue ? 'bad' : undefined} onClick={() => go('work')} />
        <Summary icon={CalendarClock} label="Upcoming compliance" value={upcoming.length} sub={upcoming[0] ? `Next: ${upcoming[0].name} · ${fmtShort(upcoming[0].due)}` : 'Nothing due in 30 days'} onClick={() => go('compliance')} />
        <Summary icon={FileWarning} label="Documents pending" value={docs.length} sub={docs.length ? `Oldest waiting ${oldest} day${oldest === 1 ? '' : 's'}` : 'Nothing pending'} tone={docs.length ? 'warn' : undefined} onClick={() => nav(`/documents?view=requests&status=open&entity=${id}`)} />
      </div>
      <div className="bento">
        <div className="s8"><Tile title={<Head icon={ListChecks}>Today’s work</Head>} action={<Button size="xs" onClick={() => go('work')}>All work</Button>}>
          <TaskTable db={db} data={work} showClient={false} showDate allLabel="All tasks" empty="No open tasks for this client." />
        </Tile></div>
        <div className="s4" id="co-health"><HealthCard entityId={id} /></div>
        <div className="s6"><Tile title={<Head icon={ClipboardList}>Compliance snapshot</Head>} pad={false} action={<Button size="xs" onClick={() => go('compliance')}>Full calendar</Button>}>
          <div className="row wrap gap-s" style={{ padding: '10px 14px 4px' }}><Chip tone={overdue.length ? 'bad' : 'ok'} dot>{overdue.length} overdue</Chip><Chip tone="warn">{upcoming.length} due in 30 days</Chip><Chip tone="ok">{filed.length} filed</Chip></div>
          {!snapshot.length ? <Empty title="All filings done" /> : <div className="table-wrap"><table className="table dense">
            <thead><tr><th>Obligation</th><th>Period</th><th>Due date</th><th>Status</th></tr></thead>
            <tbody>{snapshot.map((r) => <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}>
              <td className="small"><b>{r.name}</b>{r.gstin && <div className="tiny faint mono">{maskGstin(r.gstin)}</div>}</td>
              <td className="small nowrap">{r.period.label}</td>
              <td className="small nowrap">{fmtDate(r.due)}</td>
              <td><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot pulse={r.overdue}>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip></td>
            </tr>)}</tbody>
          </table></div>}
        </Tile></div>
        <div className="s6"><Engagements entity={entity} lead={lead} /></div>
      </div>
    </div>
  )
}
