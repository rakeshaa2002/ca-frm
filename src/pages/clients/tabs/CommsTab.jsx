// Client page → Communications: five boxes, the channels, a timeline, and the selected message. Replies are written
// on the Communication page.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageSquare, Check, Hourglass, AlertTriangle, CalendarClock, Mail, StickyNote, Smartphone, Search, Reply, CircleCheck, Inbox } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../../store/hooks.js'
import { Tile, Chip, Button, Empty, Seg } from '../../../components/ui.jsx'
import CountBox from '../../../components/CountBox.jsx'
import { userName } from '../../../state/selectors.js'
import { CHAT_CHANNELS, channelMessages, unanswered, replyTimes, respondBy } from '../../../domain/comms.js'
import { can } from '../../../domain/rbac.js'
import { fmtDateTime, timeAgo } from '../../../lib/dates.js'
import { Boxes, InfoBox, Panel, usePaged } from './kit.jsx'

const LISTS = [['all', 'All', Inbox], ['portal', 'Chat', MessageSquare], ['email', 'Email', Mail], ['sms', 'SMS', Smartphone], ['note', 'Internal notes', StickyNote]]
const listOf = (m) => (CHAT_CHANNELS.includes(m.channel) ? 'portal' : ['email', 'sms'].includes(m.channel) ? m.channel : 'note')
const titleOf = (db, m) => m.subject || (m.call ? 'Call' : m.direction === 'in' ? 'Client message' : listOf(m) === 'note' ? `Internal note · ${userName(db, m.from)}` : m.auto ? 'Automatic message' : `Message from ${userName(db, m.from)}`)
const chipOf = (m) => (listOf(m) === 'note' ? ['Note', 'violet'] : m.direction === 'in' ? ['Received', 'ok'] : m.status === 'failed' ? ['Failed', 'bad'] : ['Sent', 'info'])
const duration = (ms) => { const h = ms / 3600000; return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} hrs` : `${Math.round(h / 24)} days` }

export default function CommsTab({ entity }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [list, setList] = useState('all')
  const [show, setShow] = useState('all') // all | replies | awaiting | overdue
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(null)

  const mine = db.communications.filter((m) => m.entityId === entity.id && m.template !== 'query_reply')
  const channels = ['portal', 'email'].map((c) => ({ c, messages: channelMessages(db, entity.id, c) }))
  const waiting = channels.flatMap(({ c, messages }) => { const w = unanswered(messages); return w.length ? [{ c, messages: w, late: respondBy(w[0].at) < Date.now() }] : [] })
  const waitingIds = new Set(waiting.flatMap((w) => w.messages.map((m) => m.id)))
  const lateIds = new Set(waiting.filter((w) => w.late).flatMap((w) => w.messages.map((m) => m.id)))
  const times = channels.flatMap(({ messages }) => replyTimes(messages))
  const FILTERS = { all: () => true, replies: (m) => m.direction === 'in' && !m.auto, awaiting: (m) => waitingIds.has(m.id), overdue: (m) => lateIds.has(m.id) }

  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = mine.filter((m) => (list === 'all' || listOf(m) === list) && FILTERS[show](m) && words.every((w) => `${titleOf(db, m)} ${m.body}`.toLowerCase().includes(w))).sort((a, b) => b.at - a.at)
  const { shown, pager, reset } = usePaged(rows, 6, 'communications')
  const m = shown.find((x) => x.id === picked) || shown[0]
  if (!can(user, 'comms.view')) return <Empty title="Not available for your role" />

  const pick = (v) => { setShow(v); setList('all'); reset() }
  const resolve = m && waiting.find((w) => w.c === listOf(m))
  const reply = (c) => nav(`/comms?c=${c === 'sms' ? 'portal' : c}:${entity.id}`)
  return (
    <div className="cl-col">
      <Boxes n={5}>
        <CountBox icon={MessageSquare} label="Total communications" value={mine.length} on={show === 'all'} onClick={() => pick('all')} />
        <CountBox icon={Check} label="Client replies" value={mine.filter(FILTERS.replies).length} on={show === 'replies'} onClick={() => pick('replies')} />
        <CountBox icon={Hourglass} label="Awaiting response" value={waitingIds.size} tone={waitingIds.size ? 'warn' : undefined} on={show === 'awaiting'} onClick={() => pick('awaiting')} />
        <CountBox icon={AlertTriangle} label="Overdue response" value={lateIds.size} tone={lateIds.size ? 'bad' : undefined} on={show === 'overdue'} onClick={() => pick('overdue')} />
        <InfoBox icon={CalendarClock} label="Avg. response time" value={times.length ? duration(times.reduce((s, t) => s + t, 0) / times.length) : '—'} />
      </Boxes>
      <div className="cl-split">
        <Tile pad={false}>
          <div className="row wrap cl-head"><b>Timeline ({rows.length})</b><span className="grow" />
            <label className="search-pill aq-search"><Search size={15} /><input aria-label="Search communications" value={q} onChange={(e) => { setQ(e.target.value); reset() }} placeholder="Search messages" /></label>
          </div>
          <div className="x-scroll cl-pills"><Seg value={list} onChange={(k) => { setList(k); reset() }} options={LISTS.map(([k, l]) => [k, l, mine.filter((x) => (k === 'all' || listOf(x) === k) && FILTERS[show](x)).length]).filter(([k, , n]) => k !== 'sms' || n > 0).map(([k, l, n]) => [k, `${l} (${n})`])} /></div>
          {!rows.length ? <Empty icon={MessageSquare} title="Nothing here" /> : <div className="table-wrap"><table className="table dense cl-rows"><tbody>{shown.map((x) => { const [label, tone] = chipOf(x); const I = LISTS.find(([k]) => k === listOf(x))[2]; return (
            <tr key={x.id} className={`click ${m?.id === x.id ? 'on' : ''}`} onClick={() => setPicked(x.id)}>
              <td style={{ width: 28 }}><I size={15} className="faint" /></td>
              <td className="small" style={{ maxWidth: 0, width: '100%' }}><button type="button" className="df-name" onClick={() => setPicked(x.id)}>{titleOf(db, x)}</button><div className="tiny muted ellipsis">{x.body}</div></td>
              <td className="tiny muted nowrap">{timeAgo(x.at)}</td>
              <td><Chip tone={tone}>{label}</Chip></td>
            </tr>
          ) })}</tbody></table></div>}
          {pager}
        </Tile>
        <div className="cl-col">
          {m ? <Panel title={titleOf(db, m)}>
            <div className="tiny muted mb-s">{fmtDateTime(m.at)} · {LISTS.find(([k]) => k === listOf(m))[1]}</div>
            <div className="cl-bubble small">{m.body || '—'}</div>
          </Panel> : <Panel title="Message"><Empty title="No message" /></Panel>}
          <Panel title="Quick actions">
            <div className="cl-actions">
              <Button size="sm" icon={Reply} onClick={() => reply(m ? listOf(m) : 'portal')}>{m && listOf(m) === 'note' ? 'Add note' : 'Reply'}</Button>
              <Button size="sm" icon={CircleCheck} disabled={!resolve} title={resolve ? '' : 'Nothing on this channel is waiting for a reply'} onClick={() => run(() => api.clients.noReplyNeeded(entity.id, resolve.c), 'Marked: no reply needed')}>No reply needed</Button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}
