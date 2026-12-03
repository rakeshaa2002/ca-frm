// Client page → Compliance: five boxes, the filings of one year (by due date), the compliance health donut and a
// month calendar. The boxes, donut and table use the same buckets as the Compliance page.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Check, Clock, AlertTriangle, BookOpen, ExternalLink, CalendarClock, Ban, RotateCcw, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../../store/hooks.js'
import { Tile, Chip, Button, IconButton, Empty, Seg, Confirm } from '../../../components/ui.jsx'
import CountBox from '../../../components/CountBox.jsx'
import RowMenu from '../../../components/RowMenu.jsx'
import { obligationBucket, complianceCounts, SOON_DAYS } from '../../../state/selectors.js'
import { OB_LABEL } from '../../../domain/compliance.js'
import { can } from '../../../domain/rbac.js'
import { maskGstin } from '../../../lib/format.js'
import { fmtDate, fmtShort, fmtMonth, fyOf, addDays, addMonths, weekday, monthKey } from '../../../lib/dates.js'
import { Boxes, Panel, Donut, useSelection, SelectBar, usePaged } from './kit.jsx'

const frequency = (label) => (/^Q\d/.test(label) ? 'Quarterly' : /^Instalment/.test(label) ? 'Instalment' : /^(FY|AY)/.test(label) ? 'Annual' : /^[A-Z][a-z]{2} \d{4}$/.test(label) ? 'Monthly' : 'One time')
const statusOf = (r) => {
  const b = obligationBucket(r)
  if (b === 'na') return ['Not applicable', 'neutral']
  if (b === 'overdue') return ['Overdue', 'bad']
  if (b === 'soon') return ['Due soon', 'warn']
  return OB_LABEL[r.state] || ['Not started', 'neutral']
}

function Calendar({ rows, today }) {
  const [month, setMonth] = useState(`${monthKey(today)}-01`)
  const key = monthKey(month)
  const days = Number(addDays(addMonths(month, 1), -1).slice(8))
  const due = rows.filter((r) => monthKey(r.due) === key && obligationBucket(r) !== 'na').sort((a, b) => a.due.localeCompare(b.due))
  const toneOf = (list) => (!list.length ? '' : list.some((r) => r.overdue) ? 'bad' : list.every((r) => r.state === 'filed') ? 'ok' : 'warn')
  return (
    <>
      <div className="row sb mb-s"><IconButton icon={ChevronLeft} size={14} className="sm" label="Previous month" onClick={() => setMonth(addMonths(month, -1))} /><b className="small">{fmtMonth(key)}</b><IconButton icon={ChevronRight} size={14} className="sm" label="Next month" onClick={() => setMonth(addMonths(month, 1))} /></div>
      <div className="cl-cal">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <span key={d} className="dow">{d}</span>)}
        {Array.from({ length: weekday(month) }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: days }, (_, i) => { const date = `${key}-${String(i + 1).padStart(2, '0')}`; const list = due.filter((r) => r.due === date); return <span key={date} className={`${toneOf(list)} ${date === today ? 'today' : ''}`} title={list.map((r) => `${r.name} ${r.period.label}`).join('\n') || undefined}>{i + 1}</span> })}
      </div>
      <div className="mt-s">
        <div className="tiny faint">Due this month ({due.length})</div>
        {due.slice(0, 5).map((r) => <div key={r.id} className="cl-line small"><span className="ellipsis" style={{ textAlign: 'left' }}>{r.name}</span><span className="nowrap" style={{ color: r.overdue ? 'var(--bad)' : undefined }}>{fmtShort(r.due)}</span></div>)}
        {due.length > 5 && <div className="tiny muted">and {due.length - 5} more</div>}
      </div>
    </>
  )
}

