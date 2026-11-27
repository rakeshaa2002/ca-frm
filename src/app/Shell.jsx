import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Home, Megaphone, Building2, ListTodo, CalendarClock, Calculator, FolderOpen, Receipt, UsersRound, ChartNoAxesCombined, Settings, Search, Bell, Moon, Sun, Mic, PanelLeftClose, PanelLeft, Menu, Route as RouteIcon, LogOut, ExternalLink, RefreshCw, LifeBuoy, MessagesSquare, Library, Zap, Sparkles } from 'lucide-react'
import { useApi, useDb, useSession, useToast, useToday } from '../store/hooks.js'
import { resetDemo } from '../store/index.js'
import { can, ROLES } from '../domain/rbac.js'
import { Avatar, IconButton, Popover, Kbd, Button } from '../components/ui.jsx'
import { visibleTasks, todayBuckets, unreadFor, docsPending } from '../state/selectors.js'
import { timeAgo } from '../lib/dates.js'
import CommandBar from './CommandBar.jsx'
import DemoGuide from './DemoGuide.jsx'
import { partnerActions } from '../domain/practice.js'
import Assistant from './Assistant.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'

export function navFor(user) {
  if (!user) return []
  if (user.role === 'support') return [{ to: '/', label: 'Support console', icon: LifeBuoy, end: true }, { to: '/settings/support', label: 'Access requests', icon: Settings }]
  const staff = user.role !== 'client'
  return [
    { to: '/', label: 'Home', icon: Home, end: true, show: true },
    { to: '/action-centre', label: 'Action Centre', icon: Zap, show: ['partner', 'ca'].includes(user.role), key: 'actions' },
    { to: '/leads', label: 'Leads', icon: Megaphone, show: can(user, 'leads.view'), key: 'leads' },
    { to: '/clients', label: 'Clients', icon: Building2, show: can(user, 'clients.view') },
    { to: '/work', label: 'Work', icon: ListTodo, show: ['tasks.view_all', 'tasks.view_team', 'tasks.view_own'].some((p) => can(user, p)), key: 'work' },
    { to: '/compliance', label: 'Compliance', icon: CalendarClock, show: can(user, 'compliance.view'), key: 'compliance' },
    { to: '/accounting', label: 'Accounting', icon: Calculator, show: can(user, 'accounting.view') },
    { to: '/documents', label: 'Documents', icon: FolderOpen, show: can(user, 'documents.view'), key: 'docs' },
    { to: '/billing', label: 'Billing', icon: Receipt, show: can(user, 'billing.view') },
    { to: '/comms', label: 'Communication', icon: MessagesSquare, show: can(user, 'comms.view') || can(user, 'chat.use'), key: 'comms' },
    { to: '/knowledge', label: 'Knowledge', icon: Library, show: can(user, 'knowledge.view') },
    { to: '/people', label: 'People', icon: UsersRound, show: staff },
    { to: '/reports', label: 'Reports', icon: ChartNoAxesCombined, show: can(user, 'reports.view') },
    { to: '/settings', label: 'Settings', icon: Settings, show: can(user, 'settings.manage') || can(user, 'settings.users') || can(user, 'audit.view') },
  ].filter((n) => n.show)
}

