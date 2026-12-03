import { useMemo, useState } from 'react'
import { NavLink, Navigate, useNavigate, useParams } from 'react-router-dom'
import { Plus, Trash2, Wrench, Search, Pencil, RotateCcw, Laptop, Monitor, Smartphone, KeyRound, CreditCard, Package } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Field, Empty, Avatar, Confirm, Seg, Modal } from '../../components/ui.jsx'
import MyDay from './MyDay.jsx'
import Requests from './Requests.jsx'
import { ApprovalChip } from '../../app/CheckInButton.jsx'
import { WORK_MODES, placeLabel, fmtDuration } from '../../domain/hrms.js'
import { can } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import Pay from './Pay.jsx'
import Claims from './Claims.jsx'
import Diary from './Diary.jsx'
import Team, { MyProfile, canSeeTeam } from './Records.jsx'
import More from './More.jsx'
import { dayFacts, hrConfig } from '../../domain/hrlife.js'
import { fmtDmy, fmtShort, fmtTime, fmtWeekday, addDays, isSunday } from '../../lib/dates.js'

const staffOf = (db) => db.users.filter((u) => !['client', 'support'].includes(u.role))

const ASSET_CATS = {
  laptop: { label: 'Laptop', icon: Laptop },
  monitor: { label: 'Monitor / Desktop', icon: Monitor },
  mobile: { label: 'Mobile / Tablet', icon: Smartphone },
  dsc_token: { label: 'DSC Token', icon: KeyRound },
  access_card: { label: 'Access / ID Card', icon: CreditCard },
  accessory: { label: 'Accessory', icon: Package },
  other: { label: 'Other', icon: Package },
}
const ASSET_CONDS = { good: ['Good', 'ok'], fair: ['Fair', 'warn'], damaged: ['Damaged', 'bad'] }
const ASSET_STATUS = { assigned: ['Assigned', 'accent'], available: ['Available', 'ok'], repair: ['In repair', 'warn'], retired: ['Retired', 'neutral'] }

/* ---------- Attendance ---------- */
function Attendance() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const mine = db.attendance.filter((a) => a.userId === user.id).sort((a, b) => b.date.localeCompare(a.date))
  const month = mine.filter((a) => a.date.slice(0, 7) === today.slice(0, 7))
  const count = (fn) => month.filter(fn).length
  const approver = can(user, 'leave.approve')
  const rules = hrConfig(db)
  const team = staffOf(db).filter((u) => u.active !== false && (user.role === 'partner' || user.role === 'hr' || u.managerId === user.id))
  const days = []; for (let d = addDays(today, -13); d <= today; d = addDays(d, 1)) if (!isSunday(d)) days.push(d)
  const tone = { present: 'var(--ok)', late: 'var(--warn)', leave: 'var(--info)', absent: 'var(--bad)' }
  return (
    <div className="col gap-l">
      <div className="grid g4">{[['Days present', count((a) => a.in)], ['Worked from home', count((a) => a.in && a.mode === 'wfh')], ['At client place', count((a) => a.in && a.mode === 'client')], ['Late', count((a) => a.status === 'late')]].map(([l, v]) => <div key={l} className="tile" style={{ padding: 14 }}><div className="big-num">{v}</div><div className="tiny muted">{l} this month</div></div>)}</div>
      <Tile title="My attendance" action={<Button size="sm" icon={Wrench} onClick={() => nav('/people/leave?new=fix')}>Fix attendance</Button>} pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Date</th><th>In</th><th>Out</th><th>Hours</th><th>Where</th><th>Status</th></tr></thead><tbody>{mine.slice(0, 24).map((a) => <tr key={a.id}><td className="small nowrap">{fmtWeekday(a.date)} {fmtShort(a.date)}</td><td className="small">{a.in ? fmtTime(a.in) : '—'}</td><td className="small">{a.out ? fmtTime(a.out) : a.in && a.date !== today ? <span style={{ color: 'var(--warn)' }}>missing</span> : '—'}</td><td className="small nowrap">{a.in && a.out ? fmtDuration(dayFacts(a, rules).worked) : '—'}{a.breaks?.length ? <span className="tiny faint"> · {fmtDuration(dayFacts(a, rules).breaks)} break</span> : null}</td><td className="small">{a.in ? <span className="row wrap gap-s"><Chip tone={WORK_MODES[a.mode || 'office'].tone} title={a.source}>{placeLabel(db, a)}</Chip>{a.approval && a.approval !== 'approved' && <ApprovalChip status={a.approval} />}</span> : '—'}</td><td><span className="row wrap gap-s"><Chip tone={a.status === 'present' ? 'ok' : a.status === 'late' ? 'warn' : a.status === 'leave' ? 'info' : 'bad'}>{a.status}</Chip>{dayFacts(a, rules).early && <Chip tone="warn">left early</Chip>}{dayFacts(a, rules).halfDay && <Chip tone="warn">half day</Chip>}</span></td></tr>)}</tbody></table></div></Tile>
      {approver && team.length > 0 && (
        <Tile title="Team attendance — last 2 weeks" action={<span className="row wrap tiny faint">{Object.entries(tone).map(([k, c]) => <span key={k} className="row" style={{ gap: 4 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: c, display: 'inline-block' }} />{k}</span>)}<span>H home · C client place</span></span>}>
          <div className="x-scroll"><div className="heat" style={{ minWidth: 520, gridTemplateColumns: `150px repeat(${days.length}, minmax(22px, 1fr))` }}>
            <span />{days.map((d) => <span key={d} className="tiny faint center">{fmtWeekday(d)[0]}{Number(d.slice(8))}</span>)}
            {team.map((u) => [<span key={u.id} className="small ellipsis">{u.name}</span>, ...days.map((d) => { const a = db.attendance.find((x) => x.userId === u.id && x.date === d); const c = a ? tone[a.status] : 'var(--sunken)'; return <span key={`${u.id}${d}`} className="cell" title={a ? `${a.status}${a.in ? ` · ${placeLabel(db, a)} · in ${fmtTime(a.in)}` : ''}${a.out ? ` · out ${fmtTime(a.out)}` : a.in ? ' · no check-out' : ''}` : 'no record'} style={{ background: `color-mix(in oklab, ${c} ${a ? 55 : 100}%, transparent)`, outline: a?.in && !a.out && d !== today ? '2px solid var(--warn)' : 'none' }}>{a?.in && a.mode && a.mode !== 'office' ? WORK_MODES[a.mode].letter : ''}</span> })])}
          </div></div>
        </Tile>
      )}
    </div>
  )
}

