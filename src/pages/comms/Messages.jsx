// Communication: one full-screen chat. Left: the chat list (search, filters, counts). Right: the open chat, with
// audio / video calls in client, team and direct chats. Every count comes from conversations().
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Mail, Hash, Search, ListFilter, SquarePen, ArrowLeft, CheckCheck, MessageSquare, StickyNote, UserRound, Building2, MessageCircleQuestion, X, RotateCcw } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.js'
import { Chip, Button, Confirm, IconButton, Empty, Field, Modal, Avatar, Seg } from '../../components/ui.jsx'
import RowMenu from '../../components/RowMenu.jsx'
import { CallButtons, ChatMessages, Composer, usePresence, useSeen } from '../../components/chat.jsx'
import { ROLES, can, visibleEntityIds } from '../../domain/rbac.js'
import { chatPeople, clientRoom, dmPeople, getRoom, messagePreview, readUpTo, ringList } from '../../domain/chat.js'
import { CHANNELS } from '../../domain/comms.js'
import { QUERY_STATUS, resolveBlock } from '../../domain/queries.js'
import { conversations, entityName, isFormer, userName } from '../../state/selectors.js'
import { removeFile } from '../../lib/chatFiles.js'
import { firstName } from '../../lib/format.js'
import { fmtDateTime, fmtShort, fmtTime, isoOfMs, todayIso } from '../../lib/dates.js'
import '../../styles/comms.css'

