// Format validators for Indian identifiers. Formats only — never assume every
// identifier applies to every entity type (blueprint §5).
export const STATES = {
  '27': { name: 'Maharashtra', short: 'MH' }, '29': { name: 'Karnataka', short: 'KA' }, '32': { name: 'Kerala', short: 'KL' },
  '33': { name: 'Tamil Nadu', short: 'TN' }, '36': { name: 'Telangana', short: 'TG' }, '37': { name: 'Andhra Pradesh', short: 'AP' },
  '07': { name: 'Delhi', short: 'DL' }, '24': { name: 'Gujarat', short: 'GJ' }, '19': { name: 'West Bengal', short: 'WB' },
}
export const stateName = (code) => STATES[code]?.name || code
export const stateCodeByName = (name = '') => Object.keys(STATES).find((k) => STATES[k].name.toLowerCase() === name.toLowerCase() || STATES[k].short.toLowerCase() === name.toLowerCase())

const CP = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export function gstinCheckChar(first14) {
  let factor = 2; let sum = 0
  for (let i = first14.length - 1; i >= 0; i--) {
    let addend = factor * CP.indexOf(first14[i])
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / 36) + (addend % 36)
    sum += addend
  }
  return CP[(36 - (sum % 36)) % 36]
}
export const makeGstin = (stateCode, pan, entityNo = '1') => { const f = `${stateCode}${pan}${entityNo}Z`; return f + gstinCheckChar(f) }

export const isPan = (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v || '')
export const isTan = (v) => /^[A-Z]{4}[0-9]{5}[A-Z]$/.test(v || '')
export const isCin = (v) => /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/.test(v || '')
export const isLlpin = (v) => /^[A-Z]{3}-[0-9]{4}$/.test(v || '')
export const isIfsc = (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v || '')
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v || '')
export const normalizePhone = (v) => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2); if (d.length === 11 && d.startsWith('0')) d = d.slice(1); return d }
export const isMobile = (v) => /^[6-9][0-9]{9}$/.test(normalizePhone(v))
export function isGstin(v) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v || '')) return false
  return gstinCheckChar(v.slice(0, 14)) === v[14]
}
export const panOfGstin = (g) => (g ? g.slice(2, 12) : '')
export const PAN_TYPES = { P: 'Individual / Proprietor', C: 'Company', F: 'Firm / LLP', T: 'Trust', H: 'HUF', A: 'AOP', B: 'BOI', G: 'Government', L: 'Local authority', J: 'Artificial juridical person' }
export const panHolderType = (pan) => PAN_TYPES[pan?.[3]] || 'Unknown'
