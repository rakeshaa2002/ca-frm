// E-signature requests: a document from Documents goes to one or more signers through an outside signing
// provider. The provider holds the signatures; the firm keeps the request, who has signed, and the signed copy.
// Pure rules, no storage and no network.
import { addDays, diffDays } from '../lib/dates.js'
import { RESTRICTED_CATEGORIES } from './documents.js'

// The providers the firm can connect. Only the demo sandbox runs here; the others need the firm's own server to
// hold the API key (a browser cannot keep a secret), so the page talks to that server instead.
export const PROVIDERS = {
  sandbox: { label: 'Demo sandbox', live: false, note: 'Simulated in this browser. No real signatures are collected.' },
  digio: { label: 'Digio', live: true },
  leegality: { label: 'Leegality', live: true },
  zohosign: { label: 'Zoho Sign', live: true },
  docusign: { label: 'DocuSign', live: true },
  custom: { label: 'Other provider', live: true },
}
export const SIGN_METHODS = ['Electronic signature', 'Aadhaar eSign', 'Digital signature (DSC)'] // which ones work depends on the provider's plan
export const DEFAULT_CONFIG = { provider: 'sandbox', endpoint: '', expiryDays: 14, remindEveryDays: 3 }
export const MAX_SIGNERS = 6
export const MAX_EXPIRY_DAYS = 90

export const REQUEST_STATUS = {
  sent: ['Waiting', 'warn'], partial: ['Partly signed', 'info'], completed: ['Signed', 'ok'],
  declined: ['Declined', 'bad'], expired: ['Expired', 'neutral'], cancelled: ['Cancelled', 'neutral'],
}
export const SIGNER_STATUS = { pending: ['Not yet', 'neutral'], viewed: ['Opened', 'info'], signed: ['Signed', 'ok'], declined: ['Declined', 'bad'] }
export const OPEN = ['sent', 'partial']

// Status comes from the signers and the dates; it is never stored.
export function requestStatus(r, today) {
  if (r.cancelledAt) return 'cancelled'
  if (r.signers.some((s) => s.status === 'declined')) return 'declined'
  if (r.signers.every((s) => s.status === 'signed')) return 'completed'
  if (r.expiresOn < today) return 'expired'
  return r.signers.some((s) => s.status === 'signed') ? 'partial' : 'sent'
}
// Who can sign now: with a signing order, only the first signer who has not signed yet.
export function waitingOn(r) {
  const open = r.signers.filter((s) => s.status === 'pending' || s.status === 'viewed')
  if (!r.ordered) return open
  const first = [...r.signers].sort((a, b) => a.order - b.order).find((s) => s.status !== 'signed')
  return first && open.includes(first) ? [first] : []
}

// A real provider is reached through the firm's own server, which must use https (a local one may use http).
export function checkConfig({ provider, endpoint = '', expiryDays, remindEveryDays }) {
  if (!PROVIDERS[provider]) return 'Choose a provider from the list'
  if (!(expiryDays >= 1 && expiryDays <= MAX_EXPIRY_DAYS)) return `Signers get between 1 and ${MAX_EXPIRY_DAYS} days`
  if (!(remindEveryDays >= 1 && remindEveryDays <= 30)) return 'Remind every 1 to 30 days'
  if (provider === 'sandbox') return ''
  let u
  try { u = new URL(endpoint) } catch { return 'Enter the address of your signing server, for example https://sign.yourfirm.in/api' }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return 'The server address must start with https://'
  if (u.username || u.password || u.search || u.hash) return 'Leave keys and passwords out of the address — the server keeps them'
  return ''
}

const EMAIL =/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
// What is wrong with a new request, or '' when it can be sent.
export function checkRequest({ docId, title, signers = [], expiresOn }, today) {
  if (!docId) return 'Choose the document to sign'
  if (!String(title || '').trim()) return 'Give the request a title'
  if (!signers.length) return 'Add at least one signer'
  if (signers.length > MAX_SIGNERS) return `At most ${MAX_SIGNERS} signers`
  for (const s of signers) {
    if (!String(s.name || '').trim()) return 'Every signer needs a name'
    if (!EMAIL.test(String(s.email || '').trim())) return `Check the email address for ${s.name || 'a signer'}`
  }
  const emails = signers.map((s) => s.email.trim().toLowerCase())
  if (new Set(emails).size !== emails.length) return 'The same person is listed twice'
  if (!expiresOn || expiresOn <= today) return 'The signing deadline must be after today'
  if (expiresOn > addDays(today, MAX_EXPIRY_DAYS)) return `The deadline can be at most ${MAX_EXPIRY_DAYS} days away`
  return ''
}

// The provider reports each signer's state; this is what we accept from it. Returns an error text or ''.
export function checkUpdate(r, patch, today) {
  const status = requestStatus(r, today)
  if (!OPEN.includes(status)) return `This request is already ${REQUEST_STATUS[status][0].toLowerCase()}`
  for (const p of patch.signers || []) {
    const s = r.signers.find((x) => x.id === p.id)
    if (!s) return 'That signer is not on this request'
    if (!SIGNER_STATUS[p.status]) return 'Unknown signer status'
    if (s.status === 'signed' && p.status !== 'signed') return `${s.name} has already signed`
    if (s.status === 'declined') return `${s.name} has already declined`
    if (p.status === 'declined' && !String(p.reason || '').trim()) return 'A reason is needed when someone declines'
    if (['signed', 'declined'].includes(p.status) && r.ordered && s.status !== p.status && !waitingOn(r).some((w) => w.id === s.id)) return `${s.name} has to wait for the signer before them`
  }
  return ''
}

// One row per request of the given clients, newest first.
export function esignRows(db, ids, today) {
  return (db.esignRequests || []).filter((r) => ids.has(r.entityId)).map((r) => {
    const status = requestStatus(r, today)
    const signed = r.signers.filter((s) => s.status === 'signed').length
    const left = OPEN.includes(status) ? diffDays(r.expiresOn, today) : null
    return { id: r.id, r, status, signed, total: r.signers.length, entityId: r.entityId, client: db.entities.find((e) => e.id === r.entityId)?.tradeName || '', daysLeft: left, late: left != null && left <= 2 }
  }).sort((a, b) => b.r.sentAt - a.r.sentAt)
}
// Documents that can go out for signature: released by the virus scan, not ID or PAN papers, and not already out for signature.
export function signable(db, entityId, today) {
  const busy = new Set((db.esignRequests || []).filter((r) => OPEN.includes(requestStatus(r, today))).map((r) => r.docId))
  return (db.documents || []).filter((d) => d.entityId === entityId && d.versions.at(-1)?.scan === 'clean' && !RESTRICTED_CATEGORIES.includes(d.category) && !busy.has(d.id))
}
