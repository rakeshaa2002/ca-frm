// Client 360° extensions (Practice OS 02): service health score and firm memory, on the one shared client record.
import { useMemo } from 'react'
import { useDb, useToday } from '../../store/hooks.js'
import { Tile, Chip } from '../../components/ui.jsx'
import { Ring, Bar } from '../../components/viz.jsx'
import { clientHealth, HEALTH_BAND } from '../../domain/practice.js'
import { FirmMemory } from '../knowledge/Knowledge.jsx'

export function HealthCard({ entityId }) {
  const { db } = useDb(); const today = useToday()
  const h = useMemo(() => clientHealth(db, entityId, today), [db, entityId, today])
  return (
    <Tile title="Client service health">
      <div className="row top"><Ring value={h.score / 100} size={54} stroke={6} tone={HEALTH_BAND[h.band].tone}>{h.score}</Ring><div className="grow col gap-s">{h.factors.map((f) => <div key={f.key}><div className="row sb tiny"><span>{f.label} <span className="faint">({f.weight})</span></span><span className="faint">{f.detail}</span></div><Bar value={f.score} tone={f.score >= 0.8 ? 'ok' : f.score >= 0.6 ? 'warn' : 'bad'} /></div>)}</div></div>
      <div className="row mt-s"><Chip tone={HEALTH_BAND[h.band].tone} dot>{HEALTH_BAND[h.band].label}</Chip><span className="tiny faint">Weighted score from filings, documents, payments, queries and engagement letter.</span></div>
    </Tile>
  )
}

export { FirmMemory }
