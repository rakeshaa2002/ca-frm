// Who is online and who is typing. DEMO LIMIT: it goes over a BroadcastChannel, so it covers only tabs of this browser.
const BUS = 'caos.presence'
const BEAT = 20000
const GONE = 75000 // background tabs can be slowed to one timer a minute
const tab = Math.random().toString(36).slice(2)
const tabs = new Map() // tab → { id, typing: room id or null, at }
const listeners = new Set()
let snap = { online: new Set(), typing: new Map() }
let bus = null; let mine = null; let clearTyping = null

function rebuild() {
  const now = Date.now()
  for (const [k, t] of tabs) if (now - t.at > GONE) tabs.delete(k)
  const online = new Set([...tabs.values()].map((t) => t.id))
  const typing = new Map() // room id → user ids
  for (const t of tabs.values()) if (t.typing) typing.set(t.typing, [...(typing.get(t.typing) || []), t.id])
  snap = { online, typing }
  for (const l of listeners) l()
}
const tell = (type = 'here') => { if (bus && mine) bus.postMessage({ tab, type, ...mine }) }

export function startPresence(userId) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  mine = { id: userId, typing: null }
  bus = new BroadcastChannel(BUS)
  bus.onmessage = ({ data: m }) => {
    if (!m?.tab || m.tab === tab) return
    if (m.type === 'bye') tabs.delete(m.tab)
    else tabs.set(m.tab, { id: m.id, typing: m.typing || null, at: Date.now() })
    if (m.type === 'hello') tell()
    rebuild()
  }
  const bye = () => tell('bye')
  const back = (e) => { if (e.persisted) tell('hello') } // the page came back from the browser's back/forward cache
  const beat = setInterval(() => { tell(); rebuild() }, BEAT)
  window.addEventListener('pagehide', bye); window.addEventListener('pageshow', back)
  tell('hello')
  return () => {
    bye(); clearInterval(beat); clearTimeout(clearTyping)
    window.removeEventListener('pagehide', bye); window.removeEventListener('pageshow', back)
    bus.close(); bus = null; mine = null; tabs.clear(); rebuild()
  }
}
export function setTyping(roomId) {
  if (!mine) return
  clearTimeout(clearTyping)
  if (mine.typing !== roomId) { mine.typing = roomId; tell() }
  if (roomId) clearTyping = setTimeout(() => setTyping(null), 3000)
}
export const subscribePresence = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
export const presenceNow = () => snap
