import { useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Home, Upload, CheckCircle2, CreditCard, MessageSquare, Camera, FileUp, ShieldCheck, Smartphone, Lock, Send, LogOut, QrCode, Clock } from 'lucide-react'
import { useDb, api, useToast } from '../../store/hooks.js'
import { bindActor } from '../../store/api/index.js'
import { Button, Chip, Field, Modal, Empty } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import { progressOf, TASK_STATUS } from '../../domain/tasks.js'
import { invoiceBalance, extraAmount } from '../../domain/billing.js'
import { gstSummary } from '../../domain/ledger.js'
import { REQ_STATUS } from '../../domain/documents.js'
import { sha256Hex } from '../../lib/csv.js'
import { inr, inrP, firstName } from '../../lib/format.js'
import { fmtShort, timeAgo, monthEnd } from '../../lib/dates.js'
import { QUERY_CATEGORIES, queryNo } from '../../domain/queries.js'

const KEY = 'caos.portal'
const readSess = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) } catch { return null } }

function OtpInput({ value, onChange, onDone }) {
  const refs = useRef([])
  const digits = value.padEnd(6, ' ').slice(0, 6).split('')
  return <div className="otp">{digits.map((d, i) => <input key={i} ref={(el) => (refs.current[i] = el)} inputMode="numeric" maxLength={1} aria-label={`Digit ${i + 1}`} value={d.trim()} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(-1); const arr = value.padEnd(6, ' ').split(''); arr[i] = v || ' '; const next = arr.join('').replace(/\s+$/, ''); onChange(next); if (v && i < 5) refs.current[i + 1]?.focus(); if (next.replace(/\s/g, '').length === 6) onDone?.(next) }} onKeyDown={(e) => { if (e.key === 'Backspace' && !d.trim() && i > 0) refs.current[i - 1]?.focus() }} onPaste={(e) => { const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6); if (t) { e.preventDefault(); onChange(t); if (t.length === 6) onDone?.(t) } }} />)}</div>
}

const needsClient = (q) => q.fromFirm && q.status === 'answered' // we asked, and they have not answered yet
function ClientQuery({ q, capi }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const send = () => { try { capi.practice.replyQuery(q.id, { text }); setText(''); toast('Reply sent', 'ok') } catch (e) { toast(e.message, 'bad') } }
  const [label, tone] = needsClient(q) ? ['Needs your reply', 'warn'] : q.status === 'closed' ? ['Resolved', 'ok'] : q.status === 'answered' ? ['Answered', 'info'] : ['With your CA', 'neutral']
  return (
    <div className="col gap-s" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
      <div className="row sb small"><span className="grow"><b>{q.subject}</b><span className="tiny muted" style={{ display: 'block' }}>{queryNo(q)} · {q.category || 'Other'}{q.fromFirm ? ' · asked by your CA' : ''}</span></span><Chip tone={tone}>{label}</Chip></div>
      {q.body && <div className="small">{q.body}</div>}
      {q.replies.filter((r) => !r.internal).map((r, i) => <div key={i} className="small"><b>{r.client ? 'You' : 'Your CA'}:</b> {r.text}</div>)}
      {q.status === 'answered' && <div className="row"><input className="input" aria-label={`Reply to ${q.subject}`} placeholder="Type your reply…" value={text} onChange={(e) => setText(e.target.value)} /><Button disabled={!text.trim()} onClick={send}>Reply</Button></div>}
    </div>
  )
}

