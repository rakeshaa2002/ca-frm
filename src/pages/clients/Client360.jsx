// Client 360° extensions (Practice OS 02): service health score, engagement letters & renewals, client queries,
// firm memory and tax records — all on the one shared client record.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileSignature, Send, Plus, Gavel } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Empty } from '../../components/ui.jsx'
import { Ring, Bar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import * as IT from '../../domain/itax.js'
import { NOTICE_STATUS } from '../../domain/gstplus.js'
import { userName } from '../../state/selectors.js'
import { inr } from '../../lib/format.js'
import { fmtDate, fmtDateTime, fmtShort, fyOf } from '../../lib/dates.js'
import { FirmMemory } from '../knowledge/Knowledge.jsx'

export function HealthCard({ entityId }) {
  const { db } = useDb(); const today = useToday()
  const h = useMemo(() => clientHealth(db, entityId, today), [db, entityId, today])
  return (
    <Tile title="Client service health">
      <div className="row top"><Ring value={h.score / 100} size={54} stroke={6} tone={HEALTH_BAND[h.band].tone}>{h.score}</Ring><div className="grow col gap-s">{h.factors.map((f) => <div key={f.key}><div className="row sb tiny"><span>{f.label} <span className="faint">({f.weight})</span></span><span className="faint">{f.detail}</span></div><Bar value={f.score} tone={f.score >= 0.8 ? 'ok' : f.score >= 0.6 ? 'warn' : 'bad'} /></div>)}</div></div>
      <div className="row mt-s"><Chip tone={HEALTH_BAND[h.band].tone} dot>{HEALTH_BAND[h.band].label}</Chip><span className="tiny faint">Weighted score from filings, documents, payments, queries and engagement letter.</span></div>
    </Tile>
  )
}

export function Agreements({ entity }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun()
  const letters = (db.engagementLetters || []).filter((l) => l.entityId === entity.id).sort((a, b) => b.createdAt - a.createdAt)
  const fy = fyOf(today)
  const [view, setView] = useState(null)
  const cur = letters.find((l) => l.fy === fy.label && l.status !== 'superseded')
  const tone = { draft: 'neutral', sent: 'warn', accepted: 'ok', declined: 'bad', superseded: 'neutral' }
  return (
    <div className="col gap-l">
      <Tile title={`Engagement letter — ${fy.label}`} action={can(user, 'clients.manage') && <div className="row gap-s">{(!cur || cur.status === 'declined') && <Button size="sm" variant="primary" icon={FileSignature} onClick={() => run(() => api.practice.generateLetter(entity.id), 'Letter drafted from active engagements')}>Draft letter</Button>}{cur?.status === 'draft' && <Button size="sm" variant="primary" icon={Send} onClick={() => run(() => api.practice.sendLetter(cur.id), 'Sent for OTP acceptance on the portal')}>Send to client</Button>}{cur && cur.status !== 'accepted' && <Button size="sm" onClick={() => run(() => api.practice.generateLetter(entity.id), 'New version drafted')}>Regenerate</Button>}</div>}>
        {!cur ? <Empty icon={FileSignature} title={`No ${fy.label} letter`}>Renewal due — draft from the active services and send for e-acceptance.</Empty> : <>
          <div className="row"><Chip tone={tone[cur.status]} dot>{cur.status}</Chip><span className="small">v{cur.version} · estimated annual fee <b>{inr(cur.total)}</b></span><span className="grow" />{cur.decidedAt && <span className="tiny faint">{cur.method} · {fmtDateTime(cur.decidedAt)}</span>}<Button size="xs" onClick={() => setView(cur)}>View letter</Button></div>
        </>}
      </Tile>
      <Tile title="Letter history" pad={false}>{!letters.length ? <Empty title="No letters" /> : letters.map((l) => <div key={l.id} className="list-item click" onClick={() => setView(l)}><FileSignature size={14} className="faint" /><span className="grow small">{l.fy} · v{l.version}<div className="tiny faint">created by {userName(db, l.createdBy)} · {fmtShort(new Date(l.createdAt).toISOString().slice(0, 10))}</div></span><Chip tone={tone[l.status]}>{l.status}</Chip></div>)}</Tile>
      {view && <Modal title={`Engagement letter — ${entity.tradeName} · ${view.fy} v${view.version}`} size="wide" onClose={() => setView(null)}>{view.sections.map(([h, b]) => <div key={h} className="mb"><b className="small">{h}</b><div className="small muted">{b}</div></div>)}<div className="tiny faint">Status: {view.status}{view.method ? ` — ${view.method}` : ''}</div></Modal>}
    </div>
  )
}

export function ClientQueries({ entity }) {
  const { db } = useDb(); const nav = useNavigate()
  const qs = (db.queries || []).filter((q) => q.entityId === entity.id).sort((a, b) => b.createdAt - a.createdAt)
  return (
    <Tile title="Client queries" action={<Button size="sm" icon={Plus} onClick={() => nav('/comms?tab=queries')}>Open Communication Centre</Button>} pad={false}>
      {!qs.length ? <Empty title="No queries from this client" /> : qs.map((q) => <div key={q.id} className="list-item click" onClick={() => nav(`/comms?tab=queries&q=${q.id}`)}><span className="grow small"><b>{q.subject}</b><div className="tiny faint">{q.raisedByClient ? 'from client portal' : `logged by ${userName(db, q.raisedBy)}`} · {fmtDateTime(q.createdAt)} · {userName(db, q.assigneeId)}</div></span><Chip tone={q.status === 'closed' ? 'ok' : !q.firstResponseAt && q.slaDueAt < Date.now() ? 'bad' : 'info'} dot>{q.status === 'closed' ? 'closed' : !q.firstResponseAt && q.slaDueAt < Date.now() ? 'SLA breached' : q.status}</Chip></div>)}
    </Tile>
  )
}

export function ClientTax({ entity }) {
  const { db } = useDb(); const nav = useNavigate()
  const recs = (db.itrRecords || []).filter((r) => r.entityId === entity.id).sort((a, b) => b.ay.localeCompare(a.ay))
  const notices = (db.notices || []).filter((n) => n.entityId === entity.id)
  return (
    <div className="col gap-l">
      <Tile title="Income-tax records" pad={false}>{!recs.length ? <Empty title="No ITR records" /> : <table className="table dense"><thead><tr><th>AY</th><th>Form</th><th className="amt">Taxable income</th><th className="amt">Tax</th><th className="amt">Payable / (refund)</th><th>Status</th><th>Ack.</th></tr></thead>
        <tbody>{recs.map((r) => { const c = IT.computeTax(r, entity.type); return <tr key={r.id} className="click" onClick={() => nav(`/compliance/itr/${r.id}`)}><td className="small"><b>{r.ay}</b>{r.estimate && <div className="tiny faint">projection</div>}</td><td className="small">{r.form}</td><td className="amt">{inr(c.taxable)}</td><td className="amt">{inr(c.total)}</td><td className="amt">{c.net >= 0 ? inr(c.net) : `(${inr(-c.net)})`}</td><td><Chip tone={IT.ITR_STATUS[r.status].tone} dot>{IT.ITR_STATUS[r.status].label}</Chip></td><td className="mono tiny">{r.ackNo || ''}</td></tr> })}</tbody></table>}</Tile>
      <Tile title="Notices" pad={false}>{!notices.length ? <Empty icon={Gavel} title="No notices" /> : notices.map((n) => <div key={n.id} className="list-item click" onClick={() => nav('/compliance?view=gst')}><Gavel size={14} className="faint" /><span className="grow small"><b>{n.dept} · {n.section}</b><div className="tiny faint">{n.summary} · reply by {fmtDate(n.replyBy)}</div></span><Chip tone={NOTICE_STATUS[n.status].tone} dot>{NOTICE_STATUS[n.status].label}</Chip></div>)}</Tile>
    </div>
  )
}
export { FirmMemory }
