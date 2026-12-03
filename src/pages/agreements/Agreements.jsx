// Agreements: All / Active / Expiring / Expired, one table, and the upcoming actions. Used for every client (the
// Agreements menu) and for one client (the client page). Yearly engagement letters are part of the same list.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Plus, FileSignature, CheckCircle2, Paperclip, Send, FileText, Clock, CalendarDays, AlertTriangle, IndianRupee, RefreshCw, Handshake, ExternalLink } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Confirm, Empty, Field, Modal, Seg } from '../../components/ui.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { AGREEMENT_STATUS, AGREEMENT_TYPES, LETTER, RENEW_DAYS, agreementActions, agreementRows, nextRenewal, renewalDates } from '../../domain/agreements.js'
import { annualFee, entityName, isFormer, userName } from '../../state/selectors.js'
import CountBox from '../../components/CountBox.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import { Boxes, InfoBox, Panel, Donut, KeyLines, useSelection, SelectBar } from '../clients/tabs/kit.jsx'
import { inr } from '../../lib/format.js'
import { addDays, addMonths, fmtDate, fmtDateTime, fyOf, isoOfMs, nextFy, relDays } from '../../lib/dates.js'
import '../../styles/dashboard.css'

const PAGE = 25
const ACTIONS = 8
// the last two tabs appear only when they have something in them
const SHOW = { all: 'All', active: 'Active', expiring: 'Expiring', expired: 'Expired', unsigned: 'Not signed', upcoming: 'Not started' }
const LETTER_STATUS = { draft: 'Draft', sent: 'Sent to the client', accepted: 'Accepted', declined: 'Declined', superseded: 'Replaced by a newer version' }

function LetterView({ letter, manage, onOpen, onClose }) {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const versions = (db.engagementLetters || []).filter((l) => l.entityId === letter.entityId && l.fy === letter.fy).sort((a, b) => b.version - a.version)
  const open = ['draft', 'sent', 'declined'].includes(letter.status)
  const redraft = () => { const id = run(() => api.practice.generateLetter(letter.entityId, { fy: letter.fy }), 'New version drafted'); if (id) onOpen(id) }
  const canDraft = [fyOf(isoOfMs(Date.now())), nextFy(fyOf(isoOfMs(Date.now())))].some((fy) => fy.label === letter.fy)
  return (
    <Modal title={`${LETTER}: ${entityName(db, letter.entityId)}, ${letter.fy}`} size="wide" onClose={onClose} footer={<>
      {manage && open && canDraft && <Button onClick={redraft}>Draft a new version</Button>}
      {manage && letter.status === 'draft' && <Button variant="primary" icon={Send} onClick={() => run(() => api.practice.sendLetter(letter.id), 'Sent to the client portal for OTP acceptance')}>Send to client</Button>}
      <Button onClick={onClose}>Close</Button>
    </>}>
      <div className="small mb">Version {letter.version} · <b>{LETTER_STATUS[letter.status]}</b>{letter.decidedAt ? ` · ${letter.method}, ${fmtDateTime(letter.decidedAt)}` : letter.sentAt ? ` · ${fmtDateTime(letter.sentAt)}` : ''} · estimated yearly fee {inr(letter.total)}</div>
      {letter.sections.map(([h, b]) => <div key={h} className="mb"><b className="small">{h}</b><div className="small muted">{b}</div></div>)}
      {versions.length > 1 && <div className="small"><b>Versions</b>{versions.map((v) => <div key={v.id}>{v.id === letter.id ? <span>Version {v.version} (open now)</span> : <button type="button" className="df-name" onClick={() => onOpen(v.id)}>Version {v.version}</button>} <span className="muted">{LETTER_STATUS[v.status]} · drafted by {userName(db, v.createdBy)}, {fmtDate(isoOfMs(v.createdAt))}</span></div>)}</div>}
    </Modal>
  )
}

