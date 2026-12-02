// The accounting workspace of one client: side menu, client and year, open-screen tabs, and every accounting screen.
import { Suspense, useEffect, useMemo, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Lock, Menu, Plus, X, AlertTriangle, ChevronDown } from 'lucide-react'
import { lazyPage } from '../../app/lazyPage.js'
import ErrorBoundary from '../../app/ErrorBoundary.jsx'
import { useSession } from '../../store/hooks.js'
import { Button, Chip, Empty, Kbd, Popover } from '../../components/ui.jsx'
import { canSeeEntity, can } from '../../domain/rbac.js'
import { DOC_KINDS } from '../../domain/trade.js'
import { BILL_KINDS } from '../../domain/erp.js'
import { STOCK_KINDS } from '../../domain/stockdocs.js'
import { fmtShort } from '../../lib/dates.js'
import { menuFor, screenAt, screensOf } from './menu.js'
import SideMenu, { MenuPanel, FindScreen } from './SideMenu.jsx'
import { useBooks, chooseFy, DIRTY } from './useBooks.js'
import '../../styles/books.css'

const part = (load, name) => lazyPage(() => load().then((m) => ({ default: m[name] })))
const Home = lazyPage(() => import('./BooksHome.jsx'))
const VoucherEntry = lazyPage(() => import('./VoucherEntry.jsx'))
const DayBook = lazyPage(() => import('./DayBook.jsx'))
const Ledgers = lazyPage(() => import('./Ledgers.jsx'))
const Banking = lazyPage(() => import('./Banking.jsx'))
const GstView = lazyPage(() => import('./GstView.jsx'))
const Statements = lazyPage(() => import('./Statements.jsx'))
const Close = lazyPage(() => import('./Close.jsx'))
const Tds = lazyPage(() => import('./Tds.jsx'))
const Controls = lazyPage(() => import('./Controls.jsx'))
const DocScreen = lazyPage(() => import('./DocScreen.jsx'))
const StockScreen = lazyPage(() => import('./StockScreen.jsx'))
const parties = () => import('./Parties.jsx'), pricing = () => import('./Pricing.jsx'), items = () => import('./Items.jsx'), money = () => import('./Money.jsx')
const cheques = () => import('./Cheques.jsx'), journals = () => import('./Journals.jsx'), gst = () => import('./GstVouchers.jsx'), pay = () => import('./Payables.jsx')
const retail = () => import('./Retail.jsx'), market = () => import('./Marketplace.jsx'), make = () => import('./Production.jsx'), jobs = () => import('./JobWork.jsx'), reg = () => import('./Registers.jsx'), staff = () => import('./Employees.jsx')

