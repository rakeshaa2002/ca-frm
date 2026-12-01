// Chat parts shared by the Communication page and the client portal: the messages (days, ticks, quotes, photos, files,
// voice), the box to type in (emoji, attach, record), the call buttons, and who is online or typing.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, Check, CheckCheck, Copy, FileText, Mic, Paperclip, Phone, PhoneMissed, Reply, Send, Smile, Trash2, Video, X, Ban } from 'lucide-react'
import { useDb, useToast, api } from '../store/hooks.js'
import { Button, Chip, IconButton, Modal } from './ui.jsx'
import RowMenu from './RowMenu.jsx'
import { useCalls } from '../app/Calls.jsx'
import { VOICE_MAX_SEC, callRings, checkChatFile, fileLabel, isImage, liveCall, messagePreview } from '../domain/chat.js'
import { fileUrl, removeFile, saveFile } from '../lib/chatFiles.js'
import { presenceNow, setTyping, subscribePresence } from '../lib/presence.js'
import { fmtDate, fmtTime, isoOfMs, todayIso, addDays } from '../lib/dates.js'
import '../styles/chat.css'

const EMOJI = '😀 😄 😂 🙂 😉 😊 😍 😎 🤔 😅 😢 😮 😴 🤝 👍 👎 👏 🙏 💪 👌 ✌️ 👋 ❤️ 🔥 🎉 ✅ ❌ ⚠️ ❓ ❗ ⏰ 📅 📄 📎 📌 📞 💰 💳 🧾 📊 🏦 🚀'.split(' ')
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.webp,.xlsx,.xls,.csv,.docx'
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const sizeOf = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

export const usePresence = () => useSyncExternalStore(subscribePresence, presenceNow)

