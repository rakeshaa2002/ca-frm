import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Search, LayoutGrid, List } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Seg, Tabs, Empty, Avatar } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import { visibleEntityIds, can } from '../../domain/rbac.js'
import { agreementActions } from '../../domain/agreements.js'
import { entityHealth, userName, clientMovement, isFormer } from '../../state/selectors.js'
import { fmtShort, fyOf } from '../../lib/dates.js'
import { invoiceBalance } from '../../domain/billing.js'
import { stateName } from '../../lib/validate.js'
import { maskPan, maskGstin, inrShort } from '../../lib/format.js'
import { AgreementList } from '../agreements/Agreements.jsx'

export default function Clients() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [q, setQ] = useState(''); const [type, setType] = useState('all'); const [view, setView] = useState('cards')
  const [sp, setSp] = useSearchParams(); const show = sp.get('show') || 'all'
  const tab = sp.get('tab') === 'agreements' ? 'agreements' : 'list'
  const fyParam = sp.get('fy')
  const mv = useMemo(() => clientMovement(db, today, user, fyParam ? fyOf(`${fyParam.slice(2, 6)}-04-01`) : undefined), [db, today, user, fyParam])
  const sets = { active: new Set(mv.active.map((e) => e.id)), added: new Set(mv.added.map((e) => e.id)), left: new Set(mv.left.map((e) => e.id)) }
  const ids = useMemo(() => visibleEntityIds(db, user), [db, user])
  const rows = useMemo(() => (
    db.entities.filter((e) => ids.has(e.id)).map((e) => {
      const h = entityHealth(db, e.id, today)
      const open = db.tasks.filter((t) => t.entityId === e.id && !['filed', 'completed', 'archived'].includes(t.status)).length
      const due = db.invoices.filter((v) => v.entityId === e.id && v.status === 'sent').reduce((s, v) => s + invoiceBalance(v), 0)
      return { e, h, open, due }
    })
  ), [db, ids, today])
  const pendingAgreements = useMemo(() => agreementActions(db, ids, today).length, [db, ids, today])
  const t = q.trim().toLowerCase(); const raw = q.trim().toUpperCase().replace(/\s/g, '')
  const list = rows.filter(({ e }) => (show === 'all' || sets[show]?.has(e.id)) && (type === 'all' || e.type === type) && (!t || `${e.legalName} ${e.tradeName} ${e.city} ${e.industry}`.toLowerCase().includes(t) || e.pan === raw || e.gstins.some((g) => g.gstin === raw) || e.cin === raw))
  const types = [...new Set(rows.map((r) => r.e.type))]
  return (
    <>
      <PageHeader
        title="Clients"
        subtitle={tab === 'agreements'
          ? 'Engagement letters, retainers and client agreements across every entity you can access.'
          : `${rows.length} client entities you can access — each with its own books, compliance calendar and portal.`}
        actions={tab === 'list' && can(user, 'clients.manage') && <Button variant="primary" icon={Plus} onClick={() => nav('/clients/new')}>Onboard client</Button>}
      />
      <Tabs value={tab} onChange={(v) => setSp(v === 'agreements' ? { tab: 'agreements' } : {})} tabs={[['list', 'All clients', rows.length], ['agreements', 'Agreements', pendingAgreements || null]]} />
      <div className="page-enter" key={tab}>
      {tab === 'agreements' ? <AgreementList /> : <>
      <div className="row wrap mb">
        <div className="search-pill" style={{ maxWidth: 380 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, city, or full PAN / GSTIN / CIN" /></div>
        <select className="select" style={{ width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)}><option value="all">All entity types</option>{types.map((x) => <option key={x}>{x}</option>)}</select>
        <Seg value={show} onChange={(v) => setSp(v === 'all' ? (fyParam ? { fy: fyParam } : {}) : { show: v, ...(fyParam ? { fy: fyParam } : {}) })} options={[['all', `All ${mv.total}`], ['active', `Active ${mv.active.length}`], ['added', `Added ${mv.fy.short} · ${mv.added.length}`], ['left', `Left ${mv.fy.short} · ${mv.left.length}`]]} />
        <span className="grow" /><Seg value={view} onChange={setView} options={[['cards', <LayoutGrid key="c" size={14} />], ['table', <List key="t" size={14} />]]} />
      </div>
      {!list.length && <Empty title="No clients match" />}
      {view === 'cards' ? (
        <div className="grid g3">{list.map(({ e, h, open, due }) => (
          <Tile key={e.id} onClick={() => nav(`/clients/${e.id}`)}>
            <div className="row top"><Ring value={h.score} size={46} stroke={5} tone={h.overdue ? 'bad' : h.score > 0.85 ? 'ok' : 'warn'} pulse={h.overdue > 0}>{Math.round(h.score * 100)}</Ring>
              <div className="grow"><b className="ellipsis" style={{ display: 'block' }}>{e.tradeName}</b><div className="tiny muted">{e.type} · {e.industry} · {e.city}, {stateName(e.stateCode)}</div><div className="tiny faint mono">PAN {maskPan(e.pan)}{e.gstins[0] ? ` · ${maskGstin(e.gstins[0].gstin)}` : ''}{e.gstins.length > 1 ? ` +${e.gstins.length - 1}` : ''}</div></div></div>
            <div className="row wrap gap-s mt-s">{e.status === 'onboarding' && <Chip tone="info" dot>Onboarding</Chip>}{isFormer(e) && <Chip tone="bad" dot>Left {e.leftOn ? fmtShort(e.leftOn) : ''}</Chip>}{isFormer(e) && e.leftReason && <Chip>{e.leftReason}</Chip>}{h.overdue > 0 && <Chip tone="bad" dot>{h.overdue} overdue</Chip>}{h.pendingDocs > 0 && <Chip tone="warn" dot>{h.pendingDocs} docs pending</Chip>}<Chip>{open} open tasks</Chip>{due > 0 && can(user, 'billing.view') && <Chip tone="neutral">{inrShort(due)} due</Chip>}{e.booksEnabled && <Chip tone="accent">Books</Chip>}</div>
            <div className="row tiny faint mt-s"><Avatar name={userName(db, e.partnerId)} size={18} />Partner {userName(db, e.partnerId)}</div>
          </Tile>))}</div>
      ) : (
        <Tile pad={false}><table className="table"><thead><tr><th>Client</th><th>Type</th><th>PAN</th><th>GSTIN</th><th>Health</th><th className="amt">Open tasks</th><th>Partner</th></tr></thead>
          <tbody>{list.map(({ e, h, open }) => <tr key={e.id} className="click" onClick={() => nav(`/clients/${e.id}`)}><td><b className="small">{e.tradeName}</b><div className="tiny muted">{e.city}</div></td><td className="small">{e.type}</td><td className="mono">{maskPan(e.pan)}</td><td className="mono">{e.gstins.map((g) => maskGstin(g.gstin)).join(', ') || '—'}</td><td><Chip tone={h.overdue ? 'bad' : 'ok'} dot>{Math.round(h.score * 100)}</Chip></td><td className="amt">{open}</td><td className="small">{userName(db, e.partnerId)}</td></tr>)}</tbody></table></Tile>
      )}
      <p className="tiny faint mt">PAN and GSTIN are masked in lists and search; full identifiers are revealed on the profile only for permitted roles, and every reveal is logged.</p>
      </>}
      </div>
    </>
  )
}
