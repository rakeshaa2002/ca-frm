// Partner Action Centre list (shown inside the Dashboard) and the Admin Manager home.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Building2, MessageSquare, FileWarning, ShieldCheck, ShieldAlert, ClipboardCheck, Banknote, FileSignature, Receipt, Trash2, Calculator, Stamp, BookOpen } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Empty, Updated, Seg, HeroKpi } from '../../components/ui.jsx'
import { partnerActions } from '../../domain/practice.js'
import { agreementActions } from '../../domain/agreements.js'
import { visibleEntityIds } from '../../domain/rbac.js'
import { userName, isFormer, queryRows } from '../../state/selectors.js'
import { firstName } from '../../lib/format.js'

// what each kind of item is, in plain words, and the verb on its button
export const ACTION_KIND = {
  Security: { icon: ShieldAlert, tone: 'bad', verb: 'Decide', plain: 'Access request' },
  Risk: { icon: ShieldAlert, tone: 'bad', verb: 'View client', plain: 'Client at risk' },
  Payroll: { icon: Banknote, tone: 'warn', verb: 'Approve payroll', plain: 'Payroll' },
  Audit: { icon: Stamp, tone: 'violet', verb: 'Sign off', plain: 'Audit sign-off' },
  Review: { icon: ClipboardCheck, tone: 'violet', verb: 'Review', plain: 'Work review' },
  Voucher: { icon: Calculator, tone: 'info', verb: 'Check', plain: 'Voucher check' },
  Approval: { icon: ClipboardCheck, tone: 'accent', verb: 'Approve', plain: 'Approval' },
  Billing: { icon: Receipt, tone: 'info', verb: 'Approve bill', plain: 'Invoice draft' },
  Data: { icon: Trash2, tone: 'bad', verb: 'Decide', plain: 'Data deletion' },
  Renewal: { icon: FileSignature, tone: 'neutral', verb: 'Open', plain: 'Renewal' },
  Notice: { icon: FileWarning, tone: 'bad', verb: 'Open notice', plain: 'Tax notice' },
  Query: { icon: MessageSquare, tone: 'warn', verb: 'Reply', plain: 'Client query' },
}
const FOLLOW_UP = ['Renewal', 'Risk', 'Notice', 'Query']
export const GROUPS = [
  ['urgent', 'Urgent today', (a) => a.urgency >= 3],
  ['approve', 'Waiting for your approval', (a) => a.urgency < 3 && !FOLLOW_UP.includes(a.kind)],
  ['follow', 'Follow up', (a) => a.urgency < 3 && FOLLOW_UP.includes(a.kind)],
]
export function useActions() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday()
  return useMemo(() => partnerActions(db, user, today), [db, user, today])
}

export function ActionRow({ a }) {
  const nav = useNavigate(); const k = ACTION_KIND[a.kind] || ACTION_KIND.Approval; const I = k.icon
  return (
    <div className="act-row click" onClick={() => nav(a.link)}>
      <span className={`act-ic t-${k.tone}`}><I size={16} /></span>
      <span className="grow" style={{ minWidth: 0 }}><b className="small ellipsis" style={{ display: 'block' }}>{a.title}</b><span className="tiny muted ellipsis" style={{ display: 'block' }}>{k.plain}{a.detail ? ` · ${a.detail}` : ''}</span></span>
      <Button size="xs" variant={a.urgency >= 3 ? 'primary' : ''} onClick={(e) => { e.stopPropagation(); nav(a.link) }}>{k.verb}<ArrowRight size={12} /></Button>
    </div>
  )
}

