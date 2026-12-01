// The live sound and video of one call: a direct WebRTC connection to each other person in it.
// DEMO LIMIT: the setup messages go over a BroadcastChannel, so calls connect only between tabs of the same browser.
// To call other computers, send the same messages through a server and add STUN/TURN servers to ICE.
const BUS = 'caos.calls'
const ICE = { iceServers: [] }

export function openRoom({ callId, me, stream, allowed, onPeers, onError, onMoved }) {
  const bus = new BroadcastChannel(BUS)
  const tab = Math.random().toString(36).slice(2)
  const peers = new Map() // user id → { pc, stream, state, queue }
  const info = new Map() // user id → { mic, cam }
  let mine = { mic: true, cam: stream.getVideoTracks().length > 0 }
  let closed = false
  let chain = Promise.resolve()

  const send = (msg) => { if (!closed) bus.postMessage({ callId, from: me, tab, ...msg }) }
  const emit = () => { if (!closed) onPeers([...peers].map(([id, p]) => ({ id, stream: p.stream, state: p.state, ...(info.get(id) || { mic: true, cam: false }) }))) }
  const drop = (id) => { const p = peers.get(id); if (!p) return; peers.delete(id); p.pc.close(); emit() }
  function connect(id) {
    if (peers.has(id)) return peers.get(id)
    const pc = new RTCPeerConnection(ICE)
    const p = { pc, stream: new MediaStream(), state: 'connecting', queue: [] }
    peers.set(id, p)
    for (const t of stream.getTracks()) pc.addTrack(t, stream)
    pc.ontrack = (e) => { if (e.streams[0]) p.stream = e.streams[0]; else p.stream.addTrack(e.track); emit() }
    pc.onicecandidate = (e) => { if (e.candidate) send({ to: id, type: 'ice', data: e.candidate.toJSON() }) }
    pc.onconnectionstatechange = () => { if (peers.get(id) === p) { p.state = pc.connectionState; emit() } }
    emit()
    return p
  }
  const describe = (pc) => ({ type: pc.localDescription.type, sdp: pc.localDescription.sdp })
  // candidates can arrive before the description they belong to
  const flush = async (p) => { for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c) }
  // of each pair, only the lower id makes the offer, so two people joining together never offer to each other at once
  async function offer(id) {
    if (me > id || peers.has(id)) return
    const { pc } = connect(id)
    await pc.setLocalDescription(await pc.createOffer())
    send({ to: id, type: 'offer', data: describe(pc) })
  }
  async function handle(m) {
    if (closed || m?.callId !== callId || (m.to && m.to !== me)) return
    if (m.from === me) { if (m.type === 'join' && m.tab !== tab) onMoved(); return } // the same person joined from another tab
    if (!allowed(m.from)) return
    const p = peers.get(m.from)
    if (m.type === 'join') { drop(m.from); send({ to: m.from, type: 'hello', data: mine }); info.set(m.from, m.data); await offer(m.from); emit() }
    else if (m.type === 'hello') { info.set(m.from, m.data); await offer(m.from); emit() }
    else if (m.type === 'state') { info.set(m.from, m.data); emit() }
    else if (m.type === 'leave') { info.delete(m.from); drop(m.from) }
    else if (m.type === 'offer') {
      const q = connect(m.from)
      await q.pc.setRemoteDescription(m.data); await flush(q)
      await q.pc.setLocalDescription(await q.pc.createAnswer())
      send({ to: m.from, type: 'answer', data: describe(q.pc) })
    } else if (m.type === 'answer' && p?.pc.signalingState === 'have-local-offer') { await p.pc.setRemoteDescription(m.data); await flush(p) }
    else if (m.type === 'ice' && p) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.data); else p.queue.push(m.data) }
  }
  // one message at a time, in order
  bus.onmessage = (e) => { chain = chain.then(() => handle(e.data)).catch((err) => { if (!closed) onError(err) }) }
  send({ type: 'join', data: mine })

  return {
    set(patch) {
      mine = { ...mine, ...patch }
      for (const t of stream.getAudioTracks()) t.enabled = mine.mic
      for (const t of stream.getVideoTracks()) t.enabled = mine.cam
      send({ type: 'state', data: mine })
    },
    close({ quiet = false } = {}) {
      if (closed) return
      if (!quiet) send({ type: 'leave' })
      closed = true
      for (const p of peers.values()) p.pc.close()
      peers.clear()
      bus.close()
      for (const t of stream.getTracks()) t.stop()
    },
  }
}
