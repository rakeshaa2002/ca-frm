import { Suspense, useCallback, useEffect, useState } from 'react'
import { lazyPage } from './lazyPage.js'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react'
import { SessionCtx, ToastCtx, useSessionState, useDb } from '../store/hooks.js'
import Shell from './Shell.jsx'
import Login from './Login.jsx'

const Home = lazyPage(() => import('../pages/home/Home.jsx'))
const Leads = lazyPage(() => import('../pages/leads/Leads.jsx'))
const LeadDetail = lazyPage(() => import('../pages/leads/LeadDetail.jsx'))
const Clients = lazyPage(() => import('../pages/clients/Clients.jsx'))
const ClientProfile = lazyPage(() => import('../pages/clients/ClientProfile.jsx'))
const Onboard = lazyPage(() => import('../pages/clients/Onboard.jsx'))
const Work = lazyPage(() => import('../pages/work/Work.jsx'))
const FocusMode = lazyPage(() => import('../pages/work/FocusMode.jsx'))
const Compliance = lazyPage(() => import('../pages/compliance/Compliance.jsx'))
const AuditFile = lazyPage(() => import('../pages/compliance/Audit.jsx').then((m) => ({ default: m.AuditFile })))
const Comms = lazyPage(() => import('../pages/comms/Comms.jsx'))
const Knowledge = lazyPage(() => import('../pages/knowledge/Knowledge.jsx'))
const ItrRecord = lazyPage(() => import('../pages/compliance/Tax.jsx').then((m) => ({ default: m.ItrRecord })))
const AccountingHome = lazyPage(() => import('../pages/accounting/AccountingHome.jsx'))
const Books = lazyPage(() => import('../pages/accounting/Books.jsx'))
const Documents = lazyPage(() => import('../pages/documents/Documents.jsx'))
const ESign = lazyPage(() => import('../pages/esign/ESign.jsx'))
const Queries = lazyPage(() => import('../pages/queries/Queries.jsx'))
const Billing = lazyPage(() => import('../pages/billing/Billing.jsx'))
const People = lazyPage(() => import('../pages/people/People.jsx'))
const Reports = lazyPage(() => import('../pages/reports/Reports.jsx'))
const Settings = lazyPage(() => import('../pages/settings/Settings.jsx'))
const Portal = lazyPage(() => import('../pages/portal/Portal.jsx'))

const ICON = { ok: CheckCircle2, bad: XCircle, warn: AlertTriangle, info: Info }
const Loading = () => <div className="empty">Loading…</div>

function useBrand() {
  const { db } = useDb()
  useEffect(() => { document.documentElement.style.setProperty('--accent', db.firm.accent || '#0f766e') }, [db.firm.accent])
}

export default function App() {
  const session = useSessionState()
  const [toasts, setToasts] = useState([])
  const loc = useLocation()
  useBrand()
  const toast = useCallback((msg, tone = 'ok') => {
    const id = Math.random().toString(36).slice(2)
    setToasts((t) => [...t.slice(-3), { id, msg, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 6000 : 3800)
  }, [])
  const isPublic = loc.pathname.startsWith('/portal')
  return (
    <SessionCtx.Provider value={session}>
      <ToastCtx.Provider value={toast}>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/site/*" element={<Navigate to="/login" replace />} />
            <Route path="/portal/*" element={<Portal />} />
            <Route path="/login" element={<Login />} />
            <Route path="/*" element={session.userId ? <Shell /> : <Navigate to="/login" replace state={{ from: loc.pathname }} />}>
              <Route index element={<Home />} />
              <Route path="leads" element={<Leads />} />
              <Route path="leads/:id" element={<LeadDetail />} />
              <Route path="clients" element={<Clients />} />
              <Route path="clients/new" element={<Onboard />} />
              <Route path="clients/:id" element={<ClientProfile />} />
              <Route path="work" element={<Work />} />
              <Route path="work/:view" element={<Work />} />
              <Route path="work/task/:id" element={<FocusMode />} />
              <Route path="compliance" element={<Compliance />} />
              <Route path="compliance/audit/:id" element={<AuditFile />} />
              <Route path="compliance/itr/:id" element={<ItrRecord />} />
              <Route path="comms" element={<Comms />} />
              <Route path="knowledge" element={<Knowledge />} />
              <Route path="action-centre" element={<Navigate to="/" replace />} />
              <Route path="accounting" element={<AccountingHome />} />
              <Route path="accounting/:eid/*" element={<Books />} />
              <Route path="documents" element={<Documents />} />
              <Route path="billing" element={<Billing />} />
              <Route path="agreements" element={<Navigate to="/clients?tab=agreements" replace />} />
              <Route path="queries" element={<Queries />} />
              <Route path="esign" element={<ESign />} />
              <Route path="people/*" element={<People />} />
              <Route path="reports" element={<Reports />} />
              <Route path="settings/*" element={<Settings />} />
              <Route path="*" element={<div className="empty">Page not found</div>} />
            </Route>
          </Routes>
        </Suspense>
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => { const I = ICON[t.tone] || Info; return <div key={t.id} className={`toast ${t.tone}`}><I size={16} style={{ flex: 'none', marginTop: 2 }} /><span>{t.msg}</span></div> })}
        </div>
        {isPublic && null}
      </ToastCtx.Provider>
    </SessionCtx.Provider>
  )
}