function QueryBox({ entity, capi, queries }) {
  const toast = useToast()
  const blank = { subject: '', body: '', category: 'Other' }
  const [q, setQ] = useState(blank); const [all, setAll] = useState(false)
  const list = [...queries].sort((a, b) => needsClient(b) - needsClient(a))
  const least = Math.max(5, list.filter(needsClient).length) // every question waiting for the client is always shown
  const send = () => { try { capi.practice.raiseQuery(entity.id, { subject: q.subject, body: q.body, category: q.category }); setQ(blank); toast('Question sent. We will reply soon', 'ok') } catch (e) { toast(e.message, 'bad') } }
  return (
    <>
      {list.length > 0 && <div className="tile"><div className="tile-b col gap-s"><b>Your questions</b>
        {(all ? list : list.slice(0, least)).map((x) => <ClientQuery key={x.id} q={x} capi={capi} />)}
        {!all && list.length > least && <Button size="sm" onClick={() => setAll(true)}>Show all {list.length}</Button>}
      </div></div>}
      <div className="tile"><div className="tile-b col gap-s"><b>Ask a question</b><div className="tiny faint">You will see the reply here.</div>
        <select className="select" aria-label="Topic" value={q.category} onChange={(e) => setQ({ ...q, category: e.target.value })}>{QUERY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        <input className="input" placeholder="Subject" value={q.subject} onChange={(e) => setQ({ ...q, subject: e.target.value })} />
        <textarea className="textarea" rows={2} placeholder="Details (optional)" value={q.body} onChange={(e) => setQ({ ...q, body: e.target.value })} />
        <Button variant="primary" disabled={!q.subject.trim()} onClick={send}>Send question</Button>
      </div></div>
    </>
  )
}

function SignIn({ token, onIn }) {
  const toast = useToast()
  const [code, setCode] = useState(''); const [sent, setSent] = useState(null); const [err, setErr] = useState('')
  let info = null; let fail = null
  try { info = api.portal.openLink(token) } catch (e) { fail = e.message }
  if (fail) return <div className="portal"><div className="portal-body" style={{ paddingTop: 60 }}><Empty icon={Lock} title={fail}>Ask your CA to send a fresh link.</Empty></div></div>
  const verify = (c) => { try { const uid = api.portal.verifyOtp(token, c || code); sessionStorage.setItem(KEY, JSON.stringify({ token, userId: uid })); onIn() } catch (e) { setErr(e.message) } }
  return (
    <div className="portal">
      <div className="portal-body" style={{ paddingTop: 48, alignItems: 'center', textAlign: 'center' }}>
        <ShieldCheck size={44} style={{ color: 'var(--accent)' }} />
        <h2 style={{ fontSize: 22 }}>Secure link for {info.entityName}</h2>
        <p className="muted">Hi {firstName(info.userName)} — no password needed. We’ll text a one-time code to {info.phone}.</p>
        {!sent ? <Button variant="primary" icon={Smartphone} onClick={() => { const c = api.portal.sendOtp(token); setSent(c); toast(`Demo SMS: your code is ${c}`, 'info') }}>Send code</Button> : (
          <>
            <div className="chip t-info">Demo: SMS delivered — code {sent}</div>
            <OtpInput value={code} onChange={setCode} onDone={verify} />
            {err && <Chip tone="bad">{err}</Chip>}
            <Button variant="primary" onClick={() => verify()} disabled={code.length !== 6}>Verify & continue</Button>
            <button className="btn ghost sm" onClick={() => { const c = api.portal.sendOtp(token); setSent(c); setCode('') }}>Resend code</button>
          </>
        )}
        <p className="tiny faint" style={{ marginTop: 'auto' }}>Link valid for 30 days · codes expire in 5 minutes · 5 attempts max</p>
      </div>
    </div>
  )
}

function UploadCard({ rq, capi, entityId }) {
  const toast = useToast(); const cam = useRef(null); const file = useRef(null)
  const [busy, setBusy] = useState(false)
  const send = async (f) => {
    if (!f) return
    setBusy(true)
    try {
      const sha = await sha256Hex(await f.arrayBuffer())
      const r = capi.docs.upload({ entityId, requestId: rq?.id || null, file: { name: f.name, size: f.size, type: f.type, sha256: sha }, title: rq ? undefined : f.name })
      toast('Uploaded — running security scan…', 'info')
      setTimeout(() => { try { const v = api.docs.finishScan(r.docId, r.version); toast(v === 'clean' ? 'Scan clean — your CA has been notified' : 'File blocked by the security scan — please upload a clean copy', v === 'clean' ? 'ok' : 'bad') } catch (e) { toast(e.message, 'bad') } setBusy(false) }, 1300)
    } catch (e) { toast(e.message, 'bad'); setBusy(false) }
  }
  return (
    <div className="tile"><div className="tile-b col gap-s">
      <div className="row sb"><b>{rq ? rq.title : 'Other document'}</b>{rq && <Chip tone={REQ_STATUS[rq.status].tone} dot>{REQ_STATUS[rq.status].label}</Chip>}</div>
      {rq?.rejectionReason && rq.status === 'rejected' && <div className="small" style={{ color: 'var(--risk)' }}>{rq.rejectionReason}</div>}
      {rq?.dueDate && <div className="tiny faint">Needed by {fmtShort(rq.dueDate)}</div>}
      {(!rq || ['requested', 'rejected'].includes(rq.status)) && (
        <div className="row">
          <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => send(e.target.files?.[0])} />
          <input ref={file} type="file" hidden onChange={(e) => send(e.target.files?.[0])} />
          <Button variant="primary" icon={Camera} disabled={busy} onClick={() => cam.current.click()}>Snap photo</Button>
          <Button icon={FileUp} disabled={busy} onClick={() => file.current.click()}>Choose file</Button>
        </div>
      )}
      {busy && <div className="tiny muted">Uploading & scanning…</div>}
    </div></div>
  )
}

