// Audio and video calls for staff and client chats. It sits around the whole staff app, and around the client portal
// (with its own `user`), so a call continues when you change page. It also tells other tabs who is online:
// the ringing card, the call window, and useCalls() for the call buttons. Who is in a call is stored through
// api.practice; the live sound and video are in lib/callRoom.js.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, Minimize2, Maximize2 } from 'lucide-react'
import { api, useDb, useToast } from '../store/hooks.js'
import { Avatar, Button, IconButton } from '../components/ui.jsx'
import { CALL_KINDS, RING_MS, callRings, canOpenChat, getRoom, incomingCall, roomTitle } from '../domain/chat.js'
import { startPresence } from '../lib/presence.js'
import { userName } from '../state/selectors.js'
import { firstName } from '../lib/format.js'
import { openRoom } from '../lib/callRoom.js'
import '../styles/calls.css'

const CallsCtx = createContext({ activeId: null, busy: false, start() {}, join() {} })
export const useCalls = () => useContext(CallsCtx)

const DENIED = ['NotAllowedError', 'SecurityError']
async function openMedia(kind) {
  if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined' || typeof BroadcastChannel === 'undefined') throw new Error('This browser cannot make calls here. Use an up-to-date browser on https or localhost')
  const ask = (video) => navigator.mediaDevices.getUserMedia({ audio: true, video })
  try { return { stream: await ask(kind === 'video') } } catch (e) {
    if (DENIED.includes(e.name)) throw new Error(`Allow the microphone${kind === 'video' ? ' and camera' : ''} in your browser, then try again`)
    if (kind === 'video') { try { return { stream: await ask(false), note: 'Your camera is not available, so you joined with sound only' } } catch { /* no microphone either */ } }
    throw new Error('No working microphone was found')
  }
}
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

function Media({ stream, video, muted, mirror }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream }, [stream, video])
  return video ? <video ref={ref} autoPlay playsInline muted={muted} className={mirror ? 'mirror' : ''} /> : <audio ref={ref} autoPlay muted={muted} />
}

function Person({ name, you, stream, showVideo, mic, note }) {
  return (
    <div className="call-tile">
      {showVideo ? <Media stream={stream} video muted={you} mirror={you} /> : <><Avatar name={name} size={54} />{!you && <Media stream={stream} />}</>}
      <span className="call-name">{!mic && <MicOff size={12} aria-label="Microphone off" />}{you ? 'You' : firstName(name)}{note ? ` · ${note}` : ''}</span>
    </div>
  )
}

const TOP_BAR = 66 // the window goes under the top bar, so never let it be dragged there
// Drag the call window by its title bar. It always stays fully on screen. `callId`: each call has a new window.
function useDrag(callId) {
  const ref = useRef(null); const [pos, setPos] = useState(null)
  const keepIn = useCallback((left, top) => { const r = ref.current?.getBoundingClientRect(); return r ? { left: Math.max(8, Math.min(left, window.innerWidth - r.width - 8)), top: Math.max(TOP_BAR, Math.min(top, window.innerHeight - r.height - 8)) } : null }, [])
  const moved = !!pos
  useEffect(() => {
    if (!moved) return
    const fit = () => setPos((p) => p && keepIn(p.left, p.top))
    const size = new ResizeObserver(fit)
    if (ref.current) size.observe(ref.current)
    window.addEventListener('resize', fit)
    return () => { size.disconnect(); window.removeEventListener('resize', fit) }
  }, [moved, callId, keepIn])
  const onPointerDown = (e) => {
    if (e.button || e.target.closest('button')) return
    const r = ref.current.getBoundingClientRect(); const dx = e.clientX - r.left; const dy = e.clientY - r.top; const bar = e.currentTarget
    bar.setPointerCapture(e.pointerId)
    const move = (ev) => setPos(keepIn(ev.clientX - dx, ev.clientY - dy))
    const stop = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', stop); bar.removeEventListener('pointercancel', stop) }
    bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', stop); bar.addEventListener('pointercancel', stop)
  }
  return { ref, style: pos ? { left: pos.left, top: pos.top, right: 'auto' } : undefined, onPointerDown }
}

