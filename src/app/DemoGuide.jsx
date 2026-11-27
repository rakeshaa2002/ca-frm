// The blueprint's recommended 12-minute demo (§19), with steps ticking off from the audit trail.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { X, Play, ExternalLink, RotateCcw } from 'lucide-react'
import { useDb, useSession, api, useToast } from '../store/hooks.js'
import { Button, IconButton } from '../components/ui.jsx'

const KEY = 'caos.guideStart'
export const markGuide = (k) => { try { const m = JSON.parse(localStorage.getItem('caos.guideMarks') || '{}'); m[k] = Date.now(); localStorage.setItem('caos.guideMarks', JSON.stringify(m)) } catch { /* ignore */ } }
const marks = () => { try { return JSON.parse(localStorage.getItem('caos.guideMarks') || '{}') } catch { return {} } }

export default function DemoGuide({ onClose }) {
  const { db } = useDb(); const { user, signIn } = useSession(); const nav = useNavigate(); const toast = useToast()
  const [start, setStart] = useState(() => { try { let s = Number(localStorage.getItem(KEY)); if (!s) { s = Date.now(); localStorage.setItem(KEY, String(s)) } return s } catch { return Date.now() } })
  const ev = (pred) => db.audit.some((a) => a.at >= start && pred(a))
  const m = marks()
  const seen = (k) => (m[k] || 0) >= start
  const as = (id, to) => () => { try { if (user?.id !== id) { api.session.switchTo(id); signIn(id) } nav(to) } catch (e) { toast(e.message, 'bad') } }
  const sharma3b = db.tasks.find((t) => t.entityId === 'e_sharma' && t.title.startsWith('GSTR-3B') && !['filed', 'archived'].includes(t.status))
  const STEPS = [
    ['Partner dashboard', 'Due work, approvals, overdue documents and revenue leakage on the Executive Radar.', seen('partner_home'), as('u_rajiv', '/'), 'As partner'],
    ['Website enquiry', 'Open the LLP registration page and submit the form (or use the chatbot).', ev((a) => a.action === 'lead.created'), () => window.open('#/site/llp-registration?utm_source=google&utm_medium=cpc&utm_campaign=llp_bengaluru', '_blank'), 'Open site', true],
    ['Lead in CRM', 'See source, UTM, consent and the auto-assigned owner.', seen('lead_detail'), as('u_rajiv', '/leads'), 'Open leads'],
    ['Convert to client', 'Accept the proposal and convert — engagement, checklist and task chain appear.', ev((a) => a.action === 'lead.convert'), as('u_rajiv', '/leads'), 'Convert'],
    ['Payment voucher', 'In Sharma Traders’ books enter a payment (F5) and watch the ledger effect.', ev((a) => /^voucher\.(post|approve_post)/.test(a.action) || (a.action === 'voucher.post' && a.entityId === 'e_sharma')), as('u_rajiv', '/accounting/e_sharma/voucher?type=payment'), 'Open books'],
    ['TB, P&L, balance sheet', 'Statements generated from posted entries — tallied.', seen('reports'), as('u_rajiv', '/accounting/e_sharma/reports?r=bs'), 'Reports'],
    ['Missing document via portal', 'Request the bank statement; open the client portal and upload it.', ev((a) => a.action === 'docs.scan' && a.entityId === 'e_sharma' && /clean/.test(a.summary)), () => window.open('#/portal/m/demo-sharma', '_blank'), 'Open portal', true],
    ['Junior → senior → CA review', 'Move Sharma’s GSTR-3B through the chain; see the audit trail.', ev((a) => a.action === 'task.approve' && /CA approval/.test(a.summary)), as('u_meera', sharma3b ? `/work/task/${sharma3b.id}` : '/work'), 'As Meera'],
    ['Extra work → draft invoice', 'Approve logged extra work and push it to a billing draft.', ev((a) => a.action === 'extra.invoice'), as('u_rajiv', '/billing?tab=extra'), 'Billing'],
    ['Back to the dashboard', 'Metrics have updated: conversion, leakage, approvals.', seen('partner_home') && ev((a) => a.action === 'extra.invoice') && (m.partner_home || 0) > (db.audit.find((a) => a.action === 'extra.invoice' && a.at >= start)?.at || Infinity), as('u_rajiv', '/'), 'Dashboard'],
  ]
  const done = STEPS.filter((s) => s[2]).length
  return (
    <aside className="guide tile" aria-label="Demo guide">
      <div className="tile-h"><h3>12-minute demo · {done}/10</h3><div className="row gap-s"><IconButton icon={RotateCcw} label="Restart guide" onClick={() => { const s = Date.now(); localStorage.setItem(KEY, String(s)); setStart(s) }} /><IconButton icon={X} label="Close guide" onClick={onClose} /></div></div>
      <div className="tile-b" style={{ overflowY: 'auto' }}>
        {STEPS.map(([title, body, ok, run, label, ext], i) => (
          <div key={title} className={`guide-step ${ok ? 'done' : ''}`}>
            <span className="n">{ok ? '✓' : i + 1}</span>
            <div className="grow"><b className="small">{title}</b><div className="tiny muted">{body}</div></div>
            <Button size="xs" icon={ext ? ExternalLink : Play} onClick={run}>{label}</Button>
          </div>
        ))}
        <p className="tiny faint mt-s">Steps tick automatically from the audit trail. Tip: keep the website and portal tabs open — changes sync live across tabs.</p>
      </div>
    </aside>
  )
}
