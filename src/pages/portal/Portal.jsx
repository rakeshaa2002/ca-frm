import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  LayoutDashboard, FolderOpen, ShieldCheck, CalendarClock, Receipt, MessagesSquare,
  Upload, CheckCircle2, CreditCard, Camera, FileUp, Smartphone, Lock, Send, LogOut,
  QrCode, Clock, PanelLeftClose, PanelLeft, Menu, Sun, Moon, Building2, FileText, ArrowRight,
} from 'lucide-react'
import { useDb, api, useToast } from '../../store/hooks.js'
import { bindActor } from '../../store/api/index.js'
import { Avatar, Button, Chip, Empty, IconButton, Modal, PageHeader, Seg, Tile } from '../../components/ui.jsx'
import { Ring } from '../../components/viz.jsx'
import CaLogo from '../../components/CaLogo.jsx'
import { progressOf, TASK_STATUS } from '../../domain/tasks.js'
import { invoiceBalance, extraAmount } from '../../domain/billing.js'
import { gstSummary } from '../../domain/ledger.js'
import { REQ_STATUS } from '../../domain/documents.js'
import { sha256Hex } from '../../lib/csv.js'
import { inr, inrP, firstName, maskPan, maskGstin } from '../../lib/format.js'
import { fmtShort, fmtDate, timeAgo, monthEnd } from '../../lib/dates.js'
import { QUERY_CATEGORIES, queryNo } from '../../domain/queries.js'
import { userName } from '../../state/selectors.js'

const KEY = 'caos.portal'
const TAB_KEYS = ['home', 'upload', 'approve', 'filings', 'pay', 'messages']
const readSess = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) } catch { return null } }

function OtpInput({ value, onChange, onDone }) {
  const refs = useRef([])
  const digits = value.padEnd(6, ' ').slice(0, 6).split('')
  return (
    <div className="otp">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          inputMode="numeric"
          maxLength={1}
          aria-label={`Digit ${i + 1}`}
          value={d.trim()}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(-1)
            const arr = value.padEnd(6, ' ').split('')
            arr[i] = v || ' '
            const next = arr.join('').replace(/\s+$/, '')
            onChange(next)
            if (v && i < 5) refs.current[i + 1]?.focus()
            if (next.replace(/\s/g, '').length === 6) onDone?.(next)
          }}
          onKeyDown={(e) => { if (e.key === 'Backspace' && !d.trim() && i > 0) refs.current[i - 1]?.focus() }}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
            if (t) { e.preventDefault(); onChange(t); if (t.length === 6) onDone?.(t) }
          }}
        />
      ))}
    </div>
  )
}