const SCREENS = {
  customers: [part(parties, 'Customers')], suppliers: [part(parties, 'Suppliers')], collections: [part(parties, 'Collections')],
  'sales-prices': [part(pricing, 'Prices'), { side: 'sales' }], 'purchase-prices': [part(pricing, 'Prices'), { side: 'purchase' }],
  'sales-agents': [part(pricing, 'Agents'), { side: 'sales' }], 'purchase-agents': [part(pricing, 'Agents'), { side: 'purchase' }],
  inventory: [part(items, 'ItemMaster')], 'sub-items': [part(items, 'SubItems')], locations: [part(items, 'Locations')],
  'payment-receipts': [part(money, 'MoneyScreen'), { type: 'receipt' }], 'bill-payments': [part(money, 'MoneyScreen'), { type: 'payment' }], 'bill-adjustments': [part(money, 'BillAdjustments')],
  'pdc-received': [part(cheques, 'PostDated'), { dir: 'in' }], 'pdc-issued': [part(cheques, 'PostDated'), { dir: 'out' }], 'cheque-returns': [part(cheques, 'ChequeReturns')],
  accounts: [part(journals, 'ChartOfAccounts')], 'reversal-journals': [part(journals, 'ReversalJournals')], expenses: [part(journals, 'Expenses')], 'recurring-invoices': [part(journals, 'RecurringInvoices')],
  'gst-adjustments': [part(gst, 'GstAdjustments')], 'itc-reversals': [part(gst, 'ItcReversals')],
  'payment-dues': [part(pay, 'PaymentDues')], 'online-payments': [part(pay, 'OnlinePayments')], milestones: [part(pay, 'Milestones')],
  pos: [part(retail, 'CounterSale')], 'pos-bills': [part(retail, 'CounterBills')], 'ecom-orders': [part(market, 'Orders')], 'ecom-settlements': [part(market, 'Settlements')],
  teams: [part(make, 'Teams')], boms: [part(make, 'BillsOfMaterial')],
  'jobwork-status': [part(jobs, 'PendingMaterial')], 'jobwork-held': [part(jobs, 'HeldGoods')],
  'bulk-dispatch': [part(reg, 'Bulk'), { target: 'dispatch' }], 'bulk-invoice': [part(reg, 'Bulk'), { target: 'invoice' }], 'bulk-grn': [part(reg, 'Bulk'), { target: 'grn' }], 'bulk-bill': [part(reg, 'Bulk'), { target: 'bill' }],
  'stock-report': [part(reg, 'StockReport')], 'pending-orders': [part(reg, 'PendingOrders')], 'cut-off': [part(reg, 'CutOff')],
  employees: [part(staff, 'EmployeeMaster')], attendance: [part(staff, 'Attendance')], salary: [part(staff, 'SalarySheet')],
}
const PAGES = { dashboard: Home, voucher: VoucherEntry, daybook: DayBook, ledgers: Ledgers, banking: Banking, gst: GstView, reports: Statements, close: Close, tds: Tds, assets: Controls, budgets: Controls, costcentres: Controls, recurring: Controls, quality: Controls }
const NEW = [['sales?new=1', 'Sales invoice', 'F8'], ['purchases?new=1', 'Purchase bill', 'F9'], ['payment-receipts?new=1', 'Payment receipt'], ['bill-payments?new=1', 'Bill payment'], ['expenses?new=1', 'Expense'], ['voucher?type=payment', 'Payment voucher', 'F5'], ['voucher?type=receipt', 'Receipt voucher', 'F6'], ['voucher?type=contra', 'Transfer (contra)', 'F4'], ['voucher?type=journal', 'Journal voucher', 'F7']]
const KEYS = { F4: 'voucher?type=contra', F6: 'voucher?type=receipt', F7: 'voucher?type=journal', F8: 'sales?new=1', F9: 'purchases?new=1', 'Ctrl+F8': 'sales-credit-notes?new=1', 'Ctrl+F9': 'purchase-debit-notes?new=1' }

// Screens opened for this client, like browser tabs. Home always stays first.
function useTabs(eid, menu, current) {
  const key = `caos.tabs.${eid}`
  const read = () => { try { return JSON.parse(sessionStorage.getItem(key)) || [] } catch { return [] } }
  const [tabs, setTabs] = useState(read)
  useEffect(() => { setTabs(read()) }, [key]) // eslint-disable-line
  useEffect(() => { if (current?.to) setTabs((t) => (t.includes(current.to) ? t : [...t, current.to].slice(-8))) }, [key, current?.to])
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(tabs)) } catch { /* ignore */ } }, [key, tabs])
  const known = useMemo(() => new Map(screensOf(menu).map((s) => [s.to, s])), [menu])
  return { tabs: tabs.map((to) => known.get(to)).filter(Boolean), close: (to) => { const left = tabs.filter((t) => t !== to); setTabs(left); return left.at(-1) || '' } }
}