// Tell the others this chat has been read, only while it is really on screen. `lastId`: the newest message.
export function useSeen(userId, roomId, lastId, pending) {
  useEffect(() => {
    if (!roomId || !userId || !pending) return
    const see = () => { if (document.visibilityState === 'visible') { try { api.practice.seenChat(userId, roomId) } catch (e) { console.warn('seen', e.message) } } }
    see()
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [userId, roomId, lastId, pending])
}

// Audio and video call buttons, or "Join call" while one is going on.
export function CallButtons({ roomId, blocked = '' }) {
  const { db } = useDb(); const { activeId, busy, start, join } = useCalls()
  const live = liveCall(db, roomId, Date.now())
  if (live && live.id === activeId) return <Chip tone="ok" dot>In call</Chip>
  if (live?.in.length && (!callRings(live) || live.answeredAt)) return <Button size="sm" variant="primary" icon={live.kind === 'video' ? Video : Phone} disabled={busy || !!blocked} onClick={() => join(live)}>Join call ({live.in.length})</Button>
  const why = blocked || (activeId ? 'You are already in a call' : live ? 'This call is ringing' : '')
  return <>
    <IconButton icon={Phone} size={19} className="ch-call" label="Audio call" title={why || 'Audio call'} disabled={busy || !!why} onClick={() => start(roomId, 'audio')} />
    <IconButton icon={Video} size={20} className="ch-call" label="Video call" title={why || 'Video call'} disabled={busy || !!why} onClick={() => start(roomId, 'video')} />
  </>
}

function Attachment({ file }) {
  const [url, setUrl] = useState(undefined); const [big, setBig] = useState(false)
  useEffect(() => { let on = true; fileUrl(file.id).then((u) => on && setUrl(u), () => on && setUrl(null)); return () => { on = false } }, [file.id])
  if (url === undefined) return <div className="ch-file tiny muted">Loading…</div>
  if (url === null) return <div className="ch-file"><FileText size={18} /><span className="tiny">{fileLabel(file)}<br />Not available in this browser</span></div>
  if (file.voice) return <div className="ch-voice"><Mic size={16} /><audio controls preload="metadata" src={url} aria-label="Voice message" /><span className="tiny num">{mmss(file.secs)}</span></div>
  if (isImage(file)) return <>
    <button type="button" className="ch-photo" aria-label={`Open photo ${file.name}`} onClick={() => setBig(true)}><img src={url} alt={file.name} /></button>
    {big && <Modal title={file.name} size="wide" onClose={() => setBig(false)} footer={<a className="btn" href={url} download={file.name}>Download</a>}><img src={url} alt={file.name} className="ch-big" /></Modal>}
  </>
  return <a className="ch-file" href={url} download={file.name}><FileText size={22} /><span style={{ minWidth: 0 }}><b className="small ellipsis" style={{ display: 'block' }}>{file.name}</b><span className="tiny muted">{sizeOf(file.size)} · Download</span></span></a>
}

function dayLabel(iso) {
  const today = todayIso()
  return iso === today ? 'Today' : iso === addDays(today, -1) ? 'Yesterday' : fmtDate(iso)
}

// items: { id, at, mine, name, text, subject, label, note, file, reply: { name, text, id }, call, deleted, tick: 'sent' | 'read' }
export function ChatMessages({ items, find = '', onReply, onDelete, empty }) {
  const box = useRef(null); const inner = useRef(null); const stick = useRef(true); const top = useRef(0); const toast = useToast()
  const [away, setAway] = useState(false)
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = words.length ? items.filter((m) => { const t = `${m.text || ''} ${m.subject || ''} ${m.file?.name || ''} ${m.name || ''}`.toLowerCase(); return !m.deleted && words.every((w) => t.includes(w)) }) : items
  const last = items.at(-1)
  const down = () => { if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight }
  // follow new messages, unless someone is reading older ones; your own message always scrolls down
  useLayoutEffect(() => { if (last?.mine) { stick.current = true; setAway(false) } down() }, [last?.id, last?.mine])
  // photos and voice messages grow after they load, and the emoji panel makes this area shorter
  useEffect(() => { const size = new ResizeObserver(down); size.observe(box.current); size.observe(inner.current); return () => size.disconnect() }, [])
  // Only a real scroll up stops following. Content growing below also leaves us away from the bottom, but that is not a scroll up.
  const onScroll = (e) => {
    const el = e.currentTarget; const far = el.scrollHeight - el.scrollTop - el.clientHeight
    if (far < 80) stick.current = true; else if (el.scrollTop < top.current - 2) stick.current = false
    top.current = el.scrollTop
    setAway(!stick.current)
  }
  const toLatest = () => { stick.current = true; setAway(false); down() }
  const jump = (id) => { const el = box.current?.querySelector(`[data-id="${CSS.escape(id)}"]`); if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400) }
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast('Message copied', 'ok') } catch { toast('Could not copy the message', 'bad') } }
  let day = ''
  return (
    <div className="ch-wrap">
    <div className="ch-body" ref={box} tabIndex={0} role="log" aria-label="Messages" onScroll={onScroll}><div className="ch-inner" ref={inner}>
      {words.length > 0 && <div className="ch-day"><span>{shown.length} found</span></div>}
      {!items.length && empty}
      {shown.map((m) => {
        const iso = isoOfMs(m.at); const head = iso !== day ? dayLabel(iso) : ''; day = iso
        const Icon = m.call?.outcome === 'missed' ? PhoneMissed : m.call?.kind === 'video' ? Video : Phone
        const menu = m.deleted ? [] : [
          onReply && !m.call && !m.note && { label: 'Reply', icon: Reply, onClick: () => onReply(m) },
          m.text && { label: 'Copy', icon: Copy, onClick: () => copy(m.text) },
          onDelete && m.mine && !m.call && { label: 'Delete for everyone', icon: Trash2, onClick: () => onDelete(m) },
        ].filter(Boolean)
        return (
          <div key={m.id} className="ch-line">
            {head && <div className="ch-day"><span>{head}</span></div>}
            <div data-id={m.id} className={`ch-bubble ${m.note ? 'note' : m.mine ? 'mine' : 'theirs'} ${m.deleted ? 'gone' : ''}`}>
              {m.name && <div className="ch-name">{m.name}</div>}
              {m.reply && <button type="button" className="ch-quote" onClick={() => m.reply.id && jump(m.reply.id)}><b>{m.reply.name}</b><span className="ellipsis">{m.reply.text}</span></button>}
              {m.file && <Attachment file={m.file} />}
              {m.subject && <div className="small bold">{m.subject}</div>}
              {m.deleted ? <span className="row gap-s"><Ban size={13} />This message was deleted</span> : m.call ? <span className={`row gap-s ${m.call.outcome === 'missed' ? 'ch-missed' : ''}`}><Icon size={16} />{m.text}</span> : m.text && <span className="ch-text">{m.text}</span>}
              <span className="ch-meta">{m.label && `${m.label} · `}{fmtTime(m.at)}{m.tick && !m.deleted && (m.tick === 'read' ? <CheckCheck size={15} className="read" role="img" aria-label="Read" /> : <Check size={14} role="img" aria-label="Sent" />)}</span>
              {menu.length > 0 && <span className="ch-menu"><RowMenu label="Message options" items={menu} /></span>}
            </div>
          </div>
        )
      })}
    </div></div>
    {away && <IconButton icon={ArrowDown} className="ch-latest" label="Go to the newest message" onClick={toLatest} />}
    </div>
  )
}

