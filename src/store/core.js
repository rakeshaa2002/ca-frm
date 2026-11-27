// Minimal transactional store. Works in the browser (localStorage + cross-tab sync) and in Node tests.
// transact() is atomic: on any error the state is restored from a snapshot, so a failed posting can
// never leave partial changes (blueprint §18 "atomic commit").
export function createStore({ initial, storage = null, key = 'caos.db' } = {}) {
  let state = initial
  let rev = 0
  const listeners = new Set()
  const notify = () => { rev++; for (const l of listeners) l() }
  const persist = () => {
    if (!storage) return
    try { storage.setItem(key, JSON.stringify(state)) } catch (e) { console.warn('[store] could not persist', e?.message) }
  }
  return {
    get: () => state,
    rev: () => rev,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    transact(fn) {
      const snapshot = structuredClone(state)
      try {
        const res = fn(state)
        state.meta.updatedAt = Date.now()
        persist(); notify()
        return res
      } catch (e) { state = snapshot; throw e }
    },
    replace(next, { save = true } = {}) { state = next; if (save) persist(); notify() },
    adoptExternal(next) { state = next; notify() },
    key,
  }
}

export function loadPersisted(storage, key, minVersion) {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const db = JSON.parse(raw)
    if (!db?.meta || db.meta.version !== minVersion) return null
    return db
  } catch { return null }
}
