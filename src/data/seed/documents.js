// Filing acknowledgements that match the filed returns, files waiting for review, and who verified the rest.
// ALL DATA IS FICTIONAL. Runs last and draws no random numbers, so earlier seed data does not change.
import { fakeSha256 } from '../../lib/rng.js'
import { addDays, msOf } from '../../lib/dates.js'

const ACKS = { tds_26q: 'TDS', aoc4: 'Statutory & ROC', mgt7: 'Statutory & ROC', llp_f8: 'Statutory & ROC', llp_f11: 'Statutory & ROC' }

export function seedDocumentExtras(db, { today }) {
  let n = 0
  const add = (entityId, folder, category, title, o) => {
    const id = `dx_${++n}`
    db.documents.push({
      id, entityId, folder, category, title, docType: null, period: o.period || '', sensitivity: 'confidential', retentionYears: 8, expiresOn: null, requestId: null, taskId: null, tags: [], ocrText: '',
      versions: [{ v: 1, fileName: `${title.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}.pdf`, size: 240 * 1024, mime: 'application/pdf', sha256: fakeSha256(id), at: o.at, by: o.by, byType: o.byType || 'staff', scan: 'clean', note: 'Initial upload' }],
    })
    return id
  }
  // the latest filed return of each kind for each client
  const latest = new Map()
  for (const o of db.obligations) if (o.status === 'filed' && o.filedAt && o.filedBy && ACKS[o.ruleCode]) { const k = `${o.entityId}|${o.ruleCode}`; if (!latest.has(k) || latest.get(k).dueDate < o.dueDate) latest.set(k, o) }
  for (const o of latest.values()) add(o.entityId, ACKS[o.ruleCode], 'Filing acknowledgement', `${o.name} acknowledgement — ${o.period.label}`, { period: o.period.label, at: o.filedAt, by: o.filedBy })

  const waiting = new Set([
    add('e_bluepeak', 'Other', 'Other', 'Office insurance policy', { at: msOf(addDays(today, -2), 17, 40), by: 'client', byType: 'client' }),
    add('e_sundaram', 'Statutory & ROC', 'Board / AGM minutes', 'Board meeting minutes — signed copy', { at: msOf(addDays(today, -1), 16, 5), by: 'u_karthik' }),
  ])
  const requests = new Map(db.docRequests.map((r) => [r.id, r]))
  for (const d of db.documents) {
    const rq = requests.get(d.requestId)
    if (waiting.has(d.id) || (rq && rq.status !== 'accepted')) continue
    const v = d.versions.at(-1)
    const by = rq?.acceptedBy || (v.by === 'u_arun' ? 'u_deepa' : 'u_arun') // never the person who uploaded it
    d.verified = { v: v.v, by, at: rq?.acceptedAt || v.at + 3600000 }
  }
}