function PersonaMenu({ open, onClose }) {
  const { db } = useDb()
  const { user, signIn } = useSession()
  const api = useApi()
  const nav = useNavigate()
  const toast = useToast()
  const groups = ['partner', 'ca', 'manager', 'senior', 'article', 'billing', 'hr', 'admin', 'support']
  const switchTo = (u) => { try { api.session.switchTo(u.id); signIn(u.id); onClose(); nav('/'); toast(`Now viewing as ${u.name} (${ROLES[u.role].short})`, 'info') } catch (e) { toast(e.message, 'bad') } }
  return (
    <Popover open={open} onClose={onClose} style={{ right: 0, top: 46, width: 340, maxHeight: '75vh', overflowY: 'auto' }}>
      <div style={{ padding: 10 }}>
        <div className="tiny faint" style={{ padding: '2px 6px 8px' }}>Demo: switch persona (each role sees a different OS)</div>
        {groups.map((g) => db.users.filter((u) => u.role === g && u.active !== false).map((u) => (
          <button key={u.id} className={`persona ${u.id === user?.id ? 'sel' : ''}`} style={{ marginBottom: 6 }} onClick={() => switchTo(u)}>
            <Avatar name={u.name} size={30} /><span className="grow"><b className="small" style={{ display: 'block' }}>{u.name}</b><span className="tiny muted">{ROLES[u.role].label} · {u.title}</span></span>
          </button>
        )))}
        <div className="tiny faint" style={{ padding: '8px 6px 6px' }}>Client portal (magic link, opens a mobile view)</div>
        {db.portalLinks.slice(0, 3).map((l) => { const c = db.users.find((u) => u.id === l.userId); return <a key={l.token} className="persona" style={{ marginBottom: 6 }} href={`#/portal/m/${l.token}`} target="_blank" rel="noreferrer"><Avatar name={c?.name || '?'} size={30} /><span className="grow"><b className="small" style={{ display: 'block' }}>{c?.name}</b><span className="tiny muted">{c?.title}</span></span><ExternalLink size={14} /></a> })}
        <div className="divider" />
        <Button size="sm" icon={RefreshCw} onClick={() => { if (confirm('Reset all demo data to the original seed? Changes made in this browser are discarded.')) { resetDemo(); location.hash = '#/login'; location.reload() } }}>Reset demo data</Button>
      </div>
    </Popover>
  )
}

function NotificationMenu({ open, onClose }) {
  const { db } = useDb()
  const { user } = useSession()
  const api = useApi()
  const nav = useNavigate()
  const list = db.notifications.filter((n) => n.userId === user?.id).slice(0, 30)
  return (
    <Popover open={open} onClose={onClose} style={{ right: 0, top: 46, width: 380, maxHeight: '70vh', overflowY: 'auto' }}>
      <div className="row sb" style={{ padding: '12px 14px 6px' }}><b>Notifications</b><button className="btn xs ghost" onClick={() => api.notifications.markAllRead()}>Mark all read</button></div>
      {!list.length && <div className="empty">You’re all caught up</div>}
      {list.map((n) => (
        <div key={n.id} className="list-item click" style={{ margin: '0 6px', alignItems: 'flex-start', opacity: n.read ? 0.65 : 1 }} onClick={() => { api.notifications.markRead(n.id); onClose(); if (n.link) nav(n.link) }}>
          <span style={{ width: 8, height: 8, borderRadius: 8, marginTop: 7, background: n.read ? 'transparent' : 'var(--accent)', flex: 'none' }} />
          <span className="grow"><b className="small" style={{ display: 'block' }}>{n.title}</b><span className="tiny muted">{n.body}</span><span className="tiny faint" style={{ display: 'block' }}>{timeAgo(n.at)}</span></span>
        </div>
      ))}
      <div className="tiny faint" style={{ padding: '8px 14px 12px' }}>Previews never include PAN, Aadhaar or bank details.</div>
    </Popover>
  )
}