function PortalAuthShell({ firm, children }) {
  return (
    <div className="login">
      <section className="login-hero">
        <div className="row">
          <span className="logo ca-badge">{firm.logo ? <img src={firm.logo} alt={firm.name} /> : <CaLogo />}</span>
          <div><b>{firm.name}</b><div className="small" style={{ opacity: 0.85 }}>{firm.tagline}</div></div>
        </div>
        <div className="col gap-l">
          <h1>Your dedicated client workspace — documents, GST approvals, invoices and your CA team in one calm place.</h1>
          <div className="col" style={{ opacity: 0.9 }}>
            <span>• Upload bank statements &amp; source records securely with automatic malware scan</span>
            <span>• Review tax summaries &amp; engagement letters and approve with a 6-digit OTP</span>
            <span>• Track live filing progress, ARN references and settle invoices via UPI</span>
            <span>• Private direct messages and structured queries with your CA team</span>
          </div>
        </div>
        <div className="small" style={{ opacity: 0.78 }}>Client Portal · Powered by {firm.poweredBy || 'Arquette Digital'}</div>
      </section>
      <section style={{ padding: '40px 32px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflowY: 'auto', minHeight: '100%' }}>
        <div style={{ width: '100%', maxWidth: 460 }} className="col gap-l">
          {children}
        </div>
      </section>
    </div>
  )
}

const needsClient = (q) => q.fromFirm && q.status === 'answered'

function ClientQuery({ q, capi }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const send = () => { try { capi.practice.replyQuery(q.id, { text }); setText(''); toast('Reply sent', 'ok') } catch (e) { toast(e.message, 'bad') } }
  const [label, tone] = needsClient(q) ? ['Needs your reply', 'warn'] : q.status === 'closed' ? ['Resolved', 'ok'] : q.status === 'answered' ? ['Answered', 'info'] : ['With your CA', 'neutral']
  return (
    <div className="col gap-s" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
      <div className="row sb small">
        <span className="grow"><b>{q.subject}</b><span className="tiny muted" style={{ display: 'block' }}>{queryNo(q)} · {q.category || 'Other'}{q.fromFirm ? ' · asked by your CA' : ''}</span></span>
        <Chip tone={tone}>{label}</Chip>
      </div>
      {q.body && <div className="small">{q.body}</div>}
      {q.replies.filter((r) => !r.internal).map((r, i) => <div key={i} className="small"><b>{r.client ? 'You' : 'Your CA'}:</b> {r.text}</div>)}
      {q.status === 'answered' && <div className="row"><input className="input" aria-label={`Reply to ${q.subject}`} placeholder="Type your reply…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && send()} /><Button disabled={!text.trim()} onClick={send}>Reply</Button></div>}
    </div>
  )
}

function QueryBox({ entity, capi, queries }) {
  const toast = useToast()
  const blank = { subject: '', body: '', category: 'Other' }
  const [q, setQ] = useState(blank); const [all, setAll] = useState(false)
  const list = [...queries].sort((a, b) => needsClient(b) - needsClient(a))
  const least = Math.max(5, list.filter(needsClient).length)
  const send = () => { try { capi.practice.raiseQuery(entity.id, { subject: q.subject, body: q.body, category: q.category }); setQ(blank); toast('Question sent. We will reply soon', 'ok') } catch (e) { toast(e.message, 'bad') } }
  return (
    <>
      <Tile title="Ask your CA team">
        <div className="col gap-s">
          <div className="tiny faint">Formal queries are tracked with ticket numbers and answered by your engagement team.</div>
          <select className="select" aria-label="Topic" value={q.category} onChange={(e) => setQ({ ...q, category: e.target.value })}>{QUERY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <input className="input" placeholder="Subject" value={q.subject} onChange={(e) => setQ({ ...q, subject: e.target.value })} />
          <textarea className="textarea" rows={2} placeholder="Details (optional)" value={q.body} onChange={(e) => setQ({ ...q, body: e.target.value })} />
          <div className="row" style={{ justifyContent: 'flex-end' }}><Button variant="primary" disabled={!q.subject.trim()} onClick={send}>Send question</Button></div>
        </div>
      </Tile>
      {list.length > 0 && (
        <Tile title={`Tracked queries (${list.length})`}>
          <div className="col gap-s">
            {(all ? list : list.slice(0, least)).map((x) => <ClientQuery key={x.id} q={x} capi={capi} />)}
            {!all && list.length > least && <Button size="sm" onClick={() => setAll(true)}>Show all {list.length}</Button>}
          </div>
        </Tile>
      )}
    </>
  )
}

function SignIn({ token, firm, onIn }) {
  const toast = useToast()
  const [code, setCode] = useState(''); const [sent, setSent] = useState(null); const [err, setErr] = useState('')
  let info = null; let fail = null
  try { info = api.portal.openLink(token) } catch (e) { fail = e.message }
  if (fail) {
    return (
      <PortalAuthShell firm={firm}>
        <Tile><Empty icon={Lock} title={fail}>Ask your CA to send a fresh link.</Empty></Tile>
      </PortalAuthShell>
    )
  }
  const verify = (c) => { try { const uid = api.portal.verifyOtp(token, c || code); sessionStorage.setItem(KEY, JSON.stringify({ token, userId: uid })); onIn() } catch (e) { setErr(e.message) } }
  return (
    <PortalAuthShell firm={firm}>
      <Tile>
        <div className="col gap-l" style={{ textAlign: 'center', alignItems: 'center', padding: '12px 4px' }}>
          <ShieldCheck size={42} style={{ color: 'var(--accent)' }} />
          <div>
            <h2 style={{ fontSize: 22, fontWeight: 650 }}>Sign in to {info.entityName}</h2>
            <p className="muted mt-s">Hi {firstName(info.userName)} — no password needed. We’ll text a one-time code to {info.phone}.</p>
          </div>
          {!sent ? (
            <Button variant="primary" icon={Smartphone} onClick={() => { const c = api.portal.sendOtp(token); setSent(c); toast(`Demo SMS: your code is ${c}`, 'info') }}>Send 6-digit code</Button>
          ) : (
            <div className="col gap-s" style={{ width: '100%', alignItems: 'center' }}>
              <div className="chip t-info">Demo SMS delivered — code {sent}</div>
              <OtpInput value={code} onChange={setCode} onDone={verify} />
              {err && <Chip tone="bad">{err}</Chip>}
              <div className="row wrap" style={{ justifyContent: 'center', marginTop: 4 }}>
                <Button variant="primary" onClick={() => verify()} disabled={code.length !== 6}>Verify &amp; continue</Button>
                <Button variant="ghost" size="sm" onClick={() => { const c = api.portal.sendOtp(token); setSent(c); setCode('') }}>Resend code</Button>
              </div>
            </div>
          )}
          <p className="tiny faint">Link valid for 30 days · codes expire in 5 minutes · 5 attempts max</p>
        </div>
      </Tile>
    </PortalAuthShell>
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
    <Tile>
      <div className="col gap-s">
        <div className="row sb"><b>{rq ? rq.title : 'Share another document'}</b>{rq && <Chip tone={REQ_STATUS[rq.status].tone} dot>{REQ_STATUS[rq.status].label}</Chip>}</div>
        {rq?.rejectionReason && rq.status === 'rejected' && <div className="small" style={{ color: 'var(--bad)' }}>{rq.rejectionReason}</div>}
        {rq?.dueDate && <div className="tiny faint">Needed by {fmtShort(rq.dueDate)}</div>}
        {(!rq || ['requested', 'rejected'].includes(rq.status)) && (
          <div className="row wrap">
            <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => send(e.target.files?.[0])} />
            <input ref={file} type="file" hidden onChange={(e) => send(e.target.files?.[0])} />
            <Button variant="primary" icon={Camera} disabled={busy} onClick={() => cam.current.click()}>Snap photo</Button>
            <Button icon={FileUp} disabled={busy} onClick={() => file.current.click()}>Choose file</Button>
          </div>
        )}
        {busy && <div className="tiny muted">Uploading &amp; running security scan…</div>}
      </div>
    </Tile>
  )
}

export default function Portal() {
  const loc = useLocation(); const nav = useNavigate(); const toast = useToast()
  const [sp, setSp] = useSearchParams()
  const { db } = useDb()
  const [, force] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [filingFilter, setFilingFilter] = useState('all')
  const [pay, setPay] = useState(null); const [approve, setApprove] = useState(null); const [msg, setMsg] = useState('')
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light')
  const threadEndRef = useRef(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('caos.theme', theme) } catch { /* ignore */ }
  }, [theme])

  const tab = TAB_KEYS.includes(sp.get('tab')) ? sp.get('tab') : 'home'
  const setTab = (next) => { setSp(next === 'home' ? {} : { tab: next }); setMobileOpen(false) }

  const token = loc.pathname.match(/\/portal\/m\/([^/]+)/)?.[1]
  const sess = readSess()
  const userId = sess && (!token || sess.token === token) ? sess.userId : null
  const user = db.users.find((u) => u.id === userId)
  const capi = useMemo(() => (userId ? bindActor(api, userId) : null), [userId])

  useEffect(() => {
    if (tab === 'messages' && threadEndRef.current) threadEndRef.current.scrollTop = threadEndRef.current.scrollHeight
  }, [tab, db.communications.length])

  if (!token && !user) {
    return (
      <PortalAuthShell firm={db.firm}>
        <div>
          <h2 style={{ fontSize: 22, fontWeight: 650 }}>Client portal sign in</h2>
          <p className="muted mt-s">Client portal access uses a private magic link and SMS OTP. Choose a demo client workspace below:</p>
        </div>
        <div className="col gap-s">
          {db.portalLinks.slice(0, 3).map((l) => {
            const ent = db.entities.find((e) => e.id === l.entityId)
            const cu = db.users.find((u) => u.id === l.userId)
            return (
              <button key={l.token} className="persona" onClick={() => nav(`/portal/m/${l.token}`)}>
                <Avatar name={ent?.tradeName || '?'} size={34} />
                <span className="grow">
                  <b className="small" style={{ display: 'block' }}>{ent?.tradeName}</b>
                  <span className="tiny muted">{cu?.name} · {ent?.type} · {ent?.city}</span>
                </span>
                <Smartphone size={16} className="faint" />
              </button>
            )
          })}
        </div>
        <div className="divider" />
        <div className="row sb small">
          <span className="faint">Are you from the firm team?</span>
          <a href="#/login" className="link">Staff portal login</a>
        </div>
      </PortalAuthShell>
    )
  }

  if (!user) return <SignIn token={token} firm={db.firm} onIn={() => force((x) => x + 1)} />

  const entity = db.entities.find((e) => e.id === user.entityId)
  const reqs = db.docRequests.filter((r) => r.entityId === entity.id && r.status !== 'expired')
  const open = reqs.filter((r) => ['requested', 'rejected'].includes(r.status))
  const fulfilledReqs = reqs.filter((r) => ['uploaded', 'accepted'].includes(r.status))
  const tasks = db.tasks.filter((t) => t.entityId === entity.id && t.status !== 'archived')
  const approvals = tasks.filter((t) => t.clientApproval === 'pending')
  const extras = db.extraWork.filter((x) => x.entityId === entity.id && x.status === 'client_approval')
  const letters = (db.engagementLetters || []).filter((l) => l.entityId === entity.id && l.status === 'sent')
  const approveCount = approvals.length + extras.length + letters.length
  const invoices = db.invoices.filter((v) => v.entityId === entity.id && v.status === 'sent')
  const due = invoices.filter((v) => invoiceBalance(v) > 0.5)
  const dueTotal = due.reduce((s, v) => s + invoiceBalance(v), 0)
  const totalBilled = invoices.reduce((s, v) => s + (v.total || 0), 0)
  const msgs = db.communications.filter((m) => m.entityId === entity.id && ['portal', 'whatsapp', 'email'].includes(m.channel)).sort((a, b) => a.at - b.at).slice(-40)
  const openWork = tasks.filter((t) => !['filed', 'completed'].includes(t.status))
  const filedCount = tasks.filter((t) => ['filed', 'completed'].includes(t.status)).length
  const active = tasks.filter((t) => t.status !== 'filed' || Date.now() - (t.filedAt || 0) < 20 * 86400000).slice(0, 8)
  const cleanFiles = db.documents.filter((d) => d.entityId === entity.id && d.versions.at(-1)?.scan === 'clean').sort((a, b) => b.versions.at(-1).at - a.versions.at(-1).at)
  const myQueries = (db.queries || []).filter((q) => q.entityId === entity.id).sort((a, b) => b.createdAt - a.createdAt)
  const pendingQueries = myQueries.filter(needsClient).length

  const logout = () => { sessionStorage.removeItem(KEY); force((x) => x + 1); nav('/portal') }
  const summaryFor = (t) => {
    const ob = db.obligations.find((o) => o.id === t.obligationId)
    const k = ob?.period?.key
    if (!db.books.settings[entity.id] || !/^\d{4}-\d{2}$/.test(k || '')) return null
    return gstSummary(db.books, entity.id, { from: `${k}-01`, to: monthEnd(`${k}-01`) })
  }
  const sendMsg = () => {
    if (!msg.trim()) return
    try { capi.portal.message(msg); setMsg('') } catch (e) { toast(e.message, 'bad') }
  }

  const NAV = [
    { key: 'home', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'upload', label: 'Documents', icon: FolderOpen, count: open.length, hot: open.length > 0 },
    { key: 'approve', label: 'Approvals', icon: ShieldCheck, count: approveCount, hot: approveCount > 0 },
    { key: 'filings', label: 'Filings & Work', icon: CalendarClock, count: openWork.length },
    { key: 'pay', label: 'Billing', icon: Receipt, count: due.length, hot: due.length > 0 },
    { key: 'messages', label: 'Messages & Queries', icon: MessagesSquare, count: pendingQueries, hot: pendingQueries > 0 },
  ]

  const filteredFilings = tasks.filter((t) => {
    if (filingFilter === 'action') return t.status === 'waiting_client' || t.clientApproval === 'pending'
    if (filingFilter === 'progress') return !['filed', 'completed'].includes(t.status)
    if (filingFilter === 'filed') return ['filed', 'completed'].includes(t.status)
    return true
  })

  const attention = [
    ...open.map((r) => ({ id: r.id, icon: FolderOpen, tone: 'warn', title: r.title, sub: r.dueDate ? `Upload needed by ${fmtShort(r.dueDate)}` : 'Document requested', go: () => setTab('upload'), cta: 'Upload' })),
    ...approvals.map((t) => ({ id: t.id, icon: ShieldCheck, tone: 'accent', title: t.title, sub: 'Ready for your OTP confirmation', go: () => setTab('approve'), cta: 'Approve' })),
    ...letters.map((l) => ({ id: l.id, icon: FileText, tone: 'accent', title: `Engagement letter — ${l.fy}`, sub: 'OTP acceptance requested', go: () => setTab('approve'), cta: 'Review' })),
    ...extras.map((x) => ({ id: x.id, icon: Receipt, tone: 'info', title: x.description, sub: `Fee estimate ${inr(extraAmount(x))}`, go: () => setTab('approve'), cta: 'Review' })),
    ...due.map((v) => ({ id: v.id, icon: CreditCard, tone: 'bad', title: `Invoice ${v.number}`, sub: `${inr(invoiceBalance(v), { dec: 2 })} balance due`, go: () => setTab('pay'), cta: 'Pay' })),
  ].slice(0, 6)

  return (
    <div className={`app ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <aside className="side">
        <div className="brand">
          <span className="logo ca-badge">{db.firm.logo ? <img src={db.firm.logo} alt={db.firm.name} /> : <CaLogo />}</span>
          <div className="grow"><b className="ellipsis">{entity.tradeName}</b><small>{db.firm.shortName || db.firm.name}</small></div>
        </div>
        <nav className="nav" aria-label="Client portal navigation">
          {NAV.map((n) => (
            <button key={n.key} type="button" className={tab === n.key ? 'active' : ''} title={n.label} onClick={() => setTab(n.key)}>
              <n.icon size={18} />
              <span>{n.label}</span>
              {n.count ? <span className={`count ${n.hot ? 'hot' : ''}`}>{n.count}</span> : null}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <div className="list-item" style={{ padding: '6px 8px' }}>
            <Avatar name={user.name} size={30} />
            <span className="grow who">
              <b className="small ellipsis" style={{ display: 'block' }}>{user.name}</b>
              <span className="tiny muted">Client · {entity.type}</span>
            </span>
          </div>
          <div className="powered">Powered by {db.firm.poweredBy || 'Arquette Digital'}</div>
        </div>
      </aside>

      <div className="main">
        <header className="top">
          <IconButton icon={Menu} label="Menu" className="mobile-only" onClick={() => setMobileOpen((o) => !o)} />
          <IconButton icon={collapsed ? PanelLeft : PanelLeftClose} label="Collapse sidebar" className="desktop-only" onClick={() => setCollapsed((c) => !c)} />
          <div className="row gap-s" style={{ minWidth: 0 }}>
            <Building2 size={15} className="faint" />
            <span className="bold small ellipsis">{entity.legalName}</span>
            {entity.pan && <span className="chip t-neutral desktop-only mono">PAN {maskPan(entity.pan)}</span>}
            {entity.gstins?.[0] && <span className="chip t-neutral desktop-only mono">GSTIN {maskGstin(entity.gstins[0].gstin)}</span>}
          </div>
          <div className="grow" />
          <span className="tiny muted desktop-only">Partner · {userName(db, entity.partnerId)}</span>
          <IconButton icon={theme === 'dark' ? Sun : Moon} label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
          <Button size="sm" variant="ghost" icon={LogOut} onClick={logout}>Sign out</Button>
        </header>

        <main className="content" onClick={() => mobileOpen && setMobileOpen(false)}>
          <div className="page-enter" key={tab}>
            {tab === 'home' && (
              <>
                <PageHeader
                  title={`Good day, ${firstName(user.name)}`}
                  subtitle={`${entity.legalName} — documents, return approvals, filings and billing with ${db.firm.name}.`}
                  actions={
                    <div className="row wrap">
                      {open.length > 0 && <Button variant="primary" icon={Upload} onClick={() => setTab('upload')}>Upload documents ({open.length})</Button>}
                      {approveCount > 0 && <Button variant={open.length ? '' : 'primary'} icon={ShieldCheck} onClick={() => setTab('approve')}>Review approvals ({approveCount})</Button>}
                    </div>
                  }
                />

                <div className="grid g4 mb">
                  <Tile onClick={() => setTab('upload')}>
                    <div className="row sb"><span className="small muted">Documents needed</span><FolderOpen size={15} className="faint" /></div>
                    <div className="big-num" style={{ color: open.length ? 'var(--warn)' : undefined }}>{open.length}</div>
                    <div className="tiny faint">{open.length ? 'Requested by your CA' : 'All requested files uploaded'}</div>
                  </Tile>
                  <Tile onClick={() => setTab('approve')}>
                    <div className="row sb"><span className="small muted">To approve</span><ShieldCheck size={15} className="faint" /></div>
                    <div className="big-num" style={{ color: approveCount ? 'var(--accent)' : undefined }}>{approveCount}</div>
                    <div className="tiny faint">{approveCount ? 'OTP or fee confirmation pending' : 'Nothing awaiting sign-off'}</div>
                  </Tile>
                  <Tile onClick={() => setTab('pay')}>
                    <div className="row sb"><span className="small muted">Invoices due</span><Receipt size={15} className="faint" /></div>
                    <div className="big-num" style={{ color: due.length ? 'var(--bad)' : undefined }}>{due.length}</div>
                    <div className="tiny faint">{dueTotal > 0 ? `${inr(dueTotal)} balance due` : 'All invoices settled'}</div>
                  </Tile>
                  <Tile onClick={() => setTab('filings')}>
                    <div className="row sb"><span className="small muted">Filings completed</span><CalendarClock size={15} className="faint" /></div>
                    <div className="big-num" style={{ color: 'var(--ok)' }}>{filedCount}</div>
                    <div className="tiny faint">of {tasks.length} tracked deliverables</div>
                  </Tile>
                </div>

                <div className="bento">
                  <div className="s7">
                    <Tile title="Your filings & work in progress" action={<Button size="xs" variant="ghost" onClick={() => setTab('filings')}>View all ({tasks.length})</Button>}>
                      {!active.length && <Empty icon={CheckCircle2} title="No active deliverables yet" />}
                      {active.map((t) => (
                        <div key={t.id} className="list-item" style={{ padding: '8px 6px' }}>
                          <Ring value={progressOf(t)} size={36} stroke={4} tone={t.status === 'filed' ? 'ok' : t.status === 'waiting_client' ? 'warn' : 'accent'} />
                          <div className="grow">
                            <div className="small bold">{t.title}</div>
                            <div className="tiny muted">
                              {t.status === 'waiting_client' ? 'Waiting for your documents' : t.clientApproval === 'pending' ? 'Waiting for your approval' : t.status === 'filed' ? `Filed · ${t.evidenceLabel} ${t.ackRef}` : TASK_STATUS[t.status]?.label}
                              {t.dueDate ? ` · Due ${fmtShort(t.dueDate)}` : ''}
                            </div>
                          </div>
                          {t.status === 'waiting_client' && <Button size="xs" onClick={() => setTab('upload')}>Upload</Button>}
                          {t.clientApproval === 'pending' && <Button size="xs" variant="primary" onClick={() => setTab('approve')}>Approve</Button>}
                        </div>
                      ))}
                    </Tile>
                  </div>

                  <div className="s5 col gap-l">
                    <Tile title="Needs your attention">
                      {!attention.length && <Empty icon={CheckCircle2} title="All caught up">No pending actions from your side right now.</Empty>}
                      {attention.map((a) => (
                        <div key={a.id} className="act-row click" onClick={a.go}>
                          <span className={`act-ic t-${a.tone}`}><a.icon size={15} /></span>
                          <span className="grow" style={{ minWidth: 0 }}>
                            <b className="small ellipsis" style={{ display: 'block' }}>{a.title}</b>
                            <span className="tiny muted ellipsis" style={{ display: 'block' }}>{a.sub}</span>
                          </span>
                          <Button size="xs" onClick={(e) => { e.stopPropagation(); a.go() }}>{a.cta}<ArrowRight size={12} /></Button>
                        </div>
                      ))}
                    </Tile>

                    <Tile title="Recent documents" action={<Button size="xs" variant="ghost" onClick={() => setTab('upload')}>Open documents</Button>}>
                      {!cleanFiles.length && <Empty icon={FileText} title="No files uploaded yet" />}
                      {cleanFiles.slice(0, 5).map((d) => (
                        <div key={d.id} className="row sb small" style={{ padding: '6px 0', borderBottom: '1px solid var(--line-soft)' }}>
                          <span className="ellipsis">{d.title}</span>
                          <span className="tiny faint nowrap">{timeAgo(d.versions.at(-1).at)}</span>
                        </div>
                      ))}
                    </Tile>

                    <Tile title="Your CA team">
                      <div className="row sb">
                        <div className="row">
                          <Avatar name={userName(db, entity.partnerId)} size={34} />
                          <div>
                            <b className="small" style={{ display: 'block' }}>{userName(db, entity.partnerId)}</b>
                            <span className="tiny muted">Engagement Partner · {db.firm.name}</span>
                          </div>
                        </div>
                        <Button size="sm" icon={MessagesSquare} onClick={() => setTab('messages')}>Message</Button>
                      </div>
                    </Tile>
                  </div>
                </div>
              </>
            )}

            {tab === 'upload' && (
              <>
                <PageHeader title="Documents" subtitle="Upload requested records or share source files securely. Every upload undergoes automatic malware screening." />
                <div className="grid g2" style={{ alignItems: 'start' }}>
                  <div className="col gap-l">
                    <div className="col gap-s">
                      <h3 className="small bold muted" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>Pending requests ({open.length})</h3>
                      {open.map((r) => <UploadCard key={r.id} rq={r} capi={capi} entityId={entity.id} />)}
                      {!open.length && <Tile><Empty icon={CheckCircle2} title="Nothing pending — thank you!" /></Tile>}
                    </div>
                    <UploadCard rq={null} capi={capi} entityId={entity.id} />
                  </div>

                  <div className="col gap-l">
                    <Tile title={`Submitted requests (${fulfilledReqs.length})`} pad={false}>
                      {!fulfilledReqs.length ? <Empty title="No submitted requests yet" /> : (
                        <div className="table-wrap">
                          <table className="table dense">
                            <thead><tr><th>Document requested</th><th>Due</th><th>Status</th></tr></thead>
                            <tbody>
                              {fulfilledReqs.map((r) => (
                                <tr key={r.id}>
                                  <td className="small"><b>{r.title}</b></td>
                                  <td className="small nowrap">{r.dueDate ? fmtShort(r.dueDate) : '—'}</td>
                                  <td><Chip tone={REQ_STATUS[r.status].tone} dot>{REQ_STATUS[r.status].label}</Chip></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Tile>

                    <Tile title={`Verified document vault (${cleanFiles.length})`} pad={false}>
                      {!cleanFiles.length ? <Empty title="No documents uploaded yet" /> : (
                        <div className="table-wrap">
                          <table className="table dense">
                            <thead><tr><th>File / Title</th><th>Folder</th><th>Updated</th></tr></thead>
                            <tbody>
                              {cleanFiles.map((d) => (
                                <tr key={d.id}>
                                  <td className="small"><b>{d.title}</b></td>
                                  <td className="small muted">{d.folder}</td>
                                  <td className="small faint nowrap">{timeAgo(d.versions.at(-1).at)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Tile>
                  </div>
                </div>
              </>
            )}

            {tab === 'approve' && (
              <>
                <PageHeader title="Approvals & sign-offs" subtitle="Review computed tax figures, extra work estimates and annual engagement letters before confirming with OTP." />
                {!approveCount ? (
                  <Tile><Empty icon={CheckCircle2} title="Nothing to approve">You’ll see draft filings, fee estimates and engagement letters here whenever your confirmation is needed.</Empty></Tile>
                ) : (
                  <div className="grid g2" style={{ alignItems: 'start' }}>
                    {approvals.map((t) => {
                      const s = summaryFor(t)
                      return (
                        <Tile key={t.id} title="Filing confirmation">
                          <div className="col gap-s">
                            <b>{t.title}</b>
                            <div className="small muted">Reviewed and prepared by your CA team. Please confirm tax figures before statutory filing.</div>
                            {s && (
                              <div className="callout small col gap-s">
                                <div className="row sb"><span>Output tax + RCM</span><b>{inrP(s.totalOut)}</b></div>
                                <div className="row sb"><span>Input tax credit</span><b>{inrP(s.totalIn)}</b></div>
                                <div className="row sb"><span>Tax payable (cash)</span><b>{inrP(s.netPayable)}</b></div>
                              </div>
                            )}
                            <div className="row wrap mt-s">
                              <Button variant="primary" icon={ShieldCheck} onClick={() => { const c = api.portal.sendOtp(sess.token, `approve:${t.id}`); toast(`Demo SMS: approval code ${c}`, 'info'); setApprove({ t, code: '', sent: c }) }}>Approve with OTP</Button>
                              <Button onClick={() => { try { capi.portal.approveFiling(t.id, { approved: false }); toast('Sent back to your CA', 'info') } catch (e) { toast(e.message, 'bad') } }}>Ask for changes</Button>
                            </div>
                          </div>
                        </Tile>
                      )
                    })}
                    {extras.map((x) => (
                      <Tile key={x.id} title="Additional work estimate">
                        <div className="col gap-s">
                          <b>{x.description}</b>
                          <div className="small muted">{x.hours} h · {inr(extraAmount(x))} + GST</div>
                          <div className="row wrap mt-s">
                            <Button variant="primary" onClick={() => { try { capi.billing.recordClientApprovalExtra(x.id, { approved: true }); toast('Approved — thank you', 'ok') } catch (e) { toast(e.message, 'bad') } }}>Approve fee</Button>
                            <Button onClick={() => { try { capi.billing.recordClientApprovalExtra(x.id, { approved: false }); toast('Declined', 'info') } catch (e) { toast(e.message, 'bad') } }}>Decline</Button>
                          </div>
                        </div>
                      </Tile>
                    ))}
                    {letters.map((l) => (
                      <Tile key={l.id} title={`Engagement letter — FY ${l.fy}`}>
                        <div className="col gap-s">
                          <div className="small muted">Annual scope and estimated fees: <b>{inr(l.total)} + GST</b></div>
                          <details>
                            <summary className="small link">Read engagement terms</summary>
                            <div className="col gap-s mt-s">{l.sections.map(([h, b]) => <div key={h} className="small"><b>{h}</b><div className="muted">{b}</div></div>)}</div>
                          </details>
                          <div className="row wrap mt-s">
                            <Button variant="primary" icon={ShieldCheck} onClick={() => { const c = api.portal.sendOtp(sess.token, `letter:${l.id}`); toast(`Demo SMS: acceptance code ${c}`, 'info'); setApprove({ t: { title: `Engagement letter ${l.fy}` }, letter: l, code: '', sent: c }) }}>Accept with OTP</Button>
                            <Button onClick={() => { try { capi.portal.acceptLetter(l.id, { accept: false }); toast('Declined — your CA will contact you', 'info') } catch (e) { toast(e.message, 'bad') } }}>Decline</Button>
                          </div>
                        </div>
                      </Tile>
                    ))}
                  </div>
                )}
              </>
            )}

            {tab === 'filings' && (
              <>
                <PageHeader title="Filings & compliance progress" subtitle="Track every return, reconciliation and statutory filing managed for your business." />
                <div className="row mb">
                  <Seg value={filingFilter} onChange={setFilingFilter} options={[['all', `All (${tasks.length})`], ['progress', `In progress (${openWork.length})`], ['action', `Needs your input (${openWork.filter((t) => t.status === 'waiting_client' || t.clientApproval === 'pending').length})`], ['filed', `Filed (${filedCount})`]]} />
                </div>
                <Tile pad={false}>
                  {!filteredFilings.length ? <Empty title="No filings match this filter" /> : (
                    <div className="table-wrap">
                      <table className="table dense">
                        <thead><tr><th>Progress</th><th>Deliverable</th><th>Due date</th><th>Status</th><th>ARN / Evidence</th><th>Action</th></tr></thead>
                        <tbody>
                          {filteredFilings.map((t) => (
                            <tr key={t.id}>
                              <td><Ring value={progressOf(t)} size={28} stroke={3} tone={t.status === 'filed' ? 'ok' : t.status === 'waiting_client' ? 'warn' : 'accent'} /></td>
                              <td className="small"><b>{t.title}</b></td>
                              <td className="small nowrap">{t.dueDate ? fmtDate(t.dueDate) : '—'}</td>
                              <td>
                                <Chip tone={t.status === 'filed' || t.status === 'completed' ? 'ok' : t.status === 'waiting_client' || t.clientApproval === 'pending' ? 'warn' : 'info'} dot>
                                  {t.status === 'waiting_client' ? 'Waiting for docs' : t.clientApproval === 'pending' ? 'Needs approval' : TASK_STATUS[t.status]?.label}
                                </Chip>
                              </td>
                              <td className="tiny mono">{t.ackRef ? `${t.evidenceLabel || 'Ref'} ${t.ackRef}` : '—'}</td>
                              <td>
                                {t.status === 'waiting_client' ? <Button size="xs" onClick={() => setTab('upload')}>Upload docs</Button>
                                  : t.clientApproval === 'pending' ? <Button size="xs" variant="primary" onClick={() => setTab('approve')}>Approve</Button>
                                    : <span className="tiny faint">—</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Tile>
              </>
            )}

            {tab === 'pay' && (
              <>
                <PageHeader title="Billing & invoices" subtitle="Issued fee invoices, tax totals and instant UPI payment receipts." />
                <div className="grid g3 mb">
                  <Tile><div className="small muted">Total billed</div><div className="big-num">{inr(totalBilled)}</div></Tile>
                  <Tile><div className="small muted">Settled</div><div className="big-num" style={{ color: 'var(--ok)' }}>{inr(Math.max(0, totalBilled - dueTotal))}</div></Tile>
                  <Tile><div className="small muted">Balance due</div><div className="big-num" style={{ color: dueTotal > 0 ? 'var(--bad)' : undefined }}>{inr(dueTotal)}</div></Tile>
                </div>
                <Tile pad={false}>
                  {!invoices.length ? <Empty icon={Receipt} title="No invoices issued yet" /> : (
                    <div className="table-wrap">
                      <table className="table dense">
                        <thead><tr><th>Invoice</th><th>Particulars</th><th>Due date</th><th className="amt">Total</th><th className="amt">Balance</th><th>Status</th><th>Payment</th></tr></thead>
                        <tbody>
                          {invoices.map((v) => {
                            const bal = invoiceBalance(v)
                            const unpaid = bal > 0.5
                            const overdue = unpaid && v.dueDate < new Date().toISOString().slice(0, 10)
                            return (
                              <tr key={v.id}>
                                <td className="mono bold small">{v.number}</td>
                                <td className="small">{v.lines[0]?.desc}{v.lines.length > 1 ? ` +${v.lines.length - 1} more` : ''}</td>
                                <td className="small nowrap">{fmtDate(v.dueDate)}</td>
                                <td className="amt small">{inr(v.total, { dec: 2 })}</td>
                                <td className="amt small bold">{unpaid ? inr(bal, { dec: 2 }) : '—'}</td>
                                <td><Chip tone={overdue ? 'bad' : unpaid ? 'warn' : 'ok'} dot>{overdue ? 'Overdue' : unpaid ? 'Due' : 'Paid'}</Chip></td>
                                <td>{unpaid ? <Button size="xs" variant="primary" icon={CreditCard} onClick={() => setPay({ v, tds: false })}>Pay {inr(bal)}</Button> : <span className="tiny faint">Paid</span>}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Tile>
              </>
            )}

            {tab === 'messages' && (
              <>
                <PageHeader title="Messages & queries" subtitle={`Direct messages and tracked queries with ${db.firm.name}. Private to ${entity.tradeName}.`} />
                <div className="grid g2" style={{ alignItems: 'start' }}>
                  <Tile title="Messages with your CA" action={<span className="tiny faint">End-to-end private</span>}>
                    <div className="thread" ref={threadEndRef} style={{ height: 380, maxHeight: 380, marginBottom: 12 }}>
                      {!msgs.length && <Empty icon={MessagesSquare} title="No messages yet">Send a quick note to your engagement team below.</Empty>}
                      {msgs.map((m) => (
                        <div key={m.id} className={`bubble ${m.direction === 'in' ? 'out' : 'in'}`}>
                          <div className="tiny faint">{m.direction === 'in' ? 'You' : db.firm.shortName} · {timeAgo(m.at)}</div>
                          {m.body}
                        </div>
                      ))}
                    </div>
                    <div className="row">
                      <input className="input" value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendMsg()} placeholder="Message your CA team…" />
                      <Button variant="primary" icon={Send} disabled={!msg.trim()} onClick={sendMsg}>Send</Button>
                    </div>
                  </Tile>

                  <div className="col gap-l">
                    <QueryBox entity={entity} capi={capi} queries={myQueries} />
                  </div>
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      {approve && (
        <Modal title="Approve with OTP" center onClose={() => setApprove(null)}>
          <p className="small mb">{approve.t.title} — enter the 6-digit code sent to your phone.</p>
          <div className="chip t-info mb">Demo SMS: {approve.sent}</div>
          <OtpInput
            value={approve.code}
            onChange={(c) => setApprove({ ...approve, code: c })}
            onDone={(c) => {
              try {
                if (approve.letter) { capi.portal.acceptLetter(approve.letter.id, { token: sess.token, code: c }); toast('Engagement letter accepted — thank you', 'ok') }
                else { capi.portal.approveFiling(approve.t.id, { approved: true, token: sess.token, code: c }); toast('Approved — your CA will file now', 'ok') }
                setApprove(null)
              } catch (e) { toast(e.message, 'bad') }
            }}
          />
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
  const go = () => {
    setStage('processing')
    setTimeout(() => {
      try { capi.billing.recordPayment(pay.v.id, { amount, tds, mode: 'UPI', ref: `UPI${Date.now().toString().slice(-10)}` }); setStage('done') }
      catch (e) { toast(e.message, 'bad'); setStage('choose') }
    }, 1500)
  }
  return (
    <Modal title={`Pay ${pay.v.number}`} center onClose={() => setPay(null)}>
      {stage === 'choose' && (
        <div className="col">
          <div className="row sb"><span>Balance due</span><b>{inr(bal, { dec: 2 })}</b></div>
          {entity.tan && <label className="row small"><input type="checkbox" checked={pay.tds} onChange={(e) => setPay({ ...pay, tds: e.target.checked })} />We deduct TDS u/s 194J (10% of fee: {inr(Math.round(pay.v.taxable * 0.1))})</label>}
          <div className="row sb"><span>You pay now</span><b style={{ fontSize: 20 }}>{inr(amount, { dec: 2 })}</b></div>
          <div className="center" style={{ padding: 10 }}><QrCode size={120} style={{ opacity: 0.85 }} /><div className="tiny faint">Scan with any UPI app (demo QR)</div></div>
          <Button variant="primary" icon={Smartphone} onClick={go}>Open UPI app</Button>
          <p className="tiny faint">Demo gateway — no real money moves. In production this hands off to an approved payment gateway.</p>
        </div>
      )}
      {stage === 'processing' && <div className="col center" style={{ alignItems: 'center', padding: 20 }}><Clock size={32} className="faint" /><b>Waiting for UPI confirmation…</b></div>}
      {stage === 'done' && <div className="col center" style={{ alignItems: 'center', padding: 20 }}><CheckCircle2 size={40} style={{ color: 'var(--ok)' }} /><b>Payment received</b><span className="small muted">{inr(amount, { dec: 2 })} · receipt sent to your email</span><Button onClick={() => setPay(null)}>Done</Button></div>}
    </Modal>
  )
}