export function ActionList({ max = 50, grouped = false }) {
  const items = useActions()
  const [kind, setKind] = useState('all')
  if (!items.length) return <Empty icon={ShieldCheck} title="You’re all caught up">Nothing is waiting on you right now.</Empty>
  if (!grouped) return <div className="col" style={{ gap: 2 }}>{items.slice(0, max).map((a, i) => <ActionRow key={`${a.link}${i}`} a={a} />)}</div>
  const kinds = [...new Set(items.map((i) => i.kind))]
  const shown = items.filter((i) => kind === 'all' || i.kind === kind)
  return (
    <>
      <div className="row wrap mb act-filter"><Seg value={kind} onChange={setKind} options={[['all', `All ${items.length}`], ...kinds.map((k) => [k, `${ACTION_KIND[k]?.plain || k} ${items.filter((i) => i.kind === k).length}`])]} /><span className="grow" /><Updated /></div>
      {GROUPS.map(([key, label, test]) => { const list = shown.filter(test); return list.length ? (
        <section key={key} className="mb">
          <h4 className="act-head">{label} <Chip tone={key === 'urgent' ? 'bad' : key === 'approve' ? 'violet' : 'neutral'}>{list.length}</Chip></h4>
          {list.slice(0, max).map((a, i) => <ActionRow key={`${a.link}${i}`} a={a} />)}
          {list.length > max && <div className="tiny faint">+{list.length - max} more</div>}
        </section>) : null })}
    </>
  )
}

export function AdminHome() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const ids = visibleEntityIds(db, user)
  const queries = queryRows(db, user).filter((r) => r.status === 'open')
  const docs = db.docRequests.filter((r) => ['requested', 'rejected'].includes(r.status))
  const renew = agreementActions(db, ids, today)
  const kbUnread = (db.knowledge || []).filter((a) => !a.reads.some((r) => r.userId === user.id && r.version === a.version)).length
  const tiles = [
    [Building2, 'Active clients', db.entities.filter((e) => ids.has(e.id) && !isFormer(e)).length, 'Onboarded entities', 'Clients', 'indigo', '/clients?show=active'],
    [FileWarning, 'Documents awaited', docs.length, docs.length ? 'Pending client upload' : 'All received', 'Docs', 'amber', '/documents?view=requests&status=open'],
    [FileSignature, 'Agreement actions', renew.length, renew.length ? 'Renewals & letters' : 'All current', renew.length ? 'Due' : 'Clear', 'red', '/clients?tab=agreements'],
    [MessageSquare, 'Open client queries', queries.length, queries.length ? 'Awaiting response' : 'Queue clear', 'Inbox', 'green', '/queries?status=open'],
  ]
  return (
    <>
      <PageHeader eyebrow="ADMIN DESK" title={`Good day, ${firstName(user.name)}`} subtitle="Office, client service and records at a glance." live />
      <div className="grid g4 mb">{tiles.map(([I, l, v, sub, tag, tone, link]) => <HeroKpi key={l} icon={I} label={l} value={v} sub={sub} tag={tag} tone={tone} onClick={() => nav(link)} />)}</div>
      <div className="grid g2">
        <Tile title="Agreement actions" pad={false}>{!renew.length ? <Empty title="Nothing to do now" /> : renew.slice(0, 8).map((x) => <div key={x.id} className="list-item click" onClick={() => nav(`/clients/${x.entityId}?tab=agreements`)}><span className="grow small"><b>{x.title}</b><div className="tiny faint">{db.entities.find((e) => e.id === x.entityId)?.tradeName} · {x.detail}</div></span>{x.late && <Chip tone="warn">late</Chip>}</div>)}</Tile>
        <Tile title="Client queries waiting" pad={false}>{!queries.length ? <Empty title="No open queries" /> : queries.slice(0, 8).map((r) => <div key={r.id} className="list-item click" onClick={() => nav(`/comms?c=query:${r.id}`)}><span className="grow small"><b>{r.q.subject}</b><div className="tiny faint">{r.no} · {r.client} · {userName(db, r.assigneeId)}</div></span>{r.overdue ? <Chip tone="bad" dot>Overdue</Chip> : <Chip>{r.category}</Chip>}</div>)}</Tile>
      </div>
      <div className="row mt"><Button icon={BookOpen} onClick={() => nav('/knowledge')}>Knowledge base{kbUnread ? ` · ${kbUnread} to read` : ''}</Button></div>
    </>
  )
}
