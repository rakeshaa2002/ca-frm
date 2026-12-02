import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Mic, Sparkles, Building2, ListTodo, Receipt, Megaphone, FileText, ArrowRight, Send, CornerDownLeft } from 'lucide-react'
import { useApi, useDb, useSession, useToday, useRun } from '../store/hooks.js'
import { parseCommand, draftReminder } from '../domain/nl.js'
import { visibleEntityIds, canSeeEntity, can } from '../domain/rbac.js'
import { obligationRows, obligationBucket, visibleTasks, entityName, userName } from '../state/selectors.js'
import { OB_LABEL } from '../domain/compliance.js'
import { TASK_STATUS } from '../domain/tasks.js'
import { DOC_TYPES } from '../data/templates.js'
import { maskGstin, maskPan, inrP } from '../lib/format.js'
import { fmtShort, diffDays, addDays } from '../lib/dates.js'
import { Chip, Kbd, Button, Seg } from '../components/ui.jsx'
import { navFor } from './Shell.jsx'

export function filterObligations(rows, f, today) {
  return rows.filter((r) => {
    if ((f.status === 'na') !== (r.state === 'na')) return false // not-applicable filings show only when asked for
    if (f.rules?.length && !f.rules.includes(r.ruleCode)) return false
    if (f.categories?.length && !f.categories.includes(r.category)) return false
    if (f.states?.length && !f.states.includes(r.entity?.stateCode)) return false
    if (f.entityId && r.entityId !== f.entityId) return false
    if (f.staffId && r.task?.assigneeId !== f.staffId) return false
    if (f.status === 'pending' && (r.state === 'filed' || r.days > 30)) return false // actionable: overdue or due within 30 days
    if (f.date && r.due !== f.date) return false
    if (f.status === 'overdue' && !r.overdue) return false
    if (f.status === 'remaining' && r.state === 'filed') return false // every filing not yet done this year
    if (f.status === 'filed_late' && !(r.state === 'filed' && r.filedLate)) return false
    if (f.status === 'filed' && r.state !== 'filed') return false
    if (['soon', 'not_started', 'in_progress'].includes(f.status) && obligationBucket(r) !== f.status) return false
    if (f.status === 'waiting_client' && r.state !== 'waiting_client') return false
    if (f.status === 'review' && r.state !== 'ready_for_review') return false
    if (f.status === 'client_otp' && r.state !== 'client_otp') return false
    if (f.when === 'today' && r.due !== today) return false
    if (f.when === 'tomorrow' && r.due !== addDays(today, 1)) return false
    if (f.when === 'week' && (r.days < 0 || r.days > 7)) return false
    if (f.when === 'month' && r.due.slice(0, 7) !== today.slice(0, 7)) return false
    if (!f.status && !f.when && r.state === 'filed' && r.days < -20) return false
    if (!f.status && !f.when && r.days > 45) return false
    return true
  }).sort((a, b) => a.due.localeCompare(b.due))
}
export const obligationQuery = (f) => new URLSearchParams(Object.entries({ rule: f.rules?.join(','), cat: f.categories?.join(','), state: f.states?.join(','), status: f.status, when: f.when, entity: f.entityId, owner: f.staffId }).filter(([, v]) => v)).toString()

