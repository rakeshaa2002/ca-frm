import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Send, BookOpen, FilePlus2, KeyRound, Phone, Mail, MessageCircle, ExternalLink, ShieldCheck, IdCard, Brain, History } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Tabs, Empty, Modal, Toggle, Avatar } from '../../components/ui.jsx'
import { Ring, Sparkline } from '../../components/viz.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import { canSeeEntity, can, ROLES } from '../../domain/rbac.js'
import { monthlySeries } from '../../domain/ledger.js'
import { obligationRows, queryRows, userName } from '../../state/selectors.js'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import { stateName } from '../../lib/validate.js'
import { maskPan, maskGstin, maskAcc, maskPhone, inrShort } from '../../lib/format.js'
import { fmtShort, fmtDate, fmtTime, isoOfMs, fyOf, diffDays } from '../../lib/dates.js'
import { LogExtra } from '../billing/Billing.jsx'
import ClientOverview from './ClientOverview.jsx'
import TaxRecords from './TaxRecords.jsx'
import Reveal from '../../components/Reveal.jsx'
import { FirmMemory, HealthCard } from './Client360.jsx'
import Engagements from './Engagements.jsx'
import WorkTab from './tabs/WorkTab.jsx'
import ComplianceTab from './tabs/ComplianceTab.jsx'
import DocumentsTab from './tabs/DocumentsTab.jsx'
import CommsTab from './tabs/CommsTab.jsx'
import BillingTab from './tabs/BillingTab.jsx'
import '../../styles/client.css'
import { AgreementList } from '../agreements/Agreements.jsx'
import { QueryList } from '../queries/Queries.jsx'

