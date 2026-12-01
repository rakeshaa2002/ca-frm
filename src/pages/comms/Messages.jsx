// Communication → Messages: two boxes (awaiting / overdue response), channels, the conversation list with search
// and filter, and the open conversation with a box to type in. Every count comes from conversations().
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MessageCircle, Mail, Globe, Hash, Inbox, Hourglass, AlarmClock, Search, ListFilter, Send, Plus, ArrowLeft, CheckCheck, MessageSquare, StickyNote } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, IconButton, Empty, Field, Modal } from '../../components/ui.jsx'
import CountBox from '../../components/CountBox.jsx'
import { can, visibleEntityIds } from '../../domain/rbac.js'
import { CHANNELS, SEND_CHANNELS } from '../../domain/comms.js'
import { QUERY_STATUS, resolveBlock } from '../../domain/queries.js'
import { conversations, entityName, userName } from '../../state/selectors.js'
import { fmtDateTime, timeAgo } from '../../lib/dates.js'
import '../../styles/comms.css'

const ICON = { all: Inbox, whatsapp: MessageCircle, email: Mail, portal: Globe, internal: Hash }
const DAYS = [['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]
const channelName = (c) => (c.kind === 'team' || c.kind === 'note' ? 'Internal' : c.kind === 'query' ? 'Query' : CHANNELS[c.channel])

// a client and channel with no messages yet, so the first one can be written
function blankConversation(db, user, id) {
  const [channel, entityId] = (id || '').split(':')
  if (!SEND_CHANNELS.includes(channel) || !can(user, 'comms.view') || !visibleEntityIds(db, user).has(entityId)) return null
  const note = channel === 'note'
  return { id, kind: note ? 'note' : 'client', channel: note ? 'internal' : channel, entityId, title: entityName(db, entityId), sub: note ? 'Internal notes' : '', subject: '', messages: [], awaiting: false, overdue: false }
}

const WaitChip = ({ c }) => (!c.awaiting ? null : <Chip tone={c.overdue ? 'bad' : 'warn'} dot title={`Reply by ${fmtDateTime(c.dueAt)}`}>{c.overdue ? 'Overdue' : 'Awaiting response'}</Chip>)

function Thread({ c, draft, setDraft, onBack }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [internal, setInternal] = useState(false)
  const [subject, setSubject] = useState(c.subject ? (/^re:/i.test(c.subject) ? c.subject : `Re: ${c.subject}`) : '')
  const body = useRef(null)
  useEffect(() => { if (body.current) body.current.scrollTop = body.current.scrollHeight }, [c.id, c.messages.length])
  const client = db.entities.find((e) => e.id === c.entityId)
  const contact = client?.contacts?.[0]
  const noConsent = c.kind === 'client' && c.channel === 'whatsapp' && !contact?.whatsappConsent?.given
  const closed = c.kind === 'query' && c.query.status === 'closed'
  const text = draft.trim()
  const ready = text && !noConsent && !closed && !(c.channel === 'email' && !subject.trim())
  const send = () => {
    if (!ready) return
    const sent = c.kind === 'team' ? run(() => api.practice.postChat(c.id.slice(5), text))
      : c.kind === 'query' ? run(() => api.practice.replyQuery(c.query.id, { text, internal }), internal ? 'Internal note added' : 'Reply sent to the client portal')
        : run(() => api.clients.sendMessage({ entityId: c.entityId, channel: c.kind === 'note' ? 'note' : c.channel, body: text, subject: c.channel === 'email' ? subject.trim() : '' }), c.kind === 'note' ? 'Note saved' : 'Message sent')
    if (sent !== undefined) setDraft('')
  }
  const hint = c.kind === 'team' ? `Message ${c.title} (use @name to mention someone)` : c.kind === 'note' || internal ? 'Type an internal note…' : 'Type a message…'
  return (
    <section className="cm-thread" aria-label={`Conversation: ${c.title}`}>
      <header className="cm-head">
        <IconButton icon={ArrowLeft} label="Back to conversations" className="cm-back" onClick={onBack} />
        <div className="grow" style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{c.title}</b><span className="tiny muted ellipsis" style={{ display: 'block' }}>{channelName(c)}{c.sub ? ` · ${c.sub}` : contact ? ` · ${contact.name}` : ''}</span></div>
        <WaitChip c={c} />
        {c.entityId && can(user, 'clients.view') && <Button size="xs" onClick={() => nav(`/clients/${c.entityId}`)}>Open client</Button>}
        {c.kind === 'query' && <Button size="xs" onClick={() => nav('/queries')}>All queries</Button>}
        {c.kind === 'client' && c.awaiting && <Button size="xs" icon={CheckCheck} onClick={() => run(() => api.clients.noReplyNeeded(c.entityId, c.channel), 'Marked: no reply needed')}>No reply needed</Button>}
        {c.kind === 'query' && !c.awaiting && <Chip tone={QUERY_STATUS[c.query.status][1]} dot>{QUERY_STATUS[c.query.status][0]}</Chip>}
        {c.kind === 'query' && (closed ? <Button size="xs" onClick={() => run(() => api.practice.setQuery(c.query.id, { status: 'open' }), 'Query reopened')}>Reopen</Button>
          : <Button size="xs" icon={CheckCheck} disabled={!!resolveBlock(c.query)} title={resolveBlock(c.query)} onClick={() => run(() => api.practice.setQuery(c.query.id, { status: 'closed' }), 'Query resolved')}>Resolve</Button>)}
      </header>
      <div className="cm-body" ref={body}>
        {!c.messages.length && <Empty icon={MessageSquare} title="No messages yet">Type the first one below.</Empty>}
        {c.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.side}`}>
            <div className="tiny muted" style={{ marginBottom: 2 }}><b>{m.by ? (m.by === 'system' ? 'Automatic' : userName(db, m.by)) : contact?.name || 'Client'}</b>{m.logged ? ' (logged for the client)' : ''}{m.auto && m.by !== 'system' ? ' · automatic' : ''} · {fmtDateTime(m.at)}{m.side === 'out' && m.status ? ` · ${m.status}` : ''}{m.side === 'note' ? ' · internal note' : ''}</div>
            {m.subject && <div className="small bold">{m.subject}</div>}
            {m.text}
          </div>
        ))}
      </div>
      <footer className="cm-type">
        {c.awaiting && <div className="tiny" style={{ color: c.overdue ? 'var(--bad)' : 'var(--text-2)' }}>Client waiting since {fmtDateTime(c.since)}. {c.overdue ? 'Reply was due' : 'Reply by'} {fmtDateTime(c.dueAt)}.</div>}
        {noConsent && <div className="callout small">{contact?.name || 'This client'} has not agreed to WhatsApp messages. Use email or the portal instead.</div>}
        {closed && <div className="callout small">This query is resolved. Reopen it to reply.</div>}
        {c.channel === 'email' && <input className="input" aria-label="Email subject" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />}
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <textarea className="textarea grow" rows={2} aria-label="Type a message" placeholder={hint} disabled={noConsent || closed} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          <Button variant="primary" icon={Send} disabled={!ready} onClick={send}>{c.kind === 'note' || internal ? 'Save' : 'Send'}</Button>
        </div>
        <div className="row tiny muted">{c.kind === 'query' && !closed && <label className="row gap-s"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Internal note (the client can’t see it)</label>}<span className="grow" />{c.channel === 'internal' ? 'Staff only: clients never see this' : 'Enter to send, Shift + Enter for a new line'}</div>
      </footer>
    </section>
  )
}

function NewMessage({ entities, channel, onClose, onStart }) {
  const [entityId, setEntity] = useState(''); const [ch, setCh] = useState(channel)
  return (
    <Modal title="New message" center onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!entityId} onClick={() => onStart(`${ch}:${entityId}`)}>Continue</Button></>}>
      <div className="form-grid">
        <Field label="Client"><select className="select" autoFocus value={entityId} onChange={(e) => setEntity(e.target.value)}><option value="">Choose…</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        <Field label="Channel"><select className="select" value={ch} onChange={(e) => setCh(e.target.value)}><option value="whatsapp">WhatsApp</option><option value="email">Email</option><option value="portal">Client portal</option><option value="note">Internal note</option></select></Field>
      </div>
    </Modal>
  )
}

export default function Messages() {
  const { db } = useDb(); const { user } = useSession()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [drafts, setDrafts] = useState({}); const [composing, setComposing] = useState(false)
  const f = { client: sp.get('client') || '', days: sp.get('days') || '' }
  const [filtering, setFiltering] = useState(!!(f.client || f.days))
  const channel = CHANNELS[sp.get('channel')] ? sp.get('channel') : 'all'
  const show = ['awaiting', 'overdue'].includes(sp.get('show')) ? sp.get('show') : ''
  const set = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); setSp(n) }

  const staff = can(user, 'comms.view') // everyone else with chat sees internal channels only
  const all = conversations(db, user)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const since = f.days ? Date.now() - Number(f.days) * 86400000 : 0
  const filtered = all.filter((c) => (!f.client || c.entityId === f.client) && (!since || c.lastAt >= since)
    && (!words.length || ((text) => words.every((w) => text.includes(w)))(`${c.title} ${c.sub} ${c.messages.map((m) => `${m.subject || ''} ${m.text}`).join(' ')}`.toLowerCase())))
  const inShow = (c) => !show || c[show]
  const inChannel = (c) => channel === 'all' || c.channel === channel
  const list = filtered.filter((c) => inShow(c) && inChannel(c)).sort((a, b) => (show ? a.dueAt - b.dueAt : 0))
  const count = (key) => filtered.filter((c) => inChannel(c) && c[key]).length
  const id = sp.get('c') || (sp.get('ch') ? `team:${sp.get('ch')}` : '') // older team-chat links use ?ch=
  const open = id ? all.find((c) => c.id === id) || blankConversation(db, user, id) : null
  const entities = db.entities.filter((e) => visibleEntityIds(db, user).has(e.id))
  const active = [f.client, f.days].filter(Boolean).length
  const heading = { awaiting: 'Awaiting response', overdue: 'Overdue response' }[show] || (channel === 'all' ? 'All conversations' : CHANNELS[channel])
  const openOne = (x) => { const n = new URLSearchParams(sp); n.delete('ch'); n.delete('tab'); if (x) n.set('c', x); else n.delete('c'); setSp(n) }
  return (
    <>
      {staff && <div className={`cw-boxes cm-boxes mb ${open ? 'is-open' : ''}`}>
        <CountBox icon={Hourglass} label="Awaiting response" value={count('awaiting')} tone={count('awaiting') ? 'warn' : undefined} sub="clients waiting for our reply" on={show === 'awaiting'} onClick={() => set({ show: show === 'awaiting' ? '' : 'awaiting' })} />
        <CountBox icon={AlarmClock} label="Overdue response" value={count('overdue')} tone={count('overdue') ? 'bad' : undefined} sub="of those, past the reply time" on={show === 'overdue'} onClick={() => set({ show: show === 'overdue' ? '' : 'overdue' })} />
      </div>}
      <div className={`cm-grid ${open ? 'is-open' : ''}`}>
        <Tile title="Channels" className="cm-channels">
          <div className="cm-ch-list">{['all', ...Object.keys(CHANNELS)].filter((k) => staff || ['all', 'internal'].includes(k)).map((k) => { const I = ICON[k]; const n = filtered.filter((c) => inShow(c) && (k === 'all' || c.channel === k)).length; return (
            <button key={k} type="button" aria-pressed={channel === k} className={`cm-ch ${channel === k ? 'on' : ''}`} onClick={() => set({ channel: k === 'all' ? '' : k })}><I size={15} /><span className="grow">{k === 'all' ? 'All' : CHANNELS[k]}</span><span className="tiny muted num">{n}</span></button>
          ) })}</div>
        </Tile>
        <div className="tile cm-main">
          <div className="cm-tools">
            <b style={{ fontSize: 15 }} className="cm-title">{heading} ({list.length})</b>
            <label className="search-pill cm-search"><Search size={15} /><input aria-label="Search messages" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client or message" /></label>
            <Button icon={ListFilter} aria-expanded={filtering} onClick={() => setFiltering((v) => !v)}>Filter{active ? ` (${active})` : ''}</Button>
            {staff && <Button variant="primary" icon={Plus} onClick={() => setComposing(true)}>New message</Button>}
          </div>
          {filtering && <div className="row wrap cm-filters">
            {staff && <select className="select" style={{ width: 'auto' }} aria-label="Client" value={f.client} onChange={(e) => set({ client: e.target.value })}><option value="">All clients</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select>}
            <select className="select" style={{ width: 'auto' }} aria-label="Last message" value={f.days} onChange={(e) => set({ days: e.target.value })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            {active > 0 && <Button size="sm" onClick={() => set({ client: '', days: '' })}>Clear</Button>}
          </div>}
          <div className="cm-split">
            <div className="cm-list">
              {!list.length && <Empty icon={MessageSquare} title={show ? 'Nobody is waiting' : 'No conversations'}>{show ? 'Every client message here has an answer.' : 'Try another channel, search or filter.'}</Empty>}
              {list.map((c) => { const last = c.messages.at(-1); const I = c.kind === 'note' ? StickyNote : ICON[c.channel]; return (
                <button key={c.id} type="button" aria-current={open?.id === c.id} className={`cm-item ${open?.id === c.id ? 'on' : ''}`} onClick={() => openOne(c.id)}>
                  <I size={15} className="faint" style={{ flex: 'none', marginTop: 2 }} aria-label={channelName(c)} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="row sb" style={{ gap: 8 }}><b className="small ellipsis">{c.title}</b><span className="tiny faint nowrap">{c.lastAt ? timeAgo(c.lastAt) : ''}</span></span>
                    {c.sub && <span className="tiny ellipsis" style={{ display: 'block' }}>{c.sub}</span>}
                    <span className="tiny muted ellipsis" style={{ display: 'block' }}>{last ? `${last.auto ? 'Automatic: ' : last.by === user.id ? 'You: ' : ''}${last.text}` : 'No messages yet'}</span>
                    {c.awaiting && <span style={{ display: 'block', marginTop: 4 }}><WaitChip c={c} /></span>}
                  </span>
                </button>
              ) })}
            </div>
            {open ? <Thread key={open.id} c={open} draft={drafts[open.id] || ''} setDraft={(v) => setDrafts((d) => ({ ...d, [open.id]: v }))} onBack={() => openOne('')} /> : <div className="cm-thread cm-none"><Empty icon={MessageSquare} title="Choose a conversation">Its messages and the box to type in open here.</Empty></div>}
          </div>
        </div>
      </div>
      {composing && <NewMessage entities={entities} channel={channel === 'internal' ? 'note' : channel === 'all' ? 'whatsapp' : channel} onClose={() => setComposing(false)} onStart={(x) => { setComposing(false); openOne(x) }} />}
    </>
  )
}
