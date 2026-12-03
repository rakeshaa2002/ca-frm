// Client page → Work: the same boxes, progress and next actions as Tasks Management, for one client.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ListTodo, ExternalLink, FileText } from 'lucide-react'
import { useDb, useToday } from '../../../store/hooks.js'
import { Tile, Chip, Empty, Seg, Avatar } from '../../../components/ui.jsx'
import RowMenu from '../../../components/RowMenu.jsx'
import { WorkBoxes, WorkProgress, NextActions } from '../../work/WorkSummary.jsx'
import { workYear, nextActionOf, userName } from '../../../state/selectors.js'
import { TASK_STATUS } from '../../../domain/tasks.js'
import { fmtDate } from '../../../lib/dates.js'
import { useSelection, SelectBar, usePaged } from './kit.jsx'

const SHOW = { all: 'All', overdue: 'Overdue', inprocess: 'In process', completed: 'Completed' }

export default function WorkTab({ entity }) {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate()
  const [state, setState] = useState('all')
  const w = workYear(db.tasks.filter((t) => t.entityId === entity.id), today)
  const rows = w.rows.filter((r) => state === 'all' || r.state === state).map((r) => ({ ...r, id: r.task.id }))
  const { shown, pager, reset } = usePaged(rows, 10, 'tasks')
  const sel = useSelection(shown)
  const pick = (v) => { setState(v); reset(); sel.clear() }
  const statusOf = (r) => (r.state === 'overdue' ? ['Overdue', 'bad'] : [TASK_STATUS[r.task.status]?.label, TASK_STATUS[r.task.status]?.tone])
  const owner = (t) => (t.assigneeId ? userName(db, t.assigneeId) : 'Unassigned')
  return (
    <div className="cl-col">
      <WorkBoxes w={w} state={state} onPick={pick} />
      <div className="cl-split">
        <Tile pad={false}>
          <div className="row wrap cl-head"><b>Work ({rows.length})</b></div>
          <div className="x-scroll cl-pills"><Seg value={state} onChange={pick} options={Object.entries(SHOW).map(([k, l]) => [k, `${l} (${k === 'all' ? w.all : w[k]})`])} /></div>
          <SelectBar sel={sel} file={`work-${entity.id}-${today}.csv`} header={['Task', 'Category', 'Due date', 'Assigned to', 'Status', 'Next action']}
            row={(r) => [r.task.title, r.task.category, r.task.dueDate, owner(r.task), statusOf(r)[0], r.state === 'completed' ? '' : nextActionOf(db, r.task)]} />
          {!rows.length ? <Empty icon={ListTodo} title="No work here" /> : <div className="table-wrap"><table className="table dense">
            <thead><tr><th>{sel.head}</th><th>Task</th><th>Due date</th><th>Assigned to</th><th>Status</th><th /></tr></thead>
            <tbody>{shown.map((r) => { const t = r.task; const [label, tone] = statusOf(r); return (
              <tr key={t.id}>
                <td>{sel.box(t.id, t.title)}</td>
                <td className="small"><button type="button" className="df-name" onClick={() => nav(`/work/task/${t.id}`)}>{t.title}</button><div className="tiny muted">{r.state === 'completed' ? t.category : nextActionOf(db, t)}</div></td>
                <td className="small nowrap">{fmtDate(t.dueDate)}</td>
                <td className="small"><span className="row gap-s"><Avatar name={owner(t)} size={22} />{owner(t)}</span></td>
                <td><Chip tone={tone} dot>{label}</Chip></td>
                <td><RowMenu label={`Actions for ${t.title}`} items={[{ label: 'Open task', icon: ExternalLink, onClick: () => nav(`/work/task/${t.id}`) }, { label: 'See documents', icon: FileText, onClick: () => nav(`/clients/${entity.id}?tab=documents`) }]} /></td>
              </tr>
            ) })}</tbody>
          </table></div>}
          {pager}
        </Tile>
        <div className="cl-col"><WorkProgress w={w} /><NextActions db={db} w={w} /></div>
      </div>
    </div>
  )
}