export default function ClientProfile() {
  const { id } = useParams(); const [sp, setSp] = useSearchParams()
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [log, setLog] = useState(false); const [linkSent, setLinkSent] = useState(null)
  const e = db.entities.find((x) => x.id === id)
  const tab = sp.get('tab') || 'overview'
  const data = useMemo(() => {
    if (!e) return null
    const obs = obligationRows(db, today, null, { withNa: true }).filter((r) => r.entityId === id)
    return {
      h: clientHealth(db, id, today), obs,
      tasks: db.tasks.filter((t) => t.entityId === id), reqs: db.docRequests.filter((r) => r.entityId === id), docs: db.documents.filter((d) => d.entityId === id),
      comms: db.communications.filter((m) => m.entityId === id).sort((a, b) => b.at - a.at), invoices: db.invoices.filter((v) => v.entityId === id), extra: db.extraWork.filter((x) => x.entityId === id),
      series: e.booksEnabled ? monthlySeries(db.books, id, fyOf(today)).filter((m) => m.key <= today.slice(0, 7)) : null, audit: db.audit.filter((a) => a.entityId === id).slice(0, 30),
      engagements: db.engagements.filter((g) => g.entityId === id), lead: db.leads.find((l) => l.convertedEntityId === id),
    }
  }, [db, id, e, today])
  if (!e) return <Empty title="Client not found" />
  if (!canSeeEntity(db, user, id)) return <Empty title="You don’t have access to this client" />
  const c = e.contacts?.[0]
  const sendLink = () => { const t = run(() => api.clients.sendMagicLink(id), 'Magic link sent'); if (t) setLinkSent(t) }
  const T = [['overview', 'Overview'], ['work', 'Work', data.tasks.filter((t) => !['filed', 'completed', 'archived'].includes(t.status)).length], ['compliance', 'Compliance'], ['documents', 'Documents', data.docs.length], ['comms', 'Communications'], ['billing', 'Billing'], ['agreements', 'Agreements'], ['queries', 'Queries', queryRows(db, user, id).filter((r) => r.status === 'open').length || null], ['tax', 'Tax records']]
  // not in the tab bar: opened from the ⋮ menu in the header
  const MORE = [['details', 'Details & services', IdCard], ['memory', 'Firm memory', Brain], ['activity', 'Activity log', History]]
  const extraTab = MORE.find(([k]) => k === tab)
  return (
    <div className="client-page">
      <div className="row mb wrap">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav('/clients')}>Clients</Button>
        <Ring value={data.h.score / 100} size={48} stroke={5} tone={HEALTH_BAND[data.h.band].tone} title={`Client service health: ${HEALTH_BAND[data.h.band].label}`}>{data.h.score}</Ring>
        <div className="grow"><div className="row gap-s wrap"><h1 style={{ fontSize: 21, fontWeight: 650 }}>{e.legalName}</h1><Chip tone="accent">{e.type}</Chip>{e.status === 'onboarding' && <Chip tone="info" dot>Onboarding</Chip>}</div><div className="small muted">{e.tradeName !== e.legalName && `${e.tradeName} · `}{e.industry} · {e.city}, {stateName(e.stateCode)} · client since {e.since}</div></div>
        <div className="row wrap">
          {can(user, 'documents.request') && <Button icon={Send} onClick={sendLink}>Send magic link</Button>}
          {e.booksEnabled && <Button icon={BookOpen} onClick={() => nav(`/accounting/${id}`)}>Open books</Button>}
          {can(user, 'extrawork.log') && <Button icon={FilePlus2} onClick={() => setLog(true)}>Log extra work</Button>}
          <RowMenu label="More about this client" items={MORE.map(([k, label, icon]) => ({ label, icon, onClick: () => setSp({ tab: k }) }))} />
        </div>
      </div>
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={extraTab ? [...T, [extraTab[0], extraTab[1]]] : T} />
      <div className="page-enter" key={tab}>
      {tab === 'agreements' && <AgreementList key={id} entity={e} />}
      {tab === 'queries' && <QueryList key={id} entity={e} />}
      {tab === 'tax' && <TaxRecords key={id} entity={e} />}
      {tab === 'memory' && <FirmMemory entityId={id} />}
      {tab === 'overview' && <ClientOverview entity={e} data={data} go={(t) => setSp({ tab: t })} />}
      {tab === 'details' && (
        <div className="bento">
          <div className="s8"><Engagements entity={e} lead={data.lead} /></div>
          <div className="s4"><HealthCard entityId={id} /></div>
          <div className="s4"><Tile title="Identifiers">
            <div className="col gap-s small">
              <div className="row sb"><span className="muted">PAN</span><Reveal entityId={id} field="pan" masked={maskPan(e.pan)} /></div>
              {e.gstins.map((g) => <div key={g.gstin} className="row sb"><span className="muted">GSTIN · {stateName(g.stateCode)} · {g.frequency}</span><span className="mono">{maskGstin(g.gstin)}</span></div>)}
              {e.gstins.length > 0 && <div className="row sb"><span /><Reveal entityId={id} field="gstin" masked="Reveal all GSTINs" /></div>}
              {e.cin && <div className="row sb"><span className="muted">CIN</span><span className="mono">{e.cin}</span></div>}
              {e.llpin && <div className="row sb"><span className="muted">LLPIN</span><span className="mono">{e.llpin}</span></div>}
              {e.tan && <div className="row sb"><span className="muted">TAN</span><span className="mono">{e.tan}</span></div>}
              {e.banks.map((b) => <div key={b.acc} className="row sb"><span className="muted">{b.bank}</span><Reveal entityId={id} field="bank" masked={maskAcc(b.acc)} /></div>)}
              <div className="muted">{e.address}</div>
              {e.ingestion && <div className="tiny faint"><ShieldCheck size={11} /> Onboarded from documents — {e.ingestion.fields.length} fields verified by {userName(db, e.ingestion.by)}</div>}
            </div>
          </Tile></div>
          {data.series && <div className="s8"><Tile title="Cash & bank trend (from client books)" onClick={() => nav(`/accounting/${id}`)}><Sparkline data={data.series.map((m) => m.cash)} width={420} height={60} tone="info" /><div className="row sb small mt-s"><span className="muted">Sales YTD</span><b>{inrShort(data.series.reduce((s, m) => s + m.sales, 0) / 100)}</b></div></Tile></div>}
          <div className="s4"><Tile title="Contacts & consent">{e.contacts.map((ct) => <div key={ct.id} className="col gap-s small"><span className="row"><Avatar name={ct.name} size={26} /><b>{ct.name}</b><span className="muted">{ct.designation}</span></span><span className="row gap-s"><Phone size={12} />{maskPhone(ct.phone)} <Mail size={12} />{ct.email}</span><span className="row gap-s"><MessageCircle size={12} />WhatsApp {ct.whatsappConsent?.given ? <Chip tone="ok">consented</Chip> : <Chip tone="bad">opted out</Chip>}{can(user, 'clients.manage') && <Toggle on={!!ct.whatsappConsent?.given} onChange={(v) => run(() => api.clients.setConsent(id, { whatsapp: v }), 'Consent updated')} label="WhatsApp consent" />}</span></div>)}</Tile></div>
          <div className="s4"><Tile title="Directors / partners & DSC">{e.dscs.map((d) => <div key={d.id} className="row sb small" style={{ padding: '3px 0' }}><span>{d.holder}<span className="tiny faint"> · {d.role}{d.din ? ` · DIN ${d.din}` : ''}</span></span><Chip tone={d.expiresOn < today ? 'bad' : diffDays(d.expiresOn, today) <= 30 ? 'warn' : 'ok'} dot>DSC {d.expiresOn < today ? 'expired' : `to ${fmtShort(d.expiresOn)}`}</Chip></div>)}{!e.dscs.length && <div className="small faint">None recorded</div>}</Tile></div>
          <div className="s4"><Tile title="Credential vault"><div className="col gap-s small">{e.vault.map((v) => <div key={v.id} className="row sb"><span className="row gap-s"><KeyRound size={13} />{v.portal}</span><span className="mono faint">••••••</span></div>)}<span className="tiny faint">Reveal from a task’s focus mode — reason required, logged, auto-hides.</span>{e.vault.some((v) => v.rotateDue) && <Chip tone="warn" dot>Rotation due after staff exit</Chip>}</div></Tile></div>
        </div>
      )}
      {tab === 'work' && <WorkTab key={id} entity={e} />}
      {tab === 'compliance' && <ComplianceTab key={id} entity={e} obs={data.obs} />}
      {tab === 'documents' && <DocumentsTab key={id} entity={e} />}
      {tab === 'comms' && <CommsTab key={id} entity={e} />}
      {tab === 'billing' && <BillingTab key={id} entity={e} extra={data.extra} go={(t) => setSp({ tab: t })} />}
      {tab === 'activity' && <Tile><div className="timeline">{data.audit.map((a) => <div key={a.id} className="tl-item"><div className="small"><b>{userName(db, a.actorId)}</b> <span className="muted">{a.summary}</span></div><div className="tiny faint">{fmtDate(isoOfMs(a.at))} · {fmtTime(a.at)}{a.actorRole ? ` · ${ROLES[a.actorRole]?.short || a.actorRole}` : ''}</div></div>)}</div>{!data.audit.length && <Empty title="No activity yet" />}</Tile>}
      </div>
      {log && <LogExtra entityId={id} onClose={() => setLog(false)} />}
      {linkSent && <Modal title="Magic link sent" center onClose={() => setLinkSent(null)} footer={<a className="btn primary" href={`#/portal/m/${linkSent}`} target="_blank" rel="noreferrer" onClick={() => setLinkSent(null)}><ExternalLink size={14} />Open as client (demo)</a>}><p className="small">{c?.name} received a {c?.whatsappConsent?.given ? 'WhatsApp' : 'email'} message with a secure link valid for 30 days. They sign in with an OTP — no password.</p><p className="tiny faint mono mt-s">#/portal/m/{linkSent}</p></Modal>}
    </div>
  )
}
