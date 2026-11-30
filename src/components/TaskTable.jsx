// Action-centre task table: task, days due, who is assigned, and what it needs, with filter chips
// (All / Overdue / Due soon / Approval / Blocked). Used on the partner dashboard and on each client's overview.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Chip, Button, Empty, Avatar, Seg } from './ui.jsx'
import { TASK_ACTION_BUCKETS, userName, entityName } from '../state/selectors.js'
import { TASK_STATUS } from '../domain/tasks.js'
import { fmtShort } from '../lib/dates.js'
import '../styles/dashboard.css'

const TONE = Object.fromEntries(TASK_ACTION_BUCKETS.map(([k, , t]) => [k, t]))
const LABEL = Object.fromEntries(TASK_ACTION_BUCKETS.map(([k, l]) => [k, l]))
export const dueText = (days) => (days == null ? '—' : days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue` : days === 0 ? 'Due today' : `In ${days} day${days === 1 ? '' : 's'}`)

// data = { rows, counts } from taskActions / clientWork
export default function TaskTable({ db, data, showClient = true, showDate = false, first = 8, allLabel = 'All', empty = 'No tasks need attention in this view.' }) {
  const nav = useNavigate()
  const [show, setShow] = useState('all')
  const [all, setAll] = useState(false)
  const rows = data.rows.filter((r) => show === 'all' || r.bucket === show)
  return (
    <>
      <div className="x-scroll mb-s"><Seg value={show} onChange={(v) => { setShow(v); setAll(false) }} options={[['all', `${allLabel} (${data.rows.length})`], ...TASK_ACTION_BUCKETS.map(([k, l]) => [k, `${l} (${data.counts[k]})`])]} /></div>
      {!rows.length ? <Empty title="Nothing here">{empty}</Empty> : (
        <div className="table-wrap"><table className="table dense dash-tasks">
          <thead><tr><th>Task</th><th>Due date</th><th>Who is assigned</th><th>Needs</th></tr></thead>
          <tbody>{rows.slice(0, all ? rows.length : first).map(({ task: t, bucket, days, ownerId, reviewerId, step }) => (
            <tr key={t.id} className="click" onClick={() => nav(`/work/task/${t.id}`)}>
              <td><b className="small">{t.title}</b>{showClient && <div className="tiny muted">{entityName(db, t.entityId)}</div>}</td>
              <td className="small nowrap">{showDate && t.dueDate && <div>{fmtShort(t.dueDate)}</div>}<span style={{ color: days < 0 ? 'var(--bad)' : days === 0 ? 'var(--warn)' : showDate ? 'var(--text-2)' : undefined, fontWeight: days <= 0 ? 600 : undefined }} className={showDate ? 'tiny' : ''}>{dueText(days)}</span></td>
              <td className="small"><span className="row gap-s nowrap">{ownerId ? <><Avatar name={userName(db, ownerId)} size={22} />{userName(db, ownerId)}</> : <Chip tone="bad">Unassigned</Chip>}</span>{bucket === 'approval' && <div className="tiny muted">{step}{reviewerId ? ` · ${userName(db, reviewerId)}` : ''}</div>}{bucket === 'blocked' && t.blockedReason && <div className="tiny muted">{t.blockedReason}</div>}</td>
              <td>{bucket === 'open' ? <Chip tone={TASK_STATUS[t.status]?.tone}>{TASK_STATUS[t.status]?.label}</Chip> : <Chip tone={TONE[bucket]} dot>{LABEL[bucket]}</Chip>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {rows.length > first && <Button size="sm" className="mt-s" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
      <div className="tiny faint mt-s">Due soon = due today or in the next 3 days. Approval = waiting for a reviewer’s sign-off.</div>
    </>
  )
}