export default function Books() {
  const { eid, st, fy, db } = useBooks()
  const { user } = useSession(); const nav = useNavigate(); const loc = useLocation()
  const [panel, setPanel] = useState(false); const [adding, setAdding] = useState(false)
  const base = `/accounting/${eid}`
  const path = loc.pathname.slice(base.length + 1).replace(/\/$/, '')
  const inventory = !!st?.inventory
  const menu = useMemo(() => menuFor(inventory), [inventory])
  const current = screenAt(menu, path, loc.search)
  const { tabs, close } = useTabs(eid, menu, current)
  const go = (to) => nav(`${base}${to ? `/${to}` : ''}`)
  const allowed = !!st && can(user, 'accounting.view') && canSeeEntity(db, user, eid)
  const create = allowed && can(user, 'accounting.create')

  useEffect(() => {
    if (!create) return
    const h = (e) => {
      if (e.altKey || e.shiftKey || e.metaKey || document.querySelector('.overlay, .drawer-wrap')) return
      const to = e.key === 'F5' && !e.ctrlKey && path === 'voucher' ? 'voucher?type=payment' : KEYS[`${e.ctrlKey ? 'Ctrl+' : ''}${e.key}`] // elsewhere F5 still refreshes the page
      if (to) { e.preventDefault(); nav(`${base}/${to}`) }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [create, path, base, nav])

  if (!st) return <Empty title="Books not found" />
  if (!can(user, 'accounting.view')) return <Empty title="You don’t have access to Accounting">Ask a partner if you need it for your work.</Empty>
  if (!allowed) return <Empty title="You don’t have access to these books">Only the client’s own team can open them.</Empty>

  const own = eid === db.firm.entityId
  const options = [...db.entities.filter((e) => e.booksEnabled && canSeeEntity(db, user, e.id)), ...(can(user, 'accounting.firm_books') ? [db.firmEntity] : [])]
  const switchClient = (id) => { if (DIRTY.value && !confirm('You have an unsaved voucher. Switch client anyway? It stays saved on this device.')) return; DIRTY.value = false; nav(`/accounting/${id}`) }
  return (
    <div className="bk">
      <SideMenu menu={menu} current={current} go={go} />
      <div className="bk-main">
        <header className="bk-top">
          <button type="button" className="icon-btn bk-burger" aria-label="Accounting menu" title="Accounting menu" onClick={() => setPanel(true)}><Menu size={18} /></button>
          <select className="select bk-client" value={eid} onChange={(e) => switchClient(e.target.value)} aria-label="Client books">{options.map((e) => <option key={e.id} value={e.id}>{e.id === db.firm.entityId ? `${e.legalName} (firm’s own books)` : e.tradeName}</option>)}</select>
          <select className="select bk-fy" value={fy.id} onChange={(e) => chooseFy(eid, e.target.value)} aria-label="Financial year">{st.fys.map((f) => <option key={f.id} value={f.id}>{f.label}{f.status === 'closed' ? ' (closed)' : ''}</option>)}</select>
          {st.lockedUpTo && <Chip title={`Entries dated up to ${st.lockedUpTo} cannot be added or changed`}><Lock size={12} />Locked to {fmtShort(st.lockedUpTo)}</Chip>}
          <span className="grow" />
          <FindScreen menu={menu} go={go} />
          {create && (
            <div className="bk-new">
              <Button size="sm" variant="primary" icon={Plus} aria-expanded={adding} aria-label="New entry" onClick={() => setAdding((a) => !a)}><span className="bk-wide">New</span><ChevronDown size={13} /></Button>
              <Popover open={adding} onClose={() => setAdding(false)} className="bk-newlist">
                {NEW.map(([to, label, key]) => <button key={to} type="button" onClick={() => { setAdding(false); go(to) }}><span className="grow">{label}</span>{key && <Kbd>{key}</Kbd>}</button>)}
              </Popover>
            </div>
          )}
        </header>
        <div className="bk-tabs" role="navigation" aria-label="Open screens">
          <button type="button" className={`bk-tab ${current?.to === '' ? 'on' : ''}`} onClick={() => go('')}>Home</button>
          {tabs.map((t) => (
            <span key={t.to} className={`bk-tab ${current?.to === t.to ? 'on' : ''}`}>
              <button type="button" aria-current={current?.to === t.to ? 'page' : undefined} onClick={() => go(t.to)}>{t.tab || t.label}</button>
              <button type="button" className="x" aria-label={`Close ${t.tab || t.label}`} onClick={() => { const next = close(t.to); if (current?.to === t.to) go(next) }}><X size={12} /></button>
            </span>
          ))}
        </div>
        <div className="bk-body" id="bk-body">
          {own && <div className="bk-msg info mb-s"><AlertTriangle size={14} />These are the firm’s own books. Client invoices and receipts come in from Billing automatically.</div>}
          <ErrorBoundary key={`${loc.pathname}|${fy.id}`}>
            <Suspense fallback={<div className="empty">Loading…</div>}>
              <Routes>
                <Route index element={<Home />} />
                {Object.entries(PAGES).map(([p, Page]) => <Route key={p} path={p} element={<Page />} />)}
                {Object.entries(SCREENS).map(([p, [Page, props]]) => <Route key={p} path={p} element={<Page key={p} {...props} />} />)}
                {Object.entries({ ...DOC_KINDS, ...BILL_KINDS }).filter(([, k]) => k.route).map(([kind, k]) => <Route key={kind} path={k.route} element={<DocScreen key={kind} kind={kind} />} />)}
                {Object.entries(STOCK_KINDS).map(([kind, k]) => <Route key={kind} path={k.route} element={<StockScreen key={kind} kind={kind} />} />)}
                <Route path="*" element={<Navigate to={base} replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
      {panel && <MenuPanel menu={menu} current={current} go={go} onClose={() => setPanel(false)} />}
    </div>
  )
}