export function CallsProvider({ user, children }) {
  const { db } = useDb(); const toast = useToast()
  const [active, setActive] = useState(null) // { id, userId, stream, mic, cam }
  const [peers, setPeers] = useState([])
  const [busy, setBusy] = useState(false)
  const [small, setSmall] = useState(false)
  const drag = useDrag(active?.id)
  const [now, setNow] = useState(Date.now())
  const room = useRef(null); const starting = useRef(false); const userId = useRef(null)
  userId.current = user?.id || null
  useEffect(() => (user?.id ? startPresence(user.id) : undefined), [user?.id])

  // Close the sound and video in this tab. `tell`: also record that this person left the call.
  const hangUp = useCallback(({ tell = true, quiet = false } = {}) => {
    const r = room.current
    if (!r) return
    room.current = null
    r.close({ quiet })
    if (tell) { try { api.practice.leaveCall(r.userId, r.id) } catch { /* the call or the user no longer exists */ } }
    setActive(null); setPeers([])
  }, [])

  // Ask for the microphone and camera first, so nobody's screen rings for a call that cannot start.
  const enter = useCallback(async (kind, record) => {
    const me = userId.current
    if (starting.current || !me) return
    starting.current = true; setBusy(true)
    let stream = null
    try {
      const media = await openMedia(kind)
      stream = media.stream
      if (userId.current !== me) throw new Error('You switched user, so the call was not started')
      hangUp()
      const id = record(me)
      const allowed = (other) => { const d = api.ctx.db(); return canOpenChat(d, d.users.find((x) => x.id === other), getRoom(d, d.calls?.find((x) => x.id === id)?.channelId)) }
      const entry = { id, userId: me }
      room.current = entry
      try {
        Object.assign(entry, openRoom({ callId: id, me, stream, allowed, onPeers: setPeers,
          onError: (e) => { console.warn('call', e); toast('Part of the call could not connect. Hang up and try again', 'bad') },
          onMoved: () => { if (room.current === entry) { hangUp({ tell: false, quiet: true }); toast('This call moved to your other tab', 'info') } } }))
      } catch (e) { room.current = null; api.practice.leaveCall(me, id); throw e }
      setNow(Date.now()); setPeers([]); setSmall(false)
      setActive({ id, userId: me, stream, mic: true, cam: stream.getVideoTracks().length > 0 })
      if (media.note) toast(media.note, 'info')
    } catch (e) {
      for (const t of stream?.getTracks() || []) t.stop()
      toast(e.message || 'The call could not start', 'bad')
    } finally { starting.current = false; setBusy(false) }
  }, [hangUp, toast])
  const start = useCallback((channelId, kind) => enter(kind, (me) => api.practice.startCall(me, channelId, kind)), [enter])
  const join = useCallback((call) => enter(call.kind, (me) => { api.practice.joinCall(me, call.id); return call.id }), [enter])

  const call = active ? (db.calls || []).find((c) => c.id === active.id) : null
  const ended = !!active && (!call || !!call.endedAt)
  const outcome = call?.outcome
  // the other person hung up or declined, or the demo data was reset
  useEffect(() => {
    if (!ended) return
    hangUp({ tell: false })
    toast(outcome === 'declined' ? 'Call declined' : outcome === 'missed' ? 'No answer' : 'Call ended', 'info')
  }, [ended, outcome, hangUp, toast])
  // signed out or switched to another persona, left the staff app, or closed the tab
  useEffect(() => { if (room.current && room.current.userId !== user?.id) hangUp() }, [user?.id, hangUp])
  useEffect(() => {
    const bye = () => hangUp()
    window.addEventListener('pagehide', bye)
    return () => { window.removeEventListener('pagehide', bye); hangUp() }
  }, [hangUp])

  // stop ringing after a while, on both sides
  const ringing = !!call && callRings(call) && !call.answeredAt && !call.endedAt
  const ringStart = call?.startedAt
  useEffect(() => {
    if (!ringing) return
    const t = setTimeout(() => { hangUp(); toast('No answer', 'info') }, Math.max(0, ringStart + RING_MS - Date.now()))
    return () => clearTimeout(t)
  }, [ringing, ringStart, hangUp, toast])
  const incoming = user ? incomingCall(db, user, Date.now()) : null
  const incomingId = incoming?.id; const incomingStart = incoming?.startedAt
  useEffect(() => {
    if (!incomingId) return
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, incomingStart + RING_MS - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [incomingId, incomingStart])
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])

  const ctx = useMemo(() => ({ activeId: active?.id || null, busy, start, join }), [active?.id, busy, start, join])
  const change = (patch) => { room.current?.set(patch); setActive((a) => a && { ...a, ...patch }) }
  const callRoom = call && getRoom(db, call.channelId)
  const title = callRoom && user ? roomTitle(db, callRoom, user) : ''
  const linked = peers.some((p) => p.state === 'connected')
  const status = !call ? '' : ringing ? 'Calling…' : !peers.length ? (callRings(call) ? 'Connecting…' : 'Waiting for others to join') : linked ? clock(now - (call.answeredAt || call.startedAt)) : 'Connecting…'
  const hasCamera = !!active?.stream.getVideoTracks().length
  const callerName = incoming && userName(db, incoming.by)
  return (
    <CallsCtx.Provider value={ctx}>
      {children}
      {incoming && (
        <section className={`call-card ring ${active ? 'below' : ''}`} role="alertdialog" aria-label={`${CALL_KINDS[incoming.kind]} from ${callerName}`}>
          <div className="row"><Avatar name={callerName} size={42} /><div className="grow"><b className="ellipsis" style={{ display: 'block' }}>{callerName}</b><span className="small muted">{incoming.client ? `${roomTitle(db, getRoom(db, incoming.channelId), user)} · ` : ''}{CALL_KINDS[incoming.kind]}{active ? '. Answering ends your current call' : '…'}</span></div></div>
          <div className="row mt-s"><Button className="grow" variant="primary" icon={incoming.kind === 'video' ? Video : Phone} disabled={busy} onClick={() => join(incoming)}>Answer</Button><Button className="grow" variant="danger" icon={PhoneOff} onClick={() => { try { api.practice.declineCall(user.id, incoming.id) } catch (e) { toast(e.message, 'bad') } }}>Decline</Button></div>
        </section>
      )}
      {/* inside .app, so the notification and user menus open above it */}
      {active && call && !ended && createPortal(
        <section ref={drag.ref} style={drag.style} className={`call-card window ${small ? 'small' : ''}`} role="region" aria-label={`${CALL_KINDS[call.kind]}: ${title}`}>
          <header className="row call-head" title="Drag to move" onPointerDown={drag.onPointerDown}><b className="ellipsis grow">{title}</b><span className="small muted nowrap call-status">{status}</span><IconButton icon={small ? Maximize2 : Minimize2} size={14} className="sm" label={small ? 'Make call window bigger' : 'Make call window smaller'} onClick={() => setSmall((v) => !v)} /></header>
          <div className={`call-grid n${Math.min(4, peers.length + 1)}`}>
            {peers.map((p) => <Person key={p.id} name={userName(db, p.id)} stream={p.stream} mic={p.mic} showVideo={p.cam && p.state === 'connected'} note={p.state === 'connected' ? '' : ['failed', 'disconnected'].includes(p.state) ? 'connection lost' : 'connecting'} />)}
            <Person name={user?.name} you stream={active.stream} mic={active.mic} showVideo={hasCamera && active.cam} />
          </div>
          <footer className="call-bar">
            <IconButton icon={active.mic ? Mic : MicOff} className={active.mic ? '' : 'off'} label={active.mic ? 'Mute' : 'Unmute'} aria-pressed={!active.mic} onClick={() => change({ mic: !active.mic })} />
            {hasCamera && <IconButton icon={active.cam ? Video : VideoOff} className={active.cam ? '' : 'off'} label={active.cam ? 'Turn camera off' : 'Turn camera on'} aria-pressed={!active.cam} onClick={() => change({ cam: !active.cam })} />}
            <IconButton icon={PhoneOff} className="end" label="Hang up" onClick={() => hangUp()} />
          </footer>
          <div className="tiny muted center call-demo">Demo: calls connect only between tabs of this browser</div>
        </section>, document.querySelector('.app') || document.body)}
    </CallsCtx.Provider>
  )
}
