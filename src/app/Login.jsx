import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ShieldCheck, Globe, Smartphone, ExternalLink, Lock } from 'lucide-react'
import { useDb, useSessionState, api, useToast } from '../store/hooks.js'
import { ROLES } from '../domain/rbac.js'
import { Avatar, Button, Field } from '../components/ui.jsx'

export default function Login() {
  const { db } = useDb()
  const { signIn } = useSessionState()
  const nav = useNavigate(); const loc = useLocation(); const toast = useToast()
  const [sel, setSel] = useState(null)
  const [otp, setOtp] = useState('')
  const staff = db.users.filter((u) => !['client'].includes(u.role) && u.active !== false)
  const order = ['partner', 'ca', 'manager', 'senior', 'article', 'billing', 'hr', 'admin', 'support']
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
        <div className="row"><span className="logo" style={{ background: 'rgba(255,255,255,.16)' }}>{db.firm.initials}</span><div><b>{db.firm.name}</b><div className="small" style={{ opacity: 0.8 }}>{db.firm.tagline}</div></div></div>
        <div className="col gap-l">
          <h1>One calm workspace for the whole practice — and separate, proper books for every client.</h1>
          <div className="col" style={{ opacity: 0.9 }}>
            <span>• Leads from the website flow into CRM, engagements, tasks and billing</span>
            <span>• Double-entry books per client: vouchers, ledgers, TB, P&amp;L, balance sheet</span>
            <span>• Compliance calendar from versioned rules, review chains and audit trail</span>
            <span>• Clients upload, approve with OTP and pay by UPI — no passwords</span>
          </div>
        </div>
        <div className="small" style={{ opacity: 0.75 }}>CA Firm Operating System · Powered by {db.firm.poweredBy} · Demo with fictional data</div>
      </section>
      <section style={{ padding: '40px 32px', overflowY: 'auto', maxHeight: '100vh' }}>
        <div style={{ maxWidth: 460, margin: '0 auto' }} className="col gap-l">
          <div><h2 style={{ fontSize: 22, fontWeight: 650 }}>Sign in</h2><p className="muted">Choose a demo persona. Partners and CA reviewers use MFA.</p></div>
          {!sel && (
            <div className="col gap-s">
              {order.map((r) => staff.filter((u) => u.role === r).map((u) => (
                <button key={u.id} className="persona" onClick={() => { setSel(u); setOtp('') }}>
                  <Avatar name={u.name} size={34} />
                  <span className="grow"><b style={{ display: 'block' }}>{u.name}</b><span className="small muted">{ROLES[u.role].label} · {u.title}</span></span>
                  {api.session.needsMfa(u.id) && <span className="chip t-accent"><ShieldCheck size={12} />MFA</span>}
                </button>
              )))}
            </div>
          )}
          {sel && (
            <div className="tile"><div className="tile-b col gap-l">
              <div className="row"><Avatar name={sel.name} size={40} /><div><b>{sel.name}</b><div className="small muted">{ROLES[sel.role].label}</div></div></div>
              {mfa ? (
                <Field label="Authenticator code" hint={`demo code ${api.session.mfaHint}`}>
                  <input className="input mono" inputMode="numeric" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="6-digit code" />
                </Field>
              ) : <p className="small muted"><Lock size={13} style={{ verticalAlign: -2 }} /> Session expires after {db.settings.security?.sessionTimeoutMin || 30} minutes of inactivity.</p>}
              <div className="row"><Button onClick={() => setSel(null)}>Back</Button><div className="grow" /><Button variant="primary" onClick={go} disabled={mfa && otp.length !== 6}>Sign in</Button></div>
            </div></div>
          )}
          <div className="col gap-s">
            <span className="tiny faint">Other entry points</span>
            <a className="persona" href="#/site/llp-registration?utm_source=google&utm_medium=cpc&utm_campaign=llp_bengaluru" target="_blank" rel="noreferrer"><Globe size={20} /><span className="grow"><b className="small">Firm website (LLP registration page)</b><span className="tiny muted" style={{ display: 'block' }}>Enquiry form + chatbot → CRM lead</span></span><ExternalLink size={14} /></a>
            <a className="persona" href="#/portal/m/demo-sharma" target="_blank" rel="noreferrer"><Smartphone size={20} /><span className="grow"><b className="small">Client portal — Sharma Traders</b><span className="tiny muted" style={{ display: 'block' }}>Magic link + OTP, mobile-first</span></span><ExternalLink size={14} /></a>
          </div>
        </div>
      </section>
    </div>
  )
}
