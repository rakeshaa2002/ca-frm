// Client overview: health, open work, upcoming compliance and pending documents; today's priorities; the compliance
// snapshot; recent client activity; and fees & engagement. Service health detail and services are under Details.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { HeartPulse, Briefcase, CalendarClock, FileWarning, ListChecks, Layers, MessageSquare, Coins, FileUp, MessageCircle, Send, CalendarDays, IndianRupee } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { Chip, Button, Empty, Avatar } from '../../components/ui.jsx'
import { Bar } from '../../components/viz.jsx'
import CountBox from '../../components/CountBox.jsx'
import { dueText } from '../../components/TaskTable.jsx'
import { clientWork, nextActionOf, userName, annualFee, invoiceRows, billingTotals } from '../../state/selectors.js'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import { OB_LABEL } from '../../domain/compliance.js'
import { OPEN_REQ } from '../../domain/documents.js'
import { liveLetter } from '../../domain/agreements.js'
import { can } from '../../domain/rbac.js'
import { inr } from '../../lib/format.js'
import { fmtDate, fmtShort, addDays, fyOf, timeAgo } from '../../lib/dates.js'
import { Boxes, InfoBox, Panel, KeyLines } from './tabs/kit.jsx'

export default function ClientOverview({ entity, data, go }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const id = entity.id
  const h = useMemo(() => clientHealth(db, id, today), [db, id, today])
  const work = useMemo(() => clientWork(db, today, id), [db, id, today])
  const horizon = addDays(today, 30)
  const open = data.obs.filter((r) => r.state !== 'filed' && r.state !== 'na').sort((a, b) => a.due.localeCompare(b.due))
  const upcoming = open.filter((r) => r.due >= today && r.due <= horizon)
  const filed = data.obs.filter((r) => r.state === 'filed').sort((a, b) => b.due.localeCompare(a.due))
  const snapshot = [...open, ...filed].slice(0, 5)
  const docs = data.reqs.filter((r) => OPEN_REQ.includes(r.status))
  const lateDocs = docs.filter((r) => r.dueDate < today).length

  const activity = [
    ...data.comms.filter((m) => m.template !== 'query_reply' && !m.call).slice(0, 8).map((m) => ({
      id: m.id, at: m.at, icon: m.direction === 'in' ? MessageCircle : Send,
      title: m.direction === 'in' ? 'Client message' : m.auto ? 'Automatic message' : `Message from ${userName(db, m.from)}`, text: m.subject || m.body,
    })),
    ...data.docs.map((d) => ({ d, v: d.versions.at(-1) })).filter((x) => x.v.byType === 'client').map(({ d, v }) => ({ id: d.id, at: v.at, icon: FileUp, title: 'Document uploaded', text: v.fileName })),
  ].sort((a, b) => b.at - a.at).slice(0, 4)

  const fy = fyOf(today)
  const services = db.engagements.filter((g) => g.entityId === id && g.status === 'active')
  const letter = liveLetter(db, id, fy.label)
  const money = can(user, 'billing.view') ? billingTotals(invoiceRows(db, today).filter((r) => r.entityId === id && r.inv.date >= fy.start && r.inv.date <= fy.end)) : null

  return (
    <div className="cl-col">
      <Boxes>
        <InfoBox icon={HeartPulse} label="Client health" value={<span className="row gap-s wrap">{h.score}%<Chip tone={HEALTH_BAND[h.band].tone}>{HEALTH_BAND[h.band].label}</Chip></span>}><Bar value={h.score / 100} tone={HEALTH_BAND[h.band].tone} /></InfoBox>
        <CountBox icon={Briefcase} label="Open work" value={work.rows.length} sub={`${work.counts.overdue} overdue · ${work.rows.length - work.counts.overdue} others`} onClick={() => go('work')} />
        <CountBox icon={CalendarClock} label="Upcoming compliance" value={upcoming.length} sub={upcoming[0] ? `Next: ${upcoming[0].name} · ${fmtShort(upcoming[0].due)}` : 'Nothing due in 30 days'} onClick={() => go('compliance')} />
        <CountBox icon={FileWarning} label="Pending documents" value={docs.length} sub={docs.length ? `${lateDocs} late · ${docs.length - lateDocs} not late` : 'Nothing pending'} onClick={() => go('documents')} />
      </Boxes>

      <div className="cl-two">
        <Panel icon={ListChecks} title="Today’s priorities" action={<Button size="xs" onClick={() => go('work')}>View all work</Button>}>
          {!work.rows.length && <Empty title="No open work" />}
          {work.rows.slice(0, 4).map(({ task: t, days, ownerId }) => (
            <button type="button" key={t.id} className="cl-item" onClick={() => nav(`/work/task/${t.id}`)}>
              <span className="grow" style={{ minWidth: 0 }}><b className="small">{t.title}</b><span className="tiny muted ellipsis" style={{ display: 'block' }}>{nextActionOf(db, t)}</span></span>
              <Chip tone={days < 0 ? 'bad' : days != null && days <= 3 ? 'warn' : 'neutral'}>{dueText(days)}</Chip>
              <Avatar name={ownerId ? userName(db, ownerId) : '?'} size={26} title={ownerId ? userName(db, ownerId) : 'Unassigned'} />
            </button>
          ))}
        </Panel>
        <Panel icon={Layers} title="Compliance snapshot" pad={false} action={<Button size="xs" onClick={() => go('compliance')}>View calendar</Button>}>
          {!snapshot.length ? <Empty title="No filings" /> : <div className="table-wrap"><table className="table dense">
            <thead><tr><th>Obligation</th><th>Period</th><th>Due date</th><th>Status</th></tr></thead>
            <tbody>{snapshot.map((r) => <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}>
              <td className="small"><b>{r.name}</b></td>
              <td className="small">{r.period.label}</td>
              <td className="small nowrap">{fmtDate(r.due)}</td>
              <td><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip></td>
            </tr>)}</tbody>
          </table></div>}
        </Panel>

        <Panel icon={MessageSquare} title="Client activity" action={<Button size="xs" onClick={() => go('comms')}>View all</Button>}>
          {!activity.length && <Empty title="Nothing yet" />}
          {activity.map((a) => (
            <div key={a.id} className="cl-item">
              <a.icon size={15} className="faint" style={{ flex: 'none' }} />
              <span className="grow" style={{ minWidth: 0 }}><b className="small">{a.title}</b><span className="tiny muted ellipsis" style={{ display: 'block' }}>{a.text}</span></span>
              <span className="tiny faint nowrap">{timeAgo(a.at)}</span>
            </div>
          ))}
        </Panel>
        <Panel icon={Coins} title="Fees & engagement" action={<Button size="xs" onClick={() => go('agreements')}>View agreement</Button>}>
          {letter?.status === 'accepted' && <div className="mb-s"><Chip tone="ok" dot>Engagement accepted</Chip></div>}
          <KeyLines lines={[
            [CalendarDays, 'Engagement period', `${fmtDate(fy.start)} – ${fmtDate(fy.end)}`],
            [IndianRupee, 'Annual fee', inr(services.reduce((s, g) => s + annualFee(g), 0))],
            ...(money ? [[Coins, `Invoiced ${fy.label}`, inr(money.billed)], [Coins, 'Paid', inr(money.received)], [Coins, 'Outstanding', <b key="o" style={{ color: money.outstanding ? 'var(--bad)' : undefined }}>{inr(money.outstanding)}</b>]] : []),
          ]} />
          <div className="row wrap gap-s mt-s">{services.map((g) => <Chip key={g.id}>{g.name}</Chip>)}{!services.length && <span className="small muted">No active services</span>}</div>
        </Panel>
      </div>
    </div>
  )
}