export default function Portal() {
  const loc = useLocation(); const nav = useNavigate(); const toast = useToast()
  const { db } = useDb()
  const [, force] = useState(0)
  const [tab, setTab] = useState('home')
  const [pay, setPay] = useState(null); const [approve, setApprove] = useState(null); const [msg, setMsg] = useState('')
  const token = loc.pathname.match(/\/portal\/m\/([^/]+)/)?.[1]
  const sess = readSess()
  const userId = sess && (!token || sess.token === token) ? sess.userId : null
  const user = db.users.find((u) => u.id === userId)
  const capi = useMemo(() => (userId ? bindActor(api, userId) : null), [userId])
  if (!token && !user) return (
    <div className="portal"><div className="portal-body" style={{ paddingTop: 60 }}>
      <Empty icon={Lock} title="Open the secure link your CA sent you">Client portal access is by magic link + OTP only.</Empty>
      <div className="col gap-s">{db.portalLinks.slice(0, 3).map((l) => <button key={l.token} className="persona" onClick={() => nav(`/portal/m/${l.token}`)}><Smartphone size={18} /><span className="small">Demo link — {db.entities.find((e) => e.id === l.entityId)?.tradeName}</span></button>)}</div>
    </div></div>
  )
  if (!user) return <SignIn token={token} onIn={() => force((x) => x + 1)} />
  const entity = db.entities.find((e) => e.id === user.entityId)
  const reqs = db.docRequests.filter((r) => r.entityId === entity.id && r.status !== 'expired')
  const open = reqs.filter((r) => ['requested', 'rejected'].includes(r.status))
  const tasks = db.tasks.filter((t) => t.entityId === entity.id)
  const approvals = tasks.filter((t) => t.clientApproval === 'pending')
  const extras = db.extraWork.filter((x) => x.entityId === entity.id && x.status === 'client_approval')
  const invoices = db.invoices.filter((v) => v.entityId === entity.id && v.status === 'sent')
  const due = invoices.filter((v) => invoiceBalance(v) > 0.5)
  const msgs = db.communications.filter((m) => m.entityId === entity.id && (m.channel === 'portal' || m.channel === 'whatsapp' || m.channel === 'email')).sort((a, b) => a.at - b.at).slice(-30)
  const active = tasks.filter((t) => !['archived'].includes(t.status) && (t.status !== 'filed' || Date.now() - (t.filedAt || 0) < 20 * 86400000)).slice(0, 8)
  const files = db.documents.filter((d) => d.entityId === entity.id && d.versions.at(-1).scan === 'clean').sort((a, b) => b.versions.at(-1).at - a.versions.at(-1).at).slice(0, 6)
  const logout = () => { sessionStorage.removeItem(KEY); force((x) => x + 1); nav('/portal') }
  const summaryFor = (t) => { const ob = db.obligations.find((o) => o.id === t.obligationId); const k = ob?.period?.key; if (!db.books.settings[entity.id] || !/^\d{4}-\d{2}$/.test(k || '')) return null; return gstSummary(db.books, entity.id, { from: `${k}-01`, to: monthEnd(`${k}-01`) }) }
  const letters = (db.engagementLetters || []).filter((l) => l.entityId === entity.id && l.status === 'sent')
  const myQueries = (db.queries || []).filter((q) => q.entityId === entity.id).sort((a, b) => b.createdAt - a.createdAt)
  const NAV = [['home', 'Home', Home], ['upload', 'Upload', Upload, open.length], ['approve', 'Approve', CheckCircle2, approvals.length + extras.length + letters.length], ['pay', 'Pay', CreditCard, due.length], ['messages', 'Messages', MessageSquare, myQueries.filter(needsClient).length]]
  return (
    <div className="portal">
      <div className="portal-top"><span className="logo">{db.firm.initials}</span><div className="grow"><b className="small">{entity.tradeName}</b><div className="tiny faint">{db.firm.name}</div></div><button className="icon-btn" onClick={logout} aria-label="Sign out"><LogOut size={16} /></button></div>
      <div className="portal-body">
        {tab === 'home' && (
          <>
            <h2 style={{ fontSize: 20 }}>Hello {firstName(user.name)} 👋</h2>
            <div className="grid g3" style={{ gap: 8 }}>
              <button className="kpi" onClick={() => setTab('upload')}><span className="v">{open.length}</span><span className="l">Documents needed</span></button>
              <button className="kpi" onClick={() => setTab('approve')}><span className="v">{approvals.length + extras.length}</span><span className="l">To approve</span></button>
              <button className="kpi" onClick={() => setTab('pay')}><span className="v">{due.length}</span><span className="l">Invoices due</span></button>
            </div>
            <div className="tile"><div className="tile-b"><b className="small">Your work in progress</b>
              {active.map((t) => <div key={t.id} className="row" style={{ padding: '8px 0' }}><Ring value={progressOf(t)} size={34} stroke={4} tone={t.status === 'filed' ? 'ok' : t.status === 'waiting_client' ? 'warn' : 'accent'} /><div className="grow"><div className="small bold">{t.title}</div><div className="tiny muted">{t.status === 'waiting_client' ? 'Waiting for your documents' : t.clientApproval === 'pending' ? 'Waiting for your approval' : t.status === 'filed' ? `Filed · ${t.evidenceLabel} ${t.ackRef}` : TASK_STATUS[t.status].label}</div></div></div>)}
            </div></div>
            <div className="tile"><div className="tile-b"><b className="small">Recent files</b>{files.map((d) => <div key={d.id} className="row sb small" style={{ padding: '6px 0' }}><span className="ellipsis">{d.title}</span><span className="tiny faint">{timeAgo(d.versions.at(-1).at)}</span></div>)}</div></div>
          </>
        )}
        {tab === 'upload' && (
          <>
            <h2 style={{ fontSize: 20 }}>Documents</h2>
            {open.map((r) => <UploadCard key={r.id} rq={r} capi={capi} entityId={entity.id} />)}
            {!open.length && <Empty icon={CheckCircle2} title="Nothing pending — thank you!" />}
            {reqs.filter((r) => ['uploaded', 'accepted'].includes(r.status)).map((r) => <div key={r.id} className="row sb small" style={{ padding: '4px 4px' }}><span>{r.title}</span><Chip tone={REQ_STATUS[r.status].tone} dot>{REQ_STATUS[r.status].label}</Chip></div>)}
            <UploadCard rq={null} capi={capi} entityId={entity.id} />
          </>
        )}
        {tab === 'approve' && (
          <>
            <h2 style={{ fontSize: 20 }}>Approvals</h2>
            {approvals.map((t) => { const s = summaryFor(t); return (
              <div key={t.id} className="tile"><div className="tile-b col gap-s"><b>{t.title}</b><div className="small muted">Reviewed and approved by your CA. Please confirm before filing.</div>
                {s && <div className="small"><div className="row sb"><span>Output tax + RCM</span><b>{inrP(s.totalOut)}</b></div><div className="row sb"><span>Input tax credit</span><b>{inrP(s.totalIn)}</b></div><div className="row sb"><span>Tax payable (cash)</span><b>{inrP(s.netPayable)}</b></div></div>}
                <div className="row"><Button variant="primary" icon={ShieldCheck} onClick={() => { const c = api.portal.sendOtp(sess.token, `approve:${t.id}`); toast(`Demo SMS: approval code ${c}`, 'info'); setApprove({ t, code: '', sent: c }) }}>Approve with OTP</Button><Button onClick={() => { try { capi.portal.approveFiling(t.id, { approved: false }); toast('Sent back to your CA', 'info') } catch (e) { toast(e.message, 'bad') } }}>Ask for changes</Button></div>
              </div></div>) })}
            {extras.map((x) => (
              <div key={x.id} className="tile"><div className="tile-b col gap-s"><b>Additional work</b><div className="small">{x.description}</div><div className="small muted">{x.hours} h · {inr(extraAmount(x))} + GST</div>
                <div className="row"><Button variant="primary" onClick={() => { try { capi.billing.recordClientApprovalExtra(x.id, { approved: true }); toast('Approved — thank you', 'ok') } catch (e) { toast(e.message, 'bad') } }}>Approve fee</Button><Button onClick={() => { try { capi.billing.recordClientApprovalExtra(x.id, { approved: false }); toast('Declined', 'info') } catch (e) { toast(e.message, 'bad') } }}>Decline</Button></div></div></div>
            ))}
            {letters.map((l) => (
              <div key={l.id} className="tile"><div className="tile-b col gap-s"><b>Engagement letter — {l.fy}</b><div className="small muted">Scope and fees for the year · estimated {inr(l.total)} + GST</div>
                <details><summary className="small link">Read the letter</summary>{l.sections.map(([h, b]) => <div key={h} className="small mt-s"><b>{h}</b><div className="muted">{b}</div></div>)}</details>
                <div className="row"><Button variant="primary" icon={ShieldCheck} onClick={() => { const c = api.portal.sendOtp(sess.token, `letter:${l.id}`); toast(`Demo SMS: acceptance code ${c}`, 'info'); setApprove({ t: { title: `Engagement letter ${l.fy}` }, letter: l, code: '', sent: c }) }}>Accept with OTP</Button><Button onClick={() => { try { capi.portal.acceptLetter(l.id, { accept: false }); toast('Declined — your CA will contact you', 'info') } catch (e) { toast(e.message, 'bad') } }}>Decline</Button></div>
              </div></div>))}
            {!approvals.length && !extras.length && !letters.length && <Empty icon={CheckCircle2} title="Nothing to approve" />}
          </>
        )}
        {tab === 'pay' && (
          <>
            <h2 style={{ fontSize: 20 }}>Invoices</h2>
            {invoices.map((v) => { const bal = invoiceBalance(v); return (
              <div key={v.id} className="tile"><div className="tile-b"><div className="row sb"><b className="small">{v.number}</b>{bal > 0.5 ? <Chip tone={v.dueDate < new Date().toISOString().slice(0, 10) ? 'bad' : 'warn'} dot>Due {fmtShort(v.dueDate)}</Chip> : <Chip tone="ok" dot>Paid</Chip>}</div><div className="small muted">{v.lines[0]?.desc}{v.lines.length > 1 ? ` +${v.lines.length - 1}` : ''}</div>
                <div className="row sb mt-s"><b>{inr(v.total, { dec: 2 })}</b>{bal > 0.5 && <Button variant="primary" icon={CreditCard} onClick={() => setPay({ v, tds: false })}>Pay {inr(bal)}</Button>}</div></div></div>) })}
            {!invoices.length && <Empty title="No invoices" />}
          </>
        )}
        {tab === 'messages' && (
          <>
            <h2 style={{ fontSize: 20 }}>Messages</h2>
            <div className="thread" style={{ maxHeight: 'none' }}>{msgs.map((m) => <div key={m.id} className={`bubble ${m.direction === 'in' ? 'out' : 'in'}`}><div className="tiny faint">{m.direction === 'in' ? 'You' : db.firm.shortName} · {timeAgo(m.at)}</div>{m.body}</div>)}</div>
            <div className="row"><input className="input" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message your CA…" /><Button variant="primary" icon={Send} disabled={!msg.trim()} onClick={() => { try { capi.portal.message(msg); setMsg('') } catch (e) { toast(e.message, 'bad') } }} /></div>
            <p className="tiny faint">Messages are private to {entity.tradeName} and your CA team.</p>
            <QueryBox entity={entity} capi={capi} queries={myQueries} />
          </>
        )}
      </div>
      <nav className="portal-nav">{NAV.map(([k, l, I, n]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><span style={{ position: 'relative' }}><I size={20} />{n ? <span className="badge-dot" style={{ top: -6, right: -10 }}>{n}</span> : null}</span>{l}</button>)}</nav>
      {approve && (
        <Modal title="Approve with OTP" center onClose={() => setApprove(null)}>
          <p className="small mb">{approve.t.title} — enter the 6-digit code sent to your phone.</p>
          <div className="chip t-info mb">Demo SMS: {approve.sent}</div>
          <OtpInput value={approve.code} onChange={(c) => setApprove({ ...approve, code: c })} onDone={(c) => { try { if (approve.letter) { capi.portal.acceptLetter(approve.letter.id, { token: sess.token, code: c }); toast('Engagement letter accepted — thank you', 'ok') } else { capi.portal.approveFiling(approve.t.id, { approved: true, token: sess.token, code: c }); toast('Approved — your CA will file now', 'ok') } setApprove(null) } catch (e) { toast(e.message, 'bad') } }} />
        </Modal>
      )}
      {pay && <PayModal pay={pay} setPay={setPay} capi={capi} entity={entity} />}
    </div>
  )
}
function PayModal({ pay, setPay, capi, entity }) {
  const toast = useToast()
  const [stage, setStage] = useState('choose')
  const bal = invoiceBalance(pay.v)
  const tds = pay.tds ? Math.round(pay.v.taxable * 0.1 * 100) / 100 : 0
  const amount = Math.round((bal - tds) * 100) / 100
  const go = () => { setStage('processing'); setTimeout(() => { try { capi.billing.recordPayment(pay.v.id, { amount, tds, mode: 'UPI', ref: `UPI${Date.now().toString().slice(-10)}` }); setStage('done') } catch (e) { toast(e.message, 'bad'); setStage('choose') } }, 1500) }
  return (
    <Modal title={`Pay ${pay.v.number}`} center onClose={() => setPay(null)}>
      {stage === 'choose' && <div className="col">
        <div className="row sb"><span>Balance due</span><b>{inr(bal, { dec: 2 })}</b></div>
        {entity.tan && <label className="row small"><input type="checkbox" checked={pay.tds} onChange={(e) => setPay({ ...pay, tds: e.target.checked })} />We deduct TDS u/s 194J (10% of fee: {inr(Math.round(pay.v.taxable * 0.1))})</label>}
        <div className="row sb"><span>You pay now</span><b style={{ fontSize: 20 }}>{inr(amount, { dec: 2 })}</b></div>
        <div className="center" style={{ padding: 10 }}><QrCode size={120} style={{ opacity: 0.85 }} /><div className="tiny faint">Scan with any UPI app (demo QR)</div></div>
        <Button variant="primary" icon={Smartphone} onClick={go}>Open UPI app</Button>
        <p className="tiny faint">Demo gateway — no real money moves. In production this hands off to an approved payment gateway.</p>
      </div>}
      {stage === 'processing' && <div className="col center" style={{ alignItems: 'center', padding: 20 }}><Clock size={32} className="faint" /><b>Waiting for UPI confirmation…</b></div>}
      {stage === 'done' && <div className="col center" style={{ alignItems: 'center', padding: 20 }}><CheckCircle2 size={40} style={{ color: 'var(--ok)' }} /><b>Payment received</b><span className="small muted">{inr(amount, { dec: 2 })} · receipt sent to your email</span><Button onClick={() => setPay(null)}>Done</Button></div>}
    </Modal>
  )
}
