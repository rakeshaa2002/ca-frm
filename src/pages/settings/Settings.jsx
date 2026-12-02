import { useMemo, useState } from 'react'
import { NavLink, Navigate, useParams } from 'react-router-dom'
import { Check, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Field, Toggle, Empty, Avatar, Updated, Modal } from '../../components/ui.jsx'
import { can, ROLES, STAFF_ROLES, STAFF_BASE, ALL_PERMS, ROLE_SCOPES, PARTNER_LOCKED_PERMS, PARTNER_ONLY_PERMS } from '../../domain/rbac.js'
import { userName } from '../../state/selectors.js'
import { fmtDate, fmtTime, isoOfMs } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'

const defaultTeamFor = (role) => (['hr', 'admin', 'billing'].includes(role) ? 'Admin' : role === 'partner' ? 'Leadership' : role === 'ca' ? 'Audit' : 'Tax')
const STAFF_PERMS = ALL_PERMS.filter((p) => !['portal.use', 'support.console'].includes(p))
const GROUP_LABELS = {
  accounting: 'Accounting', appraisal: 'Appraisals', attendance: 'Attendance', audit: 'Audit & Log', billing: 'Billing',
  chat: 'AI Assistant', clients: 'Clients', comms: 'Communication', compliance: 'Compliance', data: 'Data Retention',
  documents: 'Documents', extrawork: 'Extra Work', firm: 'Dashboard', handover: 'Exit Handover', itr: 'Income Tax',
  knowledge: 'Knowledge Base', leads: 'Leads CRM', leave: 'Leave', licence: 'Licence', notifications: 'Notifications',
  payroll: 'Payroll', payslip: 'Payslips', people: 'HRMS & Team', reports: 'Reports', settings: 'Settings & Roles',
  support: 'Support Access', tasks: 'Tasks Management', timesheet: 'Timesheets', vault: 'Client Vault',
}
const permName = (p) => {
  const [, a] = p.split('.')
  return (a || p).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/* ---------- Add staff modal ---------- */
function AddStaffModal({ onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const branches = db.firm.branches || []
  const roleOpts = user.role === 'partner' ? STAFF_ROLES : STAFF_ROLES.filter((r) => r !== 'partner')
  const managers = db.users.filter((u) => ['partner', 'ca', 'manager'].includes(u.role) && u.active !== false)
  const [f, setF] = useState({ name: '', email: '', phone: '', role: roleOpts.includes('article') ? 'article' : (roleOpts[0] || 'senior'), title: '', team: 'Tax', managerId: managers[0]?.id || '', branchId: branches[0]?.id || '', mfa: false })
  const mfaEnforced = !!db.settings.security?.mfaRoles?.includes(f.role)
  const save = () => {
    const id = run(() => api.admin.addUser({
      name: f.name,
      email: f.email,
      phone: f.phone,
      role: f.role,
      title: f.title,
      team: f.team,
      managerId: f.managerId || null,
      branchId: f.branchId || branches[0]?.id || '',
      mfa: mfaEnforced || f.mfa,
    }), `Staff added: ${f.name.trim()}`)
    if (id) onClose()
  }
  return (
    <Modal title="Add staff member" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || !f.email.trim()} onClick={save}>Add staff</Button></>}>
      <div className="form-grid">
        <Field label="Full name" required><input className="input" placeholder="e.g. Rohan Deshmukh" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Work email" required><input className="input" type="email" placeholder="rohan@iyermenon.demo" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><input className="input" placeholder="98XXXXXXXX" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Role" required><select className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, team: defaultTeamFor(e.target.value) })}>{roleOpts.map((r) => <option key={r} value={r}>{ROLES[r]?.label || r}</option>)}</select></Field>
        <Field label="Designation / title"><input className="input" placeholder={ROLES[f.role]?.label} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Team"><select className="select" value={f.team} onChange={(e) => setF({ ...f, team: e.target.value })}>{['Tax', 'Audit', 'Leadership', 'Admin'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Reports to"><select className="select" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}><option value="">—</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Branch"><select className="select" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      </div>
      <label className="row small mt"><Toggle on={mfaEnforced || f.mfa} disabled={mfaEnforced} label="MFA" onChange={(v) => setF({ ...f, mfa: v })} /> Require MFA sign-in{mfaEnforced ? ' (mandatory for this role)' : ''}</label>
    </Modal>
  )
}

