import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore } from 'react'
import { store, api } from './index.js'
import { bindActor } from './api/index.js'
import { todayIso } from '../lib/dates.js'

// Re-render on any store change; components read derived data through useMemo keyed on rev.
export function useDb() {
  const rev = useSyncExternalStore(store.subscribe, store.rev)
  return { db: store.get(), rev }
}
export const useToday = () => todayIso()

const SESSION_KEY = 'caos.session'
const readSession = () => { try { return sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) } catch { return null } }
export const SessionCtx = createContext(null)
export function useSessionState() {
  const [userId, setUserId] = useState(readSession)
  const signIn = useCallback((id) => { try { sessionStorage.setItem(SESSION_KEY, id); localStorage.setItem(SESSION_KEY, id) } catch { /* ignore */ } setUserId(id) }, [])
  const signOut = useCallback(() => { try { sessionStorage.removeItem(SESSION_KEY); localStorage.removeItem(SESSION_KEY) } catch { /* ignore */ } setUserId(null) }, [])
  return { userId, signIn, signOut }
}
export function useSession() {
  const s = useContext(SessionCtx)
  const { db } = useDb()
  const user = db.users.find((u) => u.id === s.userId && u.active !== false) || null
  return { ...s, user }
}
export function useApi() {
  const { userId } = useContext(SessionCtx)
  return useMemo(() => bindActor(api, userId), [userId])
}
export { api, store }

// Toasts
export const ToastCtx = createContext(() => {})
export const useToast = () => useContext(ToastCtx)
// Run an API call; show success or the ApiError message.
export function useRun() {
  const toast = useToast()
  return useCallback((fn, ok) => {
    try {
      const res = fn()
      if (res?.needsConfirm) return res
      if (ok) toast(typeof ok === 'function' ? ok(res) : ok, 'ok')
      return res
    } catch (e) {
      toast(e.message || 'Something went wrong', e.code === 'FORBIDDEN' || e.code === 'MAKER_CHECKER' ? 'warn' : 'bad')
      return undefined
    }
  }, [toast])
}
