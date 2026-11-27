// Number, money and identifier formatting (Indian conventions).
const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const num = (n, dec = 0) => (dec ? nf2.format(n) : nf0.format(Math.round(n)))
export function inr(rupees, { dec = 0, signed = false } = {}) {
  if (rupees == null || Number.isNaN(rupees)) return '—'
  const neg = rupees < 0
  const body = dec ? nf2.format(Math.abs(rupees)) : nf0.format(Math.round(Math.abs(rupees)))
  return `${neg ? '−' : signed && rupees > 0 ? '+' : ''}₹${body}`
}
export const inrP = (paise, opts = {}) => inr((paise || 0) / 100, { dec: 2, ...opts })
export const amtP = (paise) => nf2.format(Math.abs(paise || 0) / 100)
export function inrShort(rupees) {
  if (rupees == null) return '—'
  const a = Math.abs(rupees); const s = rupees < 0 ? '−' : ''
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e8 ? 1 : 2)} Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)} L`
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}k`
  return `${s}₹${Math.round(a)}`
}
export const drcr = (paise) => (!paise ? '0.00' : `${amtP(paise)} ${paise > 0 ? 'Dr' : 'Cr'}`)
export const pct = (x, dec = 0) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(dec)}%`)
export const hrs = (h) => `${Number((h || 0).toFixed(1))} h`

// Masking for broad search / previews (blueprint §4, §10, §16)
export const maskPan = (p) => (p ? `${p.slice(0, 3)}•••••${p.slice(-2)}` : '—')
export const maskGstin = (g) => (g ? `${g.slice(0, 5)}•••••••${g.slice(-3)}` : '—')
export const maskAcc = (a) => (a ? `•••• ${String(a).slice(-4)}` : '—')
export const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d ? `+91 ••••• ${d.slice(-5)}` : '—' }
export const maskEmail = (e) => { if (!e) return '—'; const [u, dom] = e.split('@'); return `${u.slice(0, 2)}•••@${dom}` }

export const initials = (name = '?') => {
  const parts = name.replace(/^(CA|Dr\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}
export const firstName = (name = '') => name.replace(/^(CA|Dr\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').split(' ')[0]
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1)
export const truncate = (s = '', n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
