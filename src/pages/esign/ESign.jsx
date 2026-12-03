// E-signature: send a document from Documents to be signed through the firm's signing provider, follow who has
// signed, and get the signed copy back in Documents. The provider call is in lib/esignGateway.js.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Plus, PenLine, Plug, Send, BellRing, X, CircleCheck, Paperclip, RefreshCw, CalendarClock, FileSignature, Trash2, UserPlus } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToast, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Empty, Field, Modal, Drawer, Seg, Confirm } from '../../components/ui.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import * as E from '../../domain/esign.js'
import { gatewayFor } from '../../lib/esignGateway.js'
import { uid } from '../../lib/rng.js'
import { addDays } from '../../lib/dates.js'
import { fmtDate, fmtDateTime, isoOfMs } from '../../lib/dates.js'
import { isFormer, userName } from '../../state/selectors.js'
import '../../styles/dashboard.css'

const SHOW = { all: 'All', waiting: 'Waiting', completed: 'Signed', declined: 'Declined', closed: 'Expired or cancelled' }
const inShow = (r, k) => k === 'all' || (k === 'waiting' ? E.OPEN.includes(r.status) : k === 'closed' ? ['expired', 'cancelled'].includes(r.status) : r.status === k)

// Which provider the firm has connected, and a plain reminder of what that means.
function ProviderLine({ config, onChange }) {
  const p = E.PROVIDERS[config.provider]
  return (
    <div className="row wrap gap-s small muted">
      <Plug size={14} /> <span>Signing through <b>{p.label}</b>{p.live ? ' via your own server' : ' — simulated in this browser, no real signatures'}</span>
      {onChange && <button type="button" className="df-name" onClick={onChange}>Change</button>}
    </div>
  )
}

function Connection({ config, onClose }) {
  const api = useApi(); const run = useRun()
  const [f, setF] = useState({ ...config })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const live = E.PROVIDERS[f.provider].live
  const error = E.checkConfig({ ...f, expiryDays: Number(f.expiryDays), remindEveryDays: Number(f.remindEveryDays) })
  const save = () => { if (run(() => api.esign.saveConfig(f), 'Connection saved')) onClose() }
  return (
    <Modal title="E-signature connection" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!error} onClick={save}>Save</Button></>}>
      <div className="form-grid">
        <Field label="Provider" className="span2"><select className="select" value={f.provider} onChange={(e) => set({ provider: e.target.value })}>{Object.entries(E.PROVIDERS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}</select></Field>
        {live && <Field label="Your signing server" hint="address only" className="span2"><input className="input" inputMode="url" placeholder="https://sign.yourfirm.in/api" value={f.endpoint} onChange={(e) => set({ endpoint: e.target.value })} /></Field>}
        <Field label="Signers get (days)"><input className="input num" inputMode="numeric" value={f.expiryDays} onChange={(e) => set({ expiryDays: e.target.value })} /></Field>
        <Field label="Remind every (days)"><input className="input num" inputMode="numeric" value={f.remindEveryDays} onChange={(e) => set({ remindEveryDays: e.target.value })} /></Field>
      </div>
      <div className="small muted mt-s">
        {live
          ? <>A browser cannot keep a provider’s API key secret, so keys never go in this app. Your own server holds the key and talks to {E.PROVIDERS[f.provider].label}; this page sends it the request and reads back who has signed. The server must answer the four calls described in <span className="mono">src/lib/esignGateway.js</span>.</>
          : <>The demo sandbox records requests here and lets you simulate each signer. Nothing is emailed and no signature is legally valid. Pick a provider when your server is ready.</>}
      </div>
      {live && error ? <div className="small mt-s" style={{ color: 'var(--bad)' }}>{error}</div> : null}
    </Modal>
  )
}

