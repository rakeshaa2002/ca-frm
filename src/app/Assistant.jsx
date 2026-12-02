// AI Practice Assistant (signature feature) — a conversational panel over the firm's own data.
// Rule-based intent matching in this MVP (no data leaves the browser); swap answer() for an LLM call with
// retrieval over the same permission-filtered records later. Every answer links to the records behind it.
import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sparkles, Send, ArrowRight, X, RotateCcw } from 'lucide-react'
import { useDb, useSession, useToday } from '../store/hooks.js'
import { Button } from '../components/ui.jsx'
import { partnerActions, riskRadar, clientHealth } from '../domain/practice.js'
import { obligationRows, visibleTasks, todayBuckets, leakage, userName, receivables } from '../state/selectors.js'
import { visibleEntityIds } from '../domain/rbac.js'
import { workload, nextWorkingDays } from '../domain/people.js'
import { parseCommand, draftReminder } from '../domain/nl.js'
import { inr, inrShort, firstName } from '../lib/format.js'

const SUGGEST = ['What needs my attention today?', 'Which clients are at high compliance risk?', 'Summarise Sharma Traders', 'What is due this week?', 'Where are we leaking fees?', 'Who has capacity this week?', 'How do I reconcile GSTR-2B?']

function answer(db, user, today, text) {
  const t = text.toLowerCase().trim()
  const ids = visibleEntityIds(db, user)
  const ents = db.entities.filter((e) => ids.has(e.id))
  const client = ents.find((e) => t.includes(e.tradeName.toLowerCase()) || t.includes(e.tradeName.split(' ')[0].toLowerCase()))
  if (/draft|reminder|remind/.test(t) && client) {
    const p = parseCommand(text, { entities: ents, users: db.users })
    return { text: draftReminder({ entity: client, contact: client.contacts?.[0], docs: p.docs || [], tone: p.tone || 'polite', firmName: db.firm.name, link: 'secure portal link', staffName: user.name }), links: [['Open the client', `/clients/${client.id}?tab=comms`]], note: 'Draft only — review and send from the Communication Centre.' }
  }
  if (client && /summar|status|how is|update|about|tell me/.test(t) || (client && t.split(' ').length <= 4)) {
    const h = clientHealth(db, client.id, today)
    const rows = obligationRows(db, today, user).filter((r) => r.entityId === client.id)
    const overdue = rows.filter((r) => r.overdue); const soon = rows.filter((r) => r.state !== 'filed' && r.days >= 0 && r.days <= 14)
    const tasks = db.tasks.filter((x) => x.entityId === client.id && !['filed', 'completed', 'archived'].includes(x.status))
    const docs = db.docRequests.filter((r) => r.entityId === client.id && ['requested', 'rejected'].includes(r.status))
    const rec = receivables(db, today).rows.filter((r) => r.inv.entityId === client.id).reduce((s, r) => s + r.bal, 0)
    const pinned = (db.clientNotes || []).filter((n) => n.entityId === client.id && n.pinned).map((n) => `• ${n.text}`)
    return { text: [`${client.tradeName} (${client.type}, ${client.city}) — service health ${h.score}/100 (${h.band.replace('_', ' ')}).`, `${tasks.length} open tasks; ${overdue.length ? `${overdue.length} overdue filing(s): ${overdue.slice(0, 3).map((r) => `${r.name} ${r.period.label}`).join(', ')}` : 'no overdue filings'}; ${soon.length} due in the next 14 days.`, docs.length ? `Waiting on ${docs.length} document(s): ${docs.slice(0, 3).map((d) => d.title).join('; ')}.` : 'No documents pending from the client.', rec ? `Fees outstanding ${inr(rec)}.` : 'No fees outstanding.', ...(pinned.length ? ['Firm memory:', ...pinned] : [])].join('\n'), links: [['Client 360', `/clients/${client.id}`], ['Compliance', `/clients/${client.id}?tab=compliance`]] }
  }
  if (/attention|today|pending|approv|action|my day/.test(t)) {
    if (['partner', 'ca'].includes(user.role)) { const a = partnerActions(db, user, today); return { text: a.length ? `${a.length} item(s) need you. Most urgent:\n${a.slice(0, 6).map((x) => `• [${x.kind}] ${x.title}${x.detail ? ` — ${x.detail}` : ''}`).join('\n')}` : 'Nothing is waiting on you right now.', links: [['Dashboard', '/']] } }
    const b = todayBuckets(visibleTasks(db, user), today, user.id)
    return { text: `Overdue ${b.overdue.length}, due today ${b.dueToday.length}, waiting for client ${b.waitingClient?.length ?? 0}, waiting for review ${b.waitingReview?.length ?? 0}.\n${[...b.overdue, ...b.dueToday].slice(0, 5).map((x) => `• ${x.title}`).join('\n')}`, links: [['My work', '/work']] }
  }
  if (/risk|danger|penalt|late/.test(t)) {
    const r = riskRadar(db, user, today).filter((x) => x.score > 0).slice(0, 6)
    return { text: r.length ? `Highest compliance risk:\n${r.map((x) => `• ${x.entity.tradeName} (${x.score}) — ${x.reasons[0]?.text}`).join('\n')}` : 'No client is currently flagged.', links: [['Compliance Control Centre', '/compliance?view=control']] }
  }
  if (/due|deadline|this week|next week|calendar/.test(t)) {
    const rows = obligationRows(db, today, user).filter((r) => r.state !== 'filed' && r.days >= 0 && r.days <= 7)
    const by = rows.reduce((m, r) => { m[r.name] = (m[r.name] || 0) + 1; return m }, {})
    return { text: rows.length ? `${rows.length} filing(s) due in the next 7 days:\n${Object.entries(by).map(([k, v]) => `• ${k}: ${v}`).join('\n')}` : 'Nothing statutory is due in the next 7 days.', links: [['Calendar', '/compliance'], ['Due this week (list)', '/compliance?when=week&status=pending']] }
  }
  if (/leak|unbilled|fee|bill/.test(t)) {
    const l = leakage(db, today)
    return { text: `Estimated fee leakage ${inrShort(l.total)}:\n${Object.entries(l.byKind).filter(([, v]) => v).map(([k, v]) => `• ${k}: ${l.items.filter((x) => x.kind === k).length} item(s), ${inrShort(v)}`).join('\n')}`, links: [['Fee Leakage Detector', '/billing?tab=leakage']] }
  }
  if (/capacity|free|bandwidth|who can|workload|available/.test(t)) {
    const days = nextWorkingDays(db, today, 5); const team = db.users.filter((u) => u.billRate > 0 && u.active !== false)
    const g = workload(db, team.map((u) => u.id), days, today)
    const load = team.map((u) => { const cap = days.reduce((s, d) => s + g[u.id][d].capacity, 0); const h = days.reduce((s, d) => s + g[u.id][d].hours, 0); return { u, util: cap ? h / cap : 2 } }).sort((a, b) => a.util - b.util)
    return { text: `Most available over the next 5 working days:\n${load.slice(0, 4).map((x) => `• ${x.u.name} — ${Math.round(x.util * 100)}% booked`).join('\n')}\nMost stretched: ${load.at(-1).u.name} (${Math.round(load.at(-1).util * 100)}%).`, links: [['Open HRMS', '/people']] }
  }
  if (/how|sop|procedure|policy|process|steps/.test(t)) {
    const words = t.split(/\W+/).filter((w) => w.length > 3 && !['how', 'what', 'procedure', 'should'].includes(w))
    const hit = (db.knowledge || []).map((a) => ({ a, s: words.filter((w) => `${a.title} ${a.body}`.toLowerCase().includes(w)).length })).filter((x) => x.s).sort((x, y) => y.s - x.s)[0]
    if (hit) return { text: `From “${hit.a.title}” (v${hit.a.version}):\n${hit.a.body.slice(0, 420)}${hit.a.body.length > 420 ? '…' : ''}`, links: [['Open article', `/knowledge?a=${hit.a.id}`]] }
  }
  return { text: 'I can help with: what needs your attention, client summaries, compliance risk, deadlines, fee leakage, team capacity, firm SOPs and drafting reminders. Try one of the suggestions.', links: [] }
}

