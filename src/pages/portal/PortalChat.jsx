// Client portal: the client's chat with their CA team (messages, photos, files, voice messages, audio and video calls).
import { useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { useDb, useToast } from '../../store/hooks.js'
import { Avatar, Empty } from '../../components/ui.jsx'
import { CallButtons, ChatMessages, Composer, usePresence, useSeen } from '../../components/chat.jsx'
import { chatPeople, clientRoom, getRoom, lastSeen, messagePreview, readUpTo, ringList, roomTitle } from '../../domain/chat.js'
import { channelMessages } from '../../domain/comms.js'
import { userName } from '../../state/selectors.js'

const SHOWN = ['portal', 'whatsapp', 'email']

export default function PortalChat({ user, entity, capi }) {
  const { db } = useDb(); const toast = useToast(); const live = usePresence()
  const [draft, setDraft] = useState(''); const [replyId, setReplyId] = useState(null)
  const room = getRoom(db, clientRoom(entity.id))
  const list = db.communications.filter((m) => m.entityId === entity.id && SHOWN.includes(m.channel)).sort((a, b) => a.at - b.at).slice(-150)
  const inChat = new Set(channelMessages(db, entity.id, 'portal').map((m) => m.id)) // emails and query copies can't be quoted
  const readAt = readUpTo(db, room, user); const seen = lastSeen(db, room, user)
  useSeen(user.id, room.id, list.at(-1)?.id, list.some((m) => m.direction === 'out' && m.at > seen))
  const firm = roomTitle(db, room, user)
  const nameOf = (m) => (m.direction === 'in' ? 'You' : m.from && m.from !== 'system' ? userName(db, m.from) : firm)
  const items = list.map((m) => {
    const mine = m.direction === 'in'; const quoted = m.replyTo && list.find((x) => x.id === m.replyTo)
    return {
      id: m.id, at: m.at, mine, name: mine ? '' : nameOf(m), text: m.body, subject: m.subject, file: m.file, call: m.call, canReply: inChat.has(m.id),
      label: m.channel === 'email' ? 'email' : m.channel === 'whatsapp' ? 'via WhatsApp' : m.auto ? 'automatic' : '',
      reply: m.replyTo ? { id: quoted?.id, name: quoted ? nameOf(quoted) : '', text: quoted ? messagePreview(quoted) : 'Message not available' } : null,
      tick: mine && m.channel === 'portal' && !m.auto && !m.call ? (readAt >= m.at ? 'read' : 'sent') : null,
    }
  })
  const reply = items.find((m) => m.id === replyId) || null
  const send = ({ text, file, replyTo }) => {
    try { capi.portal.message(text, { file, replyTo }); setDraft(''); return true } catch (e) { toast(e.message, 'bad'); return false }
  }
  const team = chatPeople(db, room).filter((u) => u.role !== 'client').map((u) => u.id)
  const typing = (live.typing.get(room.id) || []).some((id) => team.includes(id))
  return (
    <section className="tile ch-portal" aria-label={`Chat with ${firm}`}>
      <header><Avatar name={firm} size={40} /><div className="grow" style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{firm}</b><span className="tiny muted">{typing ? 'typing…' : team.some((id) => live.online.has(id)) ? 'Online' : 'Your CA team'}</span></div>
        <CallButtons roomId={room.id} blocked={ringList(db, room, user).length ? '' : 'Nobody in your CA team can take calls right now'} /></header>
      <ChatMessages items={items} onReply={(m) => (m.canReply ? setReplyId(m.id) : toast('You can reply to chat messages only', 'info'))} empty={<Empty icon={MessagesSquare} title="No messages yet">Send a message to your CA team.</Empty>} />
      <Composer roomId={room.id} rich value={draft} onChange={setDraft} onSend={send} reply={reply} onCancelReply={() => setReplyId(null)} placeholder="Message your CA team" />
    </section>
  )
}
