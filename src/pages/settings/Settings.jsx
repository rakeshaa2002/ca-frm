import { useMemo, useState } from 'react'
import { NavLink, useParams } from 'react-router-dom'
import { Check, Download, ExternalLink, HardDriveDownload, LifeBuoy, RotateCcw, Search, ShieldCheck, Upload, Webhook, X, DatabaseBackup, Clock } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToast } from '../../store/hooks.js'
import { resetDemo } from '../../store/index.js'
import { PageHeader, Tile, Chip, Button, Field, Toggle, Empty, Avatar, Confirm, Updated, Modal } from '../../components/ui.jsx'
import { can, ROLES, STAFF_ROLES, ALL_PERMS } from '../../domain/rbac.js'
import { SERVICES } from '../../data/templates.js'
import { Licence, DeletionRequests } from './Admin2.jsx'
import { userName } from '../../state/selectors.js'
import { fmtDateTime, timeAgo, isoOfMs } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'

const ACCENTS = ['#0f766e', '#1d4ed8', '#7c3aed', '#b45309', '#be123c', '#334155']

/* ---------- Brand ---------- */
function Brand() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: db.firm.name, shortName: db.firm.shortName, initials: db.firm.initials, tagline: db.firm.tagline, accent: db.firm.accent })
  const dirty = Object.keys(f).some((k) => f[k] !== db.firm[k])
  return (
    <div className="grid g2">
      <Tile title="Firm identity (white-label)">
        <div className="form-grid">
          <Field label="Firm name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Short name"><input className="input" value={f.shortName} onChange={(e) => setF({ ...f, shortName: e.target.value })} /></Field>
          <Field label="Initials (logo mark)"><input className="input" maxLength={3} value={f.initials} onChange={(e) => setF({ ...f, initials: e.target.value.toUpperCase() })} /></Field>
          <Field label="Tagline"><input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
        </div>
        <Field label="Accent colour" className="mt"><div className="row wrap">{ACCENTS.map((c) => <button key={c} type="button" title={c} onClick={() => setF({ ...f, accent: c })} style={{ width: 30, height: 30, borderRadius: 10, background: c, border: f.accent === c ? '3px solid var(--text)' : '1px solid var(--line)', cursor: 'pointer' }} />)}<input type="color" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} style={{ width: 40, height: 30, border: 0, background: 'transparent' }} /></div></Field>
        <div className="row mt"><span className="grow tiny faint">Applies to staff app, client portal, website and invoices. Change is audited.</span><Button disabled={!dirty} onClick={() => setF({ name: db.firm.name, shortName: db.firm.shortName, initials: db.firm.initials, tagline: db.firm.tagline, accent: db.firm.accent })}>Discard</Button><Button variant="primary" disabled={!dirty || !f.name.trim()} onClick={() => run(() => api.admin.updateBrand(f), 'Branding updated')}>Save</Button></div>
      </Tile>
      <div className="col gap-l">
      <Tile title="Preview">
        <div className="tile" style={{ padding: 16, borderTop: `4px solid ${f.accent}` }}>
          <div className="row"><span style={{ width: 38, height: 38, borderRadius: 11, background: f.accent, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>{f.initials}</span><div><b>{f.name}</b><div className="tiny muted">{f.tagline}</div></div></div>
          <div className="row mt"><span className="btn primary" style={{ background: f.accent, borderColor: f.accent }}>Upload documents</span><span className="chip" style={{ background: `color-mix(in oklab, ${f.accent} 14%, transparent)`, color: f.accent }}>GSTR-3B · due in 3 days</span></div>
          <div className="tiny faint mt">Powered by {db.firm.poweredBy}</div>
        </div>
      </Tile>
      <Branches />
      </div>
    </div>
  )
}

