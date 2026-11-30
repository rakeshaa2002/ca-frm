// Compliance → Obligations: the filings table (obligation, frequency, period, due date, status, action) with
// compliance health and what is due this month beside it. `base` is every filing in the chosen year and filters,
// including the not-applicable ones; `rows` is what the selected box or filter shows.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Files, FileCheck2, CalendarClock, AlertTriangle, Ban, HeartPulse, CalendarDays, Pencil, Undo2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, IconButton, Empty, Confirm } from '../../components/ui.jsx'
import { Ring, StackBar } from '../../components/viz.jsx'
import CountBox from '../../components/CountBox.jsx'
import { OB_LABEL, ruleSetsFor } from '../../domain/compliance.js'
import { can } from '../../domain/rbac.js'
import { complianceHealth, userName, SOON_DAYS } from '../../state/selectors.js'
import { maskGstin, pct } from '../../lib/format.js'
import { fmtDate, fmtShort, fmtMonth, fyOf, monthKey, monthStart, addMonths } from '../../lib/dates.js'

const FREQ = { monthly: 'Monthly', quarterly: 'Quarterly', instalment: 'Instalments', annual: 'Yearly', annual_prev: 'Yearly' }
const PAGE = 50
export const STATUS_NAME = { filed: 'Filed', soon: 'Due soon', overdue: 'Overdue', na: 'Not applicable', not_started: 'Not started', in_progress: 'In progress', remaining: 'Still to file', pending: 'Overdue or due in 30 days', filed_late: 'Filed late', waiting_client: 'Waiting for client', review: 'In review', client_otp: 'Awaiting client OTP' }

export function ComplianceBoxes({ n, status, yearLabel, onPick }) {
  return (
    <div className="cw-boxes five mb">
      <CountBox icon={Files} label="Total obligations" value={n.total} sub={yearLabel} on={status === 'all'} onClick={() => onPick('all')} />
      <CountBox icon={FileCheck2} label="Filed" value={n.filed} tone="ok" on={status === 'filed'} onClick={() => onPick('filed')} />
      <CountBox icon={CalendarClock} label="Due soon" value={n.soon} tone={n.soon ? 'warn' : undefined} sub={`next ${SOON_DAYS} days`} on={status === 'soon'} onClick={() => onPick('soon')} />
      <CountBox icon={AlertTriangle} label="Overdue" value={n.overdue} tone={n.overdue ? 'bad' : undefined} on={status === 'overdue'} onClick={() => onPick('overdue')} />
      <CountBox icon={Ban} label="Not applicable" value={n.na} sub="not in the total" on={status === 'na'} onClick={() => onPick('na')} />
    </div>
  )
}

