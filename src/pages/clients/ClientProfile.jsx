import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Eye, Send, BookOpen, FileUp, FilePlus2, KeyRound, Phone, Mail, MessageCircle, ExternalLink, ShieldCheck } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Tabs, Empty, Modal, Field, Toggle, Avatar, DueChip } from '../../components/ui.jsx'
import { Ring, Sparkline } from '../../components/viz.jsx'
import { TaskLine } from '../../components/work.jsx'
import { canSeeEntity, can } from '../../domain/rbac.js'
import { OB_LABEL } from '../../domain/compliance.js'
import { REQ_STATUS } from '../../domain/documents.js'
import { invoiceBalance, invoiceState, INV_STATE, EXTRA_STATUS, extraAmount } from '../../domain/billing.js'
import { monthlySeries } from '../../domain/ledger.js'
import { entityHealth, obligationRows, userName } from '../../state/selectors.js'
import { stateName } from '../../lib/validate.js'
import { maskPan, maskGstin, maskAcc, maskPhone, inr, inrShort } from '../../lib/format.js'
import { fmtShort, fmtDate, timeAgo, fyOf, diffDays } from '../../lib/dates.js'
import { LogExtra } from '../billing/Billing.jsx'
import Engagements from './Engagements.jsx'
import { HealthCard, Agreements, ClientQueries, ClientTax, FirmMemory } from './Client360.jsx'

function Reveal({ entityId, field, masked }) {
  const api = useApi(); const run = useRun(); const { user } = useSession()
  const [v, setV] = useState(null)
  if (v) return <span className="mono">{v}</span>
  return <span className="row gap-s"><span className="mono">{masked}</span>{can(user, 'clients.reveal') && <button className="icon-btn sm" title="Reveal (logged)" onClick={() => { const r = run(() => api.clients.revealId(entityId, field)); if (r) { setV(r); setTimeout(() => setV(null), 20000) } }}><Eye size={13} /></button>}</span>
}

