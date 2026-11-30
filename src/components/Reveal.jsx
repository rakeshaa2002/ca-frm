// A masked identifier (PAN, GSTIN, bank account). Revealing it needs permission, is logged, and lasts 20 seconds.
import { useEffect, useState } from 'react'
import { Eye } from 'lucide-react'
import { useApi, useRun, useSession } from '../store/hooks.js'
import { can } from '../domain/rbac.js'

const NAMES = { pan: 'PAN', gstin: 'GSTIN', bank: 'bank account' }

export default function Reveal({ entityId, field, masked }) {
  const api = useApi(); const run = useRun(); const { user } = useSession()
  const [value, setValue] = useState(null)
  useEffect(() => { setValue(null) }, [entityId, field, user?.id]) // never carry one client's number over to another
  useEffect(() => { if (!value) return; const t = setTimeout(() => setValue(null), 20000); return () => clearTimeout(t) }, [value])
  if (value) return <span className="mono">{value}</span>
  return (
    <span className="row gap-s"><span className="mono">{masked}</span>
      {can(user, 'clients.reveal') && <button type="button" className="icon-btn sm" title="Reveal (logged)" aria-label={`Show full ${NAMES[field] || field} (logged)`} onClick={() => { const r = run(() => api.clients.revealId(entityId, field)); if (r) setValue(r) }}><Eye size={13} /></button>}
    </span>
  )
}