/* ---------- Assets ---------- */
function AssetModal({ asset = null, onClose }) {
  const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun()
  const isEdit = !!asset
  const activeStaff = staffOf(db).filter((u) => u.active !== false)
  const [f, setF] = useState(() => ({
    tag: asset?.tag || '',
    name: asset?.name || '',
    category: asset?.category || 'laptop',
    serialNo: asset?.serialNo || '',
    assignedTo: asset?.assignedTo || '',
    assignedOn: asset?.assignedOn || today,
    condition: asset?.condition || 'good',
    status: asset?.status || 'available',
    notes: asset?.notes || '',
  }))
  const onOwnerChange = (uid) => {
    setF((prev) => ({
      ...prev,
      assignedTo: uid,
      status: uid ? (prev.status === 'available' ? 'assigned' : prev.status) : (prev.status === 'assigned' ? 'available' : prev.status),
      assignedOn: uid ? (prev.assignedOn || today) : '',
    }))
  }
  const onStatusChange = (st) => {
    setF((prev) => ({
      ...prev,
      status: st,
      ...(['available', 'retired'].includes(st) ? { assignedTo: '', assignedOn: '' } : st === 'assigned' && !prev.assignedTo ? { assignedTo: activeStaff[0]?.id || '', assignedOn: today } : {}),
    }))
  }
  const save = () => {
    const payload = {
      tag: f.tag,
      name: f.name,
      category: f.category,
      serialNo: f.serialNo,
      assignedTo: f.assignedTo || null,
      assignedOn: f.assignedTo ? (f.assignedOn || today) : '',
      condition: f.condition,
      status: f.status,
      notes: f.notes,
    }
    if (isEdit) {
      if (run(() => api.people.updateAsset(asset.id, payload), 'Asset updated')) onClose()
    } else {
      if (run(() => api.people.addAsset(payload), 'Asset added')) onClose()
    }
  }
  return (
    <Modal title={isEdit ? `Edit asset — ${asset.tag}` : 'Add staff asset'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || (f.status === 'assigned' && !f.assignedTo)} onClick={save}>{isEdit ? 'Save changes' : 'Add asset'}</Button></>}>
      <div className="form-grid">
        <Field label="Asset name" required><input className="input" placeholder="e.g. Lenovo ThinkPad E14" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Asset tag" hint="Auto if blank"><input className="input" placeholder="AST-009" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value.toUpperCase() })} /></Field>
        <Field label="Category"><select className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(ASSET_CATS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Serial / ID no"><input className="input" placeholder="Serial number" value={f.serialNo} onChange={(e) => setF({ ...f, serialNo: e.target.value })} /></Field>
        <Field label="Status"><select className="select" value={f.status} onChange={(e) => onStatusChange(e.target.value)}>{Object.entries(ASSET_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Condition"><select className="select" value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })}>{Object.entries(ASSET_CONDS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Assigned to"><select className="select" value={f.assignedTo} disabled={['available', 'retired'].includes(f.status)} onChange={(e) => onOwnerChange(e.target.value)}><option value="">Unassigned (in stock)</option>{activeStaff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Issued on"><input type="date" className="input" value={f.assignedTo ? f.assignedOn : ''} disabled={!f.assignedTo} onChange={(e) => setF({ ...f, assignedOn: e.target.value })} /></Field>
        <Field label="Notes" className="span2"><input className="input" placeholder="RAM, charger, warranty, office cupboard..." value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function Assets() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [st, setSt] = useState(''); const [owner, setOwner] = useState('')
  const [modal, setModal] = useState(null); const [del, setDel] = useState(null)
  const canManage = api.people.canManageAssets(user)
  const canViewAll = canManage || can(user, 'people.view')
  const all = db.staffAssets || []
  const scoped = useMemo(() => (canViewAll ? all : all.filter((a) => a.assignedTo === user.id)), [all, canViewAll, user.id])
  const rows = scoped.filter((a) => {
    if (cat && a.category !== cat) return false
    if (st && a.status !== st) return false
    if (owner && a.assignedTo !== owner) return false
    if (!q) return true
    const who = a.assignedTo ? userName(db, a.assignedTo) : ''
    return `${a.tag} ${a.name} ${a.serialNo} ${a.notes} ${who}`.toLowerCase().includes(q.toLowerCase())
  })
  const activeStaff = staffOf(db).filter((u) => u.active !== false)
  const counts = {
    total: scoped.length,
    assigned: scoped.filter((a) => a.status === 'assigned').length,
    available: scoped.filter((a) => a.status === 'available').length,
    repair: scoped.filter((a) => a.status === 'repair').length,
  }
  return (
    <div className="col gap-l">
      {canViewAll ? (
        <div className="grid g4">
          {[['Total assets', counts.total], ['Assigned to staff', counts.assigned], ['Available in stock', counts.available], ['In repair', counts.repair]].map(([l, v]) => (
            <div key={l} className="tile" style={{ padding: 14 }}><div className="big-num">{v}</div><div className="tiny muted">{l}</div></div>
          ))}
        </div>
      ) : null}
      <div className="row wrap">
        <div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tag, device, serial..." /></div>
        <select className="select" style={{ width: 'auto' }} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{Object.entries(ASSET_CATS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        {canViewAll && <select className="select" style={{ width: 'auto' }} value={st} onChange={(e) => setSt(e.target.value)}><option value="">All statuses</option>{Object.entries(ASSET_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>}
        {canViewAll && <select className="select" style={{ width: 'auto' }} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Everyone</option>{activeStaff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        <span className="grow" />
        {canManage && <Button size="sm" variant="primary" icon={Plus} onClick={() => setModal({ mode: 'add' })}>Add asset</Button>}
      </div>
      <Tile title={canViewAll ? `Firm assets (${rows.length})` : `My assigned assets (${rows.length})`} pad={false}>
        {!rows.length ? (
          <Empty icon={Laptop} title={canViewAll ? 'No matching assets' : 'No assets assigned to you'}>
            {canManage ? 'Add laptops, DSC tokens, access cards or monitors and assign them to staff.' : 'Assets issued to you by HR or Admin appear here.'}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table dense">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th>Asset</th>
                  <th>Category</th>
                  <th>Assigned to</th>
                  <th>Issued on</th>
                  <th>Condition</th>
                  <th>Status</th>
                  {canManage && <th />}
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const catInfo = ASSET_CATS[a.category] || ASSET_CATS.other
                  const CatIcon = catInfo.icon
                  const [condL, condT] = ASSET_CONDS[a.condition] || ASSET_CONDS.good
                  const [statL, statT] = ASSET_STATUS[a.status] || ASSET_STATUS.available
                  return (
                    <tr key={a.id}>
                      <td className="mono tiny bold nowrap">{a.tag}</td>
                      <td className="small">
                        <b>{a.name}</b>
                        {(a.serialNo || a.notes) && <div className="tiny faint">{[a.serialNo && `S/N ${a.serialNo}`, a.notes].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td className="small nowrap"><span className="row gap-s"><CatIcon size={14} className="faint" />{catInfo.label}</span></td>
                      <td className="small nowrap">
                        {a.assignedTo ? (
                          <span className="row gap-s"><Avatar name={userName(db, a.assignedTo)} size={22} /><span>{userName(db, a.assignedTo)}</span></span>
                        ) : <span className="faint">In stock</span>}
                      </td>
                      <td className="small nowrap">{a.assignedOn ? fmtDmy(a.assignedOn) : '—'}</td>
                      <td><Chip tone={condT}>{condL}</Chip></td>
                      <td><Chip tone={statT} dot>{statL}</Chip></td>
                      {canManage && (
                        <td className="nowrap">
                          <div className="row gap-s">
                            {a.assignedTo && (
                              <button type="button" className="icon-btn sm" title="Return to stock" onClick={() => run(() => api.people.updateAsset(a.id, { assignedTo: null, status: 'available' }), `${a.tag} returned to stock`)}>
                                <RotateCcw size={13} />
                              </button>
                            )}
                            <button type="button" className="icon-btn sm" title="Edit asset" onClick={() => setModal({ mode: 'edit', asset: a })}><Pencil size={13} /></button>
                            <button type="button" className="icon-btn sm" title="Delete asset" onClick={() => setDel(a)}><Trash2 size={13} /></button>
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Tile>
      {modal && <AssetModal asset={modal.asset || null} onClose={() => setModal(null)} />}
      {del && <Confirm title={`Remove ${del.tag}?`} body={`Remove ${del.name} from staff asset records? This action is audited.`} confirmLabel="Remove" tone="danger" onClose={() => setDel(null)} onConfirm={() => { run(() => api.people.removeAsset(del.id), `${del.tag} removed`); setDel(null) }} />}
    </div>
  )
}

// [route, label, who can open it]
const TABS = [
  ['', 'My day', () => true],
  ['attendance', 'Attendance', () => true],
  ['leave', 'Leave & requests', () => true],
  ['diary', 'Work diary', (u) => can(u, 'timesheet.self')],
  ['pay', 'Pay', (u) => can(u, 'payslip.self')],
  ['claims', 'Claims', () => true],
  ['profile', 'My profile', () => true],
  ['team', 'People', canSeeTeam],
  ['more', 'More', () => true],
]
// links stored in older notifications and seed data
const MOVED = { payslips: '/people/pay', payroll: '/people/pay/run', assets: '/people/more/assets', performance: '/people/more/reviews', training: '/people/more/reviews', timesheets: '/people/diary', handover: '/people/team/exits', workload: '/people', qr: '/people' }

export default function People() {
  const { user } = useSession()
  const [tab = '', view] = (useParams()['*'] || '').split('/')
  if (MOVED[tab]) return <Navigate to={MOVED[tab]} replace />
  const shown = TABS.filter(([, , ok]) => ok(user))
  const body = {
    '': <MyDay />, attendance: <Attendance />, leave: <Requests />, diary: <Diary />, pay: <Pay view={view || 'mine'} />,
    claims: <Claims />, profile: <MyProfile />, team: <Team view={view} />, more: <More view={view} Assets={Assets} />,
  }[tab]
  return (
    <>
      <PageHeader title="HRMS" subtitle="Attendance, leave, work diary, pay, claims and people records." />
      <div className="tabs mb x-scroll">
        {shown.map(([k, label]) => <NavLink key={k} to={k ? `/people/${k}` : '/people'} end className={() => `tab ${tab === k ? 'active' : ''}`}>{label}</NavLink>)}
      </div>
      <div className="page-enter" key={tab}>{shown.some(([k]) => k === tab) ? body : <Empty title="Not available for your role" />}</div>
    </>
  )
}
