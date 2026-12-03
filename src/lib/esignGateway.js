// The link to the outside signing provider. This is the only file that talks to one.
//
// A browser cannot keep an API key secret, so a real provider is reached through the firm's own server:
//   POST   {endpoint}/requests            body: the request  → { ref, signers: [{ id, url }] }
//   GET    {endpoint}/requests/{ref}                         → { signers: [{ id, status, at, reason }], signedFile?: { name, size, sha256 } }
//   POST   {endpoint}/requests/{ref}/remind  body: { signerId }
//   POST   {endpoint}/requests/{ref}/cancel  body: { reason }
// That server holds the provider's key and calls Digio, Leegality, Zoho Sign or DocuSign. Until it exists the
// "Demo sandbox" below answers instead, and signing is simulated from the request's page.
import { PROVIDERS, SIGNER_STATUS } from '../domain/esign.js'

const TIMEOUT_MS = 15000

function sandbox() {
  let n = 0
  return {
    live: false, label: PROVIDERS.sandbox.label,
    create: async (req) => ({ ref: `SBX-${Date.now().toString(36).toUpperCase()}${(n++).toString(36)}`, signers: req.signers.map((s) => ({ id: s.id, url: '' })) }),
    status: async () => ({ signers: [] }), // the sandbox keeps no state of its own; the page records simulated signing
    remind: async () => ({}), cancel: async () => ({}),
  }
}

function http(config, fetchFn) {
  const label = PROVIDERS[config.provider]?.label || 'The signing server'
  const base = String(config.endpoint || '').replace(/\/+$/, '')
  async function call(method, path, body) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
    let res
    try {
      res = await fetchFn(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'include', signal: ctl.signal })
    } catch (e) {
      throw new Error(e?.name === 'AbortError' ? `${label} did not answer in time` : `Could not reach ${label}. Check the connection and the server address under Connection.`)
    } finally { clearTimeout(timer) }
    if (!res.ok) throw new Error(`${label} refused the request (${res.status})`)
    try { return await res.json() } catch { return {} }
  }
  const refOf = (ref) => encodeURIComponent(ref)
  return {
    live: true, label,
    async create(req) {
      const out = await call('POST', '/requests', req)
      if (!out?.ref || !Array.isArray(out.signers)) throw new Error(`${label} sent back an answer we cannot read`)
      return { ref: String(out.ref), signers: out.signers.filter((s) => s?.id).map((s) => ({ id: String(s.id), url: typeof s.url === 'string' ? s.url : '' })) }
    },
    async status(ref) {
      const out = await call('GET', `/requests/${refOf(ref)}`)
      const signers = (Array.isArray(out?.signers) ? out.signers : []).filter((s) => s?.id && SIGNER_STATUS[s.status]).map((s) => ({ id: String(s.id), status: s.status, at: Number(s.at) || undefined, reason: s.reason ? String(s.reason).slice(0, 300) : undefined }))
      const f = out?.signedFile
      return { signers, signedFile: f?.name ? { name: String(f.name), size: Number(f.size) || 0, sha256: String(f.sha256 || '') } : undefined }
    },
    remind: (ref, signerId) => call('POST', `/requests/${refOf(ref)}/remind`, { signerId }),
    cancel: (ref, reason) => call('POST', `/requests/${refOf(ref)}/cancel`, { reason }),
  }
}

export const gatewayFor = (config, fetchFn = globalThis.fetch) => (!config || config.provider === 'sandbox' ? sandbox() : http(config, fetchFn))