/* ---------- Add / Edit role & permissions modal ---------- */
function RoleModal({ roleKey = null, groups, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const isEdit = !!roleKey
  const existing = roleKey ? ROLES[roleKey] : null
  const isPartner = user.role === 'partner'
  const templateRoles = STAFF_ROLES.filter((r) => isPartner || r !== 'partner')
  const scopeOpts = ROLE_SCOPES.filter(([k]) => isPartner || k !== 'firm' || existing?.scope === 'firm')
  const [f, setF] = useState(() => ({
    label: existing?.label || '',
    short: existing?.short || '',
    scope: existing?.scope || 'assigned',
    copyFrom: '',
    perms: existing ? [...existing.perms] : [...STAFF_BASE],
  }))
  const canEditPerm = (p) => {
    if (roleKey === 'partner' && PARTNER_LOCKED_PERMS.includes(p)) return false
    if (!isPartner && PARTNER_ONLY_PERMS.includes(p)) return false
    return true
  }
  const togglePerm = (p) => {
    if (!canEditPerm(p)) return
    setF((prev) => ({ ...prev, perms: prev.perms.includes(p) ? prev.perms.filter((x) => x !== p) : [...prev.perms, p] }))
  }
  const toggleGroup = (perms) => {
    const editable = perms.filter(canEditPerm)
    if (!editable.length) return
    const allOn = editable.every((p) => f.perms.includes(p))
    setF((prev) => ({
      ...prev,
      perms: allOn ? prev.perms.filter((p) => !editable.includes(p)) : [...new Set([...prev.perms, ...editable])],
    }))
  }
  const applyTemplate = (k) => {
    const tpl = ROLES[k]?.perms || STAFF_BASE
    const safePerms = isPartner ? [...tpl] : tpl.filter((p) => !PARTNER_ONLY_PERMS.includes(p))
    setF((prev) => ({ ...prev, copyFrom: k, scope: (ROLES[k]?.scope === 'firm' && !isPartner) ? 'team' : (ROLES[k]?.scope || prev.scope), perms: safePerms }))
  }
  const save = () => {
    if (isEdit) {
      const ok = run(() => api.admin.updateRole(roleKey, { label: f.label, short: f.short, scope: f.scope, perms: f.perms }), `Updated ${f.short || f.label} permissions`)
      if (ok !== undefined) onClose()
    } else {
      const id = run(() => api.admin.createRole({ label: f.label, short: f.short, scope: f.scope, perms: f.perms, copyFrom: f.copyFrom }), `Role added: ${f.label.trim()}`)
      if (id) onClose()
    }
  }
  const remove = () => {
    if (run(() => api.admin.deleteRole(roleKey), `Deleted role ${existing?.label}`)) onClose()
  }
  const assignedCount = roleKey ? db.users.filter((u) => u.role === roleKey).length : 0
  return (
    <Modal
      title={isEdit ? `Edit role — ${existing?.short || roleKey}` : 'Add role & permissions'}
      size="wide"
      onClose={onClose}
      footer={
        <>
          {isEdit && existing?.custom && <Button variant="danger" icon={Trash2} disabled={assignedCount > 0} title={assignedCount > 0 ? 'Reassign staff on this role first' : ''} onClick={remove}>Delete role</Button>}
          <span className="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!f.label.trim()} onClick={save}>{isEdit ? 'Save changes' : 'Create role'}</Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Role name" required><input className="input" placeholder="e.g. GST Compliance Lead" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <Field label="Short label"><input className="input" placeholder="e.g. GST Lead" maxLength={22} value={f.short} onChange={(e) => setF({ ...f, short: e.target.value })} /></Field>
        <Field label="Client data scope"><select className="select" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}>{scopeOpts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {!isEdit && (
          <Field label="Copy permissions from">
            <select className="select" value={f.copyFrom} onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">Default staff basics</option>
              {templateRoles.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
            </select>
          </Field>
        )}
      </div>
      <div className="row sb mt mb-s">
        <b className="small">Permissions ({f.perms.length} selected)</b>
        {!isPartner && <span className="tiny faint">Administrative permissions can only be granted by a Partner</span>}
      </div>
      <div className="col gap-s" style={{ maxHeight: '42vh', overflowY: 'auto', paddingRight: 4 }}>
        {Object.entries(groups).map(([g, perms]) => {
          const editable = perms.filter(canEditPerm)
          const allOn = editable.length > 0 && editable.every((p) => f.perms.includes(p))
          return (
            <div key={g} className="tile" style={{ padding: '10px 12px', boxShadow: 'none' }}>
              <div className="row sb mb-s">
                <b className="tiny" style={{ textTransform: 'uppercase', letterSpacing: '.04em' }}>{GROUP_LABELS[g] || g}</b>
                {editable.length > 0 && <button type="button" className="btn xs ghost" onClick={() => toggleGroup(perms)}>{allOn ? 'Clear' : 'Select all'}</button>}
              </div>
              <div className="row wrap gap-s">
                {perms.map((p) => {
                  const on = f.perms.includes(p)
                  const dis = !canEditPerm(p)
                  return (
                    <button
                      key={p}
                      type="button"
                      disabled={dis}
                      title={p}
                      onClick={() => togglePerm(p)}
                      className={`chip ${on ? 't-accent' : 't-neutral'}`}
                      style={{ border: 0, cursor: dis ? 'not-allowed' : 'pointer', opacity: dis ? 0.55 : 1 }}
                    >
                      {on && <Check size={11} />} {permName(p)}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}

/* ---------- Users & roles ---------- */
function Users() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [addOpen, setAddOpen] = useState(false)
  const [roleModal, setRoleModal] = useState(null)
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const staffGroups = useMemo(() => { const g = {}; for (const p of STAFF_PERMS) (g[p.split('.')[0]] ||= []).push(p); return g }, [])
  const matrixGroups = useMemo(() => { const g = {}; for (const p of ALL_PERMS) (g[p.split('.')[0]] ||= []).push(p); return g }, [])
  const roles = [...STAFF_ROLES, 'client', 'support']
  const managers = staff.filter((u) => ['partner', 'ca', 'manager'].includes(u.role) && u.active !== false)
  const roleChoices = (u) => STAFF_ROLES.filter((r) => user.role === 'partner' || r !== 'partner' || r === u.role)
  const isPartner = user.role === 'partner'

  const toggleMatrixPerm = (r, p) => {
    const cur = ROLES[r]
    if (!cur) return
    const has = cur.perms.includes(p)
    const next = has ? cur.perms.filter((x) => x !== p) : [...cur.perms, p]
    run(() => api.admin.updateRole(r, { perms: next }), `${cur.short}: ${has ? 'removed' : 'granted'} ${permName(p)}`)
  }
  const canToggleCell = (r, p) => {
    if (['client', 'support'].includes(r)) return false
    if (['portal.use', 'support.console'].includes(p)) return false
    if (r === 'partner' && (!isPartner || PARTNER_LOCKED_PERMS.includes(p))) return false
    if (!isPartner && PARTNER_ONLY_PERMS.includes(p)) return false
    return true
  }

  return (
    <div className="col gap-l">
      <Tile title={`Staff accounts (${staff.filter((u) => u.active !== false).length} active)`} action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>Add staff</Button>} pad={false}>
        <div className="table-wrap"><table className="table dense"><thead><tr><th>Person</th><th>Role</th><th>Reports to</th><th>Branch</th><th>MFA</th><th>Status</th></tr></thead>
          <tbody>{staff.map((u) => (
            <tr key={u.id} style={{ opacity: u.active === false ? 0.55 : 1 }}>
              <td className="small"><div className="row"><Avatar name={u.name} size={24} /><div><b>{u.name}</b><div className="tiny faint">{u.email}</div></div></div></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.role} disabled={u.active === false || u.id === user.id || (u.role === 'partner' && !isPartner)} onChange={(e) => run(() => api.admin.updateUser(u.id, { role: e.target.value }), `Role changed to ${ROLES[e.target.value]?.short || e.target.value} — audited`)}>{roleChoices(u).map((r) => <option key={r} value={r}>{ROLES[r]?.label || r}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.managerId || ''} disabled={u.active === false} onChange={(e) => run(() => api.admin.updateUser(u.id, { managerId: e.target.value || null }), 'Reporting line updated')}><option value="">—</option>{managers.filter((m) => m.id !== u.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.branchId || db.firm.branches[0].id} disabled={u.active === false} onChange={(e) => run(() => api.admin.setUserBranch(u.id, e.target.value), 'Branch updated')}>{db.firm.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></td>
              <td><Toggle on={!!u.mfa || db.settings.security.mfaRoles.includes(u.role)} disabled={db.settings.security.mfaRoles.includes(u.role) || u.active === false} label="MFA" onChange={(v) => run(() => api.admin.updateUser(u.id, { mfa: v }), v ? 'MFA required for this user' : 'MFA no longer required')} /></td>
              <td>{u.active === false ? <Chip>Exited</Chip> : <Chip tone="ok" dot>Active</Chip>}</td>
            </tr>))}</tbody></table></div>
        <p className="tiny faint" style={{ padding: '8px 14px' }}>You cannot change your own role. Only partners can grant or add the partner role. Roles with mandatory MFA show the toggle locked on. Exits go through HRMS → Exit handover so work is transferred first.</p>
      </Tile>

      <Tile title={`Roles & permissions (${STAFF_ROLES.length} staff roles)`} action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setRoleModal({ mode: 'create' })}>Add role</Button>} pad={false}>
        <div className="row wrap gap-s" style={{ padding: '12px 14px 10px', borderBottom: '1px solid var(--line-soft)' }}>
          {STAFF_ROLES.map((r) => {
            const role = ROLES[r]
            const editable = isPartner || r !== 'partner'
            const cnt = staff.filter((u) => u.role === r && u.active !== false).length
            return (
              <div key={r} className="row gap-s" style={{ padding: '5px 10px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--sunken)' }}>
                <span className="small"><b>{role.short}</b> <span className="tiny muted">· {role.perms.length} perms · {cnt} staff</span></span>
                {role.custom && <Chip tone="accent">Custom</Chip>}
                {editable && <button type="button" className="icon-btn sm" title={`Edit ${role.short}`} onClick={() => setRoleModal({ mode: 'edit', roleKey: r })}><Pencil size={12} /></button>}
              </div>
            )
          })}
        </div>
        <div className="table-wrap" style={{ maxHeight: '60vh', overflowY: 'auto' }}><table className="table dense"><thead style={{ position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}><tr><th>Permission</th>{roles.map((r) => <th key={r} className="center tiny">{ROLES[r]?.short || r}</th>)}</tr></thead>
          <tbody>{Object.entries(matrixGroups).map(([g, perms]) => [<tr key={g}><td colSpan={roles.length + 1} className="tiny bold" style={{ background: 'var(--sunken)', textTransform: 'uppercase', letterSpacing: '.04em' }}>{GROUP_LABELS[g] || g}</td></tr>, ...perms.map((p) => (
            <tr key={p}>
              <td className="small" title={p}><span>{permName(p)}</span> <span className="mono tiny faint">{p}</span></td>
              {roles.map((r) => {
                const has = ROLES[r]?.perms.includes(p)
                const ok = canToggleCell(r, p)
                return (
                  <td key={r} className="center">
                    {ok ? (
                      <button
                        type="button"
                        className="icon-btn sm"
                        style={{ width: 24, height: 24, borderRadius: 6 }}
                        title={`${has ? 'Remove' : 'Grant'} ${p} for ${ROLES[r]?.short}`}
                        onClick={() => toggleMatrixPerm(r, p)}
                      >
                        {has ? <Check size={13} style={{ color: 'var(--ok)' }} /> : <span className="faint">·</span>}
                      </button>
                    ) : (
                      has ? <Check size={13} style={{ color: 'var(--ok)', opacity: 0.65 }} /> : <span className="faint">·</span>
                    )}
                  </td>
                )
              })}
            </tr>))])}</tbody></table></div>
        <p className="tiny faint" style={{ padding: '8px 14px' }}>Click any cell in the matrix or edit a role above to change permissions immediately. Every change is recorded in the Audit log.</p>
      </Tile>

      {addOpen && <AddStaffModal onClose={() => setAddOpen(false)} />}
      {roleModal && <RoleModal roleKey={roleModal.roleKey || null} groups={staffGroups} onClose={() => setRoleModal(null)} />}
    </div>
  )
}

/* ---------- Audit log ---------- */
function Audit() {
  const { db } = useDb()
  const [q, setQ] = useState(''); const [actor, setActor] = useState(''); const [date, setDate] = useState('')
  const rows = db.audit.filter((a) => {
    if (actor && a.actorId !== actor) return false
    if (date && isoOfMs(a.at) !== date) return false
    if (!q) return true
    const who = userName(db, a.actorId)
    const client = a.entityId ? (db.entities.find((e) => e.id === a.entityId)?.tradeName || '') : ''
    return `${a.summary} ${who} ${client}`.toLowerCase().includes(q.toLowerCase())
  })
  const shown = rows.slice(0, 300)
  const exp = () => download(`audit-${isoOfMs(Date.now())}.csv`, toCsv([
    ['Date', 'Time', 'Who', 'Role', 'What they did', 'Client'],
    ...rows.map((a) => [
      fmtDate(isoOfMs(a.at)),
      fmtTime(a.at),
      userName(db, a.actorId),
      ROLES[a.actorRole]?.short || a.actorRole,
      a.summary,
      a.entityId ? db.entities.find((e) => e.id === a.entityId)?.tradeName || a.entityId : '',
    ]),
  ]))
  const actors = [...new Set(db.audit.map((a) => a.actorId))]
  return (
    <>
      <div className="row wrap mb">
        <div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity or staff..." /></div>
        <select className="select" style={{ width: 'auto' }} value={actor} onChange={(e) => setActor(e.target.value)}><option value="">Everyone</option>{actors.map((a) => <option key={a} value={a}>{userName(db, a)}</option>)}</select>
        <input type="date" className="select" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Filter by date" />
        {date && <Button size="sm" ghost onClick={() => setDate('')}>Clear date</Button>}
        <span className="grow" />
        <Updated extra={`${rows.length} logs`} />
        <Button size="sm" icon={Download} onClick={exp}>CSV</Button>
      </div>
      <Tile pad={false}>
        <div className="table-wrap" style={{ maxHeight: '68vh', overflowY: 'auto' }}>
          <table className="table dense">
            <thead><tr><th>Date</th><th>Time</th><th>Who</th><th>What they did</th></tr></thead>
            <tbody>
              {!shown.length ? (
                <tr><td colSpan={4} className="center muted" style={{ padding: 24 }}>No matching activity logs</td></tr>
              ) : shown.map((a) => (
                <tr key={a.id}>
                  <td className="small nowrap">{fmtDate(isoOfMs(a.at))}</td>
                  <td className="small nowrap mono">{fmtTime(a.at)}</td>
                  <td className="small nowrap"><b>{userName(db, a.actorId)}</b><div className="tiny faint">{ROLES[a.actorRole]?.short || a.actorRole}</div></td>
                  <td className="small">{a.summary}{a.entityId && <div className="tiny faint">{db.entities.find((e) => e.id === a.entityId)?.tradeName}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tile>
      <p className="tiny faint mt">Showing latest {shown.length} activity logs. Export CSV for the full record.</p>
    </>
  )
}

const TABS = [
  ['', 'Users & roles', (u) => can(u, 'settings.users'), Users],
  ['audit', 'Audit log', (u) => can(u, 'audit.view'), Audit],
]

export default function Settings() {
  const { user } = useSession()
  const raw = (useParams()['*'] || '').split('/')[0]
  if (['firm', 'branches', 'billing', 'alerts', 'comms', 'rules', 'security', 'portal', 'support', 'data', 'general'].includes(raw)) return <Navigate to="/settings" replace />
  const sub = raw === 'users' ? '' : raw
  const tabs = TABS.filter(([, , ok]) => ok(user))
  const cur = tabs.find(([k]) => k === sub) || (sub === '' ? tabs[0] : null)
  const View = cur?.[3]
  return (
    <>
      <PageHeader title="Settings" subtitle="Manage staff, roles, permissions and activity logs." />
      <div className="tabs mb">{tabs.map(([k, label]) => <NavLink key={k} to={k ? `/settings/${k}` : '/settings'} end className={() => (cur?.[0] === k ? 'active' : '')}>{label}</NavLink>)}</div>
      <div className="page-enter" key={sub}>{View ? <View /> : <Empty title="Not available for your role" />}</div>
    </>
  )
}
