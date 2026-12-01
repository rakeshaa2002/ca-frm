import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ShieldCheck, Globe, Smartphone, ExternalLink, Lock } from 'lucide-react'
import { useDb, useSessionState, api, useToast } from '../store/hooks.js'
import { ROLES, STAFF_ROLES } from '../domain/rbac.js'
import { Avatar, Button, Field } from '../components/ui.jsx'
import CaLogo from '../components/CaLogo.jsx'

export default function Login() {
  const { db } = useDb()
  const { signIn } = useSessionState()
  const nav = useNavigate(); const loc = useLocation(); const toast = useToast()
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
          <div><b>{db.firm.name}</b><div className="small" style={{ opacity: 0.85 }}>{db.firm.tagline}</div></div>
        </div>
        <div className="col gap-l" style={{ maxWidth: 580 }}>
          <h1>Complete practice management for Chartered Accountants — clients, compliance, books and billing in one workspace.</h1>
          <div className="col gap-s" style={{ opacity: 0.94 }}>
            <span>• <b>Leads, Clients &amp; Agreements</b> — Track enquiries to onboarding, client 360° records, tax history and engagement letters</span>
            <span>• <b>Tasks &amp; Statutory Compliance</b> — GST, TDS, Income Tax and ROC calendars with maker-checker review chains and audit files</span>
            <span>• <b>Double-Entry Books &amp; Billing</b> — Per-client vouchers, ledgers, trial balance, P&amp;L, balance sheet, invoicing and receivables</span>
            <span>• <b>Documents, Client Portal &amp; HRMS</b> — Magic-link OTP portal for uploads, approvals and UPI pay, plus attendance, leave, payroll and assets</span>
            <span>• <b>Roles, Permissions &amp; Audit Log</b> — Custom access controls, masked identifiers and timestamped activity logs</span>
          </div>
        </div>
        <div className="small" style={{ opacity: 0.82 }}>{db.firm.name} · Powered by {db.firm.poweredBy || 'Arquette Digital'}</div>
      </section>
      <section style={{ padding: '40px 32px', overflowY: 'auto', maxHeight: '100vh' }}>
        <div style={{ maxWidth: 460, margin: '0 auto' }} className="col gap-l">
          <div><h2 style={{ fontSize: 22, fontWeight: 650 }}>Sign in</h2><p className="muted">Choose a workspace role. Partners and CA reviewers verify with a 6-digit authenticator code.</p></div>
          {!sel && (
            <div className="col gap-s">
              {order.map((r) => staff.filter((u) => u.role === r).map((u) => (
                <button key={u.id} className="persona" onClick={() => { setSel(u); setOtp('') }}>
                  <Avatar name={u.name} size={34} />
                  <span className="grow"><b style={{ display: 'block' }}>{u.name}</b><span className="small muted">{u.title || ROLES[u.role]?.label || u.role}</span></span>
                  {api.session.needsMfa(u.id) && <span className="chip t-accent"><ShieldCheck size={12} />MFA</span>}
                </button>
              )))}
            </div>
          )}
          {sel && (
            <div className="tile"><div className="tile-b col gap-l">
              <div className="row"><Avatar name={sel.name} size={40} /><div><b>{sel.name}</b><div className="small muted">{sel.title || ROLES[sel.role]?.label || sel.role}</div></div></div>
              {mfa ? (
                <Field label="Authenticator code" hint={`code ${api.session.mfaHint}`}>
                  <input className="input mono" inputMode="numeric" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="6-digit code" />
                </Field>
              ) : <p className="small muted"><Lock size={13} style={{ verticalAlign: -2 }} /> Session expires after {db.settings.security?.sessionTimeoutMin || 30} minutes of inactivity.</p>}
              <div className="row"><Button onClick={() => setSel(null)}>Back</Button><div className="grow" /><Button variant="primary" onClick={go} disabled={mfa && otp.length !== 6}>Sign in</Button></div>
            </div></div>
          )}
          <div className="col gap-s">
            <span className="tiny faint">Quick access</span>
            <a className="persona" href="#/site/llp-registration?utm_source=google&utm_medium=cpc&utm_campaign=llp_bengaluru" target="_blank" rel="noreferrer"><Globe size={20} /><span className="grow"><b className="small">Firm website — LLP registration</b><span className="tiny muted" style={{ display: 'block' }}>Public enquiry form synced to Leads CRM</span></span><ExternalLink size={14} /></a>
            <a className="persona" href="#/portal/m/demo-sharma" target="_blank" rel="noreferrer"><Smartphone size={20} /><span className="grow"><b className="small">Client portal — Sharma Traders</b><span className="tiny muted" style={{ display: 'block' }}>Magic link + OTP client workspace</span></span><ExternalLink size={14} /></a>
          </div>
        </div>
      </section>
    </div>
  )
}
