import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ShieldCheck, Smartphone, ExternalLink, Lock, Sparkles, ArrowRight, FileCheck2, Calculator, ChevronRight } from 'lucide-react'
import { useDb, useSessionState, api, useToast } from '../store/hooks.js'
import { ROLES, STAFF_ROLES } from '../domain/rbac.js'
import { Avatar, Button, Field } from '../components/ui.jsx'
import CaLogo from '../components/CaLogo.jsx'

const ROLE_TONE = {
  partner: 'violet',
  manager: 'info',
  ca: 'accent',
  billing: 'ok',
  hr: 'warn',
  admin: 'risk',
  article: 'neutral',
  staff: 'info',
  support: 'neutral',
}

export default function Login() {
  const { db } = useDb()
  const { signIn } = useSessionState()
  const loc = useLocation(); const toast = useToast()
  const [sel, setSel] = useState(null)
  const [otp, setOtp] = useState('')
  const staff = db.users.filter((u) => !['client'].includes(u.role) && u.active !== false)
  const order = [...STAFF_ROLES, 'support']
  const mfa = sel && api.session.needsMfa(sel.id)
  const go = () => {
    try {
      api.session.login(sel.id, { otp })
      signIn(sel.id)
      window.location.hash = `#${loc.state?.from && loc.state.from !== '/login' ? loc.state.from : '/'}`
      window.location.reload()
    } catch (e) { toast(e.message, 'bad') }
  }
  return (
    <div className="login">
      <section className="login-hero">
        <div className="row">
          <span className="logo ca-badge">{db.firm.logo ? <img src={db.firm.logo} alt={db.firm.name} /> : <CaLogo />}</span>
          <div><b style={{ fontSize: 15.5 }}>{db.firm.name}</b><div className="small" style={{ opacity: 0.82 }}>{db.firm.tagline}</div></div>
        </div>
        <div className="col gap-l" style={{ maxWidth: 590 }}>
          <span className="hero-badge"><Sparkles size={13} /> Intelligent CA Practice OS</span>
          <h1>One unified workspace for your entire Chartered Accountancy practice.</h1>
          <p className="hero-sub">Clients, statutory filings, double-entry books, maker-checker sign-offs, and OTP client approvals — designed for clarity at speed.</p>
          <div className="hero-cards">
            <div className="hero-card">
              <FileCheck2 size={18} style={{ color: '#a5b4fc' }} />
              <b>GST, ITR &amp; ROC</b>
              <span>Versioned rule calendars, maker-checker reviews &amp; audit trails.</span>
            </div>
            <div className="hero-card">
              <Calculator size={18} style={{ color: '#5eead4' }} />
              <b>Double-Entry Books</b>
              <span>Per-entity vouchers, bank recon, P&amp;L and balance sheets.</span>
            </div>
            <div className="hero-card">
              <Smartphone size={18} style={{ color: '#fcd34d' }} />
              <b>Client OTP Portal</b>
              <span>Virus-screened vault uploads, fee approvals &amp; UPI billing.</span>
            </div>
          </div>
          <div className="hero-pills">
            <span>Clients 360°</span><span>AI Command Bar</span><span>Kanban &amp; Capacity</span><span>HRMS &amp; Payroll</span><span>Client Queries</span>
          </div>
        </div>
        <div className="small" style={{ opacity: 0.78 }}>{db.firm.name} · Powered by {db.firm.poweredBy || 'Arquette Digital'}</div>
      </section>
      <section className="login-auth">
        <div className="auth-box">
          <div>
            <div className="eyebrow">WORKSPACE ACCESS</div>
            <h2 style={{ fontSize: 25, fontWeight: 750, letterSpacing: '-0.4px' }}>Sign in to practice</h2>
            <p className="muted small" style={{ marginTop: 4 }}>Choose your firm role below. Partners and CA reviewers verify with a 6-digit authenticator code.</p>
          </div>
          {!sel && (
            <div className="col gap-s">
              {order.map((r) => staff.filter((u) => u.role === r).map((u) => (
                <button key={u.id} className="persona" onClick={() => { setSel(u); setOtp('') }}>
                  <Avatar name={u.name} size={36} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <b className="ellipsis" style={{ display: 'block', fontSize: 14 }}>{u.name}</b>
                    <span className="tiny muted ellipsis" style={{ display: 'block' }}>{u.title || ROLES[u.role]?.label || u.role}</span>
                  </span>
                  <span className={`chip t-${ROLE_TONE[u.role] || 'neutral'}`}>{ROLES[u.role]?.short || u.role}</span>
                  {api.session.needsMfa(u.id) && <span className="chip t-accent" title="2FA code required"><ShieldCheck size={12} /></span>}
                  <ChevronRight size={15} className="faint" />
                </button>
              )))}
            </div>
          )}
          {sel && (
            <div className="tile tile-t-indigo"><div className="tile-b col gap-l">
              <div className="row">
                <Avatar name={sel.name} size={42} />
                <div className="grow">
                  <b style={{ fontSize: 15 }}>{sel.name}</b>
                  <div className="small muted">{sel.title || ROLES[sel.role]?.label || sel.role}</div>
                </div>
                <span className={`chip t-${ROLE_TONE[sel.role] || 'neutral'}`}>{ROLES[sel.role]?.short || sel.role}</span>
              </div>
              {mfa ? (
                <Field label="Authenticator code" hint={`Demo verification code: ${api.session.mfaHint}`}>
                  <div className="row gap-s">
                    <input className="input mono" style={{ fontSize: 18, letterSpacing: '0.28em', textAlign: 'center' }} inputMode="numeric" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="••••••" />
                    <Button size="sm" onClick={() => setOtp(String(api.session.mfaHint || ''))}>Fill</Button>
                  </div>
                </Field>
              ) : <p className="small muted"><Lock size={13} style={{ verticalAlign: -2 }} /> Session expires after {db.settings.security?.sessionTimeoutMin || 30} minutes of inactivity.</p>}
              <div className="row"><Button onClick={() => setSel(null)}>Change account</Button><div className="grow" /><Button variant="primary" icon={ArrowRight} onClick={go} disabled={mfa && otp.length !== 6}>Enter workspace</Button></div>
            </div></div>
          )}
          <div className="col gap-s">
            <span className="eyebrow" style={{ marginBottom: 0 }}>CLIENT PORTAL PREVIEW</span>
            <a className="portal-launch" href="#/portal/m/demo-sharma" target="_blank" rel="noreferrer">
              <span className="head-ic hi-indigo" style={{ width: 34, height: 34, borderRadius: 10 }}><Smartphone size={17} /></span>
              <span className="grow">
                <b className="small" style={{ display: 'block' }}>Sharma Traders — Client Portal</b>
                <span className="tiny muted" style={{ display: 'block' }}>Magic link + OTP workspace for uploads, approvals &amp; UPI pay</span>
              </span>
              <ExternalLink size={15} className="faint" />
            </a>
          </div>
        </div>
      </section>
    </div>
  )
}