function DraftPanel({ parsed, db, user, onDone }) {
  const api = useApi(); const run = useRun(); const today = useToday()
  const e = parsed.entity
  const c = e?.contacts?.[0]
  const token = db.portalLinks.find((l) => l.entityId === e?.id)?.token
  const link = token ? `${window.location.origin}${window.location.pathname}#/portal/m/${token}` : 'your secure link'
  const deadline = useMemo(() => { const t = db.tasks.filter((x) => x.entityId === e?.id && x.status === 'waiting_client')[0]; if (!t) return null; const d = addDays(t.statutoryDue || t.dueDate, -1); return d > today ? fmtShort(d) : 'tomorrow' }, [db, e, today])
  const [tone, setTone] = useState(parsed.tone)
  const [channel, setChannel] = useState(parsed.channel === 'auto' ? (c?.whatsappConsent?.given ? 'whatsapp' : 'email') : parsed.channel)
  const [text, setText] = useState('')
  // follow the parse while the user is still typing (entity / tone / channel can change mid-sentence)
  useEffect(() => { setTone(parsed.tone) }, [parsed.tone])
  useEffect(() => { setChannel(parsed.channel === 'auto' ? (c?.whatsappConsent?.given ? 'whatsapp' : 'email') : parsed.channel) }, [parsed.channel, e?.id])
  // compare the document list by content: a data refresh must not overwrite a message being edited
  const docsKey = JSON.stringify(parsed.docs)
  useEffect(() => { setText(draftReminder({ entity: e, contact: c, docs: parsed.docs, tone, firmName: db.firm.name, link, deadline, staffName: user.name })) }, [tone, e?.id, c?.id, docsKey, db.firm.name, link, deadline, user.name])
  if (!e) return <div className="empty">I couldn’t tell which client — try including the client name.</div>
  if (!canSeeEntity(db, user, e.id)) return <div className="empty">You don’t have access to {e.tradeName}.</div>
  const send = () => {
    const ok = run(() => {
      const r = api.clients.sendMessage({ entityId: e.id, channel, body: text, subject: 'Documents pending' })
      const open = db.docRequests.filter((x) => x.entityId === e.id && ['requested', 'rejected'].includes(x.status)).map((x) => x.docType)
      const missing = parsed.docs.map((d) => d.key).filter((k) => !open.includes(k))
      if (missing.length) api.docs.request({ entityId: e.id, docTypes: missing, taskId: db.tasks.find((t) => t.entityId === e.id && ['in_progress', 'waiting_client'].includes(t.status))?.id || null })
      return r
    }, `Sent to ${c?.name || e.tradeName} via ${channel}`)
    if (ok) onDone()
  }
  return (
    <div className="col" style={{ padding: 10 }}>
      <div className="row sb wrap"><span className="small muted">To <b>{c?.name}</b> · {e.tradeName}</span>
        <div className="row gap-s"><Seg value={tone} onChange={setTone} options={[['polite', 'Polite'], ['firm', 'Firm']]} /><Seg value={channel} onChange={setChannel} options={[['whatsapp', 'WhatsApp'], ['email', 'Email'], ['portal', 'Portal']]} /></div></div>
      {channel === 'whatsapp' && !c?.whatsappConsent?.given && <Chip tone="bad" dot>No WhatsApp consent — choose email or portal</Chip>}
      <textarea className="textarea" rows={8} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div className="row sb"><span className="tiny faint">Draft generated from a template — edit before sending. Missing documents are also added to the client’s checklist.</span><Button variant="primary" icon={Send} onClick={send} disabled={channel === 'whatsapp' && !c?.whatsappConsent?.given}>Send</Button></div>
    </div>
  )
}