function Table({ rows, title, onExtend }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [limit, setLimit] = useState(PAGE)
  const [marking, setMarking] = useState(null)
  const freq = Object.fromEntries(ruleSetsFor(fyOf(today)).flatMap((s) => s.rules).map((r) => [r.code, r.freq]))
  const manage = can(user, 'compliance.override')
  // open filings first in due-date order, then the filed ones with the latest on top
  const ordered = [...rows.filter((r) => r.state !== 'filed'), ...rows.filter((r) => r.state === 'filed').reverse()]
  return (
    <Tile pad={false}>
      <div className="row sb" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}><b style={{ fontSize: 15 }}>{title} ({rows.length})</b>{ordered.length > limit && <span className="small muted">showing first {limit}</span>}</div>
      {!ordered.length ? <Empty title="No obligations match" /> : (
        <div className="table-wrap cw-scroll"><table className="table dense">
          <thead><tr><th>Obligation</th><th>Frequency</th><th>Period</th><th>Due date</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{ordered.slice(0, limit).map((r) => {
            const closed = r.state === 'filed' || r.state === 'na'
            const name = `${r.name} ${r.period.label} — ${r.entity?.tradeName}`
            return (
              <tr key={r.id}>
                <td className="small"><b>{r.name}</b><div className="tiny muted">{r.entity?.tradeName}</div>{r.gstin && <div className="tiny faint mono">{maskGstin(r.gstin)}</div>}</td>
                <td className="small">{FREQ[freq[r.ruleCode]] || '—'}</td>
                <td className="small">{r.period.label}</td>
                <td className="small nowrap">{fmtDate(r.due)}{r.override && <div className="tiny" style={{ color: 'var(--info)' }}>extended</div>}</td>
                <td><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot pulse={r.overdue}>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip>
                  <div className="tiny muted">{r.state === 'na' ? r.na?.reason : r.state === 'filed' ? r.filedRef || r.task?.ackRef : r.task ? userName(db, r.task.assigneeId) : ''}</div></td>
                <td><span className="row nowrap" style={{ gap: 4 }}>
                  {r.task && r.state !== 'na' && <Button size="xs" aria-label={`${closed ? 'View' : 'Open'} ${name}`} onClick={() => nav(`/work/task/${r.task.id}`)}>{closed ? 'View' : 'Open'}</Button>}
                  {manage && !closed && <IconButton icon={Pencil} size={13} className="sm" label={`Change due date: ${name}`} onClick={() => onExtend(r)} />}
                  {manage && r.status === 'open' && !closed && (!r.task || r.task.status === 'not_started') && <IconButton icon={Ban} size={13} className="sm" label={`Not applicable: ${name}`} onClick={() => setMarking(r)} />}
                  {manage && r.state === 'na' && <Button size="xs" icon={Undo2} aria-label={`Undo not applicable: ${name}`} onClick={() => run(() => api.work.setApplicable(r.id, true), 'This filing applies again')}>Undo</Button>}
                </span></td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {ordered.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((l) => l + PAGE)}>Show {Math.min(PAGE, ordered.length - limit)} more</Button></div>}
      {marking && <Confirm title={`${marking.name} ${marking.period.label} is not applicable?`} body={<p className="small">For <b>{marking.entity?.tradeName}</b>. It leaves the totals, deadlines and task lists, and reminders to the client stop. The reason goes into the audit trail. You can undo this.</p>} input={{ label: 'Reason', placeholder: 'e.g. No TDS was deducted this quarter', required: true }} confirmLabel="Mark not applicable" onClose={() => setMarking(null)} onConfirm={(reason) => { if (run(() => api.work.setApplicable(marking.id, false, reason), 'Marked not applicable') !== undefined) setMarking(null) }} />}
    </Tile>
  )
}

// unfiled filings in a month, grouped by rule and due date
function dueIn(rows, month) {
  const groups = new Map()
  for (const r of rows) {
    if (monthKey(r.due) !== month) continue
    const key = `${r.due}|${r.ruleCode}`
    if (!groups.has(key)) groups.set(key, { key, name: r.name, rule: r.ruleCode, due: r.due, count: 0, overdue: false })
    const g = groups.get(key); g.count++; g.overdue ||= r.overdue
  }
  return [...groups.values()].sort((a, b) => a.due.localeCompare(b.due) || b.count - a.count)
}

export default function Obligations({ base, rows, n, title, yearLabel, onPick, onDay, onCalendar, onExtend }) {
  const today = useToday()
  const open = base.filter((r) => r.state !== 'filed' && r.state !== 'na')
  const onTime = complianceHealth(base.filter((r) => r.state !== 'na'), today).onTime
  const health = [['filed', 'ok'], ['soon', 'warn'], ['overdue', 'bad'], ['in_progress', 'info'], ['not_started', 'neutral']]
  const month = monthKey(today)
  const months = [[month, 'Due this month'], [monthKey(addMonths(monthStart(today), 1)), null]]
  return (
    <div className="cw-split">
      <Table rows={rows} title={title} onExtend={onExtend} />
      <div className="col gap-l">
        <Tile title={<span className="row gap-s"><HeartPulse size={15} />Compliance health</span>} action={<span className="tiny faint">{yearLabel}</span>}>
          <div className="row mb"><Ring value={onTime} size={56} stroke={6} tone={onTime >= 0.9 ? 'ok' : 'warn'}>{pct(onTime)}</Ring><span className="small muted">of the filings due so far were filed on time</span></div>
          <StackBar parts={health.map(([k, tone]) => ({ label: STATUS_NAME[k], tone, value: n[k] }))} />
          <div className="mt-s">{health.map(([k, tone]) => <button key={k} type="button" className="cw-line" onClick={() => onPick(k)}><Chip tone={tone} dot>{STATUS_NAME[k]}</Chip><b className="num small">{n[k]}</b></button>)}</div>
        </Tile>
        <Tile title={<span className="row gap-s"><CalendarDays size={15} />Compliance calendar</span>} action={<Button size="xs" onClick={onCalendar}>Open</Button>}>
          {months.map(([m, label], i) => { const list = dueIn(open, m); return (
            <div key={m} className={i ? 'mt' : ''}>
              <div className="small bold" style={{ marginBottom: 4 }}>{label || `Due in ${fmtMonth(m)}`}</div>
              {list.slice(0, 6).map((g) => <button key={g.key} type="button" className="cw-due small" onClick={() => onDay(g)}><span>{g.name} <span className="muted">({g.count})</span></span><span className="nowrap" style={{ color: g.overdue ? 'var(--bad)' : 'var(--text-2)' }}>{fmtShort(g.due)}</span></button>)}
              {list.length > 6 && <div className="tiny faint" style={{ padding: '2px 4px' }}>+{list.length - 6} more in the calendar</div>}
              {!list.length && <div className="small muted">Nothing left to file.</div>}
            </div>
          ) })}
        </Tile>
      </div>
    </div>
  )
}
