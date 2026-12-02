// The books being worked on: client, financial year and "as of" date.
import { useMemo, useSyncExternalStore } from 'react'
import { useParams } from 'react-router-dom'
import { useDb, useToday } from '../../store/hooks.js'

export const DIRTY = { value: false } // an unsaved voucher, so switching client can warn first

// The chosen year is kept for this browser tab. Changing it re-renders every screen that uses it.
const listeners = new Set()
let version = 0
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const read = (eid) => { try { return sessionStorage.getItem(`caos.fy.${eid}`) } catch { return null } }
export function chooseFy(eid, id) {
  try { sessionStorage.setItem(`caos.fy.${eid}`, id) } catch { /* storage blocked: the current year is used */ }
  version++
  for (const fn of listeners) fn()
}

export function useBooks() {
  const { eid } = useParams()
  const { db } = useDb(); const today = useToday()
  useSyncExternalStore(subscribe, () => version)
  // The store changes `db.books` in place, so without a new object here useMemo(…, [books]) would keep old figures.
  const books = useMemo(() => ({ ...db.books }), [db])
  const st = books.settings[eid]
  const fyId = read(eid)
  const fy = st?.fys.find((f) => f.id === fyId) || st?.fys.find((f) => today >= f.start && today <= f.end) || st?.fys.at(-1)
  const asOf = fy && today > fy.end ? fy.end : today
  return { eid, st, fy, asOf, books, db, today }
}