export default function Shell() {
  const { db, rev } = useDb()
  const { user, signOut } = useSession()
  const today = useToday()
  const nav = useNavigate()
  const loc = useLocation()
  const toast = useToast()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [cmd, setCmd] = useState(null)
  const [assistant, setAssistant] = useState(false)
  const [menu, setMenu] = useState(null)
  const [guide, setGuide] = useState(() => { try { return localStorage.getItem('caos.guide') === '1' } catch { return false } })
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light')
  const seen = useRef(null)

  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('caos.theme', theme) } catch { /* ignore */ } }, [theme])
  useEffect(() => { try { localStorage.setItem('caos.guide', guide ? '1' : '0') } catch { /* ignore */ } }, [guide])
  useEffect(() => { setMobileOpen(false) }, [loc.pathname])
  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmd({ voice: false }) }
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { e.preventDefault(); setCmd({ voice: false }) }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  // Live toasts for new notifications (e.g. a client uploads from the portal in another tab)
  useEffect(() => {
    if (!user) return
    const unread = unreadFor(db, user.id)
    if (seen.current) for (const n of unread) if (!seen.current.has(n.id) && Date.now() - n.at < 60000) toast(`${n.title}${n.body ? ` — ${n.body}` : ''}`, 'info')
    seen.current = new Set(unread.map((n) => n.id))
  }, [rev, user, db, toast])

  const counts = useMemo(() => {
    if (!user) return {}
    const tasks = visibleTasks(db, user)
    const b = todayBuckets(tasks, today, user.role === 'partner' ? null : user.id)
    return {
      work: b.overdue.length + b.dueToday.length,
      leads: db.leads.filter((l) => l.stage === 'new' && (user.role === 'partner' || l.ownerId === user.id)).length,
      compliance: b.critical.length,
      docs: docsPending(db, user, today).filter((r) => r.status === 'uploaded').length,
      comms: (db.queries || []).filter((q) => q.status !== 'closed' && (q.assigneeId === user.id || user.role === 'partner')).length,
      actions: ['partner', 'ca'].includes(user.role) ? partnerActions(db, user, today).filter((a) => a.urgency >= 2).length : 0,
    }
  }, [db, user, today])

  if (!user) return null
  if (user.role === 'client') return <Navigate to="/portal" replace />
  const items = navFor(user)
  const unread = unreadFor(db, user.id).length
  return (
    <div className={`app ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <aside className="side">
        <div className="brand">
          <span className="logo">{db.firm.logo ? <img src={db.firm.logo} alt="" /> : db.firm.initials}</span>
          <div className="grow"><b className="ellipsis">{db.firm.shortName || db.firm.name}</b><small>{db.firm.tagline}</small></div>
        </div>
        <nav className="nav" aria-label="Main">
          {items.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} title={n.label}>
              <n.icon size={18} /><span>{n.label}</span>{counts[n.key] ? <span className={`count ${n.key === 'compliance' || n.key === 'work' ? 'hot' : ''}`}>{counts[n.key]}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <button className="list-item click" style={{ width: '100%', border: 0, background: 'transparent' }} onClick={() => setMenu('persona')}>
            <Avatar name={user.name} size={30} /><span className="grow who" style={{ textAlign: 'left' }}><b className="small ellipsis" style={{ display: 'block' }}>{user.name}</b><span className="tiny muted">{ROLES[user.role].label}</span></span>
          </button>
          <div className="powered">Powered by {db.firm.poweredBy || 'Arquette Digital'}</div>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <IconButton icon={Menu} label="Menu" className="mobile-only" onClick={() => setMobileOpen((o) => !o)} />
          <IconButton icon={collapsed ? PanelLeft : PanelLeftClose} label="Collapse sidebar" className="desktop-only" onClick={() => setCollapsed((c) => !c)} />
          <button className="search-pill" onClick={() => setCmd({ voice: false })}>
            <Search size={16} /><span className="grow ellipsis">Search or ask — “GST clients in Karnataka with pending GSTR-3B”</span><Kbd>Ctrl K</Kbd>
          </button>
          <IconButton icon={Mic} label="Voice command" onClick={() => setCmd({ voice: true })} />
          <div className="grow" />
          <button className="btn sm" onClick={() => setAssistant(true)} title="AI Practice Assistant"><Sparkles size={14} /><span className="desktop-only">Assistant</span></button>
          <button className={`btn sm ${guide ? 'primary' : ''} desktop-only`} onClick={() => setGuide((g) => !g)}><RouteIcon size={14} />Demo guide</button>
          <IconButton icon={theme === 'dark' ? Sun : Moon} label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
          <div style={{ position: 'relative' }}>
            <IconButton icon={Bell} label="Notifications" badge={unread || null} onClick={() => setMenu(menu === 'notif' ? null : 'notif')} />
            <NotificationMenu open={menu === 'notif'} onClose={() => setMenu(null)} />
          </div>
          <div style={{ position: 'relative' }}>
            <button className="btn sm ghost" onClick={() => setMenu(menu === 'persona' ? null : 'persona')} title="Switch persona"><Avatar name={user.name} size={26} /><span className="desktop-only">{ROLES[user.role].short}</span></button>
            <PersonaMenu open={menu === 'persona'} onClose={() => setMenu(null)} />
          </div>
          <IconButton icon={LogOut} label="Sign out" onClick={() => { signOut(); nav('/login') }} />
        </header>
        <main className="content" id="main"><ErrorBoundary key={loc.pathname}><Outlet /></ErrorBoundary></main>
        {assistant && <Assistant onClose={() => setAssistant(false)} />}
      </div>
      {cmd && <CommandBar voice={cmd.voice} onClose={() => setCmd(null)} setTheme={setTheme} />}
      {guide && <DemoGuide onClose={() => setGuide(false)} />}
    </div>
  )
}
