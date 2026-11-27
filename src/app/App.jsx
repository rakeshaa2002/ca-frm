import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react'
import { SessionCtx, ToastCtx, useSessionState, useDb } from '../store/hooks.js'
import Shell from './Shell.jsx'
import Login from './Login.jsx'

const Home = lazy(() => import('../pages/home/Home.jsx'))
const Leads = lazy(() => import('../pages/leads/Leads.jsx'))
const LeadDetail = lazy(() => import('../pages/leads/LeadDetail.jsx'))
const Clients = lazy(() => import('../pages/clients/Clients.jsx'))
const ClientProfile = lazy(() => import('../pages/clients/ClientProfile.jsx'))
const Onboard = lazy(() => import('../pages/clients/Onboard.jsx'))
const Work = lazy(() => import('../pages/work/Work.jsx'))
const FocusMode = lazy(() => import('../pages/work/FocusMode.jsx'))
const Compliance = lazy(() => import('../pages/compliance/Compliance.jsx'))
const AuditFile = lazy(() => import('../pages/compliance/Audit.jsx').then((m) => ({ default: m.AuditFile })))
const Comms = lazy(() => import('../pages/comms/Comms.jsx'))
const Knowledge = lazy(() => import('../pages/knowledge/Knowledge.jsx'))
const ActionCentre = lazy(() => import('../pages/home/ActionCentre.jsx'))
const ItrRecord = lazy(() => import('../pages/compliance/Tax.jsx').then((m) => ({ default: m.ItrRecord })))
const AccountingHome = lazy(() => import('../pages/accounting/AccountingHome.jsx'))
const Books = lazy(() => import('../pages/accounting/Books.jsx'))
const Documents = lazy(() => import('../pages/documents/Documents.jsx'))
const Billing = lazy(() => import('../pages/billing/Billing.jsx'))
const People = lazy(() => import('../pages/people/People.jsx'))
const Reports = lazy(() => import('../pages/reports/Reports.jsx'))
const Settings = lazy(() => import('../pages/settings/Settings.jsx'))
const Site = lazy(() => import('../pages/site/Site.jsx'))
const Portal = lazy(() => import('../pages/portal/Portal.jsx'))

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
  const isPublic = loc.pathname.startsWith('/site') || loc.pathname.startsWith('/portal')
  return (
    <SessionCtx.Provider value={session}>
      <ToastCtx.Provider value={toast}>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/site/*" element={<Site />} />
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
              <Route path="action-centre" element={<ActionCentre />} />
              <Route path="accounting" element={<AccountingHome />} />
              <Route path="accounting/:eid/*" element={<Books />} />
              <Route path="documents" element={<Documents />} />
              <Route path="billing" element={<Billing />} />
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