const welcome = (user) => ({ who: 'ai', text: `Hi ${firstName(user.name)} — ask me about your clients, deadlines, risk, fees or team capacity.`, links: [] })

export default function Assistant({ open, onOpen, onClose }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [msgs, setMsgs] = useState(() => [welcome(user)])
  const [q, setQ] = useState(''); const end = useRef(null); const inputRef = useRef(null)
  useEffect(() => { setMsgs([welcome(user)]); setQ('') }, [user.id]) // eslint-disable-line
  useEffect(() => { if (open) { end.current?.scrollIntoView({ behavior: 'smooth' }); inputRef.current?.focus() } }, [msgs, open])
  useEffect(() => {
    if (!open) return
    const h = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  const ask = (text) => { if (!text.trim()) return; const a = answer(db, user, today, text); setMsgs((m) => [...m, { who: 'me', text }, { who: 'ai', ...a }]); setQ('') }
  return (
    <div className="chatbot">
      {open ? (
        <section className="tile tile-t-indigo chat-panel" role="dialog" aria-label="AI Practice Assistant">
          <div className="tile-h" style={{ paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
            <span className="row gap-s">
              <span className="head-ic hi-indigo"><Sparkles size={14} /></span>
              <span><b className="small" style={{ display: 'block', lineHeight: 1.2 }}>AI Practice Assistant</b><span className="tiny faint">Permission-filtered firm data</span></span>
            </span>
            <div className="row gap-s">
              {msgs.length > 1 && <button type="button" className="icon-btn sm" onClick={() => setMsgs([welcome(user)])} aria-label="Clear chat" title="Clear chat"><RotateCcw size={14} /></button>}
              <button type="button" className="icon-btn sm" onClick={onClose} aria-label="Close assistant" title="Minimise"><X size={15} /></button>
            </div>
          </div>
          <div className="thread" style={{ flex: 1, maxHeight: 'none', padding: 12 }}>
            {msgs.map((m, i) => (
              <div key={i} className={`bubble ${m.who === 'me' ? 'out' : 'in'}`}>
                {m.text}
                {m.note && <div className="tiny faint mt-s">{m.note}</div>}
                {m.links?.length > 0 && (
                  <div className="row wrap gap-s mt-s">
                    {m.links.map(([l, to]) => (
                      <button key={to} type="button" className="chip t-accent" style={{ border: 0, cursor: 'pointer' }} onClick={() => { nav(to); if (window.innerWidth < 640) onClose?.() }}>
                        {l} <ArrowRight size={11} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {msgs.length < 3 && (
              <div className="row wrap gap-s mt-s">
                {SUGGEST.map((s) => <button key={s} type="button" className="quick-pill" style={{ whiteSpace: 'normal', textAlign: 'left', fontSize: 12, padding: '5px 10px' }} onClick={() => ask(s)}>{s}</button>)}
              </div>
            )}
            <div ref={end} />
          </div>
          <div className="row" style={{ padding: 10, borderTop: '1px solid var(--line)' }}>
            <input ref={inputRef} className="input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask(q)} placeholder="Ask anything about your practice…" aria-label="Ask AI Assistant" />
            <button type="button" className="icon-btn" onClick={() => ask(q)} disabled={!q.trim()} aria-label="Send"><Send size={16} /></button>
          </div>
          <div className="tiny faint" style={{ padding: '0 12px 10px' }}>Rule-based MVP · stays in browser · verify before acting on tax/financial matters.</div>
        </section>
      ) : (
        <Button variant="primary" className="ai-btn" icon={Sparkles} onClick={onOpen} style={{ borderRadius: 30, padding: '12px 18px', boxShadow: 'var(--shadow-lg)' }} aria-label="Open AI Assistant">
          AI Assistant
        </Button>
      )}
    </div>
  )
}
