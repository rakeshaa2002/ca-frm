// Partner Action Centre (signature feature) and the Admin Manager home.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Zap, ArrowRight, Building2, MessageSquare, FileWarning, ShieldCheck, BookOpen, FileSignature } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Empty, Updated, Seg } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import { partnerActions, clientHealth, HEALTH_BAND, letterRenewals } from '../../domain/practice.js'
import { visibleEntityIds } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { firstName } from '../../lib/format.js'

const KIND_TONE = { Review: 'violet', Voucher: 'info', Approval: 'accent', Security: 'bad', Audit: 'violet', Billing: 'info', Data: 'bad', Payroll: 'warn', Renewal: 'neutral', Risk: 'bad' }

export function ActionList({ max = 50, compact = false }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const items = useMemo(() => partnerActions(db, user, today), [db, user, today])
  const [kind, setKind] = useState('all')
  const kinds = [...new Set(items.map((i) => i.kind))]
  const shown = items.filter((i) => kind === 'all' || i.kind === kind).slice(0, max)
  return (
    <>
      {!compact && <div className="row wrap mb"><Seg value={kind} onChange={setKind} options={[['all', `All (${items.length})`], ...kinds.map((k) => [k, `${k} (${items.filter((i) => i.kind === k).length})`])]} /><span className="grow" /><Updated /></div>}
      {!shown.length ? <Empty icon={ShieldCheck} title="Nothing needs you right now" /> : shown.map((a, i) => <div key={i} className="list-item click" onClick={() => nav(a.link)}><Chip tone={KIND_TONE[a.kind] || 'neutral'}>{a.kind}</Chip><span className="grow small"><b>{a.title}</b><div className="tiny faint ellipsis">{a.detail}</div></span>{a.urgency >= 3 && <Chip tone="bad" dot pulse>urgent</Chip>}<ArrowRight size={14} className="faint" /></div>)}
    </>
  )
}

export default function ActionCentre() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const health = useMemo(() => db.entities.filter((e) => ids.has(e.id)).map((e) => ({ e, h: clientHealth(db, e.id, today) })).sort((a, b) => a.h.score - b.h.score), [db, today])
  return (
    <>
      <PageHeader title="Partner Action Centre" subtitle="Everything that needs your decision — reviews, approvals, sign-offs, renewals and risk — most urgent first." />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 16 }}>
        <Tile title={<span className="row gap-s"><Zap size={15} />Needs your attention</span>}><ActionList /></Tile>
        <Tile title="Client Service Health — lowest first" pad={false}>{health.slice(0, 10).map(({ e, h }) => <div key={e.id} className="list-item click" onClick={() => nav(`/clients/${e.id}`)}><Ring value={h.score / 100} size={34} stroke={4} tone={HEALTH_BAND[h.band].tone}>{h.score}</Ring><span className="grow small"><b>{e.tradeName}</b><div className="tiny faint">{h.factors.filter((f) => f.score < 0.7).map((f) => f.label).join(' · ') || 'all factors healthy'}</div></span><Chip tone={HEALTH_BAND[h.band].tone}>{HEALTH_BAND[h.band].label}</Chip></div>)}</Tile>
      </div>
    </>
  )
}

export function AdminHome() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const queries = (db.queries || []).filter((q) => q.status !== 'closed')
  const docs = db.docRequests.filter((r) => ['requested', 'rejected'].includes(r.status))
  const renew = letterRenewals(db, today)
  const kbUnread = (db.knowledge || []).filter((a) => !a.reads.some((r) => r.userId === user.id && r.version === a.version)).length
  const tiles = [
    [Building2, 'Active clients', db.entities.filter((e) => ids.has(e.id) && e.status !== 'offboarded').length, '/clients'],
    [MessageSquare, 'Open client queries', queries.length, '/comms?tab=queries'],
    [FileWarning, 'Documents awaited', docs.length, '/documents?view=requests&status=open'],
    [FileSignature, 'Engagement letters to renew', renew.length, '/clients'],
  ]
  return (
    <>
      <PageHeader title={`Good day, ${firstName(user.name)}`} subtitle="Office, client service and records at a glance." />
      <div className="grid g4 mb">{tiles.map(([I, l, v, link]) => <Tile key={l} onClick={() => nav(link)}><div className="row sb"><span className="small muted">{l}</span><I size={15} className="faint" /></div><div className="big-num">{v}</div></Tile>)}</div>
      <div className="grid g2">
        <Tile title="Engagement letters & renewals" pad={false}>{!renew.length ? <Empty title="All letters in place" /> : renew.map((r) => <div key={r.entity.id} className="list-item click" onClick={() => nav(`/clients/${r.entity.id}?tab=agreements`)}><span className="grow small"><b>{r.entity.tradeName}</b><div className="tiny faint">{r.detail}</div></span><Chip tone={r.kind === 'missing' ? 'warn' : 'neutral'}>{r.kind}</Chip></div>)}</Tile>
        <Tile title="Client queries waiting" pad={false}>{!queries.length ? <Empty title="No open queries" /> : queries.slice(0, 8).map((q) => <div key={q.id} className="list-item click" onClick={() => nav(`/comms?tab=queries&q=${q.id}`)}><span className="grow small"><b>{q.subject}</b><div className="tiny faint">{db.entities.find((e) => e.id === q.entityId)?.tradeName} · {userName(db, q.assigneeId)}</div></span>{!q.firstResponseAt && q.slaDueAt < Date.now() ? <Chip tone="bad" dot>SLA breached</Chip> : <Chip>{q.priority}</Chip>}</div>)}</Tile>
      </div>
      <div className="row mt"><Button icon={BookOpen} onClick={() => nav('/knowledge')}>Knowledge base{kbUnread ? ` · ${kbUnread} to read` : ''}</Button><Button onClick={() => nav('/settings/data')}>Data requests</Button></div>
    </>
  )
}