function Branches() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: '', address: '' })
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role) && u.active !== false)
  return (
    <Tile title="Branches">
      {db.firm.branches.map((b) => <div key={b.id} className="list-item small"><span className="grow"><b>{b.name}</b><div className="tiny muted">{b.address}</div></span><Chip>{staff.filter((u) => (u.branchId || db.firm.branches[0].id) === b.id).length} staff</Chip></div>)}
      <div className="row wrap mt"><input className="input" style={{ maxWidth: 200 }} placeholder="Branch name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><input className="input grow" placeholder="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /><Button size="sm" disabled={!f.name.trim() || !f.address.trim()} onClick={() => { if (run(() => api.admin.addBranch(f), 'Branch added')) setF({ name: '', address: '' }) }}>Add branch</Button></div>
      <p className="tiny faint mt">Staff are assigned to a branch in Users &amp; roles. Managers' data scope follows their team; branch is used for routing leads and reports.</p>
    </Tile>
  )
}

/* ---------- Users & roles ---------- */
function Users() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const groups = useMemo(() => { const g = {}; for (const p of ALL_PERMS) (g[p.split('.')[0]] ||= []).push(p); return g }, [])
  const roles = [...STAFF_ROLES, 'client', 'support']
  const managers = staff.filter((u) => ['partner', 'ca', 'manager'].includes(u.role))
  return (
    <div className="col gap-l">
      <Tile title={`Staff accounts (${staff.filter((u) => u.active !== false).length} active)`} pad={false}>
        <div className="table-wrap"><table className="table dense"><thead><tr><th>Person</th><th>Role</th><th>Reports to</th><th>Branch</th><th>MFA</th><th>Status</th></tr></thead>
          <tbody>{staff.map((u) => (
            <tr key={u.id} style={{ opacity: u.active === false ? 0.55 : 1 }}>
              <td className="small"><div className="row"><Avatar name={u.name} size={24} /><div><b>{u.name}</b><div className="tiny faint">{u.email}</div></div></div></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.role} disabled={u.active === false || u.id === user.id} onChange={(e) => run(() => api.admin.updateUser(u.id, { role: e.target.value }), `Role changed to ${ROLES[e.target.value].short} — audited`)}>{STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.managerId || ''} disabled={u.active === false} onChange={(e) => run(() => api.admin.updateUser(u.id, { managerId: e.target.value || null }), 'Reporting line updated')}><option value="">—</option>{managers.filter((m) => m.id !== u.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.branchId || db.firm.branches[0].id} disabled={u.active === false} onChange={(e) => run(() => api.admin.setUserBranch(u.id, e.target.value), 'Branch updated')}>{db.firm.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></td>
              <td><Toggle on={!!u.mfa || db.settings.security.mfaRoles.includes(u.role)} disabled={db.settings.security.mfaRoles.includes(u.role) || u.active === false} label="MFA" onChange={(v) => run(() => api.admin.updateUser(u.id, { mfa: v }), v ? 'MFA required for this user' : 'MFA no longer required')} /></td>
              <td>{u.active === false ? <Chip>Exited</Chip> : <Chip tone="ok" dot>Active</Chip>}</td>
            </tr>))}</tbody></table></div>
        <p className="tiny faint" style={{ padding: '8px 14px' }}>You cannot change your own role. Only partners can grant the partner role. Roles enforced by MFA policy (Security tab) show the toggle locked on. Exits go through People → Exit handover so work is transferred first.</p>
      </Tile>
      <Tile title="Permission matrix (enforced server-side on every call)" pad={false}>
        <div className="table-wrap" style={{ maxHeight: '60vh', overflowY: 'auto' }}><table className="table dense"><thead style={{ position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}><tr><th>Permission</th>{roles.map((r) => <th key={r} className="center tiny">{ROLES[r].short}</th>)}</tr></thead>
          <tbody>{Object.entries(groups).map(([g, perms]) => [<tr key={g}><td colSpan={roles.length + 1} className="tiny bold" style={{ background: 'var(--sunken)', textTransform: 'uppercase', letterSpacing: '.04em' }}>{g}</td></tr>, ...perms.map((p) => <tr key={p}><td className="mono tiny">{p}</td>{roles.map((r) => <td key={r} className="center">{ROLES[r].perms.includes(p) ? <Check size={13} style={{ color: 'var(--ok)' }} /> : <span className="faint">·</span>}</td>)}</tr>)])}</tbody></table></div>
        <p className="tiny faint" style={{ padding: '8px 14px' }}>Data scope: Partner — whole firm; Manager — own team’s clients; CA, Senior, Article — assigned clients; Billing — billing fields only; HR — people data only; Client — own entity; Arquette support — nothing without a time-boxed, partner-approved grant.</p>
      </Tile>
    </div>
  )
}

/* ---------- Integrations & webhooks ---------- */
function Integrations() {
  const { db } = useDb()
  const tone = { connected: 'ok', sandbox: 'info', csv: 'info', available: 'neutral', not_connected: 'neutral', excluded: 'warn' }
  const label = { connected: 'Connected', sandbox: 'Sandbox', csv: 'CSV import', available: 'Available', not_connected: 'Not connected', excluded: 'Not in MVP' }
  const hooks = (db.webhooks || []).slice().sort((a, b) => b.at - a.at).slice(0, 40)
  return (
    <div className="col gap-l">
      <div className="grid g2">{db.settings.integrations.map((i) => <Tile key={i.id}><div className="row sb"><b className="small">{i.name}</b><Chip tone={tone[i.status]} dot>{label[i.status] || i.status}</Chip></div><div className="tiny faint">{i.cat}</div><div className="small muted mt-s">{i.note}</div></Tile>)}</div>
      <Tile title="Outgoing webhooks — lead events to CRM sync" action={<Updated extra="retries with exponential backoff; deduplicated by key" />} pad={false}>
        {!hooks.length ? <Empty icon={Webhook} title="No events yet" /> : <div className="table-wrap" style={{ maxHeight: '50vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>When</th><th>Event</th><th>Ref</th><th>Status</th><th className="amt">Attempts</th><th>Dedupe key</th></tr></thead>
          <tbody>{hooks.map((w) => <tr key={w.id}><td className="small nowrap">{fmtDateTime(w.at)}</td><td className="mono tiny">{w.event}</td><td className="small">{db.leads.find((l) => l.id === w.ref)?.name || w.ref}</td><td><Chip tone={w.status === 'delivered' ? 'ok' : w.status === 'failed' ? 'bad' : 'warn'}>{w.status}</Chip>{w.lastError && <div className="tiny faint">{w.lastError}</div>}</td><td className="amt">{w.attempts}</td><td className="mono tiny faint">{w.dedupeKey}</td></tr>)}</tbody></table></div>}
      </Tile>
    </div>
  )
}

/* ---------- Website CMS ---------- */
function Website() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const [slug, setSlug] = useState(db.site.pages[0]?.slug)
  const page = db.site.pages.find((p) => p.slug === slug)
  const [f, setF] = useState(null)
  const form = f?.slug === slug ? f : page ? { slug, h1: page.h1, metaTitle: page.metaTitle, metaDescription: page.metaDescription, intro: page.intro, priceFrom: page.priceFrom, cta: page.cta } : null
  const set = (k, v) => setF({ ...form, [k]: v })
  const leads = (s) => db.leads.filter((l) => (l.source?.pageUrl || '').endsWith(`/${s}`)).length
  return (
    <div className="side-split">
      <Tile title="Pages" pad={false} style={{ alignSelf: 'start' }}>{db.site.pages.map((p) => <button key={p.slug} className="list-item click" style={{ width: '100%', border: 0, textAlign: 'left', background: p.slug === slug ? 'var(--accent-soft)' : 'transparent' }} onClick={() => { setSlug(p.slug); setF(null) }}><span className="grow small"><b>{SERVICES[p.service]?.name || p.slug}</b><div className="mono tiny faint">/{p.slug}</div></span><span className="col" style={{ alignItems: 'flex-end', gap: 2 }}><Chip tone={p.published ? 'ok' : 'neutral'} dot>{p.published ? 'Live' : 'Draft'}</Chip><span className="tiny faint">{leads(p.slug)} leads</span></span></button>)}
        <p className="tiny faint" style={{ padding: '8px 14px' }}>Site: {db.site.domain}</p></Tile>
      {form && <Tile title={`Edit /${slug}`} action={<a className="btn sm" href={`#/site/${slug}`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Preview</a>}>
        <div className="form-grid">
          <Field label="Headline (H1)" className="span2"><input className="input" value={form.h1} onChange={(e) => set('h1', e.target.value)} /></Field>
          <Field label="SEO title" hint={`${form.metaTitle.length}/60`}><input className="input" value={form.metaTitle} onChange={(e) => set('metaTitle', e.target.value)} /></Field>
          <Field label="Price from (₹)"><input className="input" type="number" value={form.priceFrom || ''} onChange={(e) => set('priceFrom', Number(e.target.value) || null)} /></Field>
          <Field label="Meta description" hint={`${form.metaDescription.length}/160`} className="span2"><textarea className="textarea" rows={2} value={form.metaDescription} onChange={(e) => set('metaDescription', e.target.value)} /></Field>
          <Field label="Intro" className="span2"><textarea className="textarea" rows={3} value={form.intro} onChange={(e) => set('intro', e.target.value)} /></Field>
          <Field label="Call to action"><input className="input" value={form.cta} onChange={(e) => set('cta', e.target.value)} /></Field>
          <Field label="Form routing"><div className="small muted">{page.formMapping}</div></Field>
        </div>
        <div className="row mt"><Button variant="primary" onClick={() => { const { slug: _s, ...patch } = form; run(() => api.admin.updateSitePage(slug, patch), 'Page saved'); setF(null) }}>Save content</Button><span className="grow" />
          <label className="row small"><input type="checkbox" checked={!!page.icaiReviewed} onChange={(e) => run(() => api.admin.updateSitePage(slug, { icaiReviewed: e.target.checked }), e.target.checked ? 'Marked as reviewed' : 'Review cleared')} /> Reviewed against professional-advertising guidelines</label>
          <Button onClick={() => run(() => api.admin.updateSitePage(slug, { published: !page.published }), page.published ? 'Unpublished' : 'Published')}>{page.published ? 'Unpublish' : 'Publish'}</Button></div>
        <div className="row wrap gap-s mt tiny faint"><span>Tracking: GA4 {page.tracking?.ga4} · Ads {page.tracking?.ads}</span><span>· Updated {page.updatedAt ? timeAgo(page.updatedAt) : '—'}{page.reviewedBy ? ` · reviewed by ${userName(db, page.reviewedBy)}` : ''}</span></div>
      </Tile>}
    </div>
  )
}

/* ---------- Security & notifications ---------- */
function Security() {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const s = db.settings
  const setS = (path, v, msg) => run(() => api.admin.updateSetting(path, v), msg || 'Setting saved — audited')
  return (
    <div className="grid g2">
      <Tile title="Sign-in & sessions">
        <Field label="Require MFA for roles"><div className="row wrap gap-s">{STAFF_ROLES.map((r) => { const on = s.security.mfaRoles.includes(r); return <button key={r} className={`chip ${on ? 't-accent' : 't-neutral'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setS('security.mfaRoles', on ? s.security.mfaRoles.filter((x) => x !== r) : [...s.security.mfaRoles, r])}>{on && <Check size={11} />} {ROLES[r].short}</button> })}</div></Field>
        <div className="form-grid mt">
          <Field label="Idle session timeout (minutes)"><input type="number" className="input" min={5} max={240} defaultValue={s.security.sessionTimeoutMin} onBlur={(e) => Number(e.target.value) !== s.security.sessionTimeoutMin && setS('security.sessionTimeoutMin', Number(e.target.value))} /></Field>
          <Field label="Lock account after failed attempts"><input type="number" className="input" min={3} max={10} defaultValue={s.security.lockoutAttempts} onBlur={(e) => Number(e.target.value) !== s.security.lockoutAttempts && setS('security.lockoutAttempts', Number(e.target.value))} /></Field>
        </div>
        <div className="col gap-s mt">
          <label className="row small"><Toggle on={!!s.maskPanInSearch} label="Mask PAN" onChange={(v) => setS('maskPanInSearch', v)} /> Mask PAN / GSTIN / bank numbers in lists and search</label>
          <label className="row small"><Toggle on={!!s.notifications.maskPreviews} label="Mask previews" onChange={(v) => setS('notifications.maskPreviews', v)} /> Hide identifiers in email / WhatsApp previews</label>
        </div>
        <p className="tiny faint mt">Demo: MFA code is 246810. In production: TOTP authenticator, encrypted vault with field-level encryption, TLS everywhere, per-tenant keys.</p>
      </Tile>
      <Tile title="Notifications">
        <Field label="Daily digest"><select className="select" value={s.notifications.digest} onChange={(e) => setS('notifications.digest', e.target.value)}>{['Daily at 8:30 am', 'Daily at 6:00 pm', 'Weekdays at 9:00 am', 'Off'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Instant alerts" className="mt"><div className="col gap-s">{['Statutory deadline at risk', 'Client upload', 'Review requested', 'Approval needed', 'Payment received', 'New lead assigned'].map((k) => { const on = s.notifications.instant.includes(k); return <label key={k} className="row small"><Toggle on={on} label={k} onChange={(v) => setS('notifications.instant', v ? [...s.notifications.instant, k] : s.notifications.instant.filter((x) => x !== k))} /> {k}</label> })}</div></Field>
        <label className="row small mt"><Toggle on={!!s.demoGuide} label="Demo guide" onChange={(v) => setS('demoGuide', v, v ? 'Demo guide shown' : 'Demo guide hidden')} /> Show the 12-minute demo guide</label>
      </Tile>
    </div>
  )
}

/* ---------- Backups & data ---------- */
function Data() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const toast = useToast()
  const [reset, setReset] = useState(false)
  const exportAll = () => { const json = run(() => api.admin.exportData(), 'Export ready — download started'); if (json) download(`caos-export-${isoOfMs(Date.now())}.json`, json, 'application/json') }
  return (
    <div className="col gap-l">
      {can(user, 'settings.manage') && <div className="grid g3">
        <Tile title="Backups" action={<Button size="sm" icon={DatabaseBackup} onClick={() => run(() => api.admin.runBackup(), 'Backup completed')}>Back up now</Button>}>
          <div className="small muted mb-s">Nightly encrypted backups, 30-day retention, offsite copy. RPO 24 h.</div>
          {db.backups.slice(0, 6).map((b) => <div key={b.id} className="list-item small"><ShieldCheck size={14} style={{ color: 'var(--ok)' }} /><span className="grow">{fmtDateTime(b.at)} · {b.sizeMb} MB</span><span className="mono tiny faint">{b.checksum}</span></div>)}
        </Tile>
        <Tile title="Restore drills" action={<Button size="sm" icon={RotateCcw} onClick={() => run(() => api.admin.restoreDrill(), (d) => `Restore drill ${d.result}`)}>Run drill</Button>}>
          <div className="small muted mb-s">Restores the latest backup into an isolated sandbox and verifies record counts and checksums.</div>
          {db.restoreDrills.slice(0, 5).map((d) => <div key={d.id} className="list-item top small"><Chip tone={d.result === 'passed' ? 'ok' : 'bad'} dot>{d.result}</Chip><span className="grow">{fmtDateTime(d.at)} · {userName(db, d.by)}<div className="tiny faint">{d.note}</div></span><span className="tiny faint">RTO {d.rtoMinutes} min</span></div>)}
        </Tile>
        <Tile title="Your data">
          <div className="small muted mb">Export everything — clients, books, documents index, tasks, audit — as JSON. Vault secrets are redacted. No lock-in.</div>
          <Button icon={HardDriveDownload} onClick={exportAll}>Export all data</Button>
          <div className="divider" />
          <div className="small muted mb">Demo only: rebuild the sample firm with fresh dates.</div>
          <Button variant="danger" icon={RotateCcw} onClick={() => setReset(true)}>Reset demo data</Button>
        </Tile>
      </div>}
      <DeletionRequests />
      {reset && <Confirm title="Reset all demo data?" body="Everything you changed in this browser is replaced by a fresh sample firm (other tabs update too)." confirmLabel="Reset" tone="danger" onClose={() => setReset(false)} onConfirm={() => { resetDemo(); setReset(false); toast('Demo data reset', 'ok'); setTimeout(() => { window.location.hash = '#/login' }, 300) }} />}
    </div>
  )
}

/* ---------- Audit log ---------- */
function Audit() {
  const { db } = useDb()
  const [q, setQ] = useState(''); const [actor, setActor] = useState(''); const [area, setArea] = useState(''); const [open, setOpen] = useState(null)
  const areas = [...new Set(db.audit.map((a) => a.action.split('.')[0]))].sort()
  const rows = db.audit.filter((a) => (!actor || a.actorId === actor) && (!area || a.action.startsWith(`${area}.`)) && (!q || `${a.summary} ${a.action} ${a.target?.label || ''}`.toLowerCase().includes(q.toLowerCase())))
  const shown = rows.slice(0, 300)
  const exp = () => download(`audit-${isoOfMs(Date.now())}.csv`, toCsv([['Time', 'Actor', 'Role', 'Action', 'Summary', 'Client', 'Target', 'IP', 'Device'], ...rows.map((a) => [new Date(a.at).toISOString(), userName(db, a.actorId), a.actorRole, a.action, a.summary, a.entityId ? db.entities.find((e) => e.id === a.entityId)?.tradeName || a.entityId : '', a.target ? `${a.target.type}:${a.target.id}` : '', a.ip, a.device])]))
  const actors = [...new Set(db.audit.map((a) => a.actorId))]
  return (
    <>
      <div className="row wrap mb"><div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search summaries" /></div>
        <select className="select" style={{ width: 'auto' }} value={actor} onChange={(e) => setActor(e.target.value)}><option value="">Everyone</option>{actors.map((a) => <option key={a} value={a}>{userName(db, a)}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={area} onChange={(e) => setArea(e.target.value)}><option value="">All areas</option>{areas.map((a) => <option key={a}>{a}</option>)}</select>
        <span className="grow" /><Updated extra={`${rows.length} events`} /><Button size="sm" icon={Download} onClick={exp}>CSV</Button></div>
      <Tile pad={false}><div className="table-wrap" style={{ maxHeight: '68vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What happened</th><th>Device</th></tr></thead>
        <tbody>{shown.map((a) => <tr key={a.id} className={a.before || a.after ? 'click' : ''} onClick={() => (a.before || a.after) && setOpen(a)}><td className="small nowrap">{fmtDateTime(a.at)}</td><td className="small nowrap">{userName(db, a.actorId)}<div className="tiny faint">{a.actorRole}</div></td><td className="mono tiny">{a.action}</td><td className="small">{a.summary}{a.entityId && <div className="tiny faint">{db.entities.find((e) => e.id === a.entityId)?.tradeName}</div>}{(a.before || a.after) && <div className="tiny" style={{ color: 'var(--accent)' }}>before / after recorded</div>}</td><td className="tiny faint nowrap">{a.ip}<div>{a.device}</div></td></tr>)}</tbody></table></div></Tile>
      <p className="tiny faint mt">Append-only: there is no edit or delete for audit events in the UI or API. Showing the latest {shown.length}; export for the full set.</p>
      {open && <Modal title={open.summary} onClose={() => setOpen(null)}><div className="grid g2"><div><h4 className="mb-s">Before</h4><pre className="mono tiny" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(open.before, null, 2)}</pre></div><div><h4 className="mb-s">After</h4><pre className="mono tiny" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(open.after, null, 2)}</pre></div></div></Modal>}
    </>
  )
}

/* ---------- Support access ---------- */
function Support() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [reason, setReason] = useState(''); const [hours, setHours] = useState(2)
  const now = Date.now()
  const grants = db.supportGrants.map((g) => ({ ...g, live: g.status === 'active' && g.expiresAt > now, status: g.status === 'active' && g.expiresAt <= now ? 'expired' : g.status }))
  const isSupport = user.role === 'support'
  return (
    <div className="col gap-l">
      {isSupport && <Tile title="Request time-boxed access">
        <div className="form-grid"><Field label="Reason (shown to the partner)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Investigate failed WhatsApp deliveries" /></Field><Field label="Duration"><select className="select" value={hours} onChange={(e) => setHours(Number(e.target.value))}>{[1, 2, 4].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? 's' : ''}</option>)}</select></Field></div>
        <Button variant="primary" className="mt" icon={LifeBuoy} disabled={!reason.trim()} onClick={() => { if (run(() => api.admin.requestSupport({ reason, hours }), 'Request sent to the managing partner')) setReason('') }}>Request access</Button>
        <p className="tiny faint mt">Access is limited to integration logs, settings and the audit log — never client financial data or documents — and expires automatically.</p>
      </Tile>}
      <Tile title="Support access grants" pad={false}>{!grants.length ? <Empty title="No requests" /> : grants.map((g) => (
        <div key={g.id} className="list-item top"><LifeBuoy size={16} className="faint" /><div className="grow small"><b>{g.reason}</b><div className="tiny muted">{userName(db, g.requestedBy)} · {g.hours} h · scope: {g.scope.join(', ')} · requested {timeAgo(g.requestedAt)}</div>{g.approvedBy && <div className="tiny faint">{g.status === 'denied' ? 'Denied' : 'Approved'} by {userName(db, g.approvedBy)} {fmtDateTime(g.approvedAt)}{g.expiresAt ? ` · ${g.live ? 'expires' : 'ended'} ${fmtDateTime(g.expiresAt)}` : ''}</div>}</div>
          <Chip tone={g.live ? 'warn' : g.status === 'pending' ? 'info' : 'neutral'} dot pulse={g.live}>{g.live ? `Active · ${Math.max(1, Math.round((g.expiresAt - now) / 60000))} min left` : g.status}</Chip>
          {can(user, 'support.grant') && g.status === 'pending' && <><Button size="sm" variant="primary" icon={Check} onClick={() => run(() => api.admin.decideSupport(g.id, true), `Access granted for ${g.hours} h`)}>Approve</Button><Button size="sm" icon={X} onClick={() => run(() => api.admin.decideSupport(g.id, false), 'Denied')}>Deny</Button></>}
          {can(user, 'support.grant') && g.live && <Button size="sm" variant="danger" onClick={() => run(() => api.admin.revokeSupport(g.id), 'Access revoked')}>Revoke now</Button>}
        </div>))}</Tile>
      <Tile title="What support did" pad={false}>{db.audit.filter((a) => a.actorRole === 'support' || a.action.startsWith('support.')).slice(0, 20).map((a) => <div key={a.id} className="list-item small"><Clock size={13} className="faint" /><span className="grow">{a.summary}</span><span className="tiny faint">{userName(db, a.actorId)} · {fmtDateTime(a.at)}</span></div>)}</Tile>
    </div>
  )
}

const TABS = [
  ['', 'Firm & brand', (u) => can(u, 'settings.manage'), Brand],
  ['users', 'Users & roles', (u) => can(u, 'settings.users'), Users],
  ['security', 'Security & alerts', (u) => can(u, 'settings.manage'), Security],
  ['integrations', 'Integrations', (u) => can(u, 'settings.manage'), Integrations],
  ['website', 'Website CMS', (u) => can(u, 'settings.manage'), Website],
  ['data', 'Backups & data', (u) => can(u, 'settings.manage') || can(u, 'data.delete'), Data],
  ['audit', 'Audit log', (u) => can(u, 'audit.view'), Audit],
  ['support', 'Support access', (u) => can(u, 'support.grant') || u.role === 'support', Support],
  ['licence', 'Licence', (u) => can(u, 'licence.manage') || can(u, 'settings.manage'), Licence],
]

export default function Settings() {
  const { user } = useSession()
  const sub = (useParams()['*'] || '').split('/')[0]
  const tabs = TABS.filter(([, , ok]) => ok(user))
  const cur = tabs.find(([k]) => k === sub) || (sub === '' ? tabs[0] : null)
  const View = cur?.[3]
  return (
    <>
      <PageHeader title="Settings" subtitle="Firm branding, access control, integrations, website, backups and the audit trail." />
      <div className="tabs mb">{tabs.map(([k, label]) => <NavLink key={k} to={k ? `/settings/${k}` : '/settings'} end className={() => (cur?.[0] === k ? 'active' : '')}>{label}</NavLink>)}</div>
      {View ? <View /> : <Empty title="Not available for your role" />}
    </>
  )
}