export default function ClientProfile() {
  const { id } = useParams(); const [sp, setSp] = useSearchParams()
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [log, setLog] = useState(false); const [linkSent, setLinkSent] = useState(null)
  const e = db.entities.find((x) => x.id === id)
  const tab = sp.get('tab') || 'overview'
  const data = useMemo(() => {
    if (!e) return null
    const obs = obligationRows(db, today).filter((r) => r.entityId === id)
    return {
      h: entityHealth(db, id, today), obs, upcoming: obs.filter((r) => r.state !== 'filed').sort((a, b) => a.due.localeCompare(b.due)).slice(0, 7),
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
  const T = [['overview', 'Overview'], ['work', 'Work', data.tasks.filter((t) => !['filed', 'completed', 'archived'].includes(t.status)).length], ['compliance', 'Compliance'], ['documents', 'Documents', data.docs.length], ['comms', 'Communications'], ['billing', 'Billing'], ['agreements', 'Agreements'], ['queries', 'Queries', (db.queries || []).filter((q) => q.entityId === id && q.status !== 'closed').length || null], ['tax', 'Tax records'], ['memory', 'Firm memory'], ['activity', 'Activity']]
  return (
    <>
      <div className="row mb wrap">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => nav('/clients')}>Clients</Button>
        <Ring value={data.h.score} size={48} stroke={5} tone={data.h.overdue ? 'bad' : 'ok'} pulse={data.h.overdue > 0}>{Math.round(data.h.score * 100)}</Ring>
        <div className="grow"><div className="row gap-s wrap"><h1 style={{ fontSize: 21, fontWeight: 650 }}>{e.legalName}</h1><Chip tone="accent">{e.type}</Chip>{e.status === 'onboarding' && <Chip tone="info" dot>Onboarding</Chip>}</div><div className="small muted">{e.tradeName !== e.legalName && `${e.tradeName} · `}{e.industry} · {e.city}, {stateName(e.stateCode)} · client since {e.since}</div></div>
        <div className="row wrap">
          {can(user, 'documents.request') && <Button icon={Send} onClick={sendLink}>Send magic link</Button>}
          {e.booksEnabled && <Button icon={BookOpen} onClick={() => nav(`/accounting/${id}`)}>Open books</Button>}
          {can(user, 'extrawork.log') && <Button icon={FilePlus2} onClick={() => setLog(true)}>Log extra work</Button>}
        </div>
      </div>
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={T} />
      {tab === 'agreements' && <Agreements entity={e} />}
      {tab === 'queries' && <ClientQueries entity={e} />}
      {tab === 'tax' && <ClientTax entity={e} />}
      {tab === 'memory' && <FirmMemory entityId={id} />}
      {tab === 'overview' && (
        <div className="bento">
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
          <div className="s4"><Tile title="Compliance health" onClick={() => setSp({ tab: 'compliance' })}>
            <div className="row"><Ring value={data.h.onTime} size={70} stroke={7} tone={data.h.overdue ? 'warn' : 'ok'}>{Math.round(data.h.onTime * 100)}%</Ring><div className="col gap-s small"><span>{data.h.filed} filed · {data.h.overdue} overdue</span><span>{data.h.pendingDocs} documents pending</span></div></div>
            <div className="timeline mt">{data.upcoming.map((r) => <div key={r.id} className="tl-item"><div className="row sb small"><span>{r.name} · {r.period.label}</span><DueChip date={r.due} today={today} statutory /></div></div>)}</div>
          </Tile></div>
          <div className="s4"><Tile title="Pending client documents" onClick={() => nav('/documents?view=requests')}>
            {!data.reqs.filter((r) => ['requested', 'rejected', 'uploaded'].includes(r.status)).length && <div className="empty small">Nothing pending</div>}
            {data.reqs.filter((r) => ['requested', 'rejected', 'uploaded'].includes(r.status)).map((r) => <div key={r.id} className="row sb small" style={{ padding: '4px 0' }}><span className="ellipsis">{r.title}</span><Chip tone={REQ_STATUS[r.status].tone} dot>{diffDays(today, r.requestedOn)} d · {r.nudges.length} nudges</Chip></div>)}
          </Tile></div>
          {data.series && <div className="s6"><Tile title="Cash & bank trend (from client books)" onClick={() => nav(`/accounting/${id}`)}><Sparkline data={data.series.map((m) => m.cash)} width={420} height={60} tone="info" /><div className="row sb small mt-s"><span className="muted">Sales YTD</span><b>{inrShort(data.series.reduce((s, m) => s + m.sales, 0) / 100)}</b></div></Tile></div>}
          <div className={data.series ? 's6' : 's8'}><Engagements entity={e} lead={data.lead} /></div>
          <div className="s4"><Tile title="Contacts & consent">{e.contacts.map((ct) => <div key={ct.id} className="col gap-s small"><span className="row"><Avatar name={ct.name} size={26} /><b>{ct.name}</b><span className="muted">{ct.designation}</span></span><span className="row gap-s"><Phone size={12} />{maskPhone(ct.phone)} <Mail size={12} />{ct.email}</span><span className="row gap-s"><MessageCircle size={12} />WhatsApp {ct.whatsappConsent?.given ? <Chip tone="ok">consented</Chip> : <Chip tone="bad">opted out</Chip>}{can(user, 'clients.manage') && <Toggle on={!!ct.whatsappConsent?.given} onChange={(v) => run(() => api.clients.setConsent(id, { whatsapp: v }), 'Consent updated')} label="WhatsApp consent" />}</span></div>)}</Tile></div>
          <div className="s4"><Tile title="Directors / partners & DSC">{e.dscs.map((d) => <div key={d.id} className="row sb small" style={{ padding: '3px 0' }}><span>{d.holder}<span className="tiny faint"> · {d.role}{d.din ? ` · DIN ${d.din}` : ''}</span></span><Chip tone={d.expiresOn < today ? 'bad' : diffDays(d.expiresOn, today) <= 30 ? 'warn' : 'ok'} dot>DSC {d.expiresOn < today ? 'expired' : `to ${fmtShort(d.expiresOn)}`}</Chip></div>)}{!e.dscs.length && <div className="small faint">None recorded</div>}</Tile></div>
          <div className="s4"><Tile title="Credential vault"><div className="col gap-s small">{e.vault.map((v) => <div key={v.id} className="row sb"><span className="row gap-s"><KeyRound size={13} />{v.portal}</span><span className="mono faint">••••••</span></div>)}<span className="tiny faint">Reveal from a task’s focus mode — reason required, logged, auto-hides.</span>{e.vault.some((v) => v.rotateDue) && <Chip tone="warn" dot>Rotation due after staff exit</Chip>}</div></Tile></div>
        </div>
      )}
      {tab === 'work' && <Tile>{data.tasks.filter((t) => t.status !== 'archived').sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).map((t) => <TaskLine key={t.id} task={t} showClient={false} showOwner />)}{!data.tasks.length && <Empty title="No tasks" />}</Tile>}
      {tab === 'compliance' && <Tile pad={false}><table className="table dense"><thead><tr><th>Obligation</th><th>Period</th><th>Due</th><th>Status</th><th>Evidence</th><th>Rule</th></tr></thead><tbody>{data.obs.sort((a, b) => a.due.localeCompare(b.due)).map((r) => <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}><td className="small"><b>{r.name}</b>{r.gstin && <div className="tiny faint mono">{maskGstin(r.gstin)}</div>}</td><td className="small">{r.period.label}</td><td className="small">{fmtDate(r.due)}{r.override && <Chip tone="info">override</Chip>}</td><td><Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot pulse={r.overdue}>{r.overdue ? 'Overdue' : OB_LABEL[r.state]?.[0]}</Chip></td><td className="tiny mono">{r.filedRef || r.task?.ackRef || ''}</td><td className="tiny faint">{r.ruleVersion}</td></tr>)}</tbody></table></Tile>}
      {tab === 'documents' && <Tile pad={false}><table className="table dense"><thead><tr><th>Document</th><th>Folder</th><th>Versions</th><th>Uploaded</th><th>Expiry</th></tr></thead><tbody>{data.docs.map((d) => <tr key={d.id} className="click" onClick={() => nav(`/documents?entity=${id}&doc=${d.id}`)}><td className="small"><b>{d.title}</b>{d.sensitivity !== 'normal' && <Chip tone="warn">{d.sensitivity}</Chip>}</td><td className="small">{d.folder}</td><td className="small">v{d.versions.length}</td><td className="small">{timeAgo(d.versions.at(-1).at)} · {d.versions.at(-1).byType}</td><td>{d.expiresOn ? <Chip tone={d.expiresOn < today ? 'bad' : diffDays(d.expiresOn, today) <= 30 ? 'warn' : 'neutral'} dot>{fmtShort(d.expiresOn)}</Chip> : ''}</td></tr>)}</tbody></table></Tile>}
      {tab === 'comms' && <Tile><div className="timeline">{data.comms.map((m) => <div key={m.id} className="tl-item"><div className="small"><Chip>{m.channel}</Chip> <b>{m.direction === 'in' ? 'Client' : userName(db, m.from)}</b> {m.auto && <span className="tiny faint">auto</span>} <span className="tiny faint">· {m.status}</span></div><div className="small">{m.subject && <b>{m.subject}: </b>}{m.body}</div><div className="tiny faint">{timeAgo(m.at)}</div></div>)}</div></Tile>}
      {tab === 'billing' && (
        <div className="grid g2">
          <Tile title="Invoices" pad={false}><table className="table dense"><tbody>{data.invoices.map((v) => { const s = invoiceState(v, today); return <tr key={v.id}><td className="mono">{v.number || 'DRAFT'}</td><td className="small ellipsis">{v.lines[0]?.desc}</td><td className="amt">{inr(v.total)}</td><td><Chip tone={INV_STATE[s][1]} dot>{INV_STATE[s][0]}</Chip></td><td className="amt">{s !== 'paid' && s !== 'void' ? inr(invoiceBalance(v)) : ''}</td></tr> })}</tbody></table></Tile>
          <Tile title="Extra work">{data.extra.map((x) => <div key={x.id} className="row sb small" style={{ padding: '4px 0' }}><span className="ellipsis">{x.description}</span><span className="row gap-s"><b>{inr(extraAmount(x))}</b><Chip tone={EXTRA_STATUS[x.status].tone}>{EXTRA_STATUS[x.status].label}</Chip></span></div>)}{!data.extra.length && <div className="empty small">None</div>}</Tile>
        </div>
      )}
      {tab === 'activity' && <Tile><div className="timeline">{data.audit.map((a) => <div key={a.id} className="tl-item"><div className="small"><b>{userName(db, a.actorId)}</b> <span className="muted">{a.summary}</span></div><div className="tiny faint">{timeAgo(a.at)} · {a.action} · {a.ip}</div></div>)}</div>{!data.audit.length && <Empty title="No activity yet" />}</Tile>}
      {log && <LogExtra entityId={id} onClose={() => setLog(false)} />}
      {linkSent && <Modal title="Magic link sent" center onClose={() => setLinkSent(null)} footer={<a className="btn primary" href={`#/portal/m/${linkSent}`} target="_blank" rel="noreferrer" onClick={() => setLinkSent(null)}><ExternalLink size={14} />Open as client (demo)</a>}><p className="small">{c?.name} received a {c?.whatsappConsent?.given ? 'WhatsApp' : 'email'} message with a secure link valid for 30 days. They sign in with an OTP — no password.</p><p className="tiny faint mono mt-s">#/portal/m/{linkSent}</p></Modal>}
    </>
  )
}