// Add, change, sign or renew. A new engagement letter is drafted from the client's services instead of typed in.
function AgreementForm({ entity, entities, row, renew, sign, onClose, onLetter, onSaved, onRenew }) {
  const { db } = useDb(); const today = useToday(); const api = useApi(); const run = useRun()
  const a = row?.agreement; const edit = a && !renew
  const fys = [fyOf(today), nextFy(fyOf(today))]
  const [f, setF] = useState(() => ({
    entityId: a?.entityId || entity?.id || '', name: a?.name || '', type: a?.type || '', fy: fys[0].label,
    ...(renew ? renewalDates(a) : { start: a?.start || today, end: a ? a.end || '' : addDays(addMonths(today, 12), -1) }),
    signedOn: edit ? a.signedOn || (sign ? today : '') : '', docId: edit ? a.docId || '' : '',
  }))
  const [removing, setRemoving] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const letter = !a && f.type === LETTER
  const files = db.documents.filter((d) => d.entityId === f.entityId && (['Agreement', LETTER].includes(d.category) || d.id === f.docId))
  const ready = f.entityId && f.type && (letter || (f.name.trim() && f.start))
  const save = () => {
    if (letter) { const id = run(() => api.practice.generateLetter(f.entityId, { fy: f.fy }), 'Letter drafted from the client’s active services'); if (id) onLetter(id); return }
    const values = { entityId: f.entityId, name: f.name, type: f.type, start: f.start, end: f.end || null, signedOn: f.signedOn || null, docId: f.docId || null, renewsId: renew ? a.id : null }
    if (run(() => api.practice.saveAgreement(edit ? a.id : null, values), edit ? 'Agreement saved' : renew ? 'Renewal added' : 'Agreement added')) onSaved()
  }
  if (removing) return <Confirm title="Remove this agreement?" tone="danger" confirmLabel="Remove" body={<span className="small">“{a.name}” was never signed. It will be removed from the list. The activity log keeps a record.</span>} onClose={() => setRemoving(false)} onConfirm={() => { if (run(() => api.practice.removeAgreement(a.id), 'Agreement removed')) onSaved(); else setRemoving(false) }} />
  return (
    <Modal title={renew ? 'Renew agreement' : edit ? 'Agreement' : 'Add agreement'} onClose={onClose} footer={<>
      {edit && !a.signedOn && !row.successor && <><Button onClick={() => setRemoving(true)}>Remove</Button><span className="grow" /></>}
      {edit && a.signedOn && a.end && !row.successor && <><Button onClick={onRenew}>Renew</Button><span className="grow" /></>}
      <Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ready} onClick={save}>{letter ? 'Draft letter' : 'Save'}</Button>
    </>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" disabled={!!entity || !!a} value={f.entityId} onChange={(e) => set({ entityId: e.target.value, docId: '' })}><option value="">Choose…</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Type"><select className="select" value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">Choose…</option>{[...(a ? [] : [LETTER]), ...AGREEMENT_TYPES].map((t) => <option key={t}>{t}</option>)}</select></Field>
        {letter ? <>
          <Field label="Period"><select className="select" value={f.fy} onChange={(e) => set({ fy: e.target.value })}>{fys.map((fy) => <option key={fy.label} value={fy.label}>{fy.label}{fy === fys[0] ? ' (this year)' : ' (renewal)'}</option>)}</select></Field>
          <div className="callout small span2">The letter is drafted from the client’s active services and fees. You can read it before sending it to the client for OTP acceptance.</div>
        </> : <>
          <Field label="Agreement name" className="span2"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="For example: GST advisory retainer" /></Field>
          <Field label="Start date"><input type="date" className="input" value={f.start} onChange={(e) => set({ start: e.target.value })} /></Field>
          <Field label="End date" hint="empty if none"><input type="date" className="input" min={f.start} value={f.end} onChange={(e) => set({ end: e.target.value })} /></Field>
          <Field label="Signed on" hint="empty until signed"><input type="date" className="input" max={today} value={f.signedOn} onChange={(e) => set({ signedOn: e.target.value })} /></Field>
          <Field label="Signed copy" hint="from Documents"><select className="select" value={f.docId} onChange={(e) => set({ docId: e.target.value })}><option value="">None</option>{files.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
        </>}
      </div>
    </Modal>
  )
}

export function AgreementList({ entity }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [limit, setLimit] = useState(PAGE); const [actLimit, setActLimit] = useState(ACTIONS)
  const [form, setForm] = useState(null); const [letterId, setLetterId] = useState(null)
  const manage = can(user, 'clients.manage'); const files = can(user, 'documents.view'); const comms = can(user, 'comms.view')
  const visible = useMemo(() => visibleEntityIds(db, user), [db, user])
  const ids = useMemo(() => (entity?.id ? new Set(visible.has(entity.id) ? [entity.id] : []) : visible), [visible, entity?.id])
  const show = SHOW[sp.get('status')] ? sp.get('status') : 'all'
  const set = (status) => { const n = new URLSearchParams(sp); if (status === 'all') n.delete('status'); else n.set('status', status); setSp(n); setLimit(PAGE) }

  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const match = (text) => words.every((w) => text.toLowerCase().includes(w))
  const base = agreementRows(db, ids, today).filter((r) => match(`${r.name} ${r.type} ${r.period} ${entityName(db, r.entityId)}`))
  const n = (k) => base.filter((r) => k === 'all' || r.status === k).length
  const rows = base.filter((r) => show === 'all' || r.status === show)
  const actions = agreementActions(db, ids, today).filter((x) => match(`${x.title} ${x.row ? `${x.row.name} ${x.row.type} ${x.row.period}` : `${LETTER} ${x.fy}`} ${entityName(db, x.entityId)}`))
  const coming = nextRenewal(base)
  const tabs = Object.entries(SHOW).filter(([k]) => !['unsigned', 'upcoming'].includes(k) || n(k) || show === k)
  const letter = letterId && (db.engagementLetters || []).find((l) => l.id === letterId && ids.has(l.entityId))
  const entities = entity ? [entity] : db.entities.filter((e) => ids.has(e.id) && (!isFormer(e) || e.id === form?.row?.entityId))
  const draft = (x) => { const id = run(() => api.practice.generateLetter(x.entityId, { fy: x.fy }), 'Letter drafted. Read it, then send it to the client'); if (id) setLetterId(id) }
  const buttons = (x) => {
    if (x.kind === 'follow_up') return comms && <Button size="xs" onClick={() => nav(`/comms?c=portal:${x.entityId}`)}>Message client</Button>
    if (!manage) return null
    if (['missing', 'renew_letter', 'redo'].includes(x.kind)) return <Button size="xs" variant="primary" onClick={() => draft(x)}>Draft letter</Button>
    if (x.kind === 'send') return <Button size="xs" variant="primary" onClick={() => setLetterId(x.row.id)}>Read &amp; send</Button>
    if (x.kind === 'sign') return <Button size="xs" variant="primary" onClick={() => setForm({ row: x.row, sign: true })}>Mark signed</Button>
    return <><Button size="xs" variant="primary" onClick={() => setForm({ row: x.row, renew: true })}>Renew</Button><Button size="xs" onClick={() => run(() => api.practice.skipRenewal(x.row.id), 'Marked: will not be renewed')}>Don’t renew</Button></>
  }
  const sel = useSelection(rows.slice(0, limit))
  const openRow = (r) => (r.letter ? () => setLetterId(r.id) : manage ? () => setForm({ row: r }) : null)
  // the client page also shows the counts, a summary and the key details of this client
  const services = entity ? db.engagements.filter((g) => g.entityId === entity.id && g.status === 'active') : []
  const nextDate = actions[0]?.date || coming?.date || null
  const items = (r) => [
    openRow(r) && { label: 'Open', icon: ExternalLink, onClick: openRow(r) },
    files && r.agreement?.docId && { label: 'View signed copy', icon: Paperclip, onClick: () => nav(`/documents?doc=${r.agreement.docId}`) },
    manage && r.agreement?.signedOn && r.agreement.end && !r.successor && { label: 'Renew', icon: RefreshCw, onClick: () => setForm({ row: r, renew: true }) },
  ].filter(Boolean)
  const main = (
    <>
      <Tile pad={false}>
        <div className="row wrap" style={{ padding: '12px 16px', gap: 10 }}>
          <b style={{ fontSize: 15 }} className="ag-title">Agreements ({rows.length})</b>
          <span className="grow" />
          {!entity && <label className="search-pill aq-search"><Search size={15} /><input aria-label="Search agreements" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); setActLimit(ACTIONS) }} placeholder="Agreement or client" /></label>}
          {manage && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>Agreement</Button>}
        </div>
        <div className="x-scroll" style={{ padding: '0 16px 12px' }}><Seg value={show} onChange={set} options={tabs.map(([k, l]) => [k, `${l} (${n(k)})`])} /></div>
        {entity && <SelectBar sel={sel} file={`agreements-${entity.id}-${today}.csv`} header={['Agreement', 'Type', 'Period', 'Start date', 'End date', 'Status']} row={(r) => [r.name, r.type, r.period, r.start, r.end || '', AGREEMENT_STATUS[r.status][0]]} />}
        {!rows.length ? <Empty icon={FileSignature} title="No agreements here">{base.length ? 'Try another tab.' : words.length ? 'Try another search.' : 'See the upcoming actions below.'}</Empty> : (
          <div className="table-wrap"><table className="table dense aq-table">
            <thead><tr>{entity && <th>{sel.head}</th>}<th>Agreement name</th><th>Type</th><th>Period</th><th>Start date</th><th>End date</th><th>Status</th>{entity && <th />}</tr></thead>
            <tbody>{rows.slice(0, limit).map((r) => { const [label, tone] = AGREEMENT_STATUS[r.status]; const doc = files && r.agreement?.docId; const open = openRow(r); return (
              <tr key={r.id}>
                {entity && <td>{sel.box(r.id, r.name)}</td>}
                <td className="small">{open ? <button type="button" className="df-name" onClick={open}>{r.name}</button> : <b>{r.name}</b>}
                  {(!entity || doc) && <div className="tiny muted">{!entity && entityName(db, r.entityId)}{!entity && doc ? ' · ' : ''}{doc && <button type="button" className="df-name aq-file" onClick={() => nav(`/documents?doc=${doc}`)}><Paperclip size={11} /> Signed copy</button>}</div>}</td>
                <td className="small">{r.type}</td>
                <td className="small">{r.period}</td>
                <td className="small nowrap">{fmtDate(r.start)}</td>
                <td className="small nowrap">{fmtDate(r.end)}{r.status === 'expiring' && <div className="tiny muted">{relDays(r.end, today)}</div>}</td>
                <td><Chip tone={tone} dot>{label}</Chip>{r.note && <div className="tiny muted">{r.note}</div>}</td>
                {entity && <td><RowMenu label={`Actions for ${r.name}`} items={items(r)} /></td>}
              </tr>
            ) })}</tbody>
          </table></div>
        )}
        {rows.length > limit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setLimit((x) => x + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>}
      </Tile>

      <Tile pad={false} className="aq-actions">
        <div style={{ padding: '12px 16px' }}><b style={{ fontSize: 15 }} className="act-title">Upcoming actions ({actions.length})</b></div>
        {!actions.length && <Empty icon={CheckCircle2} title="Nothing to do now" />}
        {actions.slice(0, actLimit).map((x) => (
          <div key={x.id} className="aq-act">
            <span className="grow small"><b>{x.title}</b><span className="tiny muted" style={{ display: 'block' }}>{entity ? '' : `${entityName(db, x.entityId)} · `}{x.detail}</span></span>
            <span className="small nowrap aq-date" style={{ color: x.late ? 'var(--bad)' : undefined }}>{fmtDate(x.date)}<span className="tiny" style={{ display: 'block' }}>{relDays(x.date, today)}</span></span>
            <span className="row aq-btns">{buttons(x)}</span>
          </div>
        ))}
        {actions.length > actLimit && <div style={{ padding: '10px 16px' }}><Button size="sm" onClick={() => setActLimit((v) => v + PAGE)}>Show {Math.min(PAGE, actions.length - actLimit)} more</Button></div>}
        {coming && <div className="small muted aq-next">Next after these: {coming.count} agreement{coming.count === 1 ? '' : 's'} end{coming.count === 1 ? 's' : ''} on {fmtDate(coming.date)}. Renewal starts showing here {RENEW_DAYS} days before.</div>}
      </Tile>
    </>
  )
  return (
    <div className={entity ? 'cl-col' : 'col gap-l'}>
      {!entity ? main : <>
        <Boxes n={5}>
          <CountBox icon={FileText} label="Total agreements" value={n('all')} on={show === 'all'} onClick={() => set('all')} />
          <CountBox icon={CheckCircle2} label="Active" value={n('active')} on={show === 'active'} onClick={() => set('active')} />
          <CountBox icon={Clock} label={`Expiring (${RENEW_DAYS} days)`} value={n('expiring')} tone={n('expiring') ? 'warn' : undefined} on={show === 'expiring'} onClick={() => set('expiring')} />
          <InfoBox icon={CalendarDays} label="Next action date" value={nextDate ? fmtDate(nextDate) : '—'} />
          <InfoBox icon={AlertTriangle} label="Action required" value={actions.length} tone={actions.length ? 'bad' : undefined} />
        </Boxes>
        <div className="cl-split">
          <div className="cl-col">{main}</div>
          <div className="cl-col">
            <Panel title="Agreement summary"><Donut center={n('all')} label="total" parts={[{ label: 'Active', value: n('active'), tone: 'ok' }, { label: 'Expiring', value: n('expiring'), tone: 'warn' }, { label: 'Expired', value: n('expired'), tone: 'bad' }, { label: 'Other', value: n('all') - n('active') - n('expiring') - n('expired'), tone: 'neutral' }]} /></Panel>
            <Panel title="Key details"><KeyLines lines={[
              [Handshake, 'Period', fyOf(today).label],
              [IndianRupee, 'Annual fee', inr(services.reduce((s, g) => s + annualFee(g), 0))],
              [RefreshCw, 'Billing terms', [...new Set(services.map((g) => g.billingTerms).filter(Boolean))].join(', ') || '—'],
              [CalendarDays, 'Next action', nextDate ? fmtDate(nextDate) : '—'],
            ]} /></Panel>
          </div>
        </div>
      </>}

      {form && <AgreementForm key={form.renew ? 'renew' : 'form'} entity={entity} entities={entities} {...form} onClose={() => setForm(null)} onSaved={() => setForm(null)} onRenew={() => setForm({ row: form.row, renew: true })} onLetter={(id) => { setForm(null); setLetterId(id) }} />}
      {letter && <LetterView letter={letter} manage={manage} onOpen={setLetterId} onClose={() => setLetterId(null)} />}
    </div>
  )
}

export default function Agreements() {
  const { user } = useSession()
  if (!can(user, 'clients.view')) return <Empty title="Not available for your role" />
  return <><PageHeader title="Agreements" subtitle="Engagement letters, retainers and other client agreements, and what to do next." /><AgreementList /></>
}