function NewRequest({ config, entities, onClose, onSent }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const toast = useToast()
  const [f, setF] = useState({ entityId: '', docId: '', agreementId: '', title: '', method: E.SIGN_METHODS[0], ordered: false, message: '', expiresOn: addDays(today, config.expiryDays) })
  const [signers, setSigners] = useState([]); const [busy, setBusy] = useState(false)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const entity = db.entities.find((e) => e.id === f.entityId)
  const docs = f.entityId ? E.signable(db, f.entityId, today) : []
  const agreements = f.entityId ? (db.agreements || []).filter((a) => a.entityId === f.entityId && !a.signedOn) : []
  const contacts = (entity?.contacts || []).filter((c) => c.email && !signers.some((s) => s.email.toLowerCase() === c.email.toLowerCase()))
  const pick = (entityId) => {
    const c = db.entities.find((e) => e.id === entityId)?.contacts?.find((x) => x.primary && x.email) || null
    setF((x) => ({ ...x, entityId, docId: '', agreementId: '' }))
    setSigners(c ? [{ id: uid('sg'), name: c.name, email: c.email, phone: c.phone || '', role: 'Client' }] : [])
  }
  const setSigner = (id, patch) => setSigners((l) => l.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const error = E.checkRequest({ ...f, signers }, today)
  const send = async () => {
    setBusy(true)
    try {
      const doc = docs.find((d) => d.id === f.docId); const v = doc.versions.at(-1)
      const provider = await gatewayFor(config).create({ title: f.title.trim(), method: f.method, ordered: f.ordered, message: f.message.trim(), expiresOn: f.expiresOn, document: { id: doc.id, title: doc.title, fileName: v.fileName, version: v.v, sha256: v.sha256 }, signers: signers.map((s, i) => ({ id: s.id, name: s.name.trim(), email: s.email.trim(), phone: s.phone, order: i + 1 })) })
      const id = run(() => api.esign.create({ ...f, agreementId: f.agreementId || null, signers, provider }), 'Sent for signature')
      if (id) onSent(id)
    } catch (e) { toast(e.message || 'Could not send the request', 'bad') }
    setBusy(false)
  }
  return (
    <Modal title="Send for signature" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Send} disabled={!!error || busy} title={error} onClick={send}>{busy ? 'Sending…' : 'Send'}</Button></>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => pick(e.target.value)}><option value="">Choose…</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Document" hint="from Documents"><select className="select" disabled={!f.entityId} value={f.docId} onChange={(e) => { const d = docs.find((x) => x.id === e.target.value); set({ docId: e.target.value, title: f.title || d?.title || '' }) }}><option value="">{f.entityId && !docs.length ? 'No document ready to sign' : 'Choose…'}</option>{docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
        <Field label="Title" className="span2"><input className="input" value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        {agreements.length > 0 && <Field label="Agreement" hint="marked signed when everyone signs" className="span2"><select className="select" value={f.agreementId} onChange={(e) => set({ agreementId: e.target.value })}><option value="">Not linked</option>{agreements.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
        <Field label="How they sign"><select className="select" value={f.method} onChange={(e) => set({ method: e.target.value })}>{E.SIGN_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Sign by"><input type="date" className="input" min={addDays(today, 1)} max={addDays(today, E.MAX_EXPIRY_DAYS)} value={f.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} /></Field>
      </div>
      <div className="col gap-s mt">
        <div className="row sb"><b className="small">Who signs</b>
          <span className="row gap-s">{contacts.slice(0, 3).map((c) => <Button key={c.id} size="xs" icon={UserPlus} onClick={() => setSigners((l) => [...l, { id: uid('sg'), name: c.name, email: c.email, phone: c.phone || '', role: 'Client' }])}>{c.name.split(' ')[0]}</Button>)}
            <Button size="xs" icon={Plus} disabled={signers.length >= E.MAX_SIGNERS} onClick={() => setSigners((l) => [...l, { id: uid('sg'), name: '', email: '', phone: '', role: 'Other' }])}>Someone else</Button></span></div>
        {!signers.length && <div className="small muted">Choose a client to start from their main contact.</div>}
        {signers.map((s, i) => (
          <div key={s.id} className="row gap-s">
            {f.ordered && <span className="tiny muted" style={{ width: 14 }}>{i + 1}</span>}
            <input className="input" aria-label={`Signer ${i + 1} name`} placeholder="Name" value={s.name} onChange={(e) => setSigner(s.id, { name: e.target.value })} />
            <input className="input" aria-label={`Signer ${i + 1} email`} placeholder="Email" inputMode="email" value={s.email} onChange={(e) => setSigner(s.id, { email: e.target.value })} />
            <button type="button" className="btn ghost xs" aria-label={`Remove signer ${i + 1}`} onClick={() => setSigners((l) => l.filter((x) => x.id !== s.id))}><Trash2 size={14} /></button>
          </div>
        ))}
        {signers.length > 1 && <label className="row gap-s small"><input type="checkbox" checked={f.ordered} onChange={(e) => set({ ordered: e.target.checked })} /> They sign one after another, in this order</label>}
      </div>
      <Field label="Message to signers" hint="optional"><textarea className="textarea" rows={2} maxLength={500} value={f.message} onChange={(e) => set({ message: e.target.value })} /></Field>
      {config.provider === 'sandbox' && <div className="tiny muted mt-s">Demo sandbox: nothing is emailed. You can simulate each signer on the next screen.</div>}
    </Modal>
  )
}

// One request: who has signed, the actions that fit its state, and what happened.
function Detail({ row, config, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const api = useApi(); const run = useRun(); const toast = useToast(); const nav = useNavigate()
  const [mode, setMode] = useState(null); const [busy, setBusy] = useState(false)
  const r = row.r; const [label, tone] = E.REQUEST_STATUS[row.status]; const open = E.OPEN.includes(row.status)
  const gate = gatewayFor(config); const turn = new Set(E.waitingOn(r).map((s) => s.id))
  const doc = db.documents.find((d) => d.id === r.docId); const agreement = r.agreementId && db.agreements?.find((a) => a.id === r.agreementId)
  const guard = async (fn) => { setBusy(true); try { await fn() } catch (e) { toast(e.message || 'The signing provider did not answer', 'bad') } setBusy(false) }
  const remind = (s) => guard(async () => { await gate.remind(r.providerRef, s.id); run(() => api.esign.remind(r.id, s.id), `Reminder sent to ${s.name}`) })
  const refresh = () => guard(async () => { const got = await gate.status(r.providerRef); if (got.signers.length || got.signedFile) run(() => api.esign.applyUpdate(r.id, got), 'Updated from the provider'); else toast('Nothing new from the provider', 'info') })
  const simulate = (s, status) => run(() => api.esign.applyUpdate(r.id, { signers: [{ id: s.id, status, ...(status === 'declined' ? { reason: 'Declined in the demo sandbox' } : {}) }] }), status === 'signed' ? `${s.name} signed (simulated)` : `${s.name} declined (simulated)`)
  const cancel = (reason) => guard(async () => { await gate.cancel(r.providerRef, reason); if (run(() => api.esign.cancel(r.id, reason), 'Request cancelled')) setMode(null) })
  const extend = (date) => { if (run(() => api.esign.extend(r.id, date), 'Deadline moved')) setMode(null) }
  const [date, setDate] = useState(addDays(r.expiresOn > today ? r.expiresOn : today, 7))
  return (
    <Drawer title={r.title} subtitle={`${row.client} · sent ${fmtDate(isoOfMs(r.sentAt))} by ${userName(db, r.by)}`} onClose={onClose}
      footer={open || row.status === 'expired' ? <>
        {open && !mode && <Button variant="danger" onClick={() => setMode('cancel')}>Cancel request</Button>}
        {!mode && <Button icon={CalendarClock} onClick={() => setMode('extend')}>Extend deadline</Button>}
        {open && config.provider !== 'sandbox' && <Button icon={RefreshCw} disabled={busy} onClick={refresh}>Check status</Button>}
      </> : null}>
      <div className="col">
        <div className="row gap-s wrap"><Chip tone={tone} dot>{label}</Chip>{row.late && <Chip tone="warn">Ends {row.daysLeft <= 0 ? 'today' : `in ${row.daysLeft} day${row.daysLeft === 1 ? '' : 's'}`}</Chip>}<span className="tiny muted">{r.method} · sign by {fmtDate(r.expiresOn)} · {E.PROVIDERS[r.provider]?.label}</span></div>
        {r.message && <div className="cl-bubble small">{r.message}</div>}
        <div>
          <b className="small">Signers ({row.signed} of {row.total} signed){r.ordered ? ' · in order' : ''}</b>
          <div className="col gap-s mt-s">
            {r.signers.map((s) => { const [sl, st] = E.SIGNER_STATUS[s.status]; const can_ = open && turn.has(s.id); const reminded = s.reminders.includes(today); return (
              <div key={s.id} className="list-item top" style={{ flexWrap: 'wrap' }}>
                <div className="grow small" style={{ minWidth: 160 }}><b>{s.name}</b> <span className="tiny muted">{s.role}</span><div className="tiny muted">{s.email}</div>
                  {s.at && <div className="tiny faint">{fmtDateTime(s.at)}{s.reason ? ` — ${s.reason}` : ''}</div>}</div>
                <Chip tone={st} dot>{sl}</Chip>
                {can_ && <span className="row gap-s wrap" style={{ flexBasis: '100%' }}>
                  <Button size="xs" icon={BellRing} disabled={busy || reminded} title={reminded ? 'Already reminded today' : ''} onClick={() => remind(s)}>Remind</Button>
                  {config.provider === 'sandbox' && <><Button size="xs" icon={CircleCheck} title="Demo only" onClick={() => simulate(s, 'signed')}>Simulate sign</Button><Button size="xs" icon={X} title="Demo only" onClick={() => simulate(s, 'declined')}>Simulate decline</Button></>}
                </span>}
              </div>) })}
          </div>
        </div>
        {mode === 'extend' && <div className="row gap-s"><input type="date" className="input" aria-label="New deadline" min={addDays(r.expiresOn, 1)} max={addDays(today, E.MAX_EXPIRY_DAYS)} value={date} onChange={(e) => setDate(e.target.value)} /><Button variant="primary" size="sm" onClick={() => extend(date)}>Move deadline</Button><Button size="sm" onClick={() => setMode(null)}>Back</Button></div>}
        <div className="row gap-s wrap">
          {doc && <Button size="sm" icon={Paperclip} onClick={() => nav(`/documents?doc=${doc.id}`)}>{row.status === 'completed' ? 'Signed copy in Documents' : 'Open document'}</Button>}
          {agreement && <Button size="sm" icon={FileSignature} onClick={() => nav('/clients?tab=agreements')}>{agreement.name}{agreement.signedOn ? ' — signed' : ''}</Button>}
        </div>
        <div><b className="small">History</b>
          <div className="col mt-s">{[...r.history].reverse().map((h, i) => <div key={i} className="tiny"><span className="faint">{fmtDateTime(h.at)}</span> · {h.by === 'provider' ? 'Provider' : userName(db, h.by)}: {h.text}</div>)}</div>
        </div>
      </div>
      {mode === 'cancel' && <Confirm title="Cancel this request?" tone="danger" confirmLabel="Cancel request" body={<span className="small">Signers will no longer be able to sign “{r.title}”. Say why, so the activity log explains it.</span>} input={{ label: 'Reason', required: true }} onClose={() => setMode(null)} onConfirm={cancel} />}
    </Drawer>
  )
}

export default function ESign() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [adding, setAdding] = useState(false); const [connecting, setConnecting] = useState(false)
  const config = db.esignConfig || E.DEFAULT_CONFIG
  const ids = useMemo(() => visibleEntityIds(db, user), [db, user])
  const all = useMemo(() => E.esignRows(db, ids, today), [db, ids, today])
  const show = SHOW[sp.get('status')] ? sp.get('status') : 'all'
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const base = all.filter((r) => !words.length || words.every((w) => `${r.r.title} ${r.client} ${r.r.signers.map((s) => s.name).join(' ')}`.toLowerCase().includes(w)))
  const rows = base.filter((r) => inShow(r, show))
  const picked = all.find((r) => r.id === sp.get('r'))
  const setParam = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v && v !== 'all') n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const entities = db.entities.filter((e) => ids.has(e.id) && !isFormer(e))
  if (!can(user, 'esign.use')) return <Empty title="Not available for your role" />
  return (
    <>
      <PageHeader title="E-Signature" subtitle="Send documents for signature and keep the signed copies with the client."
        actions={<>{can(user, 'esign.manage') && <Button icon={Plug} onClick={() => setConnecting(true)}>Connection</Button>}<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Send for signature</Button></>} />
      <div className="mb"><ProviderLine config={config} onChange={can(user, 'esign.manage') ? () => setConnecting(true) : null} /></div>
      <Tile pad={false}>
        <div className="row wrap" style={{ padding: '12px 16px', gap: 10 }}>
          <b style={{ fontSize: 15 }}>Requests ({rows.length})</b><span className="grow" />
          <label className="search-pill aq-search"><Search size={15} /><input aria-label="Search signature requests" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Document, client or signer" /></label>
        </div>
        <div className="x-scroll" style={{ padding: '0 16px 12px' }}><Seg value={show} onChange={(v) => setParam({ status: v })} options={Object.entries(SHOW).map(([k, l]) => [k, `${l} (${base.filter((r) => inShow(r, k)).length})`])} /></div>
        {!rows.length ? <Empty icon={PenLine} title="No signature requests here">{all.length ? 'Try another tab or search.' : 'Use Send for signature to start.'}</Empty> : (
          <div className="table-wrap"><table className="table dense aq-table">
            <thead><tr><th>Document</th><th>Signers</th><th>Sent</th><th>Sign by</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.map((r) => { const [label, tone] = E.REQUEST_STATUS[r.status]; return (
              <tr key={r.id}>
                <td className="small"><button type="button" className="df-name" onClick={() => setParam({ r: r.id })}>{r.r.title}</button><div className="tiny muted">{r.client}</div></td>
                <td className="small">{r.signed} of {r.total} signed<div className="tiny muted">{r.r.signers.map((s) => s.name).join(', ')}</div></td>
                <td className="small nowrap">{fmtDate(isoOfMs(r.r.sentAt))}<div className="tiny muted">{userName(db, r.r.by)}</div></td>
                <td className="small nowrap">{fmtDate(r.r.expiresOn)}</td>
                <td><span className="row wrap" style={{ gap: 4 }}><Chip tone={tone} dot>{label}</Chip>{r.late && <Chip tone="warn">Ends soon</Chip>}</span></td>
                <td><RowMenu label={`Actions for ${r.r.title}`} items={[{ label: 'Open', icon: PenLine, onClick: () => setParam({ r: r.id }) }]} /></td>
              </tr>) })}</tbody>
          </table></div>
        )}
      </Tile>
      {picked && <Detail key={picked.id} row={picked} config={config} onClose={() => setParam({ r: '' })} />}
      {adding && <NewRequest config={config} entities={entities} onClose={() => setAdding(false)} onSent={(id) => { setAdding(false); setQ(''); const n = new URLSearchParams(sp); n.delete('status'); n.set('r', id); setSp(n, { replace: true }) }} />}
      {connecting && <Connection config={config} onClose={() => setConnecting(false)} />}
    </>
  )
}