// onSend({ text, file, replyTo }) returns true when it was sent. `rich` adds attachments and voice messages.
export function Composer({ roomId = null, value, onChange, onSend, placeholder = 'Type a message', disabled = false, rich = false, ready = true, reply = null, onCancelReply, sendLabel = 'Send' }) {
  const toast = useToast()
  const [emoji, setEmoji] = useState(false); const [file, setFile] = useState(null); const [preview, setPreview] = useState(''); const [busy, setBusy] = useState(false)
  const [rec, setRec] = useState(null) // seconds recorded, or null
  const area = useRef(null); const picker = useRef(null); const recorder = useRef(null); const box = useRef(null); const alive = useRef(true)
  const text = value.trim()
  useEffect(() => { alive.current = true; return () => { alive.current = false; recorder.current?.cancel(); setTyping(null) } }, [])
  useEffect(() => { if (!file || !isImage(file)) { setPreview(''); return } const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u) }, [file])
  useEffect(() => { if (reply) area.current?.focus() }, [reply])
  // the box grows with the text, up to about six lines
  useLayoutEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px` } }, [value, rec])
  useEffect(() => {
    if (!emoji) return
    const out = (e) => { if (!box.current?.contains(e.target)) setEmoji(false) }
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [emoji])

  // the file is stored first; if the message is refused, the file is removed again
  const deliver = async (blob, details, body) => {
    setBusy(true)
    let saved = null
    try {
      if (blob) saved = await saveFile(blob, details.name)
      const ok = onSend({ text: body, file: saved ? { ...details, ...saved } : null, replyTo: reply?.id || null })
      if (!ok) { if (saved) await removeFile(saved.id); return false }
      if (alive.current) { setFile(null); setEmoji(false); onCancelReply?.(); setTyping(null); area.current?.focus() }
      return true
    } catch (e) { console.warn('chat file', e); toast('The file could not be saved in this browser', 'bad'); return false } finally { if (alive.current) setBusy(false) }
  }
  const send = () => { if (!busy && !disabled && ready && (text || file)) deliver(file, file ? { name: file.name } : null, text) }
  const choose = (f) => {
    if (!f) return
    const problem = checkChatFile({ id: 'checking_file', name: f.name, size: f.size, type: f.type })
    if (problem) toast(problem, 'bad'); else setFile(f)
  }
  const insert = (e) => {
    const el = area.current; const at = el?.selectionStart ?? value.length; const end = el?.selectionEnd ?? at
    onChange(value.slice(0, at) + e + value.slice(end))
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + e.length, at + e.length) })
  }

  const record = async () => {
    if (recorder.current || busy) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { toast('This browser cannot record voice messages', 'bad'); return }
    setBusy(true)
    let stream = null
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch (e) { toast(e.name === 'NotFoundError' ? 'No working microphone was found' : 'Allow the microphone in your browser, then try again', 'bad') }
    const stopTracks = () => { for (const t of stream?.getTracks() || []) t.stop() }
    if (alive.current) setBusy(false)
    if (!stream || !alive.current) { stopTracks(); return }
    const media = new MediaRecorder(stream); const parts = []; const started = Date.now(); let keep = false
    const tick = setInterval(() => { const s = (Date.now() - started) / 1000; setRec(s); if (s >= VOICE_MAX_SEC) recorder.current?.finish() }, 250)
    media.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
    media.onstop = () => {
      clearInterval(tick); stopTracks(); recorder.current = null
      if (!alive.current) return
      setRec(null)
      const secs = Math.min(VOICE_MAX_SEC, (Date.now() - started) / 1000)
      if (!keep) return
      if (secs < 0.8 || !parts.length) { toast('Hold on a little longer to record a voice message', 'info'); return }
      deliver(new Blob(parts, { type: media.mimeType || 'audio/webm' }), { voice: true, secs }, '')
    }
    const stop = (send_) => { keep = send_; if (media.state !== 'inactive') media.stop() }
    recorder.current = { finish: () => stop(true), cancel: () => stop(false) }
    setRec(0); media.start()
  }

  return (
    <div className="ch-compose" ref={box}>
      {reply && <div className="ch-replying"><span style={{ minWidth: 0 }}><b>{reply.mine ? 'You' : reply.name || 'Reply'}</b><span className="ellipsis">{messagePreview(reply)}</span></span><IconButton icon={X} size={14} className="sm" label="Cancel reply" onClick={onCancelReply} /></div>}
      {file && <div className="ch-replying">{preview ? <img src={preview} alt="" /> : <FileText size={22} />}<span className="grow" style={{ minWidth: 0 }}><b className="ellipsis">{file.name}</b><span>{sizeOf(file.size)}</span></span><IconButton icon={X} size={14} className="sm" label="Remove file" onClick={() => setFile(null)} /></div>}
      {emoji && <div className="ch-emoji" role="group" aria-label="Emoji">{EMOJI.map((e) => <button key={e} type="button" aria-label={`Add ${e}`} onClick={() => insert(e)}>{e}</button>)}</div>}
      {rec != null ? (
        <div className="ch-row" role="status">
          <IconButton icon={Trash2} label="Cancel recording" onClick={() => recorder.current?.cancel()} />
          <span className="ch-rec grow"><i />Recording {mmss(rec)}</span>
          <IconButton icon={Send} className="ch-send" label="Send voice message" onClick={() => recorder.current?.finish()} />
        </div>
      ) : (
        <div className="ch-row">
          <IconButton icon={Smile} size={20} label="Emoji" aria-expanded={emoji} disabled={disabled} onClick={() => setEmoji((v) => !v)} />
          {rich && <><IconButton icon={Paperclip} size={19} label="Attach a photo or file" disabled={disabled || busy} onClick={() => picker.current?.click()} />
            <input ref={picker} type="file" hidden accept={ACCEPT} aria-label="Choose a file" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = '' }} /></>}
          <textarea ref={area} className="textarea grow" rows={1} aria-label="Type a message" placeholder={placeholder} disabled={disabled} value={value}
            onChange={(e) => { onChange(e.target.value); if (roomId) setTyping(e.target.value.trim() ? roomId : null) }}
            onPaste={(e) => { const f = rich && e.clipboardData?.files?.[0]; if (f) { e.preventDefault(); choose(f) } }}
            onKeyDown={(e) => { if (e.key === 'Escape' && emoji) { e.stopPropagation(); setEmoji(false) } if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          {rich && !text && !file ? <IconButton icon={Mic} size={20} className="ch-send" label="Record a voice message" disabled={disabled || busy} onClick={record} />
            : <IconButton icon={Send} size={18} className="ch-send" label={sendLabel} disabled={disabled || busy || !ready || !(text || file)} onClick={send} />}
        </div>
      )}
    </div>
  )
}
