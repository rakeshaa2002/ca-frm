import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, ExternalLink, Globe, Clock } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Tabs, Modal, Field, Avatar, Updated, Empty } from '../../components/ui.jsx'
import { Funnel } from '../../components/viz.jsx'
import { LEAD_STAGES, SOURCES, stageLabel, ENTITY_TYPES } from '../../domain/leads.js'
import { can } from '../../domain/rbac.js'
import { SERVICES } from '../../data/templates.js'
import { leadFunnel, userName } from '../../state/selectors.js'
import { inr, pct, maskPhone } from '../../lib/format.js'
import { timeAgo, fmtDateTime } from '../../lib/dates.js'

function NewLead({ onClose }) {
  const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [f, setF] = useState({ name: '', phone: '', email: '', company: '', service: 'gst_monthly', entityType: 'Proprietorship', city: 'Bengaluru', channel: 'walkin', consent: true })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <Modal title="New lead" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { const id = run(() => api.leads.create(f), 'Lead created and routed'); if (id) { onClose(); nav(`/leads/${id}`) } }}>Create lead</Button></>}>
      <div className="form-grid">
        <Field label="Name"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Mobile"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={set('email')} /></Field>
        <Field label="Company"><input className="input" value={f.company} onChange={set('company')} /></Field>
        <Field label="Service"><select className="select" value={f.service} onChange={set('service')}>{Object.entries(SERVICES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
        <Field label="Source"><select className="select" value={f.channel} onChange={set('channel')}>{Object.entries(SOURCES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}</select></Field>
        <Field label="Entity type"><select className="select" value={f.entityType} onChange={set('entityType')}>{ENTITY_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
      </div>
      <label className="row small mt"><input type="checkbox" checked={f.consent} onChange={set('consent')} />Contact consent obtained (recorded with timestamp)</label>
    </Modal>
  )
}

export default function Leads() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') || 'pipeline'
  const [creating, setCreating] = useState(sp.get('new') === '1')
  const [drag, setDrag] = useState(null)
  const leads = db.leads
  const funnel = useMemo(() => leadFunnel(db, today), [db, today])
  const card = (l) => (
    <div key={l.id} className="card" draggable={can(user, 'leads.manage') && !['won', 'lost'].includes(l.stage)} onDragStart={() => setDrag(l.id)} onClick={() => nav(`/leads/${l.id}`)}>
      <div className="row sb"><b className="small ellipsis">{l.company || l.name}</b>{l.stage === 'new' && l.slaDueAt < Date.now() && <Chip tone="bad" pulse>SLA</Chip>}</div>
      <div className="tiny muted ellipsis">{l.name} · {SERVICES[l.service]?.name}</div>
      <div className="row sb mt-s"><Chip tone="accent">{SOURCES[l.source.channel]}</Chip><span className="row gap-s tiny faint"><Avatar name={userName(db, l.ownerId)} size={18} />{timeAgo(l.createdAt)}</span></div>
      {l.proposal && <div className="tiny mt-s">Proposal {inr(l.proposal.fee)} · <b style={{ color: l.proposal.status === 'accepted' ? 'var(--ok)' : 'var(--warn)' }}>{l.proposal.status}</b></div>}
    </div>
  )
  return (
    <>
      <PageHeader title="Leads" subtitle="Every website enquiry, chatbot chat and referral — traced from source to client."
        actions={<><a className="btn" href="#/site/llp-registration?utm_source=google&utm_medium=cpc&utm_campaign=llp_bengaluru" target="_blank" rel="noreferrer"><Globe size={15} />Open website<ExternalLink size={13} /></a>{can(user, 'leads.manage') && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New lead</Button>}</>} />
      <div className="grid g4 mb">
        {[['Open leads', funnel.open], ['Converted (90 d)', funnel.won], ['Conversion rate', pct(funnel.rate)], ['Past 2-h SLA', funnel.slaBreached]].map(([l, v]) => <div key={l} className="kpi"><span className="v">{v}</span><span className="l">{l}</span></div>)}
      </div>
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[['pipeline', 'Pipeline'], ['list', 'All leads', leads.length], ['sources', 'Source report'], ['pages', 'Website pages'], ['spam', 'Quarantine', db.spamLeads.length]]} />
      {tab === 'pipeline' && (
        <div className="board">
          {LEAD_STAGES.map((s) => (
            <div key={s.key} className="lane" onDragOver={(e) => e.preventDefault()} onDrop={() => { const l = leads.find((x) => x.id === drag); if (!l || l.stage === s.key) return; if (s.key === 'won') { nav(`/leads/${l.id}?convert=1`); return } if (s.key === 'lost') { const r = prompt('Reason for losing this lead?'); if (r) run(() => api.leads.markLost(l.id, r), 'Lead closed'); return } run(() => api.leads.setStage(l.id, s.key), `Moved to ${s.label}`) }}>
              <div className="lane-h"><Chip tone={s.tone} dot>{s.label}</Chip><span className="tiny muted">{leads.filter((l) => l.stage === s.key).length}</span></div>
              {leads.filter((l) => l.stage === s.key).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12).map(card)}
            </div>
          ))}
        </div>
      )}
      {tab === 'list' && (
        <Tile pad={false}><div className="table-wrap"><table className="table">
          <thead><tr><th>Lead</th><th>Service</th><th>Source / campaign</th><th>Owner</th><th>Stage</th><th>Follow-up</th><th>Created</th></tr></thead>
          <tbody>{[...leads].sort((a, b) => b.createdAt - a.createdAt).map((l) => (
            <tr key={l.id} className="click" onClick={() => nav(`/leads/${l.id}`)}>
              <td><b className="small">{l.company || l.name}</b><div className="tiny muted">{l.name} · {maskPhone(l.phone)}</div></td>
              <td className="small">{SERVICES[l.service]?.name}</td>
              <td className="small">{SOURCES[l.source.channel]}<div className="tiny faint">{l.source.utm?.campaign || l.source.utm?.source || '—'}</div></td>
              <td className="small">{userName(db, l.ownerId)}</td>
              <td><Chip tone={LEAD_STAGES.find((s) => s.key === l.stage)?.tone} dot>{stageLabel(l.stage)}</Chip></td>
              <td className="small">{['won', 'lost'].includes(l.stage) ? '—' : <span style={{ color: l.followUpAt < Date.now() ? 'var(--bad)' : undefined }}><Clock size={12} /> {fmtDateTime(l.followUpAt)}</span>}</td>
              <td className="small faint">{timeAgo(l.createdAt)}</td>
            </tr>))}</tbody>
        </table></div></Tile>
      )}
      {tab === 'sources' && (
        <div className="grid g2">
          <Tile title="Funnel · last 90 days" action={<Updated />}><Funnel steps={funnel.steps} /><div className="row sb small mt"><span className="muted">Avg. onboarding cycle (lead → client)</span><b>{funnel.cycleDays ? `${funnel.cycleDays.toFixed(1)} days` : '—'}</b></div></Tile>
          <Tile title="By source" pad={false}><table className="table"><thead><tr><th>Source</th><th className="amt">Leads</th><th className="amt">Converted</th><th className="amt">Rate</th></tr></thead><tbody>{Object.entries(funnel.bySource).sort((a, b) => b[1].leads - a[1].leads).map(([k, v]) => <tr key={k}><td>{SOURCES[k]}</td><td className="amt">{v.leads}</td><td className="amt">{v.won}</td><td className="amt">{pct(v.won / v.leads)}</td></tr>)}</tbody></table></Tile>
          <Tile title="Campaigns (UTM)" pad={false}><table className="table"><thead><tr><th>Campaign</th><th>Medium</th><th className="amt">Leads</th></tr></thead><tbody>{Object.entries(leads.reduce((m, l) => { const k = l.source.utm?.campaign; if (k) { m[k] ||= { n: 0, medium: l.source.utm.medium }; m[k].n++ } return m }, {})).map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td>{v.medium}</td><td className="amt">{v.n}</td></tr>)}</tbody></table></Tile>
          <Tile title="Webhook deliveries (lead.created / assigned / converted)">{db.webhooks.slice(0, 8).map((w) => <div key={w.id} className="row small" style={{ padding: '3px 0' }}><Chip tone={w.status === 'delivered' ? 'ok' : 'warn'}>{w.status}</Chip><span className="mono">{w.event}</span><span className="faint grow ellipsis">{w.attempts > 1 ? `${w.attempts} attempts · ${w.lastError}` : 'deduplicated by event key'}</span><span className="tiny faint">{timeAgo(w.at)}</span></div>)}</Tile>
        </div>
      )}
      {tab === 'pages' && (
        <div className="grid g2">{db.site.pages.map((p) => (
          <Tile key={p.slug} title={`/${p.slug}`} action={<Chip tone={p.published ? 'ok' : 'warn'} dot>{p.published ? 'Published' : 'Draft'}</Chip>}>
            <b>{p.h1}</b><p className="small muted">{p.metaDescription}</p>
            <div className="tiny faint mt-s">Form mapping: {p.formMapping} · Tracking: {Object.values(p.tracking).join(', ')}</div>
            <div className="row mt"><a className="btn sm" href={`#/site/${p.slug}?utm_source=google&utm_medium=cpc&utm_campaign=${p.slug.replace('-', '_')}`} target="_blank" rel="noreferrer"><ExternalLink size={13} />Open</a>{can(user, 'settings.manage') && <Button size="sm" onClick={() => nav('/settings/website')}>Edit in CMS</Button>}<span className="tiny faint">{db.leads.filter((l) => l.source.pageUrl?.endsWith(`/${p.slug}`)).length} leads from this page</span></div>
          </Tile>))}</div>
      )}
      {tab === 'spam' && (
        <Tile title="Quarantined submissions" pad={false}>
          {!db.spamLeads.length && <Empty title="Nothing quarantined" />}
          <table className="table"><tbody>{db.spamLeads.map((s) => <tr key={s.id}><td className="small"><b>{s.payload.name}</b><div className="tiny muted">{s.payload.email} · {s.ip}</div></td><td className="small muted">{s.payload.message || '—'}</td><td>{s.reasons.map((r) => <Chip key={r} tone="bad">{r}</Chip>)}</td><td className="tiny faint">{timeAgo(s.at)}</td></tr>)}</tbody></table>
          <p className="tiny faint" style={{ padding: 12 }}>Honeypot hits are quarantined silently; rate limits block floods (5/hour/IP); duplicates within 30 days merge into the original lead.</p>
        </Tile>
      )}
      {creating && <NewLead onClose={() => { setCreating(false); if (sp.get('new')) setSp({}) }} />}
    </>
  )
}