export default function ComplianceTab({ entity, obs }) {
  const { user } = useSession(); const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const thisYear = fyOf(today).label
  const years = [...new Set([thisYear, ...obs.map((r) => fyOf(r.due).label)])].sort().reverse()
  const [fy, setFy] = useState(thisYear)
  const [show, setShow] = useState('all')
  const [skip, setSkip] = useState(null)
  const inYear = obs.filter((r) => fyOf(r.due).label === fy)
  const n = complianceCounts(inYear)
  const FILTERS = { all: (r) => obligationBucket(r) !== 'na', filed: (r) => obligationBucket(r) === 'filed', soon: (r) => obligationBucket(r) === 'soon', overdue: (r) => obligationBucket(r) === 'overdue', na: (r) => obligationBucket(r) === 'na' }
  // open filings first (oldest due on top), then filed ones (latest first)
  const rows = inYear.filter(FILTERS[show]).sort((a, b) => (a.state === 'filed') - (b.state === 'filed') || (a.state === 'filed' ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due)))
  const { shown, pager, reset } = usePaged(rows, 8, 'obligations')
  const sel = useSelection(shown)
  const pick = (v) => { setShow(v); reset(); sel.clear() }
  const view = can(user, 'compliance.view'); const override = can(user, 'compliance.override')
  const toFiled = n.filed + n.overdue
  const items = (r) => [
    r.task && { label: 'Open task', icon: ExternalLink, onClick: () => nav(`/work/task/${r.task.id}`) },
    view && { label: 'See in Compliance', icon: CalendarClock, onClick: () => nav(`/compliance?entity=${entity.id}&rule=${r.ruleCode}&status=all`) },
    override && r.state !== 'filed' && r.state !== 'na' && { label: 'Mark not applicable', icon: Ban, onClick: () => setSkip(r) },
    override && r.state === 'na' && { label: 'Mark applicable again', icon: RotateCcw, onClick: () => run(() => api.work.setApplicable(r.id, true), 'Filing is applicable again') },
  ].filter(Boolean)
  return (
    <div className="cl-col">
      <Boxes n={5}>
        <CountBox icon={CalendarDays} label="Total obligations" value={n.total} on={show === 'all'} onClick={() => pick('all')} />
        <CountBox icon={Check} label="Filed" value={n.filed} on={show === 'filed'} onClick={() => pick('filed')} />
        <CountBox icon={Clock} label={`Due soon (${SOON_DAYS} days)`} value={n.soon} tone={n.soon ? 'warn' : undefined} on={show === 'soon'} onClick={() => pick('soon')} />
        <CountBox icon={AlertTriangle} label="Overdue" value={n.overdue} tone={n.overdue ? 'bad' : undefined} on={show === 'overdue'} onClick={() => pick('overdue')} />
        <CountBox icon={BookOpen} label="Not applicable" value={n.na} on={show === 'na'} onClick={() => pick('na')} />
      </Boxes>
      <div className="cl-split">
        <Tile pad={false}>
          <div className="row wrap cl-head"><b>Obligations ({rows.length})</b><span className="grow" />
            <select className="select" style={{ width: 'auto' }} aria-label="Financial year of the due dates" value={fy} onChange={(e) => { setFy(e.target.value); reset(); sel.clear() }}>{years.map((y) => <option key={y}>{y}</option>)}</select>
          </div>
          <div className="x-scroll cl-pills"><Seg value={show} onChange={pick} options={[['all', `All (${n.total})`], ['overdue', `Overdue (${n.overdue})`], ['soon', `Due soon (${n.soon})`], ['filed', `Filed (${n.filed})`], ['na', `Not applicable (${n.na})`]]} /></div>
          <SelectBar sel={sel} file={`compliance-${entity.id}-${today}.csv`} header={['Obligation', 'Frequency', 'Period', 'Due date', 'Status', 'Acknowledgement']}
            row={(r) => [r.name, frequency(r.period.label), r.period.label, r.due, statusOf(r)[0], r.filedRef || r.task?.ackRef || '']} />
          {!rows.length ? <Empty icon={ShieldCheck} title="No filings here">Try another box or year.</Empty> : <div className="table-wrap"><table className="table dense">
            <thead><tr><th>{sel.head}</th><th>Obligation</th><th>Period</th><th>Due date</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>{shown.map((r) => { const [label, tone] = statusOf(r); const ack = r.filedRef || r.task?.ackRef; return (
              <tr key={r.id}>
                <td>{sel.box(r.id, `${r.name} ${r.period.label}`)}</td>
                <td className="small"><b>{r.name}</b><div className="tiny muted">{frequency(r.period.label)}{r.gstin && db.entities.find((e) => e.id === entity.id).gstins.length > 1 ? ` · ${maskGstin(r.gstin)}` : ''}</div></td>
                <td className="small">{r.period.label}</td>
                <td className="small nowrap" style={{ color: r.overdue ? 'var(--bad)' : undefined }}>{fmtDate(r.due)}{r.override && <div className="tiny muted">date changed</div>}</td>
                <td><Chip tone={tone} dot>{label}</Chip>{ack && <div className="tiny faint mono">{ack}</div>}</td>
                <td><span className="row nowrap" style={{ gap: 4 }}>{r.task && <Button size="xs" onClick={() => nav(`/work/task/${r.task.id}`)}>{r.state === 'filed' ? 'View' : 'Open'}</Button>}<RowMenu label={`Actions for ${r.name} ${r.period.label}`} items={items(r)} /></span></td>
              </tr>
            ) })}</tbody>
          </table></div>}
          {pager}
        </Tile>
        <div className="cl-col">
          <Panel title="Compliance health">
            <Donut center={toFiled ? `${Math.round((n.filed / toFiled) * 100)}%` : '—'} label="filed of due" parts={[
              { label: 'Filed', value: n.filed, tone: 'ok' }, { label: 'Due soon', value: n.soon, tone: 'warn' }, { label: 'Overdue', value: n.overdue, tone: 'bad' }, { label: 'Later', value: n.in_progress + n.not_started, tone: 'neutral' },
            ]} />
          </Panel>
          <Panel title="Compliance calendar" action={view && <Button size="xs" onClick={() => nav(`/compliance?view=calendar&entity=${entity.id}`)}>View calendar</Button>}><Calendar rows={obs} today={today} /></Panel>
        </div>
      </div>
      {skip && <Confirm title={`Mark ${skip.name} ${skip.period.label} not applicable?`} input={{ label: 'Reason', required: true }} confirmLabel="Not applicable" body={<span className="small">Allowed only before work starts. Its task is archived and reminders stop. You can undo this.</span>} onClose={() => setSkip(null)} onConfirm={(reason) => { run(() => api.work.setApplicable(skip.id, false, reason), 'Marked not applicable'); setSkip(null) }} />}
    </div>
  )
}