const DAYS = [['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]
const SHOW = { unread: 'Unread', awaiting: 'Awaiting response', overdue: 'Overdue' }
const KIND_ICON = { team: Hash, note: StickyNote, query: MessageCircleQuestion, email: Mail }
const iconOf = (c) => (c.channel === 'email' ? KIND_ICON.email : KIND_ICON[c.kind])
const isChat = (c) => ['client', 'dm', 'team'].includes(c.kind) && c.channel !== 'email' // has calls, files, voice and read ticks
const listTime = (at) => (!at ? '' : isoOfMs(at) === todayIso() ? fmtTime(at) : fmtShort(isoOfMs(at)))

// a client chat, email or note with no messages yet, so the first one can be written
function blankConversation(db, user, id) {
  const [channel, entityId] = (id || '').split(':')
  if (!['portal', 'email', 'note'].includes(channel) || !can(user, 'comms.view') || !visibleEntityIds(db, user).has(entityId)) return null
  const note = channel === 'note'
  return { id, kind: note ? 'note' : 'client', channel: note ? 'internal' : channel, channelId: channel === 'portal' ? clientRoom(entityId) : undefined, entityId, title: entityName(db, entityId), sub: note ? 'Internal notes' : '', subject: '', messages: [], unread: 0, awaiting: false, overdue: false }
}

function ChatIcon({ c, size, online }) {
  const I = iconOf(c)
  return <span className="cm-av" style={{ width: size, height: size }}>{I ? <span className="cm-av-icon"><I size={Math.round(size * 0.45)} /></span> : <Avatar name={c.title} size={size} />}{online && <i className="cm-online" title="Online" />}</span>
}
const WaitChip = ({ c }) => (!c.awaiting ? null : <Chip tone={c.overdue ? 'bad' : 'warn'} dot title={`Reply by ${fmtDateTime(c.dueAt)}`}>{c.overdue ? 'Overdue' : 'Awaiting response'}</Chip>)

function Thread({ c, draft, setDraft, onBack }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const live = usePresence()
  const [internal, setInternal] = useState(false); const [replyId, setReplyId] = useState(null); const [deleting, setDeleting] = useState(null); const [find, setFind] = useState(null)
  const [subject, setSubject] = useState(c.subject ? (/^re:/i.test(c.subject) ? c.subject : `Re: ${c.subject}`) : '')
  const chat = isChat(c); const room = chat ? getRoom(db, c.channelId) : null
  const team = c.kind === 'team'; const dm = c.kind === 'dm'; const client = c.kind === 'client'
  const contact = db.entities.find((e) => e.id === c.entityId)?.contacts?.[0]
  const gone = dm && !dmPeople(db, user).some((u) => u.id === c.otherId)
  const closed = c.kind === 'query' && c.query.status === 'closed'
  const email = c.channel === 'email'
  const last = c.messages.at(-1)
  useSeen(user.id, room?.id, last?.id, c.unread > 0)

  // ── messages, as the shared list shows them ──
  const readAt = room ? readUpTo(db, room, user) : 0
  const nameOf = (m) => (m.by ? (m.by === 'system' ? 'Automatic' : userName(db, m.by)) : contact?.name || 'Client')
  const items = c.messages.map((m) => {
    const mine = m.side === 'out'; const quoted = m.replyTo && c.messages.find((x) => x.id === m.replyTo)
    return {
      ...m, mine, note: m.side === 'note',
      name: dm || (mine && m.by === user.id) ? '' : nameOf(m),
      label: [m.side === 'note' && 'internal note', m.logged && 'logged for the client', m.auto && m.by !== 'system' && 'automatic', m.via && `via ${m.via}`, mine && m.status === 'failed' && 'not delivered'].filter(Boolean).join(' · '),
      reply: m.replyTo ? { id: quoted?.id, name: !quoted ? '' : quoted.by === user.id ? 'You' : nameOf(quoted), text: quoted ? messagePreview(quoted) : 'Message not available' } : null,
      tick: room && mine && !m.call && !m.via && m.status !== 'failed' ? (readAt >= m.at ? 'read' : 'sent') : null,
    }
  })
  const reply = items.find((m) => m.id === replyId && !m.deleted) || null

  const send = ({ text, file, replyTo }) => {
    const sent = team || dm ? run(() => api.practice.postChat(c.channelId, text, { file, replyTo }))
      : c.kind === 'query' ? run(() => api.practice.replyQuery(c.query.id, { text, internal }), internal ? 'Internal note added' : undefined)
        : run(() => api.clients.sendMessage({ entityId: c.entityId, channel: c.kind === 'note' ? 'note' : c.channel, body: text, subject: email ? subject.trim() : '', file, replyTo }))
    if (sent === undefined) return false
    setDraft('')
    return true
  }
  const remove = () => {
    const fileId = run(() => api.practice.deleteChat(deleting.id), 'Message deleted')
    if (fileId === undefined) return
    if (fileId) removeFile(fileId).catch((e) => console.warn('chat file', e))
    setDeleting(null)
  }

  // ── header: who this is, and what they are doing now ──
  const people = room ? chatPeople(db, room).filter((u) => u.id !== user.id && (!client || u.role === 'client')) : []
  const typing = ((room && live.typing.get(room.id)) || []).filter((id) => people.some((u) => u.id === id))
  const online = people.filter((u) => live.online.has(u.id))
  const status = typing.length ? (team ? `${firstName(userName(db, typing[0]))} is typing…` : 'typing…')
    : dm ? (online.length ? 'Online' : ROLES[db.users.find((u) => u.id === c.otherId)?.role]?.label)
      : team ? (room.members ? ['You', ...people.map((u) => firstName(u.name))].join(', ') : `Everyone (${people.length + 1})`) + (online.length ? ` · ${online.length} online` : '')
        : client ? `${email ? 'Email' : online.length ? 'Online' : 'Client'}${contact ? ` · ${contact.name}` : ''}`
          : c.sub
  const blocked = gone ? 'This person can no longer use chat' : client && room && !ringList(db, room, user).length ? 'This client has not used the portal yet. Send them a magic link first' : ''
  const menu = [
    c.entityId && can(user, 'clients.view') && { label: 'Open client', icon: Building2, onClick: () => nav(`/clients/${c.entityId}`) },
    c.kind === 'query' && { label: 'All queries', icon: MessageCircleQuestion, onClick: () => nav('/queries') },
    { label: 'Search in this chat', icon: Search, onClick: () => setFind('') },
  ].filter(Boolean)
  return (
    <section className="cm-thread" aria-label={`Conversation: ${c.title}`}>
      <header className="cm-head">
        <IconButton icon={ArrowLeft} label="Back to chats" className="cm-back" onClick={onBack} />
        <ChatIcon c={c} size={40} online={(dm || client) && !email && online.length > 0} />
        <div className="grow" style={{ minWidth: 0 }}><b className="ellipsis cm-who">{c.title}</b><span className={`tiny ellipsis cm-status ${typing.length ? 'typing' : ''}`}>{status}</span></div>
        <WaitChip c={c} />
        {client && c.awaiting && <Button size="xs" icon={CheckCheck} onClick={() => run(() => api.clients.noReplyNeeded(c.entityId, c.channel), 'Marked: no reply needed')}>No reply needed</Button>}
        {c.kind === 'query' && !c.awaiting && <Chip tone={QUERY_STATUS[c.query.status][1]} dot>{QUERY_STATUS[c.query.status][0]}</Chip>}
        {c.kind === 'query' && (closed ? <Button size="xs" icon={RotateCcw} onClick={() => run(() => api.practice.setQuery(c.query.id, { status: 'open' }), 'Query reopened')}>Reopen</Button>
          : <Button size="xs" icon={CheckCheck} disabled={!!resolveBlock(c.query)} title={resolveBlock(c.query)} onClick={() => run(() => api.practice.setQuery(c.query.id, { status: 'closed' }), 'Query resolved')}>Resolve</Button>)}
        {chat && <CallButtons roomId={c.channelId} blocked={blocked} />}
        <RowMenu label="Chat options" items={menu} />
      </header>
      {find !== null && <div className="cm-find"><label className="search-pill"><Search size={15} /><input autoFocus aria-label="Search in this chat" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFind(null)} placeholder="Search in this chat" /></label><IconButton icon={X} size={15} className="sm" label="Close search" onClick={() => setFind(null)} /></div>}
      <ChatMessages items={items} find={find || ''} onReply={chat && !gone ? (m) => setReplyId(m.id) : null} onDelete={team || dm ? setDeleting : null} empty={<Empty icon={MessageSquare} title="No messages yet">Say hello below.</Empty>} />
      {(c.awaiting || gone || closed || email || c.kind === 'query' || c.kind === 'note') && <div className="cm-info">
        {c.awaiting && <span style={{ color: c.overdue ? 'var(--bad)' : undefined }}>Client waiting since {fmtDateTime(c.since)}. {c.overdue ? 'Reply was due' : 'Reply by'} {fmtDateTime(c.dueAt)}.</span>}
        {gone && <span>{c.title} can no longer use chat. You can still read the messages.</span>}
        {closed && <span>This query is resolved. Reopen it to reply.</span>}
        {c.kind === 'note' && <span>Staff only: clients never see these notes.</span>}
        {c.kind === 'query' && !closed && <label className="row gap-s"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Internal note (the client can’t see it)</label>}
        {email && <input className="input" aria-label="Email subject" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />}
      </div>}
      <Composer roomId={chat ? c.channelId : null} value={draft} onChange={setDraft} onSend={send} rich={chat} disabled={gone || closed} ready={!email || !!subject.trim()} reply={reply} onCancelReply={() => setReplyId(null)}
        placeholder={c.kind === 'note' || internal ? 'Type an internal note' : team ? 'Type a message (use @name to mention someone)' : 'Type a message'} sendLabel={c.kind === 'note' || internal ? 'Save' : 'Send'} />
      {deleting && <Confirm title="Delete this message?" tone="danger" confirmLabel="Delete for everyone" body={<span className="small">It will be deleted for everyone in this chat. They will see “This message was deleted”. This can’t be undone.</span>} onClose={() => setDeleting(null)} onConfirm={remove} />}
    </section>
  )
}

function NewChat({ staff, chats, entities, onClose, onOpen }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [tab, setTab] = useState(chats ? 'person' : 'client'); const [q, setQ] = useState(''); const [name, setName] = useState(''); const [picked, setPicked] = useState([]); const [how, setHow] = useState('portal')
  const has = (text) => text.toLowerCase().includes(q.trim().toLowerCase())
  const people = dmPeople(db, user).filter((u) => has(`${u.name} ${ROLES[u.role]?.label || ''}`))
  const clients = entities.filter((e) => has(`${e.tradeName} ${e.contacts?.[0]?.name || ''}`))
  const direct = (u) => { const id = run(() => api.practice.openDm(u.id)); if (id) onOpen(`team:${id}`) }
  const group = () => { const id = run(() => api.practice.createGroup({ name, members: picked }), 'Group created'); if (id) onOpen(`team:${id}`) }
  const toggle = (id) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const person = (u, extra, onClick, pressed) => <button key={u.id} type="button" className={`cm-item ${pressed ? 'on' : ''}`} aria-pressed={pressed} onClick={onClick}><Avatar name={u.name} size={36} /><span className="grow" style={{ minWidth: 0 }}><b className="small ellipsis" style={{ display: 'block' }}>{u.name}</b><span className="tiny muted">{extra}</span></span>{pressed && <CheckCheck size={16} />}</button>
  return (
    <Modal title="New chat" center onClose={onClose} footer={tab === 'group' ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={name.trim().length < 2 || !picked.length} onClick={group}>Create group ({picked.length + 1})</Button></> : null}>
      <div className="col">
        <Seg value={tab} onChange={(t) => { setTab(t); setQ('') }} options={[...(chats ? [['person', 'Staff'], ['group', 'New group']] : []), ...(staff ? [['client', 'Client']] : [])]} />
        {tab === 'group' && <Field label="Group name"><input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: gst-november" /></Field>}
        {tab === 'client' && <Field label="Send as"><select className="select" value={how} onChange={(e) => setHow(e.target.value)}><option value="portal">Chat (client portal)</option><option value="email">Email</option><option value="note">Internal note (staff only)</option></select></Field>}
        <label className="search-pill" style={{ maxWidth: 'none' }}><Search size={15} /><input aria-label={tab === 'client' ? 'Search clients' : 'Search staff'} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'client' ? 'Search client' : 'Search name or role'} /></label>
        <div className="cm-people">
          {tab === 'client' ? clients.map((e) => person({ id: e.id, name: e.tradeName }, e.contacts?.[0]?.name || '', () => onOpen(`${how}:${e.id}`)))
            : people.map((u) => (tab === 'group' ? person(u, ROLES[u.role]?.label, () => toggle(u.id), picked.includes(u.id)) : person(u, ROLES[u.role]?.label, () => direct(u))))}
          {!(tab === 'client' ? clients : people).length && <Empty icon={UserRound} title="Nobody found" />}
        </div>
      </div>
    </Modal>
  )
}

export default function Messages() {
  const { db } = useDb(); const { user } = useSession(); const live = usePresence()
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(''); const [drafts, setDrafts] = useState({}); const [adding, setAdding] = useState(false)
  const f = { client: sp.get('client') || '', days: sp.get('days') || '' }
  const [filtering, setFiltering] = useState(!!(f.client || f.days))
  const staff = can(user, 'comms.view') // everyone else with chat sees team chat and their direct chats only
  const chats = can(user, 'chat.use')
  const asked = sp.get('channel') === 'whatsapp' ? 'portal' : sp.get('channel') // older links
  const channel = Object.hasOwn(CHANNELS, asked || '') ? asked : 'all'
  const show = Object.hasOwn(SHOW, sp.get('show') || '') ? sp.get('show') : ''
  const set = (patch) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); setSp(n) }

  const all = conversations(db, user)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const since = f.days ? Date.now() - Number(f.days) * 86400000 : 0
  const filtered = all.filter((c) => (!f.client || c.entityId === f.client) && (!since || c.lastAt >= since)
    && (!words.length || ((text) => words.every((w) => text.includes(w)))(`${c.title} ${c.sub} ${c.messages.map((m) => `${m.subject || ''} ${m.text || ''} ${m.file?.name || ''}`).join(' ')}`.toLowerCase())))
  const inShow = (c, k = show) => !k || (k === 'unread' ? c.unread > 0 : c[k])
  const inChannel = (c, k = channel) => k === 'all' || c.channel === k
  const list = filtered.filter((c) => inShow(c) && inChannel(c)).sort((a, b) => (['awaiting', 'overdue'].includes(show) ? a.dueAt - b.dueAt : 0))
  const id = (sp.get('c') || (sp.get('ch') ? `team:${sp.get('ch')}` : '')).replace(/^whatsapp:/, 'portal:') // older links
  const open = id ? all.find((c) => c.id === id) || blankConversation(db, user, id) : null
  const visible = visibleEntityIds(db, user)
  const entities = db.entities.filter((e) => visible.has(e.id))
  const active = [f.client, f.days].filter(Boolean).length
  const openOne = (x) => { const n = new URLSearchParams(sp); n.delete('ch'); n.delete('tab'); if (x) n.set('c', x); else n.delete('c'); setSp(n) }
  const tabs = ['all', ...(staff ? ['portal'] : []), 'internal', ...(chats ? ['direct'] : []), ...(staff ? ['email'] : [])]
  const shows = Object.keys(SHOW).filter((k) => staff || k === 'unread')
  const onlineIn = (c) => (c.kind === 'dm' ? live.online.has(c.otherId) : c.kind === 'client' && c.channel === 'portal' && db.users.some((u) => u.role === 'client' && u.entityId === c.entityId && live.online.has(u.id)))
  return (
    <div className={`chat-page ${open ? 'is-open' : ''}`}>
      <aside className="cm-side" aria-label="Chats">
        <div className="cm-top"><h1>Chats</h1><IconButton icon={ListFilter} label={`Filter${active ? ` (${active} on)` : ''}`} aria-expanded={filtering} className={active ? 'on' : ''} onClick={() => setFiltering((v) => !v)} />{(chats || staff) && <Button size="sm" variant="primary" icon={SquarePen} onClick={() => setAdding(true)}>New chat</Button>}</div>
        <label className="search-pill cm-search"><Search size={15} /><input aria-label="Search chats" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats and messages" /></label>
        {filtering && <div className="cm-filters">
          {staff && <select className="select" aria-label="Client" value={f.client} onChange={(e) => set({ client: e.target.value })}><option value="">All clients</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select>}
          <select className="select" aria-label="Last message" value={f.days} onChange={(e) => set({ days: e.target.value })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>}
        <div className="cm-pills" role="group" aria-label="Type of chat">{tabs.map((k) => <button key={k} type="button" aria-pressed={channel === k} className={`cm-pill ${channel === k ? 'on' : ''}`} onClick={() => set({ channel: k === 'all' ? '' : k })}>{k === 'all' ? 'All' : CHANNELS[k]} <span className="num">{filtered.filter((c) => inShow(c) && inChannel(c, k)).length}</span></button>)}</div>
        <div className="cm-pills" role="group" aria-label="Needs attention">{shows.map((k) => { const n = filtered.filter((c) => inChannel(c) && inShow(c, k)).length; return <button key={k} type="button" aria-pressed={show === k} className={`cm-pill ${k} ${n ? 'some' : ''} ${show === k ? 'on' : ''}`} onClick={() => set({ show: show === k ? '' : k })}>{SHOW[k]} <span className="num">{n}</span></button> })}</div>
        <div className="cm-list">
          {!list.length && <Empty icon={MessageSquare} title={show === 'unread' ? 'Nothing unread' : show ? 'Nobody is waiting' : 'No chats'}>{show ? 'You are up to date here.' : 'Try another filter, or start a new chat.'}</Empty>}
          {list.map((c) => { const last = c.messages.at(-1); const typing = c.channelId && (live.typing.get(c.channelId) || []).some((x) => x !== user.id); return (
            <button key={c.id} type="button" aria-current={open?.id === c.id} className={`cm-item ${open?.id === c.id ? 'on' : ''}`} onClick={() => openOne(c.id)}>
              <ChatIcon c={c} size={44} online={onlineIn(c)} />
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="row sb" style={{ gap: 8 }}><b className="ellipsis">{c.title}</b><span className={`tiny nowrap ${c.unread ? 'cm-new' : 'muted'}`}>{listTime(c.lastAt)}</span></span>
                {c.sub && c.kind !== 'team' && <span className="tiny ellipsis" style={{ display: 'block' }}>{c.sub}</span>}
                <span className="row sb" style={{ gap: 8 }}><span className={`small ellipsis ${typing ? 'cm-typing' : 'muted'}`}>{typing ? 'typing…' : last ? `${last.auto ? 'Automatic: ' : last.by === user.id ? 'You: ' : c.kind === 'team' && last.by ? `${firstName(userName(db, last.by))}: ` : ''}${messagePreview(last)}` : 'No messages yet'}</span>{c.unread > 0 && <span className="cm-unread" aria-label={`${c.unread} unread`}>{c.unread}</span>}</span>
                {c.awaiting && <span style={{ display: 'block', marginTop: 4 }}><WaitChip c={c} /></span>}
              </span>
            </button>
          ) })}
        </div>
      </aside>
      {open ? <Thread key={open.id} c={open} draft={drafts[open.id] || ''} setDraft={(v) => setDrafts((d) => ({ ...d, [open.id]: v }))} onBack={() => openOne('')} />
        : <div className="cm-thread cm-none"><Empty icon={MessageSquare} title="Choose a chat">Message, call, or send photos, files and voice messages.</Empty></div>}
      {adding && <NewChat staff={staff} chats={chats} entities={entities.filter((e) => !isFormer(e))} onClose={() => setAdding(false)} onOpen={(x) => { setAdding(false); openOne(x) }} />}
    </div>
  )
}
