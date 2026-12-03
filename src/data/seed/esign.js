// E-signature: the demo sandbox connection and four requests (waiting, part signed, signed, declined). Each has a
// document in Documents. ALL DATA IS FICTIONAL. Draws no random numbers.
import { DEFAULT_CONFIG } from '../../domain/esign.js'
import { fakeSha256 } from '../../lib/rng.js'
import { addDays, msOf } from '../../lib/dates.js'

export function seedEsign(db, { today }) {
  db.esignConfig = { ...DEFAULT_CONFIG }
  db.esignRequests = []
  const ago = (n, h = 11) => msOf(addDays(today, -n), h)
  let n = 0

  const doc = (entityId, title, by, days) => {
    const id = `ds_${++n}`
    db.documents.push({
      id, entityId, folder: 'Client onboarding', category: 'Agreement', title, docType: null, period: '', sensitivity: 'confidential', retentionYears: 8, expiresOn: null, requestId: null, taskId: null, tags: [], ocrText: '',
      versions: [{ v: 1, fileName: `${title.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}.pdf`, size: 180 * 1024, mime: 'application/pdf', sha256: fakeSha256(id), at: ago(days + 1), by, byType: 'staff', scan: 'clean', note: 'Initial upload' }],
    })
    return id
  }
  const contact = (entityId) => {
    const c = db.entities.find((e) => e.id === entityId)?.contacts?.[0] || {}
    return { name: c.name || 'Client contact', email: c.email || 'client@example.com', phone: c.phone || '', role: 'Client' }
  }
  const staff = (id) => { const u = db.users.find((x) => x.id === id); return { name: u?.name || id, email: u?.email || `${id}@example.com`, phone: '', role: 'Firm' } }

  const request = (id, { entityId, title, by, days, left, ordered = false, agreementId = null, people, states }) => {
    const docId = doc(entityId, title, by, days)
    const signers = people.map((p, i) => {
      const [status = 'pending', at, reason] = states[i] || []
      return { id: `${id}_s${i + 1}`, ...p, order: i + 1, status, ...(at ? { at } : {}), ...(reason ? { reason } : {}), url: '', reminders: [] }
    })
    const r = { id, entityId, docId, docVersion: 1, agreementId, title, method: 'Aadhaar eSign', ordered, message: '', provider: 'sandbox', providerRef: `SBX-DEMO-${id.toUpperCase()}`, signers, sentAt: ago(days), by, expiresOn: addDays(today, left), history: [{ at: ago(days), by, text: `Sent to ${signers.length} signer${signers.length === 1 ? '' : 's'}` }] }
    for (const s of signers) if (s.at) r.history.push({ at: s.at, by: 'provider', text: `${s.name} ${s.status}${s.reason ? `: ${s.reason}` : ''}` })
    db.esignRequests.push(r)
    return r
  }

  request('es_1', { entityId: 'e_coastal', title: 'Income-tax portal authorisation', by: 'u_arun', days: 2, left: 12, agreementId: 'ag_7', people: [contact('e_coastal')], states: [] })
  request('es_2', { entityId: 'e_sharma', title: 'GST advisory retainer — renewal', by: 'u_rajiv', days: 3, left: 5, ordered: true, people: [contact('e_sharma'), staff('u_rajiv')], states: [['signed', ago(1, 15)]] })
  const done = request('es_3', { entityId: 'e_zenith', title: 'Grant advisory — scope letter', by: 'u_arun', days: 7, left: 7, people: [contact('e_zenith')], states: [['signed', ago(6, 16)]] })
  done.completedAt = ago(6, 16); done.signedVersion = 2
  const d3 = db.documents.find((x) => x.id === done.docId)
  d3.versions.push({ v: 2, fileName: d3.versions[0].fileName.replace(/\.pdf$/, '_signed.pdf'), size: 196 * 1024, mime: 'application/pdf', sha256: fakeSha256(`${done.id}-signed`), at: ago(6, 16), by: 'u_arun', byType: 'staff', scan: 'clean', note: `Signed via Demo sandbox (${done.providerRef})`, sample: '' })
  request('es_4', { entityId: 'e_nova', title: 'Virtual CFO — fee revision', by: 'u_rajiv', days: 5, left: 9, people: [contact('e_nova')], states: [['declined', ago(4, 12), 'Fee needs board approval first']] })
}