export default function CommandBar({ onClose, voice, setTheme }) {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const inputRef = useRef(null)
  const recRef = useRef(null)
  const ents = useMemo(() => { const ids = visibleEntityIds(db, user); return db.entities.filter((e) => ids.has(e.id)) }, [db, user])
  const parsed = useMemo(() => parseCommand(q, { entities: ents, users: db.users.filter((u) => !['client', 'support'].includes(u.role)) }), [q, ents, db.users])
  const go = (to) => { onClose(); nav(to) }

  const startVoice = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) { setHeard('Voice input is not supported in this browser — type instead (Chrome / Edge support it).'); return }
    if (listening) { recRef.current?.stop(); return }
    const r = new SR(); r.lang = 'en-IN'; r.interimResults = true; recRef.current = r
    r.onresult = (ev) => { const t = [...ev.results].map((x) => x[0].transcript).join(' '); setQ(t); setHeard('') }
    r.onerror = () => { setListening(false); setHeard('Didn’t catch that — try again or type.') }
    r.onend = () => setListening(false)
    setListening(true); r.start()
  }
  useEffect(() => { inputRef.current?.focus(); if (voice) startVoice() }, []) // eslint-disable-line

  const results = useMemo(() => {
    const out = []
    const t = q.trim().toLowerCase()
    if (parsed.intent === 'obligations') {
      const rows = filterObligations(obligationRows(db, today, user), parsed.filters, today)
      out.push({ group: 'Answer', kind: 'obligations', rows, run: () => go(`/compliance?${obligationQuery(parsed.filters)}`), label: `Open ${rows.length} filing(s) in Compliance` })
    } else if (parsed.intent === 'tasks') {
      let rows = visibleTasks(db, user).filter((x) => !['filed', 'completed', 'archived'].includes(x.status))
      if (parsed.filters.staffId) rows = rows.filter((x) => x.assigneeId === parsed.filters.staffId)
      if (parsed.filters.entityId) rows = rows.filter((x) => x.entityId === parsed.filters.entityId)
      if (parsed.filters.status === 'overdue') rows = rows.filter((x) => x.dueDate < today)
      if (parsed.filters.status === 'waiting_client') rows = rows.filter((x) => x.status === 'waiting_client')
      out.push({ group: 'Answer', kind: 'tasks', rows, run: () => go(`/work?${new URLSearchParams(Object.entries({ owner: parsed.filters.staffId, entity: parsed.filters.entityId, status: parsed.filters.status }).filter(([, v]) => v))}`), label: `Open ${rows.length} task(s) in Tasks Management` })
    } else if (parsed.intent === 'draft') out.push({ group: 'Answer', kind: 'draft' })
    else if (parsed.intent === 'voucher') out.push({ group: 'Action', icon: Receipt, label: `New ${parsed.type.replace('_', ' ')} voucher${parsed.entity ? ` — ${parsed.entity.tradeName}` : ''}`, run: () => go(parsed.entity?.booksEnabled ? `/accounting/${parsed.entity.id}/voucher?type=${parsed.type}` : '/accounting') })
    else if (parsed.intent === 'report') out.push({ group: 'Action', icon: Receipt, label: `Open ${parsed.chips[1].v} — ${parsed.entity.tradeName}`, run: () => go(parsed.entity.booksEnabled ? (['tb', 'pnl', 'bs', 'cf'].includes(parsed.report) ? `/accounting/${parsed.entity.id}/reports?r=${parsed.report}` : `/accounting/${parsed.entity.id}/${parsed.report === 'bank' ? 'banking' : parsed.report}`) : `/clients/${parsed.entity.id}`) })
    else if (parsed.intent === 'books') out.push({ group: 'Action', icon: Receipt, label: `Open books — ${parsed.entity.tradeName}`, run: () => go(parsed.entity.booksEnabled ? `/accounting/${parsed.entity.id}` : `/clients/${parsed.entity.id}`) })
    else if (parsed.intent === 'capacity') out.push({ group: 'Action', icon: ListTodo, label: 'Open team capacity heatmap', run: () => go(can(user, 'tasks.assign') ? '/work/board' : '/work/kanban') })
    else if (parsed.intent === 'navigate') out.push({ group: 'Action', icon: ArrowRight, label: `Go to ${parsed.chips[0].v}`, run: () => go(parsed.to) })
    else if (parsed.intent === 'theme') out.push({ group: 'Action', icon: Sparkles, label: `Switch to ${parsed.theme} mode`, run: () => { setTheme(parsed.theme); onClose() } })
    if (t.length >= 2) {
      const raw = t.toUpperCase().replace(/\s/g, '')
      for (const e of ents.filter((e) => `${e.legalName} ${e.tradeName} ${e.city}`.toLowerCase().includes(t) || e.pan === raw || e.gstins.some((g) => g.gstin === raw)).slice(0, 5)) out.push({ group: 'Clients', icon: Building2, label: e.tradeName, sub: `${e.type} · PAN ${maskPan(e.pan)}${e.gstins[0] ? ` · GSTIN ${maskGstin(e.gstins[0].gstin)}` : ''}`, run: () => go(`/clients/${e.id}`) })
      for (const x of visibleTasks(db, user).filter((x) => `${x.title} ${entityName(db, x.entityId)}`.toLowerCase().includes(t)).slice(0, 5)) out.push({ group: 'Tasks', icon: ListTodo, label: x.title, sub: `${entityName(db, x.entityId)} · ${TASK_STATUS[x.status].label} · ${userName(db, x.assigneeId)}`, run: () => go(`/work/task/${x.id}`) })
      for (const l of db.leads.filter((l) => `${l.name} ${l.company}`.toLowerCase().includes(t)).slice(0, 3)) if (user.role !== 'article') out.push({ group: 'Leads', icon: Megaphone, label: l.company || l.name, sub: `${l.name} · ${l.stage}`, run: () => go(`/leads/${l.id}`) })
      const vis = new Set(ents.map((e) => e.id))
      for (const j of db.books.journals.filter((j) => vis.has(j.entityId) && j.number && (j.number.toLowerCase().includes(t) || (j.narration || '').toLowerCase().includes(t))).slice(0, 4)) out.push({ group: 'Vouchers', icon: Receipt, label: `${j.number} · ${inrP(j.lines.reduce((s, l) => s + (l.dr || 0), 0))}`, sub: `${entityName(db, j.entityId)} · ${j.narration}`, run: () => go(`/accounting/${j.entityId}/daybook?open=${j.id}`) })
      for (const d of db.documents.filter((d) => vis.has(d.entityId) && d.title.toLowerCase().includes(t)).slice(0, 3)) out.push({ group: 'Documents', icon: FileText, label: d.title, sub: entityName(db, d.entityId), run: () => go(`/documents?entity=${d.entityId}`) })
      for (const n of navFor(user).filter((n) => n.label.toLowerCase().includes(t))) out.push({ group: 'Pages', icon: n.icon, label: n.label, run: () => go(n.to) })
    }
    return out
  }, [q, parsed, db, user, today, ents]) // eslint-disable-line
  const actionable = results.filter((r) => r.run)
  useEffect(() => setSel(0), [q])
  const onKey = (e) => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(actionable.length - 1, s + 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
    if (e.key === 'Enter' && actionable[sel]) actionable[sel].run()
  }
  const SUGGEST = ['Show me all GST clients in Karnataka with pending GSTR-3B filings', 'Draft a polite reminder to Sharma Traders for bank statements', 'Overdue tasks for Meera', 'Trial balance for Bluepeak', 'Who has capacity this week?', 'New payment voucher for Sharma Traders']
  let groupShown = null
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk" role="dialog" aria-label="Command bar">
        <div className="cmdk-in">
          <Search size={18} style={{ color: '#4f46e5' }} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search clients, tasks, vouchers — or ask in plain English" aria-label="Command" />
          <button className={`icon-btn ${listening ? 'mic-live' : ''}`} onClick={startVoice} aria-label="Speak a command" title="Speak (en-IN)"><Mic size={17} /></button>
          <Kbd>Esc</Kbd>
        </div>
        {parsed.chips?.length > 0 && <div className="row wrap" style={{ padding: '8px 16px 0', gap: 6 }}><span className="tiny faint">Understood:</span>{parsed.chips.map((c, i) => <Chip key={i} tone="accent">{c.k}: {c.v}</Chip>)}</div>}
        {(heard || listening) && <div className="tiny muted" style={{ padding: '6px 16px 0' }}>{listening ? 'Listening… speak now' : heard}</div>}
        <div className="cmdk-res">
          {!q && <><div className="cmdk-group">Try</div>{SUGGEST.map((s) => <div key={s} className="cmdk-item" onClick={() => setQ(s)}><Sparkles size={15} style={{ color: '#6366f1' }} /><span className="small">{s}</span></div>)}</>}
          {results.map((r, i) => {
            const head = r.group !== groupShown ? <div className="cmdk-group" key={`g${i}`}>{r.group}</div> : null
            groupShown = r.group
            if (r.kind === 'draft') return [head, <DraftPanel key="d" parsed={parsed} db={db} user={user} onDone={onClose} />]
            if (r.kind === 'obligations' || r.kind === 'tasks') {
              const idx = actionable.indexOf(r)
              return [head, (
                <div key={`a${i}`} style={{ padding: '4px 8px' }}>
                  {r.rows.length === 0 ? <div className="empty small">Nothing matches.</div> : (
                    <table className="table dense"><tbody>{r.rows.slice(0, 8).map((x) => (
                      <tr key={x.id} className="click" onClick={() => go(x.task ? `/work/task/${x.task.id}` : r.kind === 'tasks' ? `/work/task/${x.id}` : `/clients/${x.entityId}`)}>
                        <td className="small"><b>{r.kind === 'tasks' ? x.title : x.entity?.tradeName}</b><div className="tiny muted">{r.kind === 'tasks' ? entityName(db, x.entityId) : `${x.name} · ${x.period.label}${x.gstin ? ` · ${maskGstin(x.gstin)}` : ''}`}</div></td>
                        <td className="small nowrap">{fmtShort(r.kind === 'tasks' ? x.dueDate : x.due)} <span className="faint">({diffDays(r.kind === 'tasks' ? x.dueDate : x.due, today)}d)</span></td>
                        <td>{r.kind === 'tasks' ? <Chip tone={TASK_STATUS[x.status].tone} dot>{TASK_STATUS[x.status].label}</Chip> : <Chip tone={x.overdue ? 'bad' : OB_LABEL[x.state]?.[1]} dot pulse={x.overdue}>{x.overdue ? 'Overdue' : OB_LABEL[x.state]?.[0]}</Chip>}</td>
                        <td className="small muted">{userName(db, (r.kind === 'tasks' ? x : x.task)?.assigneeId)}</td>
                      </tr>))}</tbody></table>
                  )}
                  <div className={`cmdk-item ${sel === idx ? 'sel' : ''}`} onClick={r.run}><ArrowRight size={15} /><span className="small bold">{r.label}</span><span className="grow" /><CornerDownLeft size={14} className="faint" /></div>
                </div>
              )]
            }
            const idx = actionable.indexOf(r)
            return [head, <div key={`r${i}`} className={`cmdk-item ${sel === idx ? 'sel' : ''}`} onClick={r.run} onMouseEnter={() => setSel(idx)}>{r.icon && <r.icon size={15} className="faint" />}<span className="grow"><span className="small bold">{r.label}</span>{r.sub && <span className="tiny muted" style={{ display: 'block' }}>{r.sub}</span>}</span></div>]
          })}
          {q && !results.length && <div className="empty small">No matches. Try “overdue GST filings”, a client name, PAN or voucher number.</div>}
        </div>
        <div className="row tiny faint" style={{ padding: '8px 16px', borderTop: '1px solid var(--line)' }}><Kbd>↑↓</Kbd> move <Kbd>Enter</Kbd> open · PAN/GSTIN are masked in search results · results respect your permissions</div>
      </div>
    </div>
  )
}
export const docLabel = (k) => DOC_TYPES[k] || k
