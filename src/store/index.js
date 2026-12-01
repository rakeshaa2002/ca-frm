// Browser singleton: persisted in localStorage, synchronised across tabs (staff app ↔ client portal ↔
// website), automated nudges run on load and every minute.
import { createStore, loadPersisted } from './core.js'
import { createApi } from './api/index.js'
import { buildSeed, SEED_VERSION } from '../data/seed/index.js'
import { clearFiles } from '../lib/chatFiles.js'

const KEY = 'caos.v1.db'
const storage = typeof localStorage !== 'undefined' ? safeStorage() : null
function safeStorage() { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return localStorage } catch { return null } }

const initial = loadPersisted(storage, KEY, SEED_VERSION) || buildSeed()
export const store = createStore({ initial, storage, key: KEY })
if (!loadPersisted(storage, KEY, SEED_VERSION)) store.replace(initial)
export const api = createApi(store)

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return
    try { const next = JSON.parse(e.newValue); if ((next.meta?.updatedAt || 0) >= (store.get().meta?.updatedAt || 0)) store.adoptExternal(next) } catch { /* ignore */ }
  })
  const nudge = () => { try { api.docs.runNudges() } catch (err) { console.warn('nudges', err) } try { if ((store.get().scheduledMsgs || []).some((s) => s.status === 'scheduled' && s.sendAt <= Date.now())) api.practice.runScheduled() } catch (err) { console.warn('scheduled', err) } }
  setTimeout(nudge, 1500)
  setInterval(nudge, 60000)
}

export function resetDemo() {
  store.replace(buildSeed())
  clearFiles().catch((e) => console.warn('chat files', e))
  try { sessionStorage.clear() } catch { /* ignore */ }
}
export const STORAGE_KEY = KEY
